// tests/tracker-row-split-parity.test.mjs — Node's tracker row splitter matches
// the row-split table in tests/fixtures/tracker-row-split-parity.json.
//
// A reader that treats any line holding a tab as a legacy tab-delimited row
// splits a pipe row whose notes hold a tab (which set-status.mjs --note stores
// verbatim) into two fields, and the row vanishes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitTrackerCells } from '../engine/tracker-parse.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PARITY_FIXTURE = join(ROOT, 'tests', 'fixtures', 'tracker-row-split-parity.json');

// splitTrackerCells keeps line.split('|') index space: cell 0 is the text
// before the opening pipe and the last cell follows a closing pipe. The table
// lists the real cells only, # first.
function realCells(line) {
  const cells = splitTrackerCells(line).map(s => s.trim());
  return cells.slice(1, line.trimEnd().endsWith('|') ? -1 : undefined);
}

test('Node reader matches the row-split parity table',
  () => {
    const { cases } = JSON.parse(readFileSync(PARITY_FIXTURE, 'utf-8'));
    assert.ok(cases?.length > 0, 'parity fixture has no cases');
    for (const { name, line, cells } of cases) assert.deepEqual(realCells(line), cells, name);
  });

test('a tab in a pipe row is note text, not a column delimiter', () => {
  const cells = realCells('| 7 | 2026-09-01 | Example Co | Engineer | 4.2/5 | Applied | ✅ | — | recruiter said:\tcall Tue |');
  assert.equal(cells.length, 9);
  assert.equal(cells[8], 'recruiter said:\tcall Tue');
});
