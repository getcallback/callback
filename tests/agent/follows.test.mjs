/** What follows what: whoever made a change, what it makes due begins, once for its reason. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-follows-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
await makeDemo(root, { pdfs: false });
const { localToday } = await import('../../engine/lib/local-today.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { dueMessages, look } = await import('../../agent/follows.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { reasonsFor } = await import('../../agent/outcome.mjs');
const { roomToPrepare } = await import('../../agent/prepare-best.mjs');
const { setStatus } = await import('../../agent/status.mjs');
const { plus } = await import('../../agent/timeline.mjs');
const { listWork } = await import('../../agent/work.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const start = () => {};
const again = () => look(root, { start });
const file = (id) => path.join(root, 'data', 'work', `${id}.json`);
/** The worker is through with everything, one way or another. */
const through = (status = 'done') => { for (const item of listWork(root)) if (item.status !== status) writeFileSync(file(item.id), JSON.stringify({ ...item, status, endedAt: new Date().toISOString() })); };
const begun = (kind) => listWork(root).filter((item) => item.kind === kind && item.status === 'queued').map(({ subject }) => subject);

test('nothing is begun twice for one reason, also when it failed or they took it away', async () => {
  await again();
  assert.ok(listWork(root).filter(({ status }) => status === 'queued').every(({ input }) => input.auto), 'what I begin by myself is said to be mine');
  through('failed');
  assert.deepEqual(await again(), []);
  for (const { id } of listWork(root)) rmSync(file(id));
  assert.deepEqual([await again(), listWork(root).length], [[], 0]);
});

test('a first call needs a figure, whoever said that they wrote, and an application from before is left alone', async () => {
  const [one, old] = loadApplications(root).filter(({ status, n }) => n && /^applied$/i.test(status) && !loadKit(n, root)?.pay_range && !loadKit(n, root)?.interview_on);
  for (const { n } of [one, old]) await setStatus(root, '--report', n, 'Responded');
  const log = path.join(root, 'data', 'status-log.tsv');
  writeFileSync(log, readFileSync(log, 'utf8').replaceAll(new RegExp(`^(${old.row}\t)${localToday()}`, 'gm'), `$1${plus(localToday(), -3)}`));
  await again();
  assert.deepEqual(begun('pay'), [one.n]);
  through();
});

test('how it ended is filed once they say why, and again when they change the reason', async () => {
  const { n } = loadApplications(root).find(({ status }) => /^responded$/i.test(status));
  await setStatus(root, '--report', n, 'Rejected');
  await again();
  assert.deepEqual(begun('outcome'), [], 'nobody said why yet');
  for (const reason of reasonsFor('Rejected').slice(0, 2)) {
    saveKit(n, { outcome: { reason, stage: null, said: null, at: new Date().toISOString() } }, root);
    await again();
    assert.deepEqual(begun('outcome'), [n], reason);
    through();
  }
});

test('a reason that comes while the same work runs is not lost', async () => {
  const rule = (why) => [{ name: 'weigh', owed: () => [{ why, work: { kind: 'weigh', subject: 'offers' } }] }];
  assert.deepEqual(await look(root, { start, rules: rule('two offers') }), ['weigh all']);
  const [item] = listWork(root).filter(({ kind }) => kind === 'weigh');
  writeFileSync(file(item.id), JSON.stringify({ ...item, status: 'running' }));
  assert.deepEqual(await look(root, { start, rules: rule('three offers') }), [], 'it began with two');
  through();
  assert.deepEqual(await look(root, { start, rules: rule('three offers') }), ['weigh all']);
});

test('one rule that fails leaves the others alone, one that could not be done is tried again, and only the app may end what runs', async (t) => {
  const said = t.mock.method(console, 'error', () => {});
  let tries = 0;
  const rules = [
    { name: 'broken', owed: () => { throw new Error('a file that cannot be read'); } },
    { name: 'rest', app: true, owed: () => [{ why: 'signed', run: () => { tries += 1; return tries > 1; } }] },
  ];
  await look(root, { start, rules });
  assert.equal(tries, 0);
  for (let n = 0; n < 3; n += 1) await look(root, { start, rules, app: true });
  assert.equal(tries, 2);
  assert.equal(said.mock.callCount(), 1, 'the same trouble is written down once, not every half a minute');
});

