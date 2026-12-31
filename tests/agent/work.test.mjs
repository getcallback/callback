import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { awayIn, BUSY, ClaudeLimitError, MISSING, OLD, OUT } from '../../agent/claude.mjs';
import { asOneStep } from '../../agent/kits.mjs';
import { NO_LINE } from '../../agent/online.mjs';
import { addWork, alive, awake, isBack, listWork, pastWork, pauseWork, reasonFor, removeWork, restWork, runQueue, seePages, seeWork, stopWork, waitFor, wakeWork, watchWork, WorkBusyError } from '../../agent/work.mjs';

function scratch(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-work-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('work is done, a failure is kept with its reason, and the same work is not queued twice', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a', label: 'CV for Acme' }, root);
  addWork({ kind: 'cv', subject: 'a' }, root);
  addWork({ kind: 'letter', subject: 'a' }, root);
  await runQueue(async (item, step) => { step('Writing'); if (item.kind === 'letter') throw new Error('No CV yet'); return { pages: 1 }; }, root);
  const byKind = Object.fromEntries(listWork(root).map((i) => [i.kind, i]));
  assert.equal(listWork(root).length, 2);
  assert.deepEqual([byKind.cv.status, byKind.cv.result.pages, byKind.cv.label], ['done', 1, 'CV for Acme']);
  assert.deepEqual([byKind.letter.status, byKind.letter.error], ['failed', 'No CV yet']);
  assert.equal(removeWork(byKind.cv.id, root), true);
});

test('a file of another shape beside the work stops no page that shows some', (t) => {
  const root = scratch(t);
  addWork({ kind: 'find', subject: 'all' }, root);
  for (const [name, text] of [['list', '[]'], ['words', '"later"'], ['bare', '{}'], ['number', '{"addedAt":5}']]) writeFileSync(path.join(root, 'data', 'work', `${name}.json`), text);
  assert.deepEqual(listWork(root).map(({ kind }) => kind), ['find']);
});

test('what is asked for in the same moment is done in the order it was asked for', (t) => {
  const root = scratch(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-05T07:00:00Z') });
  const asked = ['f', 'b', 'e', 'a', 'd', 'c'];
  for (const subject of asked) addWork({ kind: 'prepare', subject }, root);
  assert.deepEqual(listWork(root).map(({ subject }) => subject), asked.toReversed(), 'the newest first');
});

test('a used-up account keeps the work waiting, and the next run finishes it', async (t) => {
  const root = scratch(t);
  for (const s of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) addWork({ kind: 'cv', subject: s }, root);
  addWork({ kind: 'backup', subject: 'copy' }, root);
  await runQueue(async (item) => { if (item.kind !== 'backup') throw new ClaudeLimitError("You've hit your weekly limit · resets Dec 28 at 3:30am"); }, root);
  const [copy, ...cvs] = listWork(root);
  assert.equal(copy.status, 'done', 'a copy does not need Claude');
  assert.ok(cvs.every((i) => i.status === 'waiting' && i.resets === 'Dec 28 at 3:30am'), 'and those that had not begun say why too');
  await runQueue(async () => {}, root);
  assert.ok(listWork(root).every((i) => i.status === 'done'));
});

test('when one model is used up, the work of the others goes on, and each says what it waits for', async (t) => {
  const root = scratch(t);
  const says = { cv: "You've hit your Opus limit · resets 3:45pm", read: "You've hit your Sonnet limit · resets 5pm", pay: "You've hit your session limit · resets 6pm" };
  /** What of these got done, and how many began. Oldest first and five at once, so a limit is known before the last ones. */
  const run = async (kinds, used) => {
    for (const item of listWork(root)) removeWork(item.id, root);
    kinds.forEach((kind, i) => { const { id } = addWork({ kind, subject: `${i}` }, root); const file = path.join(root, 'data', 'work', `${id}.json`); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), addedAt: new Date(i).toISOString() })); });
    let begun = 0;
    await runQueue(async ({ kind }) => { begun += 1; if (used.includes(kind)) throw new ClaudeLimitError(says[kind]); }, root, { idleMs: 1 });
    return [begun, listWork(root).reverse().map(({ status, error }) => (status === 'waiting' ? error : status))];
  };
  const [opus, sonnet, all] = ['for Opus until 3:45 pm', 'for Sonnet until 5 pm', 'until 6 pm'].map((what) => `Your Claude plan is used up ${what}.`);
  const five = (kind, why) => [Array(5).fill(kind), Array(5).fill(why)];
  const [cvs, waits] = five('cv', opus);
  assert.deepEqual(await run([...cvs, 'cv', 'find', 'people', 'first', 'backup'], ['cv']), [8, [...waits, opus, 'done', 'done', opus, 'done']]);
  const [reads, idle] = five('read', sonnet);
  assert.deepEqual(await run([...reads, 'letter', 'find'], ['read']), [6, [...idle, 'done', sonnet]]);
  const [pays, none] = five('pay', all);
  assert.deepEqual(await run([...pays, 'letter', 'find', 'backup'], ['pay']), [6, [...none, all, all, 'done']]);
});

