// A row picked by its report number keeps every other cell as it was, whatever
// way the row is written, and the change is logged with its follow-up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectColumns, parseTrackerRow, resolveColumns } from '../engine/tracker-parse.mjs';
import { analyzeFromContent } from '../engine/followup-cadence.mjs';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HEADER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n';
const ROW = '| 42 | 2026-02-01 | Example Co | Engineer | 4.2/5 | Evaluated | ❌ | [7](reports/007-example-co-2026-02-01.md) | original |\n';

function fixture(t, content = HEADER + ROW) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-row-formats-'));
  const data = join(dir, 'data');
  mkdirSync(data);
  const tracker = join(data, 'applications.md');
  writeFileSync(tracker, content);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }));
  return { dir, data, tracker };
}

function run(f, args = ['--report', '7', 'Applied']) {
  const result = spawnSync(process.execPath, [join(ROOT, 'engine/set-status.mjs'), ...args, '--json'], {
    cwd: ROOT,
    env: { ...process.env, CALLBACK_ROOT: f.dir, CALLBACK_TRACKER: f.tracker, CALLBACK_TRACKER_LOCK: '' },
    encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  return { ...result, json: JSON.parse(result.stdout) };
}

function unchanged(f, before) {
  assert.equal(readFileSync(f.tracker, 'utf8'), before);
  assert.equal(existsSync(join(f.data, 'status-log.tsv')), false);
  assert.equal(existsSync(join(f.data, 'follow-ups.md')), false);
}

for (const format of ['pipe', 'tabs', 'tabs-status-last', 'pipe-no-closing-delimiter', 'indented-pipe', 'indented-tabs']) {
  test(`${format}: a change by report number preserves cells and records the complete lifecycle`, t => {
    let header = HEADER;
    let row = ROW.replace('Example Co', 'Applied Materials');
    if (format === 'tabs-status-last') {
      header = '| Company | # | Date | Via | Role | Score | PDF | Report | Notes | Status |\n';
      row = '| Applied Materials | 42 | 2026-02-01 | Agency | Engineer | 4.2/5 | ❌ | [7](reports/007-example-co-2026-02-01.md) | original | Evaluated |\n';
    }
    if (format.includes('tabs')) row = row.replaceAll(' | ', '\t');
    if (format.startsWith('indented')) {
      header = '  ' + header;
      row = '  ' + row;
    }
    if (format === 'pipe-no-closing-delimiter') row = row.replace(/ \|\n$/, '\n');
    const f = fixture(t, header + row);
    const args = ['--report', '7', 'Applied', '--note', 'follow-up'];
    const result = run(f, args);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(result.json.num, 42, 'report ID must not be treated as tracker row ID');
    assert.equal(result.json.statusLogged, true);
    assert.equal(result.json.followupSeeded.seeded, true, result.stderr);
    const expected = header + row.replace('Evaluated', 'Applied').replace('original', 'original; follow-up');
    assert.equal(readFileSync(f.tracker, 'utf8'), expected);
    const ledger = readFileSync(join(f.data, 'status-log.tsv'), 'utf8');
    assert.match(ledger, /^42\t\d{4}-\d{2}-\d{2}\tEvaluated\tApplied\tset-status\t\n$/);
    const followups = readFileSync(join(f.data, 'follow-ups.md'), 'utf8');
    assert.equal(followups.split('\n').filter(line => line.includes('next #42 ')).length, 1);
    const cadence = analyzeFromContent(expected, followups);
    assert.ok(cadence.entries.some(entry => entry.num === 42), 'follow-up cadence must still see the updated application');
    const retry = run(f, args);
    assert.equal(retry.status, 0, describeSpawn(retry));
    assert.equal(retry.json.changed, false);
    assert.equal(readFileSync(f.tracker, 'utf8'), expected);
    assert.equal(readFileSync(join(f.data, 'status-log.tsv'), 'utf8'), ledger);
    assert.equal(readFileSync(join(f.data, 'follow-ups.md'), 'utf8'), followups);
  });
}

for (const [name, row, code] of [
  ['duplicate identity', ROW + ROW.replace('42', '99'), 'ambiguous'],
  ['missing Notes cell', ROW.replace(' original |', ''), 'empty-tracker'],
]) {
  test(`--report refuses ${name} without side effects`, t => {
    const before = HEADER + row;
    const f = fixture(t, before);
    const result = run(f, ['--report', '7', 'Applied', '--note', 'follow-up']);
    assert.ok(exitedNonZero(result), describeSpawn(result, 'expected a non-zero exit'));
    assert.equal(result.json.code, code, describeSpawn(result));
    unchanged(f, before);
  });
}

test('--report reads legacy bold status and fills a compact empty Notes cell', t => {
  const before = HEADER + ROW.replace('Evaluated', '**Evaluated**').replace('| original |', '||');
  const f = fixture(t, before);
  const result = run(f, ['--report', '7', 'Interview', '--note', 'scheduled']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(readFileSync(f.tracker, 'utf8'), before.replace('**Evaluated**', 'Interview').replace('||', '| scheduled |'));
});

const WITH_URL = HEADER.replace(' Notes |', ' Notes | URL |');
for (const [name, row, whole] of [
  ['closed', ROW, ROW.replace('original |', 'original | |')],
  ['open', ROW.replace(' |\n', '\n'), ROW.replace('original |', 'original | |')],
  ['with a Windows line end', ROW.replace('\n', '\r\n'), ROW.replace('original |\n', 'original | |\r\n')],
  ['with tabs', ROW.replaceAll(' | ', '\t'), ROW.replaceAll(' | ', '\t').replace('original |', 'original \t |')],
]) {
  test(`a row without a cell for a new URL column is changed and written whole: ${name}`, t => {
    const f = fixture(t, WITH_URL + row);
    const result = run(f);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(readFileSync(f.tracker, 'utf8'), WITH_URL + whole.replace('Evaluated', 'Applied'));
  });
}

test('a pipe with a backslash before it stays in the company, and the score keeps its value', t => {
  const before = HEADER + ROW.replace('Example Co', 'Example \\| Labs');
  const f = fixture(t, before);
  const result = run(f);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(result.json.company, 'Example | Labs');
  assert.equal(readFileSync(f.tracker, 'utf8'), before.replace('Evaluated', 'Applied'));
});

for (const [name, from, to] of [
  ['one in the company', 'Example Co', 'Example | Labs'],
  ['one in the title of a job without a score', 'Engineer | 4.2/5', 'Engineer | Remote | —'],
  ['two in the title', 'Engineer', 'Engineer | Python | Remote'],
]) {
  test(`a pipe that moves the status to another cell stops the change: ${name}`, t => {
    const before = HEADER + ROW.replace(from, to);
    const f = fixture(t, before);
    const result = run(f, ['--row', '42', 'Applied']);
    assert.equal(result.status, 1, describeSpawn(result));
    assert.equal(result.json.code, 'row-unclear');
    assert.match(result.json.error, /^Nothing was changed\. Row #42 has "[^"]+" under Status, where a status should be\. .*a "\|" in the company or the title/);
    unchanged(f, before);
  });
}

for (const typed of ['N/A', 'DUP', 'waiting', '']) {
  test(`a status that is not known is changed in a row that is whole: "${typed}"`, t => {
    for (const score of ['4.2/5', '4.2', 'good', '—']) {
      const before = HEADER + ROW.replace('Evaluated', typed).replace('4.2/5', score);
      const f = fixture(t, before);
      const result = run(f, ['--row', '42', 'Applied']);
      assert.equal(result.status, 0, describeSpawn(result));
      assert.equal(readFileSync(f.tracker, 'utf8'), HEADER + ROW.replace('Evaluated', 'Applied').replace('4.2/5', score));
    }
  });
}

test('a pipe in notes that stand before the status changes no other cell', t => {
  const header = '| # | Notes | Company | Role | Score | Status |\n';
  const row = '| 42 | asked about C|C++ | Example Co | Engineer | 4.2/5 | Evaluated |\n';
  const f = fixture(t, header + row);
  const result = run(f, ['--row', '42', 'Applied']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(readFileSync(f.tracker, 'utf8'), header + row.replace('Evaluated', 'Applied'));
});

test('tab whitespace inside a pipe cell does not become a column separator', t => {
  const before = HEADER + ROW.replace('original', 'original\tnote');
  const f = fixture(t, before);
  const result = run(f, ['--report', '7', 'Interview']);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(readFileSync(f.tracker, 'utf8'), before.replace('Evaluated', 'Interview'));
});

for (const format of ['tabs', 'pipe']) {
  test(`${format}: note tabs cannot shift the final Status cell`, t => {
    const header = '| # | Date | Company | Role | Score | PDF | Report | Notes | Status |\n';
    let row = '| 42 | 2026-02-01 | Example Co | Engineer | 4.2/5 | ❌ | [7](reports/007-example-co-2026-02-01.md) | original | Evaluated |\n';
    if (format === 'tabs') row = row.replaceAll(' | ', '\t');
    const f = fixture(t, header + row);
    const note = 'first\tsecond\t\tthird';
    const storedNote = format === 'tabs' ? 'first second  third' : note;
    const args = ['--row', '42', 'Applied', '--note', note];
    const result = run(f, args);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(result.json.note, storedNote);
    assert.equal(result.json.statusLogged, true);
    assert.equal(result.json.followupSeeded.seeded, true, result.stderr);
    const expected = header + row.replace('Evaluated', 'Applied').replace('original', `original; ${storedNote}`);
    assert.equal(readFileSync(f.tracker, 'utf8'), expected);
    const followups = readFileSync(join(f.data, 'follow-ups.md'), 'utf8');
    assert.equal(followups.split('\n').filter(line => line.includes('next #42 ')).length, 1);
    assert.ok(analyzeFromContent(expected, followups).entries.some(entry => entry.num === 42));
    const retry = run(f, args);
    assert.equal(retry.status, 0, describeSpawn(retry));
    assert.equal(retry.json.changed, false);
    assert.equal(readFileSync(f.tracker, 'utf8'), expected);
    assert.equal(readFileSync(join(f.data, 'follow-ups.md'), 'utf8'), followups);
  });
}

test('tab headers use the same column map as tab data rows', () => {
  const header = HEADER.trimEnd().replaceAll(' | ', '\t');
  const row = ROW.trimEnd().replaceAll(' | ', '\t');
  assert.equal(detectColumns([header]), null, 'default parser must not admit layouts pipe-only writers cannot rewrite');
  assert.equal(parseTrackerRow(row), null);
  const options = { allowTabs: true, allowIndentation: true };
  const parsed = parseTrackerRow(row, resolveColumns([header, row], options), options);
  assert.equal(parsed.num, 42);
  assert.equal(parsed.status, 'Evaluated');
  assert.equal(parsed.report, '[7](reports/007-example-co-2026-02-01.md)');
  assert.equal(parsed.notes, 'original');
});

for (const note of ['--dry-run', '--help']) {
  test(`equals-form note treats ${note} as text, never a flag`, t => {
    const f = fixture(t);
    const result = run(f, ['--report', '7', 'Applied', `--note=${note}`]);
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(result.json.note, note);
    assert.equal(result.json.statusLogged, true);
    assert.equal(result.json.followupSeeded.seeded, true);
    assert.equal(readFileSync(f.tracker, 'utf8'), (HEADER + ROW).replace('Evaluated', 'Applied').replace('original', `original; ${note}`));
  });
}

test('separate note flag still cannot consume --dry-run as its value', t => {
  const f = fixture(t);
  const result = run(f, ['--report', '7', 'Applied', '--note', '--dry-run']);
  assert.equal(result.status, 1, describeSpawn(result));
  assert.equal(result.json.code, 'usage');
  unchanged(f, HEADER + ROW);
});

for (const args of [
  ['--report', 'bad', 'Applied'], ['--report', '7', '--row', '42', 'Applied'], ['--report'],
]) {
  test(`--report validates arguments: ${args.join(' ')}`, t => {
    const f = fixture(t);
    assert.equal(run(f, args).status, 1);
    unchanged(f, HEADER + ROW);
  });
}
