// A mode that shows a tracker header in its own language is telling the agent
// what to write. A label the shared alias table does not know leaves that
// tracker unreadable: no header resolves, the legacy nine-column layout refuses
// the eight-cell rows, and stats reports 0 while set-status exits on "no data
// rows". An earlier change fixed five languages from a hand-written list and missed three,
// so this one reads the headers from modes/ instead.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { listTree } from '../engine/lib/walk-tree.mjs';
import { detectColumns } from '../engine/tracker-parse.mjs';
import { pass, fail, ROOT } from './helpers.mjs';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

// A tracker table is the one that opens on `#` and carries a PDF column. The
// pipeline shortlists do too, but they are narrower than any tracker.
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