test('while a part of their plan is kept for them, my own work waits, a search begins, and what they press goes ahead', async (t) => {
  const root = scratch(t);
  const said = 'I paused my own work, because less than 30% of your Claude plan is left. It goes on Thursday at 2:30 am.';
  let kept = true;
  const did = [];
  const work = async ({ kind, subject, input }) => {
    did.push(`${kind} ${subject}`);
    if (kept && input?.auto && !input.pressed) throw Object.assign(awayIn(said), { resets: 'Dec 31, 2099 at 2:30 am' });
  };
  const run = async () => { did.length = 0; await runQueue(work, root, { idleMs: 1 }); return did.toSorted(); };
  const stands = () => Object.fromEntries(listWork(root).map(({ kind, subject, status }) => [`${kind} ${subject}`, status]));
  for (const subject of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) addWork({ kind: 'prepare', subject, input: { auto: true } }, root);
  addWork({ kind: 'find', subject: 'all', input: { auto: true } }, root);
  addWork({ kind: 'evaluate', subject: 'told', input: { auto: true, pressed: true } }, root);
  addWork({ kind: 'cv', subject: 'mine' }, root);
  const first = await run();
  assert.deepEqual(first.filter((name) => !name.startsWith('prepare')), ['cv mine', 'evaluate told', 'find all']);
  assert.ok(first.length < 10, 'those that had not begun are not tried one by one');
  assert.deepEqual([stands()['prepare g'], stands()['find all'], stands()['cv mine'], stands()['evaluate told']], ['waiting', 'waiting', 'done', 'done']);
  assert.ok(listWork(root).filter(({ status }) => status === 'waiting').every(({ error, waitMs }) => error === said && waitMs > 0));
  assert.equal(addWork({ kind: 'prepare', subject: 'a' }, root).input, null, 'pressed now, it is theirs');
  assert.ok((await run()).includes('prepare a'));
  assert.equal(stands()['prepare a'], 'done');

  // They let me go on while something else runs.
  let end;
  const busy = runQueue((item, step) => (item.kind === 'letter' ? new Promise((done) => { end = done; }) : work(item, step)), root, { idleMs: 1 });
  t.after(() => end?.());
  addWork({ kind: 'letter', subject: 'mine' }, root);
  const until = async (is) => { for (let i = 0; i < 2_000 && !is(); i += 1) await new Promise((done) => { setTimeout(done, 5); }); assert.ok(is(), JSON.stringify(stands())); };
  await until(() => end && stands()['prepare g'] === 'waiting' && stands()['find all'] === 'waiting');
  kept = false;
  writeFileSync(path.join(root, 'data', 'claude-share.json'), JSON.stringify({ anyway: new Date(Date.now() + 60_000).toISOString() }));
  await until(() => Object.entries(stands()).every(([name, status]) => status === (name === 'letter mine' ? 'running' : 'done')));
  end();
  await busy;
});

test('while a search runs, what waits for Opus says so, is tried when they ask, and goes on once its time has passed or with another account', async (t) => {
  const root = scratch(t);
  t.mock.timers.enable({ apis: ['Date'] });
  const clock = (hour, minute = 0) => t.mock.timers.setTime(new Date(2026, 11, 28, hour, minute).getTime());
  const until = async (is) => { for (let i = 0; i < 2_000; i += 1) { if (is()) return; await new Promise((done) => { setTimeout(done, 5); }); } assert.fail(JSON.stringify(listWork(root))); };
  const all = (status, ...ids) => () => ids.every((id) => listWork(root).find((item) => item.id === id)?.status === status);
  const asked = [];
  let [says, endSearch] = ["You've hit your Opus limit · resets 3:45pm", null];
  t.after(() => endSearch?.()); // or a failure would leave the queue going for ever
  clock(15);
  const run = runQueue(async ({ id, kind }) => {
    if (kind === 'find') return new Promise((done) => { endSearch = done; });
    asked.push(id);
    t.mock.timers.tick(9); // an answer takes its time
    if (says) throw new ClaudeLimitError(says);
  }, root, { idleMs: 1 });
  addWork({ kind: 'find', subject: 'all' }, root);
  await until(() => endSearch);
  addWork({ kind: 'cv', subject: 'all' }, root); // its turn comes after the search
  addWork({ kind: 'cv', subject: 'a' }, root);
  await until(all('waiting', 'cv--a', 'cv--all'));
  clock(15, 10);
  addWork({ kind: 'letter', subject: 'b' }, root);
  await until(all('waiting', 'letter--b'));
  clock(15, 20);
  addWork({ kind: 'cv', subject: 'a' }, root);
  await until(() => asked.length === 3 && all('waiting', 'cv--a')());
  assert.deepEqual(asked, ['cv--a', 'letter--b', 'cv--a'], 'each new request is tried once');
  says = null;
  clock(15, 50);
  await until(all('done', 'cv--a', 'letter--b'));
  says = "You've hit your weekly limit · resets Dec 31 at 3:30am";
  addWork({ kind: 'cv', subject: 'c' }, root);
  await until(all('waiting', 'cv--c'));
  says = null;
  writeFileSync(path.join(root, 'data', 'claude-accounts.json'), JSON.stringify({ active: '/other', accounts: [{ dir: '/other', email: 'mira@example.com' }] }));
  await until(all('done', 'cv--c'));
  assert.ok(all('running', 'find--all')() && all('queued', 'cv--all')());
  endSearch();
  await run;
  assert.ok(all('done', 'find--all', 'cv--all')());
});

test('what I do by myself leaves one place free, so what they ask for begins at once', async (t) => {
  const root = scratch(t);
  for (const subject of ['a', 'b', 'c', 'd', 'e', 'f']) addWork({ kind: 'prepare', subject, input: { auto: true } }, root);
  let [running, most, before] = [0, 0, null];
  await runQueue(async ({ kind }) => {
    if (kind === 'cv') { before = running; return; }
    most = Math.max(most, ++running);
    if (running === 4 && before === null) addWork({ kind: 'cv', subject: 'mine' }, root);
    await new Promise((done) => setTimeout(done, 60));
    running -= 1;
  }, root, { idleMs: 1 });
  assert.deepEqual([most, before], [4, 4]);
  assert.ok(listWork(root).every(({ status }) => status === 'done'));
});

