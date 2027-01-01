/** A look for jobs with a stand-in `claude` that cannot answer: nobody is signed in, or every call fails. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { whoIn } from '../../agent/account.mjs';
import { askClaude, BUSY, inParallel, MISSING, OLD, OUT, SIGNED_OUT } from '../../agent/claude.mjs';
import { jobId, loadReads, saveRead } from '../../agent/job-reads.mjs';
import { morning } from '../../agent/morning.mjs';
import { NO_LINE } from '../../agent/online.mjs';
import { jobReader, KEEPS_FAILING, worthAnotherTry } from '../../agent/read-jobs.mjs';
import { addWork, claudeBack, limitIn, listWork, runQueue } from '../../agent/work.mjs';

const READ_JOBS = fileURLToPath(new URL('../../agent/read-jobs.mjs', import.meta.url));
/** What Claude Code 2 prints for `claude -p --output-format json` when nobody is signed in. */
const NOT_IN = '{"type":"result","subtype":"success","is_error":true,"api_error_status":null,"num_turns":1,"result":"Not logged in · Please run /login","terminal_reason":"api_error"}';

/** A folder with this many jobs to read, and a `claude` in it that says this, writes down that it was asked, and fails. `signedIn`: what its own sign-in check says. */
function folder(t, jobs, says, signedIn = false) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-away-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['data', 'modes', 'bin']) mkdirSync(path.join(root, dir));
  for (const file of ['modes/_brief.md', 'modes/_profile.md', 'cv.md']) writeFileSync(path.join(root, file), '');
  writeFileSync(path.join(root, 'data', 'pipeline.md'), `## Pending\n\n${Array.from({ length: jobs }, (_, i) => `- [ ] https://jobs.example.com/${i} | Kitebird Labs | AI Engineer ${i}`).join('\n')}\n`);
  writeFileSync(path.join(root, 'said'), says);
  writeFileSync(path.join(root, 'bin', 'claude'), `#!/bin/sh\n[ "$1" = auth ] && { echo '{"loggedIn": ${signedIn}}'; exit; }\necho x >> '${root}/asked'\ncat > '${root}/prompt'\ncat '${root}/said'\nexit 1\n`, { mode: 0o755 });
  return { root, asked: () => readFileSync(path.join(root, 'asked'), 'utf8').trim().split('\n').length };
}
const windows = { skip: process.platform === 'win32' };

/** Is the look for jobs that only they can open waiting in the queue? */
const linksWait = (root) => listWork(root).some(({ kind, status }) => kind === 'links' && status === 'queued');

test('with nobody signed in, a look stops at the first answer, keeps what it has, and waits for them', windows, async (t) => {
  const { root, asked } = folder(t, 400, NOT_IN);
  const list = readFileSync(path.join(root, 'data', 'pipeline.md'), 'utf8');
  const env = { ...process.env, PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, CALLBACK_ROOT: root, HTTPS_PROXY: 'http://127.0.0.1:9' }; // a proxy, so nothing asks whether there is a connection
  const readAll = () => promisify(execFile)(process.execPath, [READ_JOBS], { env }).catch((err) => { throw limitIn(err); });
  const look = async (_root, part, { asked: find }) => { await part('Finding and reading jobs', find); assert.fail('it went on without Claude'); };
  addWork({ kind: 'morning', subject: 'all' }, root);
  await runQueue((_item, step) => morning(root, { look, step, asked: readAll }), root);
  const [item] = listWork(root);
  assert.deepEqual([item.status, item.error], ['waiting', OUT]);
  assert.ok(asked() <= 4, 'once for each of the four that ask at the same time, and never again');
  assert.equal(readFileSync(path.join(root, 'data', 'pipeline.md'), 'utf8'), list);
  assert.equal(existsSync(path.join(root, 'data', 'morning.json')), false, 'a look that did not happen is not written down as one');
});

test('what they asked for does not wait behind a pay look-up on the same job, and other work on one job still takes turns', async (t) => {
  const { root } = folder(t, 1, '{}');
  const [together, now] = [[], new Set()];
  for (const kind of ['pay', 'message', 'reply']) addWork({ kind, subject: '3', label: kind, input: {} }, root);
  await runQueue(async ({ kind }) => { now.add(kind); together.push([...now].sort().join('+')); await new Promise((done) => setTimeout(done, 60)); now.delete(kind); }, root, { idleMs: 1 });
  assert.ok(together.some((names) => /pay/.test(names) && names.includes('+')), together.join(', '));
  assert.ok(!together.some((names) => names.includes('message') && names.includes('reply')), together.join(', '));
});

