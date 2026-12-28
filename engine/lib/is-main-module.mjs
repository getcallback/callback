/**
 * Was this file run, or only imported? Node gives import.meta.url with every symlink followed and leaves argv[1] as it
 * was typed. When the two are compared as they are, a script started through a symlink (macOS: /var is one) does
 * nothing and ends with 0. So both go through the same function. main-guard-convention.test.mjs keeps every file on it.
 */

import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `.native` also resolves the short names of Windows (PROGRA~1) and the letter case on the disk.
 *
 * @param {string} path - Absolute path to canonicalize.
 * @returns {string} The canonical path.
 */
const canonicalize = realpathSync.native ?? realpathSync;

/**
 * @param {string} moduleUrl - The caller's `import.meta.url`, a `file:` URL.
 * @returns {boolean} True when this module is what `node` was pointed at.
 * @throws {TypeError} When handed a filesystem path instead of a `file:` URL.
 */
export function isMainModule(moduleUrl) {
  if (typeof moduleUrl !== 'string' || moduleUrl === '') {
    throw new TypeError(`isMainModule expects import.meta.url; got ${typeof moduleUrl === 'string' ? 'an empty string' : typeof moduleUrl}`);
  }

  if (!moduleUrl.startsWith('file:')) {
    // `C:` looks like the scheme of an address, and `C:repo\pdf.mjs` is a path too. No real scheme has one letter.
    const isPath = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(moduleUrl) || /^[a-zA-Z]:/.test(moduleUrl);
    if (isPath) {
      // An error, because false would end the script with 0 and no word.
      throw new TypeError(
        `isMainModule expects import.meta.url (a file: URL), got a filesystem path: ${moduleUrl}. ` +
        'Returning false here would silently suppress the CLI, so call it with import.meta.url.',
      );
    }
    // `data:` or `node:` is never the file from the command line.
    return false;
  }

  // `node -e`, a worker or the REPL: no file was run.
  if (!process.argv[1]) return false;

  let modulePath;
  try {
    modulePath = fileURLToPath(moduleUrl);
  } catch {
    return false;
  }

  const entryPath = resolve(process.argv[1]);

  // Reads no disk, so it also works when the script was deleted or replaced while it runs.
  if (entryPath === modulePath) return true;

  try {
    return canonicalize(entryPath) === canonicalize(modulePath);
  } catch {
    // One of the two is gone, and the texts already differ.
    return false;
  }
}