test('no connection, a busy Claude, no Claude Code and an old one are waited for like a used-up account, and what was read is not read again', async (t) => {
  const root = scratch(t);
  for (const said of [NO_LINE, BUSY, MISSING, OLD, OUT]) {
    const pages = [];
    addWork({ kind: 'find', subject: said }, root);
    const work = async ({ kept }, step) => { pages.push(kept?.pages ?? 0); step('Reading', { pages: 40 }); if (pages.length === 1) throw awayIn(said); };
    await runQueue(work, root, { idleMs: 1 });
    assert.deepEqual([listWork(root)[0].status, listWork(root)[0].error], ['waiting', said]);
    await runQueue(work, root, { idleMs: 1 });
    assert.deepEqual([listWork(root)[0].status, pages, 'held' in listWork(root)[0]], ['done', [0, 40], false], said);
  }
});

test('a Claude that is busy all night is not asked for ever, and a refusal is marked as final', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  let tries = 0;
  while (listWork(root)[0].status !== 'failed') await runQueue(async () => { tries += 1; throw awayIn(BUSY); }, root, { idleMs: 1 });
  assert.deepEqual([tries, listWork(root)[0].final], [11, undefined]);
  addWork({ kind: 'cv', subject: 'a' }, root);
  await runQueue(async () => { throw Object.assign(new Error('No.'), { final: true }); }, root, { idleMs: 1 });
  assert.equal(listWork(root)[0].final, true);
});

test('work that ends the worker each time is left after three times, and says so', async (t) => {
  const root = scratch(t);
  const { id } = addWork({ kind: 'cv', subject: 'a' }, root);
  const file = path.join(root, 'data', 'work', `${id}.json`);
  let begun = 0;
  for (let i = 0; i < 5; i += 1) {
    const item = listWork(root)[0];
    if (item.status === 'queued') writeFileSync(file, JSON.stringify({ ...item, status: 'running' })); // what a killed worker leaves
    await runQueue(async () => { begun += 1; writeFileSync(file, JSON.stringify({ ...listWork(root)[0] })); throw awayIn(OUT); }, root, { idleMs: 1 });
    if (listWork(root)[0].status === 'waiting') writeFileSync(file, JSON.stringify({ ...listWork(root)[0], status: 'running', cut: i + 1 }));
  }
  assert.deepEqual([begun, listWork(root)[0].status], [2, 'failed']);
  assert.match(listWork(root)[0].error, /cut off in the middle of this 3 times/);
});

test('work that was cut off yesterday goes on this morning, and counts from new', async (t) => {
  const root = scratch(t);
  const { id } = addWork({ kind: 'find', subject: 'all' }, root);
  const file = path.join(root, 'data', 'work', `${id}.json`);
  const cutOff = (startedAt) => writeFileSync(file, JSON.stringify({ ...listWork(root)[0], status: 'running', startedAt, cut: 2 }));
  cutOff(new Date(Date.now() - 86_400_000).toISOString());
  let seen;
  await runQueue(async (item) => { seen = item.cut; }, root, { idleMs: 1 });
  assert.deepEqual([listWork(root)[0].status, seen], ['done', undefined]);
  cutOff(new Date().toISOString());
  await runQueue(async () => {}, root, { idleMs: 1 });
  assert.equal(listWork(root)[0].status, 'failed', 'three times in one day still stop it');
});

test('when the work cannot be written down, nothing new begins, and the queue is let go only once the rest has ended', async (t) => {
  const root = scratch(t);
  for (const subject of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) addWork({ kind: 'cv', subject }, root);
  const pid = path.join(root, 'data', 'work', 'worker.pid');
  const [held, begun] = [[], []];
  const work = async ({ id, subject }) => {
    const first = begun.push(subject) === 1; // all were added in the same moment, so any of them may be the first
    await new Promise((done) => setTimeout(done, 10));
    if (first) { rmSync(path.join(root, 'data', 'work', `${id}.json`)); mkdirSync(path.join(root, 'data', 'work', `${id}.json`)); return; } // so it cannot be saved, as on a full disk
    await new Promise((done) => setTimeout(done, 40));
    held.push(existsSync(pid));
  };
  await assert.rejects(runQueue(work, root, { idleMs: 1 }), { code: process.platform === 'win32' ? 'EPERM' : 'EISDIR' });
  assert.deepEqual([begun.length, held, existsSync(pid)], [5, [true, true, true, true], false]);
});

test('work that met a full disk goes on when there is room again, and after three times it says what is wrong', async (t) => {
  const root = scratch(t);
  t.mock.method(console, 'error', () => {});
  addWork({ kind: 'cv', subject: 'a' }, root);
  const full = async () => { throw Object.assign(new Error('write'), { code: 'ENOSPC' }); };
  for (const cut of [undefined, 1]) {
    await assert.rejects(runQueue(full, root, { idleMs: 1 }), { code: 'ENOSPC' });
    assert.deepEqual([listWork(root)[0].status, listWork(root)[0].cut], ['running', cut]);
  }
  await runQueue(full, root, { idleMs: 1 });
  assert.match(listWork(root)[0].error, /^There is no room left on this computer/);
});

