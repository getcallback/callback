// A rename that waits when Windows is busy. It imports only node:fs, so it works before `npm install`.

import { renameSync } from 'node:fs';

/** What Windows answers when somebody has the target open. On Linux and macOS a rename cannot fail like this. */
const RENAME_CONTENTION_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** About 0.2 seconds in all, then the error. */
export const RENAME_RETRY_DELAYS_MS = [1, 2, 5, 10, 25, 50, 100];

/**
 * Is the target only busy right now?
 *
 * @param {unknown} err - Error thrown by a rename attempt.
 * @returns {boolean} True when the rename should be retried.
 */
export function isRenameContention(err) {
  return RENAME_CONTENTION_CODES.has(err?.code);
}

/**
 * Blocks the thread: writeFileAtomic in tracker-utils.mjs runs inside a lock and cannot wait for a promise.
 *
 * @param {number} ms - Milliseconds to sleep.
 * @returns {void}
 */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `renameSync` that tries again. A virus scanner, the search index or a script that reads the file holds it for a few
 * milliseconds, and giving up then would lose the write.
 *
 * @param {string} tmpPath - Source path (the fully written temporary file).
 * @param {string} path - Destination path to replace.
 * @param {(from: string, to: string) => void} [rename] - Injectable rename, for tests.
 * @returns {void}
 */
export function renameSyncWithRetry(tmpPath, path, rename = renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      rename(tmpPath, path);
      return;
    } catch (err) {
      if (!isRenameContention(err) || attempt >= RENAME_RETRY_DELAYS_MS.length) throw err;
      sleepSync(RENAME_RETRY_DELAYS_MS[attempt]);
    }
  }
}
