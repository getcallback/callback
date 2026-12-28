/**
 * outcome-dir.mjs: the ONE journal folder of an application, `data/outcomes/{num}_{company}_{role}/`.
 *
 * The number of the row decides, the names are only a label. Otherwise an edited role would start a
 * second folder, and no reader puts two halves of a journal together.
 */

import { existsSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * The folders of row `num`, the one with the newest journal first and those without a journal last.
 *
 * @param {string} outcomesRoot - Absolute path to data/outcomes.
 * @param {number|string} num - Tracker row number.
 * @returns {string[]} Directory NAMES (not paths), newest journal first.
 */
export function outcomeDirsFor(outcomesRoot, num) {
  if (!existsSync(outcomesRoot)) return [];
  const prefix = `${String(num)}_`;
  const mtime = (name) => {
    const log = join(outcomesRoot, name, 'outcome.md');
    // No journal: after every folder that has one.
    if (!existsSync(log)) return -1;
    try {
      return statSync(log).mtimeMs;
    } catch {
      return -1;
    }
  };
  return readdirSync(outcomesRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith(prefix))
    .map((e) => e.name)
    .sort((a, b) => (mtime(b) - mtime(a)) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The folder for an outcome of `num`: the one that is there, else `fallbackName`.
 *
 * @param {string} outcomesRoot - Absolute path to data/outcomes.
 * @param {number|string} num - Tracker row number.
 * @param {string} fallbackName - `{num}_{company_slug}_{role_slug}` for a first write.
 * @returns {{name: string, existing: string[]}} `existing` has all of them, so the caller can tell of a journal in two folders.
 */
export function resolveOutcomeDir(outcomesRoot, num, fallbackName) {
  const existing = outcomeDirsFor(outcomesRoot, num);
  return { name: existing[0] ?? fallbackName, existing };
}