test('while the app is open, a worker that was killed is started again, one that waits is left alone, and one that hangs is ended', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  let started = 0;
  const look = watchWork(root, { start: () => { started += 1; }, everyMs: 60_000, quietMs: 120_000 });
  await look();
  assert.equal(started, 0, 'there is nothing to do');
  const { id } = addWork({ kind: 'cv', subject: 'a' }, root);
  await look();
  assert.equal(started, 1);
  const hangs = path.join(root, 'agent', 'work.mjs');
  mkdirSync(path.dirname(hangs));
  writeFileSync(hangs, 'setInterval(() => {}, 1000);');
  const child = spawn(process.execPath, [hangs], { detached: true, stdio: 'ignore' });
  const ended = new Promise((done) => child.once('exit', done));
  t.after(() => child.kill('SIGKILL'));
  const file = (name) => path.join(root, 'data', 'work', name);
  writeFileSync(file('waiting.pid'), String(child.pid));
  await look();
  assert.equal(started, 1, 'it waits for Claude');
  rmSync(file('waiting.pid'));
  writeFileSync(file('worker.pid'), String(child.pid));
  writeFileSync(file(`${id}.json`), JSON.stringify({ ...listWork(root)[0], status: 'running', step: 'Writing' }));
  for (let i = 0; i < 2; i += 1) await look();
  assert.deepEqual([started, child.exitCode ?? child.signalCode], [1, null], 'it may still be thinking');
  await look();
  await ended;
  assert.equal(started, 2);
});

test('a Mac is kept awake only while the work goes on, also when it fails', async () => {
  const did = [];
  const start = () => { did.push('awake'); return { on: () => {}, kill: () => did.push('may sleep') }; };
  assert.equal(await awake(async () => { did.push('work'); return true; }, { on: true, start }), true);
  await assert.rejects(awake(async () => { throw new Error('no room'); }, { on: true, start }), /no room/);
  assert.deepEqual(did, ['awake', 'work', 'may sleep', 'awake', 'may sleep']);
  await awake(async () => {}, { on: false, start });
  assert.equal(did.length, 5);
});

test('work waits until the time the account is back, and an hour when Claude names none', () => {
  const now = new Date('2026-12-24T17:34:00');
  const until = (resets) => new Date(now.getTime() + waitFor(resets, now)).toLocaleString('sv');
  assert.deepEqual(['5:36pm', '11pm', '12:30am', 'Dec 28 at 3:30am', 'Dec 28, 3am', 'January 2 at 9am', 'Jan 4, 2027 at 3:30am', 'Mon 4 Jan at 3:30 am'].map(until),
    ['2026-12-24 17:36:05', '2026-12-24 23:00:05', '2026-12-25 00:30:05', '2026-12-28 03:30:05', '2026-12-28 03:00:05', '2027-01-02 09:00:05', '2027-01-04 03:30:05', '2027-01-04 03:30:05']);
  assert.equal(waitFor('5:30pm', now), 300_000, 'it is only just past, so it should be back');
  for (const resets of ['later', null, 'Mar 28 at 3am']) assert.equal(waitFor(resets, now), 3_600_000, resets);
});

test('the account is back at the same moment when the time zone changes meanwhile', async (t) => {
  const root = scratch(t);
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  process.env.TZ = 'Asia/Kolkata';
  addWork({ kind: 'cv', subject: 'a' }, root);
  await runQueue(async () => { throw new ClaudeLimitError("You've hit your session limit · resets 5:36pm"); }, root);
  const [item] = listWork(root);
  const back = Date.parse(item.endedAt) + waitFor('5:36pm', new Date(item.endedAt));
  process.env.TZ = 'America/Los_Angeles';
  assert.deepEqual([await isBack(item, { now: () => back - 1 }), await isBack(item, { now: () => back })], [false, true]);
});

test('what is finished before a wait is there when the work goes on, and gone when it is done', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'find', subject: 'all' }, root);
  const seen = [];
  const work = async ({ kept }, step) => { seen.push(kept); step('Reading', { pages: 40 }); if (seen.length === 1) throw new ClaudeLimitError('resets 5pm'); };
  await runQueue(work, root);
  assert.equal(listWork(root)[0].status, 'waiting');
  await runQueue(work, root);
  assert.deepEqual(seen, [undefined, { pages: 40 }]);
  assert.deepEqual([listWork(root)[0].status, 'kept' in listWork(root)[0]], ['done', false]);
});

test('what was finished before a stop is there when they ask for the same again, and only then', async (t) => {
  const root = scratch(t);
  const seen = [];
  const work = async ({ kept }, step) => { seen.push(kept?.pages); step('Reading', { pages: 40 }); throw new Error('stopped'); };
  for (const input of [{ since: 14 }, { since: 14, auto: true }, null]) {
    addWork({ kind: 'find', subject: 'all', input }, root);
    await runQueue(work, root);
  }
  assert.deepEqual(seen, [undefined, 40, undefined]);
});

test('work that fails again counts how often, until it is done or asks for something else', async (t) => {
  const root = scratch(t);
  const failed = [];
  const once = async (input, work) => { addWork({ kind: 'find', subject: 'all', input }, root); await runQueue(work, root); failed.push(listWork(root)[0].failed); };
  const fails = async () => { throw new Error('stopped'); };
  await once({ since: 14 }, fails);
  await once({ since: 14 }, fails);
  await once({ since: 7 }, fails);
  await once({ since: 7 }, async () => ({}));
  assert.deepEqual(failed, [1, 2, 1, undefined]);
});

test('a second worker leaves the queue alone, and a dead worker is replaced', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  writeFileSync(path.join(root, 'data', 'work', 'worker.pid'), String(process.pid));
  assert.equal(await runQueue(async () => {}, root), false);
  writeFileSync(path.join(root, 'data', 'work', 'worker.pid'), '999999');
  assert.equal(await runQueue(async () => {}, root), true);
});

test('work that a crash left running is done again', async (t) => {
  const root = scratch(t);
  const item = addWork({ kind: 'cv', subject: 'a' }, root);
  writeFileSync(path.join(root, 'data', 'work', `${item.id}.json`), JSON.stringify({ ...item, status: 'running' }));
  const done = [];
  await runQueue(async ({ id }) => { done.push(id); }, root, { idleMs: 5 });
  assert.deepEqual(done, [item.id]);
});

