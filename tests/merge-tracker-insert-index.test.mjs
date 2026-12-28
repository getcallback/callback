// A new row goes into the applications table, not into a table above it.
// The index is checked by splicing with it, since an index off by one still looks like a number.
// Run: node --test tests/merge-tracker-insert-index.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeInsertIndex } from '../engine/merge-tracker.mjs';

const TRACKER_HEADER = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |';
const TRACKER_SEPARATOR = '|---|---|---|---|---|---|---|---|---|';
const row = '| 1 | 2026-11-01 | Acme | Engineer | 4/5 | Evaluated | — | [r](reports/1-x.md) | |';
const NEW_ROW = '| 2 | 2026-11-02 | Initech | Manager | 3/5 | Evaluated | — | [r](reports/2-y.md) | |';

function merged(lines) {
  const at = mergeInsertIndex(lines);
  assert.notEqual(at, -1, 'expected an insert point');
  const copy = [...lines];
  copy.splice(at, 0, NEW_ROW);
  return copy;
}

test('the new row lands after the separator, not between header and separator', () => {
  const lines = ['# Applications Tracker', '', TRACKER_HEADER, TRACKER_SEPARATOR, row];
  assert.equal(mergeInsertIndex(lines), 4);

  const out = merged(lines);
  assert.equal(out[2], TRACKER_HEADER, 'the header must stay put');
  assert.equal(out[3], TRACKER_SEPARATOR, 'the separator must stay directly under it');
  assert.equal(out[4], NEW_ROW, 'the new row is the first data row');
  assert.equal(out[5], row, 'the row that was already there follows');
});

test('ignores a table above the tracker', () => {
  const lines = [
    '# Applications Tracker',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Applied | 12 |',
    '',
    TRACKER_HEADER,
    TRACKER_SEPARATOR,
    row,
  ];
  assert.equal(mergeInsertIndex(lines), 8, 'the preamble separator must not be the insert point');

  const out = merged(lines);
  assert.equal(out[6], TRACKER_HEADER);
  assert.equal(out[7], TRACKER_SEPARATOR);
  assert.equal(out[8], NEW_ROW);
});

test('the merged row is the last data row and the table stays well formed', () => {
  const lines = ['# Applications Tracker', '', TRACKER_HEADER, TRACKER_SEPARATOR, row];
  const out = merged(lines);
  out.push('|  |  | Adatum | Analyst | 1/5 | SKIP | — | — | |');

  const separatorAt = out.indexOf(TRACKER_SEPARATOR);
  assert.equal(separatorAt, 3);
  const dataRows = out.slice(separatorAt + 1);
  assert.equal(dataRows.length, 3, 'every line after the separator is a data row');
  for (const line of dataRows) {
    assert.match(line, /^\|.*\|$/, `not a table row: ${line}`);
  }
  assert.equal(dataRows.at(-1), '|  |  | Adatum | Analyst | 1/5 | SKIP | — | — | |');
});

test('no tracker header means no insert point', () => {
  assert.equal(mergeInsertIndex([]), -1);
  assert.equal(mergeInsertIndex(['# Applications Tracker', '']), -1);
});

test('a header with no separator under it is not an insert point', () => {
  const lines = [TRACKER_HEADER, row];
  assert.equal(mergeInsertIndex(lines), -1);
});