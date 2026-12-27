// @ts-check
/** engine/lib/old-copies.mjs: the copies of a person's file that stand beside it, one from before each change. */
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const KEEP = 20;
/** The time in the name of a copy, as web/src/lib/core/safe-write.ts and agent/employers.mjs write it. */
const TIME = /^\d{4}-\d\d-\d\dT(?:\d\d-\d\d-\d\d-\d{3}|\d{9})Z$/;

/**
 * Keep the newest copies `{file}.bak-{time}` and delete the older ones. Call it only once the change is saved.
 * @param {string} file @param {string} fresh the copy that was just made. It stays, whatever the clock said when the others were made.
 */
export function dropOldCopies(file, fresh) {
  const folder = path.dirname(file);
  const start = `${path.basename(file)}.bak-`;
  const time = (/** @type {string} */ name) => name.slice(start.length);
  const digits = (/** @type {string} */ name) => time(name).replace(/\D/g, '');
  try {
    const older = readdirSync(folder).filter((name) => name.startsWith(start) && TIME.test(time(name)) && name !== path.basename(fresh));
    older.sort((a, b) => digits(a).localeCompare(digits(b)));
    for (const name of older.slice(0, 1 - KEEP)) rmSync(path.join(folder, name));
  } catch {
    // The change is saved, and that is what counts. The next one tries again.
  }
}