test('work goes on soon after they sign in, a refused sign-in is tried again after minutes, and a used-up plan when it is back', async () => {
  const start = Date.parse('2026-12-24T17:34:00');
  /** How many seconds it waited, and whether it goes on. `takenOver`: another worker waits instead from then on. */
  const waited = async (inFrom, item = { error: OUT }, takenOver = Infinity) => {
    let [looks, at] = [0, start];
    const there = async () => { looks += 1; return looks >= inFrom; };
    const goesOn = await claudeBack([item].flat().map((one) => ({ endedAt: new Date(start).toISOString(), ...one })), { isIn: there, reach: there, old: async () => !await there(), refused: () => inFrom === 1, wait: async (ms) => { at += ms; }, now: () => at, mine: () => at - start < takenOver });
    return [(at - start) / 1000, goesOn];
  };
  assert.deepEqual([await waited(3), await waited(1), await waited(3, { error: MISSING })], [[60, true], [300, true], [60, true]]);
  assert.deepEqual(await waited(400, { error: OLD }), [69600, true], 'an old Claude Code is left alone until there is a newer one, however long that takes, and after an hour I look every five minutes');
  assert.deepEqual([await waited(3, { error: NO_LINE }), await waited(1, { error: NO_LINE, held: 4 })], [[60, true], [180, true]], 'a connection that comes and goes is given longer each time');
  assert.deepEqual([await waited(1, { error: BUSY }), await waited(1, { error: BUSY, held: 3 }), await waited(1, { error: BUSY, held: 9 })], [[300, true], [1200, true], [3600, true]]);
  const used = { error: 'Your Claude plan is used up until 5:36pm.' };
  assert.deepEqual([await waited(9, { ...used, resets: '5:36pm' }), await waited(9, used)], [[140, true], [3600, true]]);
  const opus = { error: 'Your Claude plan is used up for Opus until Dec 28 at 3:30am.', resets: 'Dec 28 at 3:30am' };
  assert.deepEqual(await waited(9, [opus, { ...used, resets: '5:36pm' }, opus]), [140, true], 'what waits for Opus for days does not hold up the rest');
  assert.deepEqual(await waited(9, { ...used, endedAt: new Date(start + 86_400_000).toISOString() }), [20, true], 'a clock that was a day ahead and is put right does not add a day');
  assert.deepEqual([await waited(9, used, 60_000), await waited(9, undefined, 60_000)], [[60, false], [60, false]], 'it leaves the waiting to the newer worker');
});

test('a look that a used-up plan stopped goes on with the reading, and does not get the careers pages again', windows, async (t) => {
  const { root, asked } = folder(t, 3, '{"is_error":true,"result":"You have hit your session limit · resets 11pm (Asia/Kolkata)"}');
  const env = { CALLBACK_ROOT: root, PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HTTPS_PROXY: 'http://127.0.0.1:9' };
  const code = `import { doWork } from ${JSON.stringify(new URL('../../agent/tasks.mjs', import.meta.url).href)};
    const steps = [];
    const pages = { at: new Date().toISOString(), warnings: ['Acme did not answer.'] };
    const err = await doWork({ kind: 'find', subject: 'all', input: null, kept: { pages } }, (text, kept) => steps.push([text, kept?.pages.warnings])).catch((err) => err);
    console.log(JSON.stringify({ name: err.name, resets: err.resets, steps }));`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, ...env } });
  const said = JSON.parse(stdout);
  assert.deepEqual([said.name, said.resets, asked()], ['ClaudeLimitError', '11 pm', 1]);
  assert.deepEqual(said.steps[0], ['Reading the new jobs', ['Acme did not answer.']]);
  assert.ok(!said.steps.some(([text]) => /careers pages/.test(text)));
  assert.equal(linksWait(root), false, 'the jobs that I may not read wait until the others are read');
});

