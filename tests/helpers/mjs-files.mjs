// The files that git holds: what the tests that read the whole repository look at.
import { execFileSync } from 'child_process';
import { lstatSync } from 'fs';
import { join } from 'path';

// The codes that mean "indexed but not in the working tree". Any other stat error ends the scan.
const UNSTATTABLE_SKIP_CODES = new Set(['ENOTDIR', 'EACCES']);

/**
 * Every file `root` tracks, as absolute paths, sorted. Reads the index, so there is no skip list,
 * and a file that is not `git add`ed yet is not seen.
 *
 * `filter` gets the repo-relative path with forward slashes. Only regular files come back; the
 * others are skipped with a warning.
 *
 * @param {string} root - Absolute path to a git working tree.
 * @param {(rel: string) => boolean} [filter] - Tested against the relative path.
 * @returns {string[]} Absolute paths, lexicographically sorted.
 */
export function trackedFiles(root, filter = () => true) {
  // Deliberately uncaught: a scan that did not happen must not read as one that passed.
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // An unresolved merge lists a path once per stage.
  const listed = [...new Set(out.split('\0').filter(Boolean))];

  // ls-files exits 0 with no output in an untracked folder, so empty means it could not look.
  if (listed.length === 0) {
    throw new Error(
      `git ls-files listed no tracked files under ${root} — this scan could not inspect anything. ` +
        'An empty listing usually means the caller is running from an untracked directory ' +
        '(a temp copy, a fixture dir), where git reports nothing and the guard is meaningless.',
    );
  }

  // lstat, not existsSync. The index can name a path that is missing (mid merge, sparse checkout), a
  // symlink (its target is graded already, or lies outside the checkout) or a submodule folder.
  const files = [];
  const skipped = [];
  for (const rel of listed) {
    if (!filter(rel)) continue;
    let stat;
    try {
      stat = lstatSync(join(root, rel), { throwIfNoEntry: false });
    } catch (err) {
      // ENOTDIR and EACCES throw despite throwIfNoEntry. Any other error is a path the scan could not read.
      if (!UNSTATTABLE_SKIP_CODES.has(err.code)) throw err;
      skipped.push(`${rel} (${err.code})`);
      continue;
    }
    if (stat?.isFile()) {
      files.push(join(root, rel));
      continue;
    }
    const why = stat === undefined ? 'not in the working tree'
      : stat.isSymbolicLink() ? 'a symlink'
        : 'not a regular file';
    skipped.push(`${rel} (${why})`);
  }

  if (skipped.length > 0) {
    console.warn(
      `warning: skipped ${skipped.length} tracked path(s) that are not readable regular files ` +
        `(unresolved merge, sparse checkout, submodule, symlink): ${skipped.join(', ')}`,
    );
  }

  return files.sort();
}
