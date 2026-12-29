/** company-history.mjs: reads the rows of the tracker. */

import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'node:url';
import { whileSame } from './lib/while-same.mjs';
import { loadCanonicalStates, readStatus, resolveTrackerPath } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow, unreadRows } from './tracker-parse.mjs';

const STATES_FILE = fileURLToPath(new URL('../templates/states.yml', import.meta.url));

export const trackerStates = () => loadCanonicalStates(STATES_FILE);

const kept = new Map();
/** Every application in the tracker, none when there is no tracker yet. A person writes `aplicado` or `Applied 2026-01-02` too, so the status comes as the one word for it. `unread`: the rows that I cannot read. */
export function loadTrackerRows(rootDir) {
  const path = resolveTrackerPath(rootDir);
  if (!existsSync(path)) return { rows: [], unread: [] };
  const { rows, unread } = whileSame(kept, path, readTracker);
  return { rows: rows.map((row) => ({ ...row })), unread: [...unread] }; // whoever asks may change theirs
}

function readTracker(path) {
  const content = readFileSync(path, 'utf-8');
  const lines = content.split('\n');
  const colmap = resolveColumns(lines);
  const states = trackerStates();
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push({ ...row, status: readStatus(row.status, states) });
  }
  return { rows, unread: unreadRows(lines, colmap) };
}
