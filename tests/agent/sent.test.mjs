// A message that went out: the one way it is written down (agent/sent.mjs).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { withFollowupsLock } from '../../engine/followup-seed.mjs';
import { ROOT } from '../helpers.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'callback-sent-'));
process.env.CALLBACK_ROOT = root;
const { noteSent, takeBack } = await import('../../agent/sent.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const log = path.join(root, 'data', 'follow-ups.md');
const rows = (file = log) => readFileSync(file, 'utf8').split('\n').filter((line) => /^\| \d/.test(line));
const KITE = { row: 7, n: '7', company: 'Kite', title: 'AI Engineer', channel: 'Email', name: 'Your reply', on: '2026-12-30' };

test('messages that go out at the same moment all stand in the log, each with its own number, and nothing in a name breaks the table', async () => {
  const nums = await Promise.all([noteSent(KITE, root), noteSent({ ...KITE, company: 'Kite | Co\nLtd' }, root), noteSent(KITE, root)]);
  assert.deepEqual(nums.toSorted(), [1, 2, 3]);
  assert.deepEqual(rows().map((row) => row.split('|').length), [10, 10, 10]);
  assert.ok(rows().includes(`| ${nums[1]} | 7 | 2026-12-30 | Kite / Co Ltd | AI Engineer | Email |  | Your reply |`));
});

test('one that is taken back leaves every other line as it was, also what they wrote there by hand', async () => {
  writeFileSync(log, `# Mine\n\n| # | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 4 | 2 | 2026-12-01 | Fernbank | | Phone | | called |\n- next #2 2027-01-04 (set 2026-12-28)`);
  const before = readFileSync(log, 'utf8');
  const num = await noteSent(KITE, root);
  assert.deepEqual([num, readFileSync(log, 'utf8').startsWith(`${before}\n| 5 |`)], [5, true]);
  assert.deepEqual([await takeBack(5, '7', root), readFileSync(log, 'utf8'), await takeBack(5, '7', root)], [true, `${before}\n`, false]);
});

test('what they promised is kept by the message that has it, and owed again when they take that back', async () => {
  const [what, at] = ['Send Ana the link to the map', '2026-12-30T09:00:00.000Z'];
  saveKit('7', { promised: [{ what, by: null, on: '2026-12-29', done: null }], messages: [{ at, purpose: 'reply', channel: 'Email', subject: null, to: null, body: 'Here is the map: https://map.example', keeps: [{ what, before: 'Here is the map: ', after: '' }] }] }, root);
  const done = () => Boolean(loadKit('7', root).promised[0].done);
  const num = await noteSent({ ...KITE, message: at }, root);
  assert.equal(done(), true);
  await takeBack(num, '7', root);
  assert.equal(done(), false);
});

test('while the engine writes the list nothing is written, and the person is told to wait a moment', async (t) => {
  process.env.CALLBACK_WEB_FOLLOWUPS_LOCK_TIMEOUT_MS = '100';
  t.after(() => { delete process.env.CALLBACK_WEB_FOLLOWUPS_LOCK_TIMEOUT_MS; });
  const before = readFileSync(log, 'utf8');
  await withFollowupsLock(log, () => assert.rejects(noteSent(KITE, root), (err) => err.busy && /Try again in a moment/.test(err.message)));
  assert.equal(readFileSync(log, 'utf8'), before);
});

test('a log they keep in another place is the one that is written', async (t) => {
  const other = path.join(root, 'elsewhere', 'log.md');
  mkdirSync(path.dirname(other));
  t.after(() => { delete process.env.CALLBACK_FOLLOWUPS; });
  const before = readFileSync(log, 'utf8');
  for (const place of [other, path.relative(ROOT, other)]) {
    process.env.CALLBACK_FOLLOWUPS = place;
    await noteSent(KITE, root);
  }
  assert.deepEqual([rows(other).length, readFileSync(log, 'utf8')], [2, before]);
});
