import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadApplications } from '../../agent/applications.mjs';
import { readJson, saveKit } from '../../agent/kits.mjs';
import { todayNow } from '../../agent/today.mjs';
import { rowsLeftOut } from '../../agent/unread.mjs';

const HEAD = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n';
const folder = (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'unread-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data', 'applications'), { recursive: true });
  return root;
};
const DAY = 86_400_000;

test('a row of the tracker that no list shows is named on Today, with what to do, and the file stays as it is', (t) => {
  const root = folder(t);
  const file = path.join(root, 'data', 'applications.md');
  const good = '| 1 | 2026-01-02 | Quill | Engineer | 4.1/5 | Applied | ✅ | [001](../reports/001-quill.md) | | - |\n';
  const wrong = {
    shifted: '| 2 | 2026-01-02 | Fern | Labs | Engineer | 4.1/5 | Applied | ✅ | [002](../reports/002-fern.md) | | - |',
    'no report number': '| 3 | 2026-01-02 | Harrow | Engineer | 4.1/5 | Applied | ✅ | — | | - |',
    'too short': '| 4 | 2026-01-02 | Lumen | Engineer | 4.1/5 | Applied |',
    'no number': '| | 2026-01-02 | Orbit | Engineer | 4.1/5 | Applied | ✅ | [005](../reports/005-orbit.md) | | - |',
    'the number of another one': '| 1 | 2026-01-02 | Sol | Engineer | 4.1/5 | Applied | ✅ | — | | - |',
  };
  const text = `${HEAD}${good}${Object.values(wrong).join('\n')}\n`;
  writeFileSync(file, text);
  assert.deepEqual(loadApplications(root, { jobs: [] }).map(({ company }) => company), ['Quill'], 'the others are on no list');
  assert.deepEqual(rowsLeftOut(root).map(({ key, say }) => [Object.keys(wrong).find((name) => wrong[name] === key), say.replace(/"\|.*\|?…?"\. /, '… ')]), [
    ['too short', 'Row #4 is not written like the others: … Give it as many cells as they have, with a "|" at both ends.'],
    ['no number', 'This row has no number that I can read: … Write 5 under #.'],
    ['shifted', 'Row #2 has "4.1/5" under Status, where a status should be. Look at that row in data/applications.md: a "|" in the company or the title moves every cell after it, so write "/" there. If there is none, give the row all its cells, with a status under Status.'],
    ['no report number', 'Row #3, Harrow, has no report number. Write [3] under Report.'],
    ['the number of another one', 'Row #1, Sol, has no report number, and another application has its number. Write 6 under # and [6] under Report.'],
  ]);

  const now = Date.parse('2026-01-10T09:00');
  const shown = (at) => todayNow({ applications: [], jobs: [] }, root, { visit: true, now: at }).unread;
  assert.deepEqual(shown(now).map(({ title, lines }) => [title, lines.length, ...lines.slice(3)]), [
    ['I cannot read 5 rows of data/applications.md.', 5, 'I name the other 2 when these are right.', 'Until they are right, their applications are missing or wrong here. I changed nothing in the file.'],
  ]);
  assert.equal(readFileSync(file, 'utf8'), text);
  assert.deepEqual([shown(now + 6 * DAY).length, shown(now + 7 * DAY).length], [1, 0], 'said for a week');

  writeFileSync(file, HEAD + good + wrong['no report number'].replace('—', '[3]'));
  assert.deepEqual([loadApplications(root, { jobs: [] }).map(({ n }) => n).sort(), rowsLeftOut(root)], [['1', '3'], []], 'what I say to do is what brings it back');
});

test('a list that was cut short says whom it lost, and where they still are', (t) => {
  const root = folder(t);
  const file = path.join(root, 'data', 'applications.md');
  const row = (n, company) => `| ${n} | 2026-01-02 | ${company} | Engineer | 4.1/5 | Applied | ✅ | [00${n}](../reports/00${n}.md) | | - |\n`;
  const whole = HEAD + row(1, 'Quill') + row(2, 'Fern') + row(3, 'Harrow');
  for (const [n, company] of [[1, 'Quill'], [2, 'Fern'], [3, 'Harrow']]) saveKit(String(n), { company, title: 'Engineer' }, root);
  const told = () => todayNow({ applications: [], jobs: [] }, root, { now: Date.parse('2026-01-10T09:00') }).unread;
  writeFileSync(file, whole);
  assert.deepEqual(told(), []);
  writeFileSync(file, HEAD + row(1, 'Quill'));
  assert.deepEqual(told().map(({ title, lines }) => [title, lines.length]), [['2 companies are missing from data/applications.md.', 1]]);
  writeFileSync(`${file}.bak`, whole);
  assert.match(told()[0].lines.join(' '), /prepared for Fern and Harrow, and no row.*data\/applications\.md\.bak, from .+, still has their rows\. Copy them/);
});

test('only a row of the tracker counts: not prose, an empty row or another table in the file', (t) => {
  const root = folder(t);
  writeFileSync(path.join(root, 'data', 'applications.md'), `${HEAD}| | | | | | | | | | |\nNotes: Quill | Fern\n\n| Week | Sent |\n|---|---|\n| first | 3 |\n`);
  assert.deepEqual(rowsLeftOut(root), []);
  rmSync(path.join(root, 'data', 'applications.md'));
  assert.deepEqual(rowsLeftOut(root), [], 'a missing file is not a broken one');
});

test('a file that could not be read is named on Today, with where its words are now, and one I make again by myself is not', (t) => {
  const root = folder(t);
  const file = (name) => path.join(root, 'data', name);
  const before = process.env.CALLBACK_BACKUP_DIR;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_BACKUP_DIR; else process.env.CALLBACK_BACKUP_DIR = before; });
  process.env.CALLBACK_BACKUP_DIR = path.join(root, 'no copy');
  for (const name of ['applications/007.json', 'edits.json', 'board-owners.json', 'today.json']) writeFileSync(file(name), '{"letter":"Dear');
  for (const name of ['applications/007.json', 'edits.json', 'board-owners.json', 'missing.json']) assert.equal(readJson(file(name)), null);
  const shown = (at = Date.now()) => todayNow({ applications: [{ n: '7', company: 'Quill' }], jobs: [] }, root, { visit: true, now: at }).unread;
  const [{ title, lines, button }, ...more] = shown();
  assert.deepEqual([title, button, more], ['I could not read 2 of your files.', 'Keep a copy', []]);
  assert.match(lines[0], /^On \w+,? \d+ \w+ I found data\/applications\/007\.json damaged\. It has what I prepared for Quill\. What is left of it is in data\/applications\/007\.json\.damaged-\d+\.$/);
  assert.equal(readFileSync(path.join(root, lines[0].match(/\S+damaged-\d+/)[0]), 'utf8'), '{"letter":"Dear', 'it is where I say');
  assert.match(lines[1], /data\/edits\.json damaged/);
  assert.match(lines[2], /^They are missing here now\. There is no copy of your files/);
  mkdirSync(file('cache'), { recursive: true });
  writeFileSync(file('cache/last-copy.txt'), '2026-01-03T09:00:00.000Z');
  assert.match(shown()[0].lines[2], /Your copy from \w+,? 3 January may have them\. Bring them back before you save a new copy\.$/);
  assert.deepEqual(shown(Date.now() + 7 * DAY), [], 'said for a week');
});