test("what the user asked for goes ahead of what the agent chose itself", async (t) => {
  const root = scratch(t);
  for (const s of ['a', 'b', 'c', 'd', 'e', 'f']) addWork({ kind: 'prepare', subject: s, input: { auto: true } }, root);
  addWork({ kind: 'prepare', subject: 'mine' }, root);
  const order = [];
  await runQueue(async (item) => { order.push(item.subject); }, root);
  assert.equal(order[0], 'mine');
  assert.equal(order.length, 7);
});

test('the worker writes down what it knows of them when it first starts after an update, so the first change is not lost', (t) => {
  const root = scratch(t);
  for (const dir of ['data', 'modes', 'config']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## Dealbreakers (hard no)\n\n- No night shifts\n');
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Noor Vale\n');
  writeFileSync(path.join(root, 'data', 'job-reads.jsonl'), `${JSON.stringify({ id: 'a', url: 'https://careers.alder.com/1', company: 'Alder', title: 'Engineer', state: 'closed', at: '2026-12-01T08:00:00Z' })}\n`);
  const { status } = spawnSync(process.execPath, [path.join(import.meta.dirname, '../../agent/work.mjs'), 'run'], { env: { ...process.env, CALLBACK_ROOT: root } });
  assert.equal(status, 0);
  assert.ok(JSON.parse(readFileSync(path.join(root, 'data', 'read-for.json'), 'utf8')).lines.includes('- No night shifts'));
});

test('looking at old jobs again begins only when nothing else waits or runs', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'again', subject: 'all', input: { auto: true } }, root);
  for (const s of ['a', 'b', 'c']) addWork({ kind: 'prepare', subject: s, input: { auto: true } }, root);
  const ended = [];
  await runQueue(async ({ kind }) => { if (kind === 'again') return void ended.push(kind); await new Promise((go) => setTimeout(go, 20)); ended.push(kind); }, root, { idleMs: 1 });
  assert.deepEqual(ended, ['prepare', 'prepare', 'prepare', 'again']);
});

test('asking again changes what is queued, and says so when it is already running', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'letter', subject: 'a', input: { auto: true } }, root);
  addWork({ kind: 'letter', subject: 'a', input: { wish: 'shorter' } }, root);
  addWork({ kind: 'letter', subject: 'a', input: { auto: true } }, root);
  assert.deepEqual(listWork(root).map((i) => i.input), [{ wish: 'shorter' }]);
  await runQueue(async () => { assert.throws(() => addWork({ kind: 'letter', subject: 'a', input: { wish: 'longer' } }, root), WorkBusyError); }, root);
  assert.equal(listWork(root)[0].status, 'done');
});

test('a second email from one company waits beside the first, and both are read', async (t) => {
  const root = scratch(t);
  const paste = (text) => { addWork({ kind: 'reply', subject: '7', label: 'Kitebird: read what they wrote', input: { text } }, root); return new Promise((resolve) => setTimeout(resolve, 2)); };
  await paste('Are you free on Monday?');
  await runQueue(async () => { throw new ClaudeLimitError('resets 5pm'); }, root);
  await paste('Please send your papers too.');
  await paste('Are you free on Monday?');
  assert.deepEqual(listWork(root).map(({ status, input }) => [status, input.text]).sort(), [['queued', 'Are you free on Monday?'], ['queued', 'Please send your papers too.']], 'the same text is still one piece of work');
  addWork({ kind: 'reply', subject: '7', input: { auto: true } }, root);
  assert.equal(listWork(root).length, 2, 'what I choose myself takes nothing of theirs away');
  const read = [];
  await runQueue(async ({ input }) => { read.push(input.text); if (/papers/.test(input.text)) throw new Error('I could not read it.'); }, root, { idleMs: 5 });
  assert.deepEqual(read.sort(), ['Are you free on Monday?', 'Please send your papers too.']);
  const failed = listWork(root).find((item) => item.status === 'failed');
  assert.equal(addWork(failed, root).id, failed.id, 'tried again, it takes its own place');
});

test('what they ask for in the moment the same work starts is what gets done', async (t) => {
  const root = scratch(t);
  const item = addWork({ kind: 'letter', subject: 'a', input: { wish: 'shorter' } }, root);
  const [ready, did] = ['ready.txt', 'did.txt'].map((name) => path.join(root, name));
  const code = `import { writeFileSync } from 'node:fs'; import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    writeFileSync(${JSON.stringify(ready)}, '');
    await runQueue(async ({ input }) => writeFileSync(${JSON.stringify(did)}, input.wish), ${JSON.stringify(root)}, { idleMs: 5 }); // work.mjs`;
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const worker = asOneStep(path.join(root, 'data', 'work', 'queue'), () => {
    const started = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' });
    while (!existsSync(ready)) pause(20);
    pause(700); // the worker looks at the queue while the request is being written
    writeFileSync(path.join(root, 'data', 'work', `${item.id}.json`), JSON.stringify({ ...item, input: { wish: 'longer' } }));
    return started;
  });
  await new Promise((done) => worker.on('exit', done));
  assert.equal(readFileSync(did, 'utf8'), 'longer');
});

test('names in every alphabet stay apart, and work that waits under an older name is still found', async (t) => {
  const root = scratch(t);
  const old = { id: 'research---', kind: 'research', subject: 'Ромашка', label: 'Ромашка: research the company', input: null, status: 'waiting', step: null, addedAt: '2026-01-05T09:00:00.000Z' };
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'work', `${old.id}.json`), JSON.stringify(old));
  const names = ['Василёк', 'कमल', 'कमला', '蓮', 'C Labs', 'C++ Labs'];
  for (const subject of names) addWork({ kind: 'research', subject }, root);
  assert.equal(addWork({ kind: 'research', subject: 'Ромашка' }, root).id, old.id);
  const done = [];
  await runQueue(async ({ subject }) => { done.push(subject); }, root, { idleMs: 5 });
  assert.deepEqual(done.sort(), ['Ромашка', ...names].sort());
  addWork({ kind: 'research', subject: 'कमल' }, root);
  assert.deepEqual(listWork(root).map(({ subject, status }) => [subject, status]).sort(), ['Ромашка', ...names].map((subject) => [subject, subject === 'कमल' ? 'queued' : 'done']).sort());
});