test('one search reads 40 posts in all, however often a used-up plan stops it', windows, async (t) => {
  const { root, asked } = folder(t, 60, '{"is_error":true,"result":"You have hit your session limit · resets 11pm (Asia/Kolkata)"}');
  const pages = { at: new Date().toISOString(), warnings: [] };
  const read = (from, to, more = {}) => { for (let i = from; i < to; i += 1) saveRead({ id: jobId(`https://jobs.example.com/${i}`), at: new Date().toISOString(), state: 'unread', tries: 3, ...more }, root); };
  const goOn = () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', `import { doWork } from ${JSON.stringify(new URL('../../agent/tasks.mjs', import.meta.url).href)};
    await doWork({ kind: 'find', subject: 'all', input: null, kept: ${JSON.stringify({ pages })} }, () => {}).catch(() => {});`], { env: { ...process.env, CALLBACK_ROOT: root, PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HTTPS_PROXY: 'http://127.0.0.1:9' } });
  read(0, 5, { at: '2026-12-01T10:00:00Z' }); // by an earlier search
  read(5, 42);
  read(42, 43, { state: 'dropped', to: 'abc' }); // read on the employer's own page
  await goOn();
  assert.match(readFileSync(path.join(root, 'prompt'), 'utf8'), /Return up to 5 numbers/, 'three are left to read, and two stand in for those that cannot be');
  read(43, 46);
  await goOn();
  assert.equal(asked(), 1, 'all 40 are read, so there is nothing to choose');
  assert.equal(linksWait(root), true, 'and the look for the jobs that only they can open is a piece of work of its own, so nobody waits for it');
});

test('a sign-in that Claude refuses is known as refused until a call goes through, or another account is used', windows, async (t) => {
  const refusal = '{"is_error":true,"result":"OAuth token has been revoked · Please run /login"}';
  /** One real call, then what the app would say about the sign-in. */
  const after = async (root) => {
    const code = `import { askClaude } from ${JSON.stringify(new URL('../../agent/claude.mjs', import.meta.url).href)};
      import { wasRefused } from ${JSON.stringify(new URL('../../agent/account.mjs', import.meta.url).href)};
      const said = await askClaude({ task: 'read_job', system: 's', prompt: 'p', schema: {}, retries: 0 }).then(() => 'answered', (err) => err.message);
      const here = wasRefused();
      process.env.CLAUDE_CONFIG_DIR = '/another/account';
      console.log(JSON.stringify([said, here, wasRefused()]));`;
    const { CLAUDE_CONFIG_DIR: _, ...env } = process.env;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, CALLBACK_ROOT: root, PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, HTTPS_PROXY: 'http://127.0.0.1:9' } });
    return JSON.parse(stdout);
  };
  const { root } = folder(t, 0, refusal, true);
  assert.deepEqual(await after(root), [SIGNED_OUT, true, false]);
  writeFileSync(path.join(root, 'said'), '{"is_error":false,"structured_output":{},"usage":{}}');
  assert.deepEqual(await after(root), ['answered', false, false]);
  assert.deepEqual(await after(folder(t, 0, NOT_IN).root), [SIGNED_OUT, false, false], 'when nobody is signed in, Claude Code says so itself');

  // The words of Claude Code 2.1 for a free plan, and for one that has ended.
  for (const said of ["Claude Code isn't included in your plan · Upgrade to Pro to keep going: https://claude.ai/upgrade", "Claude Code can't use your Claude subscription, usually because your plan has ended"]) {
    const { root: free } = folder(t, 0, JSON.stringify({ is_error: true, result: said }), true);
    assert.deepEqual(await after(free), [SIGNED_OUT, true, false]);
    assert.equal(JSON.parse(readFileSync(path.join(free, 'data', 'claude-refused.json'), 'utf8')).no_plan, true);
  }

  // They sign in again from Terminal. That sign-in ends at another time, so nobody has to wait for a call to see it.
  const { root: again } = folder(t, 0, refusal, true);
  const status = (text) => writeFileSync(path.join(again, 'bin', 'claude'), readFileSync(path.join(again, 'bin', 'claude'), 'utf8').replace(/\{"loggedIn".*?\}/, text), { mode: 0o755 });
  const seen = async () => {
    const code = `import { signedInAgain } from ${JSON.stringify(new URL('../../agent/account.mjs', import.meta.url).href)}; console.log(await signedInAgain());`;
    const { CLAUDE_CONFIG_DIR: _, ...env } = process.env;
    return (await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...env, CALLBACK_ROOT: again, PATH: `${path.join(again, 'bin')}:/usr/bin:/bin` } })).stdout.trim();
  };
  status('{"loggedIn": true, "loginExpiresAt": "2026-12-30T09:00:00.000Z"}');
  assert.deepEqual(await after(again), [SIGNED_OUT, true, false]);
  assert.equal(await seen(), 'false');
  status('{"loggedIn": true, "loginExpiresAt": "2027-01-24T09:00:00.000Z"}');
  assert.equal(await seen(), 'true');
});

test('an account of a team, or with an address of a company, looks like one of their work', () => {
  const work = (email, subscriptionType = 'pro') => whoIn({ loggedIn: true, email, subscriptionType }).work;
  assert.deepEqual([work('ira@gmail.com', 'team'), work('ira@gmail.com', 'enterprise'), work('ira@quillstack.example')], [true, true, true]);
  assert.deepEqual([work('ira@gmail.com'), work('ira@icloud.com', null), work('ira@students.kitebird.ac.in'), work('ira@kitebird.edu'), work(undefined)], [false, false, false, false, false]);
  assert.equal(whoIn({ loggedIn: false, email: 'ira@gmail.com' }), null);
});

test('when every call fails, a look stops after a few in a row, says so, and blames none of the posts', windows, async (t) => {
  const { root, asked } = folder(t, 0, 'Segmentation fault');
  const ask = (request) => askClaude({ ...request, log: false, sleep: async () => {}, spawnFn: (_claude, args, options) => spawn(path.join(root, 'bin', 'claude'), args, options) });
  const readJob = jobReader(root, { ask, open: async () => ({ text: 'Kitebird Labs wants an AI engineer.' }), find: async () => ({ why: 'I could not find it' }), askSite: async () => ({ linked: false }), reach: async () => true });
  const jobs = Array.from({ length: 60 }, (_, i) => ({ id: jobId(`https://jobs.example.com/${i}`), url: `https://jobs.example.com/${i}`, company: 'Kitebird Labs', title: 'AI Engineer', place: '' }));
  await assert.rejects(inParallel(jobs, 6, readJob), { message: KEEPS_FAILING });
  assert.ok(asked() <= 3 * 11, `three tries each for the few it began, not ${asked()}`);
  assert.ok([...loadReads(root).values()].every((read) => worthAnotherTry(read) && read.tries === 0), 'each is read again next time');
});
