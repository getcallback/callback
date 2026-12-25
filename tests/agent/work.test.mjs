import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ClaudeLimitError } from '../../agent/claude.mjs';
import { addWork, listWork, NO_LINE, reasonFor, removeWork, restWork, runQueue, seePages, seeWork, stopWork, waitFor, wakeWork, WorkBusyError } from '../../agent/work.mjs';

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

test('work that loses the connection goes on when it is back, and says what it waits for', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'cv', subject: 'a' }, root);
  const gone = () => { throw Object.assign(new Error('I could not reach Claude.'), { offline: true }); };
  let [tries, said] = [0, null];
  await runQueue(async () => { tries += 1; if (tries === 3) { said = listWork(root)[0]; return { fine: true }; } return gone(); }, root, { idleMs: 5, lineMs: 5 });
  assert.deepEqual([said.status, said.step], ['running', NO_LINE]);
  assert.equal(listWork(root)[0].status, 'done');

  const pages = [];
  addWork({ kind: 'find', subject: 'all' }, root);
  await runQueue(async ({ kept }, step) => { pages.push(kept?.pages ?? 0); step('Reading', { pages: 40 }); return pages.length > 1 ? {} : gone(); }, root, { idleMs: 5, lineMs: 5 });
  assert.deepEqual(pages, [0, 40], 'what was read is not read again');

  addWork({ kind: 'cv', subject: 'a' }, root);
  await runQueue(gone, root, { idleMs: 5, lineMs: 1 });
  assert.deepEqual([listWork(root)[0].status, listWork(root)[0].error], ['failed', 'I could not reach Claude.'], 'not for ever');
});

test('work waits until the time the account is back, and an hour when Claude names none', () => {
  const now = new Date('2026-12-24T17:34:00');
  const until = (resets) => new Date(now.getTime() + waitFor(resets, now)).toLocaleString('sv');
  assert.deepEqual(['5:36pm', '11pm', '12:30am', 'Dec 28 at 3:30am', 'Dec 28, 3am', 'January 2 at 9am'].map(until),
    ['2026-12-24 17:36:05', '2026-12-24 23:00:05', '2026-12-25 00:30:05', '2026-12-28 03:30:05', '2026-12-28 03:00:05', '2027-01-02 09:00:05']);
  assert.equal(waitFor('5:30pm', now), 300_000, 'it is only just past, so it should be back');
  for (const resets of ['later', null, 'Mar 28 at 3am']) assert.equal(waitFor(resets, now), 3_600_000, resets);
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

test('asking again changes what is queued, and says so when it is already running', async (t) => {
  const root = scratch(t);
  addWork({ kind: 'letter', subject: 'a', input: { auto: true } }, root);
  addWork({ kind: 'letter', subject: 'a', input: { wish: 'shorter' } }, root);
  addWork({ kind: 'letter', subject: 'a', input: { auto: true } }, root);
  assert.deepEqual(listWork(root).map((i) => i.input), [{ wish: 'shorter' }]);
  await runQueue(async () => { assert.throws(() => addWork({ kind: 'letter', subject: 'a', input: { wish: 'longer' } }, root), WorkBusyError); }, root);
  assert.equal(listWork(root)[0].status, 'done');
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

test('what is running stops with everything it started, and the rest begins again', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  addWork({ kind: 'find', subject: 'all' }, root);
  addWork({ kind: 'cv', subject: 'a' }, root);
  const said = path.join(root, 'child.txt');
  const code = `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs'; import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    await runQueue(async ({ kind }) => { if (kind === 'find') writeFileSync(${JSON.stringify(said)}, String(spawn('sleep', ['60']).pid)); await new Promise((go) => setTimeout(go, 60_000)); }, ${JSON.stringify(root)}); // work.mjs`;
  spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, stdio: 'ignore' });
  while (!existsSync(said) || listWork(root).some((item) => item.status !== 'running')) await new Promise((go) => setTimeout(go, 50));
  let started = 0;
  assert.equal(await stopWork('find--all', root, { start: () => { started += 1; } }), true);
  assert.throws(() => process.kill(Number(readFileSync(said, 'utf8')), 0), 'the script it started ended too');
  const [find, cv] = ['find', 'cv'].map((kind) => listWork(root).find((item) => item.kind === kind));
  assert.deepEqual([find.status, find.stopped, cv.status, started], ['failed', true, 'running', 1]);
  assert.equal(await stopWork('find--all', root), false, 'nothing left to stop');
  const again = [];
  await runQueue(async ({ kind }) => { again.push(kind); }, root, { idleMs: 5 });
  assert.deepEqual(again, ['cv']);
});

test('the reason for a failure is a sentence, never a raw error', () => {
  assert.equal(reasonFor(new Error('There is no CV to read yet.')), 'There is no CV to read yet.');
  assert.match(reasonFor(Object.assign(new Error('Command failed: node engine/scan.mjs'), { code: 1, cmd: 'node engine/scan.mjs' })), /^It stopped before the end/);
  assert.match(reasonFor(new TypeError('x is undefined')), /^It stopped before the end/);
  assert.match(reasonFor(Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT', syscall: 'spawn claude', path: 'claude' })), /Claude Code is not on this computer/);
  assert.doesNotMatch(reasonFor(Object.assign(new Error('no such file'), { code: 'ENOENT', syscall: 'open', path: '/home/tara/claude/modes/_brief.md' })), /Claude Code/, 'another missing file says nothing about Claude');
});

test('signing puts away all that looks for jobs, also what is running, and taking it back goes on with the same work', { skip: process.platform === 'win32' }, async (t) => {
  const root = scratch(t);
  const looking = ['morning', 'wider', 'prepare', 'cv'];
  for (const kind of [...looking, 'message', 'settle']) addWork({ kind, subject: kind, label: `Lumen Labs: ${kind}`, input: { auto: true } }, root);
  const code = `import { runQueue } from ${JSON.stringify(new URL('../../agent/work.mjs', import.meta.url).href)};
    await runQueue(async (item, step) => { step('Reading', { pages: 7 }); await new Promise((go) => setTimeout(go, 60_000)); }, ${JSON.stringify(root)}); // work.mjs`;
  spawn(process.execPath, ['--input-type=module', '-e', code], { detached: true, stdio: 'ignore' });
  const worker = path.join(root, 'data', 'work', 'worker.pid');
  while (listWork(root).filter((item) => item.step === 'Reading').length < 5) await new Promise((go) => setTimeout(go, 50));
  const pid = Number(readFileSync(worker, 'utf8'));
  const run = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000); // morning.mjs'], { detached: true, stdio: 'ignore' });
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
