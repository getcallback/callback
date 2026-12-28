// tests/tracker-row-split-parity.test.mjs: the row splitter matches the shared table. A pipe row with a
// tab in its notes must not be read as a tab row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitTrackerCells } from '../engine/tracker-parse.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PARITY_FIXTURE = join(ROOT, 'tests', 'fixtures', 'tracker-row-split-parity.json');

// The table lists real cells only, without the empty ones outside the outer pipes.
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
