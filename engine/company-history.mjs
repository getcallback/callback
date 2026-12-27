/** company-history.mjs: reads the rows of the tracker. */

import { readFileSync, existsSync } from 'fs';
import { resolveTrackerPath } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';

/** Every application in the tracker, none when there is no tracker yet. */
export function loadTrackerRows(rootDir) {
  const path = resolveTrackerPath(rootDir);
  if (!existsSync(path)) return { rows: [] };
  const content = readFileSync(path, 'utf-8');
  const lines = content.split('\n');
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push(row);
  }
  return { rows };
}