test('what is done goes after a month, and what they said, what failed and the last of each kind stay', async (t) => {
  const root = scratch(t);
  const past = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  const had = (kind, subject, days, more = {}) => writeFileSync(path.join(root, 'data', 'work', `${kind}--${subject}.json`), JSON.stringify({ id: `${kind}--${subject}`, kind, subject, label: kind, input: { auto: true }, status: 'done', addedAt: past(days), endedAt: past(days), ...more }));
  had('people', '1', 31);
  had('people', '2', 32, { input: null });
  had('people', '3', 33, { status: 'failed', error: 'I had to stop.' });
  had('people', '4', 34, { status: 'failed', stopped: true });
  had('people', '5', 29);
  had('reply', '1', 90, { input: { text: 'We would like to talk to you.' } });
  had('reply', '2', 40, { input: { text: 'We chose somebody else.' } });
  had('message', '1', 60, { input: { purpose: 'thank_you', auto: true } });
  had('message', '2', 50, { input: { purpose: 'thank_you', auto: true } });
  had('lines', 'talk', 80, { input: null, result: { lines: ['A line that waits for a yes'] } });
  had('cv', 'a', 70, { status: 'waiting', error: OUT });
  had('backup', 'all', 0);
  await runQueue(async () => {}, root);
  assert.deepEqual(listWork(root).map(({ id }) => id).sort(), ['backup--all', 'cv--a', 'lines--talk', 'message--2', 'people--3', 'people--4', 'people--5', 'reply--1', 'reply--2']);
});

test('what was done and is asked for again stays on the day it was done, without their words, and goes after a month', async (t) => {
  const root = scratch(t);
  const run = async (input) => { addWork({ kind: 'cv', subject: 'a', label: 'CV for Acme', input }, root); await runQueue(async () => ({ pages: 1 }), root, { idleMs: 5 }); };
  await run({ wish: 'Shorter' });
  await run({ wish: 'More about Kafka' });
  await run({ wish: 'More about Kafka' });
  assert.equal(listWork(root).length, 1, 'the queue has it once');
  assert.deepEqual(pastWork(root).map(({ label, status, input }) => [label, status, input]), [['CV for Acme', 'done', null], ['CV for Acme', 'done', null]]);
  const month = path.join(root, 'data', 'work', 'past');
  const old = { ...pastWork(root)[0], endedAt: new Date(Date.now() - 31 * 86_400_000).toISOString() };
  writeFileSync(path.join(month, `${old.id}-${Date.parse(old.endedAt)}.json`), JSON.stringify(old));
  assert.equal(pastWork(root).length, 3);
  await runQueue(async () => {}, root);
  assert.equal(pastWork(root).length, 2);
});

test('a clock that is far ahead when the computer starts clears nothing that was done today', async (t) => {
  const root = scratch(t);
  for (const subject of ['a', 'b', 'c']) addWork({ kind: 'cv', subject, input: { auto: true } }, root);
  await runQueue(async () => {}, root, { idleMs: 5 });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 40 * 86_400_000 });
  await runQueue(async () => {}, root);
  assert.equal(listWork(root).length, 3);
});

test('two kinds of work on one job take turns, and work asked for late still starts', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  await new Promise((resolve) => setTimeout(resolve, 2)); // two added in one millisecond have no order
  addWork({ kind: 'letter', subject: 'a' }, root);
  let now = 0;
  const order = [];
  await runQueue(async (item) => {
    if (item.subject === 'a') assert.equal(++now, 1);
    order.push(`${item.kind} ${item.subject}`);
    if (item.kind === 'cv') addWork({ kind: 'research', subject: 'late' }, root);
    await new Promise((resolve) => setTimeout(resolve, item.kind === 'cv' ? 60 : 1));
    if (item.subject === 'a') now--;
  }, root, { idleMs: 5 });
  assert.deepEqual(order, ['cv a', 'research late', 'letter a']);
});

