// A tracker header a mode shows must be known to the alias table. The headers are read from modes/.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { listTree } from '../engine/lib/walk-tree.mjs';
import { detectColumns } from '../engine/tracker-parse.mjs';
import { pass, fail, ROOT } from './helpers.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

// Pipeline shortlists also start with `#` and have a PDF column, but are narrower.
const isTrackerHeader = (line) => {
  const cells = line.split('|').slice(1, -1).map((cell) => cell.trim().toLowerCase());
  return cells[0] === '#' && cells.length >= 8 && cells.includes('pdf');
};

const shipped = listTree(join(ROOT, 'modes'), { match: /\.md$/ })
  .flatMap((path) => readFileSync(path, 'utf8').split('\n')
    .filter(isTrackerHeader)
    .map((header) => ({ mode: relative(join(ROOT, 'modes'), path).split(sep).join('/'), header })));

for (const { mode, header } of shipped) {
  ok(`${mode}: ${header}`, () => {
    const columns = detectColumns([header]);
    assert.ok(columns, 'no column map: a tracker with this header reads as empty');
    const labels = header.split('|').slice(1, -1).map((cell) => cell.trim());
    for (const [i, label] of labels.entries()) {
      assert.ok(Object.values(columns).includes(i + 1), `"${label}" is not a known label`);
    }
  });
}


