// The real path of a file, for its lock `<file>.lock`. Through a link the same file would get a second
// lock, and two programs would write at once. A file that does not exist yet gets the real path of its
// folder, so the lock can be taken first.

import { lstatSync, readlinkSync, realpathSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';

/**
 * @param {string} start
 * @returns {string}
 */
function followSymlinks(start) {
  let current = start;
  const seen = new Set();
  for (let hop = 0; hop <= 16; hop++) {
    if (seen.has(current)) return current;
    seen.add(current);
    let stat;
    try {
      stat = lstatSync(current);
    } catch (err) {
      if (err.code === 'ENOENT') return current;
      throw err;
    }
    if (!stat.isSymbolicLink()) return current;
    if (hop === 16) {
      throw new Error(`lock path has more than 16 symbolic links: ${start}`);
    }
    current = resolve(dirname(current), readlinkSync(current));
  }
  return current;
}

/**
 * @param {string} filePath
 * @returns {string}
 */
export function canonicalLockPath(filePath) {
  const absolute = resolve(filePath);
  try {
    return realpathSync(absolute);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const followed = followSymlinks(absolute);
  const parent = dirname(followed);
  const name = basename(followed);
  try {
    return join(realpathSync(parent), name);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return followed;
  }
}