test('of several workers started in the same instant, one does the work', async (t) => {
  const root = scratch(t);
  for (const subject of ['a', 'b', 'c']) addWork({ kind: 'cv', subject }, root);
  writeFileSync(path.join(root, 'data', 'work', 'worker.pid'), '999999');
  const did = path.join(root, 'did.txt');
  const code = `import { appendFileSync } from 'node:fs'; import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    await new Promise((go) => setTimeout(go, ${Date.now() + 900} - Date.now()));
    await runQueue(async (item) => { appendFileSync(${JSON.stringify(did)}, item.subject + '\\n'); await new Promise((go) => setTimeout(go, 400)); }, ${JSON.stringify(root)}, { idleMs: 5 }); // work.mjs`;
  await Promise.all(Array.from({ length: 6 }, () => new Promise((done) => { spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' }).on('exit', done); })));
  assert.deepEqual(readFileSync(did, 'utf8').trim().split('\n').sort(), ['a', 'b', 'c']);
});

test('the number of a worker that ended can belong to another program', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  const other = spawn('sleep', ['20']);
  t.after(() => other.kill());
  writeFileSync(path.join(root, 'data', 'work', 'worker.pid'), String(other.pid));
  assert.equal(await runQueue(async () => {}, root), true);
});

test('only our own program counts as the worker, not one that has such a word in its path', async (t) => {
  const root = scratch(t);
  const run = (file) => {
    const at = path.join(root, file);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, 'setInterval(() => {}, 1000)');
    const child = spawn(process.execPath, [at]);
    t.after(() => child.kill());
    return new Promise((done) => { child.once('spawn', () => done(child.pid)); });
  };
  assert.equal(alive(await run('workspace/server.js')), false);
  assert.equal(alive(await run('good-morning/agent.js')), false);
  assert.equal(alive(await run('agent/work.mjs')), true);
  assert.equal(alive(await run('agent/morning.mjs')), true);
});

test('what is running stops with everything it started, and the rest begins again', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  addWork({ kind: 'find', subject: 'all' }, root);
  addWork({ kind: 'cv', subject: 'a' }, root);
  const said = path.join(root, 'child.txt');
  const code = `import { spawn, spawnSync } from 'node:child_process'; import { writeFileSync } from 'node:fs'; import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    await runQueue(async ({ kind }) => { if (kind === 'find') writeFileSync(${JSON.stringify(said)}, String(spawn('sleep', ['60']).pid)); await new Promise((go) => setTimeout(go, 60_000)); }, ${JSON.stringify(root)}); // work.mjs`;
  spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, stdio: 'ignore' });
  while (!existsSync(said) || listWork(root).some((item) => item.status !== 'running')) await new Promise((go) => setTimeout(go, 50));
  let started = 0;
  assert.equal(await stopWork('find--all', root, { start: () => { started += 1; } }), true);
  assert.throws(() => process.kill(Number(readFileSync(said, 'utf8')), 0), 'the script it started ended too');
  const [find, cv] = ['find', 'cv'].map((kind) => listWork(root).find((item) => item.kind === kind));
  assert.deepEqual([find.status, find.stopped, cv.status, started], ['failed', true, 'queued', 1]);
  assert.equal(await stopWork('find--all', root), false, 'nothing left to stop');
  const again = [];
  await runQueue(async ({ kind }) => { again.push(kind); }, root, { idleMs: 5 });
  assert.deepEqual(again, ['cv']);
});

test('an update ends the worker, and what it was on begins again after it', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  const code = `import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)}; await runQueue(() => new Promise((go) => setTimeout(go, 60_000)), ${JSON.stringify(root)}); // work.mjs`;
  spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, stdio: 'ignore' });
  while (listWork(root)[0].status !== 'running') await new Promise((go) => setTimeout(go, 50));
  await pauseWork(root);
  assert.equal(listWork(root)[0].status, 'queued');
  const again = [];
  await runQueue(async ({ kind }) => { again.push(kind); }, root, { idleMs: 5 });
  assert.deepEqual(again, ['cv']);
});

test('an update also ends a worker that waits for Claude, which could begin again in the middle of it', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  await runQueue(async () => { throw new ClaudeLimitError('resets 5pm'); }, root, { idleMs: 1 });
  const waits = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000); // agent/work.mjs'], { detached: true, stdio: 'ignore' });
  const ended = new Promise((done) => waits.once('exit', (_code, signal) => done(signal)));
  writeFileSync(path.join(root, 'data', 'work', 'waiting.pid'), String(waits.pid));
  await pauseWork(root);
  assert.equal(await ended, 'SIGTERM');
  assert.equal(listWork(root)[0].status, 'waiting', 'and the work goes on when the app is back');
});

test('an update also ends the morning run, and what it had not finished goes on in the queue', { skip: process.platform === 'win32' }, async (t) => {
  const update = async (root) => {
    const run = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000); // agent/morning.mjs'], { detached: true, stdio: 'ignore' });
    const ended = new Promise((done) => run.once('exit', (_code, signal) => done(signal)));
    writeFileSync(path.join(root, 'data', 'work', 'morning.pid'), String(run.pid));
    await pauseWork(root);
    assert.equal(await ended, 'SIGTERM');
    return listWork(root).map(({ kind, status, input }) => [kind, status, input]);
  };
  const root = scratch(t);
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify({ at: new Date(Date.now() - 86_400_000).toISOString() }));
  assert.deepEqual(await update(root), [['morning', 'queued', { auto: true }]]);
  assert.equal(removeWork('morning--all', root), true);
  // Only its alert was left.
  writeFileSync(path.join(root, 'data', 'morning.json'), JSON.stringify({ at: new Date(Date.now() + 60_000).toISOString() }));
  assert.deepEqual(await update(root), []);
});

test('the reason for a failure is a sentence, never a raw error', () => {
  assert.equal(reasonFor(new Error('There is no CV to read yet.')), 'There is no CV to read yet.');
  assert.match(reasonFor(Object.assign(new Error('Command failed: node engine/scan.mjs'), { code: 1, cmd: 'node engine/scan.mjs' })), /^It stopped before the end/);
  assert.match(reasonFor(new TypeError('x is undefined')), /^It stopped before the end/);
  assert.match(reasonFor(awayIn(MISSING)), /Claude Code is not on this computer\. The Settings page/);
  assert.match(reasonFor(new ClaudeLimitError('resets 5pm')), /used up until 5 pm/);
  assert.match(reasonFor(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })), /no room left on this computer/);
  assert.doesNotMatch(reasonFor(Object.assign(new Error('no such file'), { code: 'ENOENT', syscall: 'open', path: '/home/tara/claude/modes/_brief.md' })), /Claude Code/, 'another missing file says nothing about Claude');
});