test('jobs are looked at again when they have told me nothing more for ten minutes, and not once they have signed', async () => {
  const asks = [];
  const rules = [{ name: 'again', searching: true, owed: ({ calm }) => { asks.push(calm()); return []; } }];
  const profile = path.join(root, 'config', 'profile.yml');
  for (const minutes of [2, 20]) {
    const at = new Date(Date.now() - minutes * 60_000);
    for (const name of [profile, ...['modes/_profile.md', 'cv.md', 'interview-prep/story-bank.md'].map((one) => path.join(root, one))].filter((name) => existsSync(name))) utimesSync(name, at, at);
    await look(root, { start, rules });
  }
  assert.deepEqual(asks, [false, true]);
  const { n } = loadApplications(root).find(({ status }) => /^(interview|offer)$/i.test(status));
  await setStatus(root, '--report', n, 'Hired');
  await look(root, { start, rules });
  assert.equal(asks.length, 2);
  await setStatus(root, '--report', n, '--undo');
});

test('one that they sent makes room for the next best job, only when their mornings are on and only while there is room', { skip: process.platform !== 'darwin' }, async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'callback-follows-home-'));
  const { HOME, XDG_CONFIG_HOME } = process.env;
  t.after(() => { process.env.HOME = HOME; if (XDG_CONFIG_HOME) process.env.XDG_CONFIG_HOME = XDG_CONFIG_HOME; rmSync(home, { recursive: true, force: true }); });
  delete process.env.XDG_CONFIG_HOME;
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  for (const { id, kind } of listWork(root)) if (kind === 'prepare') rmSync(file(id));
  const chosen = () => listWork(root).filter(({ kind, input }) => kind === 'prepare' && input?.auto);
  const { n } = loadApplications(root).find(({ status }) => /^evaluated$/i.test(status));
  await setStatus(root, '--report', n, 'Applied');
  await again();
  assert.equal(chosen().length, 0, 'nobody asked me to work in the morning');
  const { install } = await import('../../agent/morning.mjs');
  writeFileSync(path.join(home, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const PATH = process.env.PATH;
  process.env.PATH = home; // only the stand-in can be found, never the one of this computer
  await install(root).finally(() => { process.env.PATH = PATH; });
  await again();
  assert.equal(chosen().length, 1);
  await again();
  assert.equal(chosen().length, 1, 'one for one');
  const room = (ready) => roomToPrepare(Array(ready).fill({ stage: 'ready' }), root);
  assert.deepEqual([room(0), room(4), room(5)], [2, 1, 0], 'three a day, and six at most that wait to be sent. What I am still on counts for both');
  const [mine] = chosen();
  writeFileSync(file(mine.id), JSON.stringify({ ...mine, status: 'done', result: { stopped: true } }));
  assert.equal(room(0), 3, 'one that its study said no to gives its place to the next');
});

test('messages are written the day before, and not when one is there', () => {
  const due = (n, on, over) => ({ n, company: `Co ${n}`, drafted: false, message: { purpose: 'follow_up', on }, ...over });
  assert.deepEqual(dueMessages([due('1', '2026-01-02'), due('2', '2026-01-03'), due('3', '2026-01-01', { drafted: true }), due('4', '2026-01-01', { message: { purpose: 'reply', on: '2026-01-01' } }), due('5', '2026-01-01', { message: { stop: 'Enough.' } }), due('8', '2026-01-01', { owes: true }), { n: '6', message: null }, { n: '7', company: 'Sol', message: null, meets: true, drafted: false }], '2026-01-02').map(({ n }) => n), ['1', '7']);
});

test('before the first meeting there is nothing to follow, and nothing goes wrong', async (t) => {
  const said = t.mock.method(console, 'error', () => {}).mock;
  const empty = mkdtempSync(path.join(os.tmpdir(), 'callback-follows-new-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.deepEqual([await look(empty, { start, app: true }), said.callCount()], [[], 0]);
});
