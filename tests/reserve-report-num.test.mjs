// tests/reserve-report-num.test.mjs: which report number comes next, and who may give one back.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatReportNumber, releaseReportNumbers, reserveReportNumbers } from '../engine/reserve-report-num.mjs';

const roots = [];
after(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });

/** A folder of its own with these files in reports/ and these rows in the tracker. */
function scratch(files = [], rows = '') {
  const root = mkdtempSync(join(tmpdir(), 'rrn-'));
  roots.push(root);
  mkdirSync(join(root, 'reports'));
  for (const file of files) writeFileSync(join(root, 'reports', file), '# x\n');
  writeFileSync(join(root, 'applications.md'), `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n${rows}`);
  const options = { rootDir: root, reportsDir: join(root, 'reports'), trackerPath: join(root, 'applications.md'), batchStateFile: join(root, 'batch-state.tsv') };
  return { options, held: () => readdirSync(options.reportsDir).filter((name) => name.endsWith('-RESERVED.md')).sort(), next: async (count = 1) => (await reserveReportNumbers(count, options)).map(formatReportNumber).join(' ') };
}

for (const [name, files, rows, expected] of [
  ['an empty folder starts at 001', [], '', '001'],
  // `scan-ats-full.mjs --md-out reports/` writes `reports/YYYY-MM-DD.md`. Read as a report, it moved the next number to 2027.
  ['a scan digest named by its date is not a report', ['009-acme-2026-08-12.md', '2026-08-12.md'], '', '010'],
  ['a digest alone leaves the count at the start', ['2026-08-12.md'], '', '001'],
  ['every report is counted', ['009-acme-2026-08-12.md', '010-globex-2026-08-12.md'], '', '011'],
  ['a number somebody else holds is taken', ['005-acme-2026-08-12.md', '007-RESERVED.md'], '', '008'],
  ['a row and the report it links to are taken, even without the file', [], '| 7 | 2026-01-01 | Acme | Engineer | 4.0/5 | Evaluated | ❌ | [12](../reports/012-acme-2026-01-01.md) | |\n', '013'],
  ['the count goes on past 999', ['999-acme-2026-07-02.md', '1001-taken.md'], '', '1002'],
]) {
  test(name, async () => assert.equal(await scratch(files, rows).next(), expected));
}

test('a range is contiguous and leaves a mark for each number', async () => {
  const { next, held } = scratch(['007-acme-2026-07-02.md']);
  assert.equal(await next(3), '008 009 010');
  assert.deepEqual(held(), ['008-RESERVED.md', '009-RESERVED.md', '010-RESERVED.md']);
});

test('only the one who holds a number gives it back', async () => {
  const { options, held } = scratch();
  const first = await reserveReportNumbers(1, options);
  assert.equal(await releaseReportNumbers(first, options), 1);
  const second = await reserveReportNumbers(1, options);
  assert.deepEqual([...second], [...first], 'the same number, now of somebody else');
  assert.equal(await releaseReportNumbers(first, options), 0, 'a late cleanup takes nothing away');
  assert.deepEqual(held(), ['001-RESERVED.md']);
  await assert.rejects(releaseReportNumbers([1], options), /token is required/);
  assert.equal(await releaseReportNumbers(second, options), 1);
});

test('numbers too large to count and counts out of range fail before anything is marked', async () => {
  const { options, held } = scratch([`${Number.MAX_SAFE_INTEGER - 1}-existing.md`]);
  await assert.rejects(reserveReportNumbers(2, options), RangeError);
  for (const count of [0, 51, 1.5]) await assert.rejects(reserveReportNumbers(count, options), RangeError);
  assert.deepEqual(held(), []);
  assert.equal(existsSync(join(options.rootDir, 'batch-state.tsv')), false);
});