test('signing puts away all that looks for jobs, also what is running, and taking it back goes on with the same work', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  const looking = ['morning', 'wider', 'prepare', 'cv'];
  for (const kind of [...looking, 'message', 'settle']) addWork({ kind, subject: kind, label: `Lumen Labs: ${kind}`, input: kind === 'settle' ? null : { auto: true } }, root); // four of mine and one of theirs run at a time
  const code = `import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    await runQueue(async (item, step) => { step('Reading', { pages: 7 }); await new Promise((go) => setTimeout(go, 60_000)); }, ${JSON.stringify(root)}); // work.mjs`;
  spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, stdio: 'ignore' });
  const worker = path.join(root, 'data', 'work', 'worker.pid');
  while (listWork(root).filter((item) => item.step === 'Reading').length < 5) await new Promise((go) => setTimeout(go, 50));
  const pid = Number(readFileSync(worker, 'utf8'));
  const run = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000); // agent/morning.mjs'], { detached: true, stdio: 'ignore' });
  writeFileSync(path.join(root, 'data', 'work', 'morning.pid'), String(run.pid));
  const ended = new Promise((resolve) => run.on('exit', resolve));
  let started = 0;
  const start = () => { started += 1; };
  assert.equal(await restWork(root, { start }), true);
  assert.throws(() => process.kill(pid, 0), 'the worker that was on it has ended');
  await ended; // and so has the morning run that the Mac started
  assert.deepEqual([listWork(root).map((item) => item.kind).sort(), started], [['message', 'settle'], 1], 'what others wait for goes on');
  assert.equal(await restWork(root, { start }), true, 'nothing left to put away');
  addWork({ kind: 'cv', subject: 'cv', input: { wish: 'Shorter' } }, root);
  wakeWork(root, { start });
  const back = Object.fromEntries(listWork(root).map((item) => [item.kind, item]));
  assert.deepEqual(looking.map((kind) => back[kind].status), ['queued', 'queued', 'queued', 'queued']);
  assert.deepEqual([back.morning.label, back.morning.input, back.morning.kept], ['Lumen Labs: morning', { auto: true }, { pages: 7 }], 'from where it was');
  assert.deepEqual(back.cv.input, { wish: 'Shorter' }, 'what they asked for meanwhile stays');
  wakeWork(root, { start: () => {} });
  assert.equal(listWork(root).length, 6, 'it comes back once');
});

test('a search that stopped halfway rests too once they signed, and what others wait for stays in sight', async (t) => {
  const root = scratch(t);
  for (const kind of ['prepare', 'reply']) addWork({ kind, subject: '7', input: { auto: true } }, root);
  await runQueue(async () => { throw new Error('It stopped.'); }, root, { idleMs: 5 });
  assert.equal(await restWork(root, { start: () => {} }), true);
  assert.deepEqual(listWork(root).map(({ kind, status }) => [kind, status]), [['reply', 'failed']]);
  wakeWork(root, { start: () => {} });
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'prepare').map(({ status, error }) => [status, Boolean(error)]), [['failed', true]], 'it is there again when they look for jobs again');
});

test('what they asked for in their own words comes back beside what they asked for since, however often it was put away', async (t) => {
  const root = scratch(t);
  const ask = (wish) => { addWork({ kind: 'cv', subject: 'a', input: { wish } }, root); return new Promise((resolve) => setTimeout(resolve, 2)); };
  for (const wish of ['Shorter', 'More about Kafka']) {
    await ask(wish);
    assert.equal(await restWork(root, { start: () => {} }), true);
  }
  await ask('One page');
  wakeWork(root, { start: () => {} });
  assert.deepEqual(listWork(root).map(({ status, input }) => [status, input.wish]).sort(), [['queued', 'More about Kafka'], ['queued', 'One page'], ['queued', 'Shorter']]);
});

test('what failed with their words in it stays when they ask for something else, and what I chose myself makes room', async (t) => {
  const root = scratch(t);
  const fails = async (input) => { addWork({ kind: 'reply', subject: '7', input }, root); await runQueue(async () => { throw new Error('I could not read it.'); }, root, { idleMs: 5 }); };
  await fails({ text: 'Are you free on Monday?' });
  await fails({ text: 'Please send your papers too.' });
  assert.deepEqual(listWork(root).map(({ input }) => input.text).sort(), ['Are you free on Monday?', 'Please send your papers too.']);
  addWork({ kind: 'cv', subject: 'a', input: { wish: 'Shorter', auto: true } }, root);
  await runQueue(async () => { throw new Error('It is not one page.'); }, root, { idleMs: 5 });
  addWork({ kind: 'cv', subject: 'a' }, root);
  assert.equal(listWork(root).filter(({ kind }) => kind === 'cv').length, 1);
  addWork({ kind: 'letter', subject: 'a', input: { wish: 'Shorter' } }, root);
  await runQueue(async () => { throw new Error('It is too long.'); }, root, { idleMs: 5 });
  addWork({ kind: 'letter', subject: 'a' }, root);
  await restWork(root, { start: () => {} });
  wakeWork(root, { start: () => {} });
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === 'letter').map(({ status }) => status).sort(), ['failed', 'queued'], 'and it takes no place of what I put away');
});

test('what they opened is news no longer, until it is done again', async (t) => {
  const root = scratch(t);
  const { id } = addWork({ kind: 'skills', subject: 'all' }, root);
  assert.equal(seeWork(id, root), false, 'there is nothing to open yet');
  await runQueue(async () => {}, root);
  assert.equal(seeWork(id, root), true);
  assert.equal(listWork(root)[0].seen, true);
  addWork({ kind: 'skills', subject: 'all' }, root);
  assert.equal(listWork(root)[0].seen, undefined);
  addWork({ kind: 'cv', subject: '0123456789ab' }, root);
  await runQueue(async () => {}, root);
  seePages('0123456789ab', root);
  assert.equal(listWork(root).find(({ kind }) => kind === 'cv').seen, true, 'a new CV is no news once the application is out');
});
