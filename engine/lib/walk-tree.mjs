/**
 * The one place that walks through folders. A worktree or a clone inside this one is a second copy of the code, at
 * another commit, and a check that walks into it judges code that is not here. So the walker leaves it out itself.
 *
 * A walk that must read such a folder says `allowNestedCheckouts: true`, next to its reason.
 * Keep the options few: callers filter the result themselves.
 */

import { existsSync, readdirSync, realpathSync, statSync } from 'fs';
import { join } from 'path';

/** A test that must work inside the checkout names its folder like this. Git ignores it, and no walk enters it. */
export const SCRATCH_PREFIX = '.tmp-script-test-';
const isScratchDir = (name) => name.startsWith(SCRATCH_PREFIX);

/**
 * Whether `dir` is a checkout of its own. `.git` can be a folder (a clone) or a file (a worktree, a submodule), so leaving
 * out folders named `.git` is not enough.
 *
 * @param {string} dir
 * @returns {boolean}
 */
export function isNestedCheckout(dir) {
  return existsSync(join(dir, '.git'));
}

/**
 * Visit every file below `root`, depth first. A folder that is a checkout of its own is never entered.
 * The root itself is not tested: run in a worktree, a check must read that worktree and not pass on nothing.
 *
 * @param {string} root - Must exist.
 * @param {object} [options]
 * @param {(entry: import('fs').Dirent, dir: string, depth: number) => boolean} [options.skip]
 *   true leaves the file or folder out. `depth` is 0 right inside `root`.
 * @param {(abs: string, entry: import('fs').Dirent) => void} [options.onFile]
 * @param {(abs: string, entry: import('fs').Dirent) => void} [options.onDir]
 *   Called before a folder is entered, also for an empty one, so a copy can make it.
 * @param {'skip'|'follow'|'reject'} [options.links='skip']
 *   Symlinks: left out, because they can point outside or back; followed; or an error.
 * @param {'ignore'|'throw'} [options.onError='ignore']
 *   For a folder below the root that is gone when its turn comes. A missing root is always an error: an empty list would
 *   let a check pass on nothing.
 * @param {((path: string) => void) | null} [options.onSkip=null]
 *   Called for each symlink that was left out. A backup needs it, or it loses files in silence.
 * @param {boolean} [options.sort=true]
 *   By name, because the order of a disk differs between systems.
 * @param {boolean} [options.allowNestedCheckouts=false]
 *   Enter other checkouts and scratch folders of tests too, for a tree in which nothing may hide.
 * @returns {string[]} Absolute paths, in the order of the walk.
 */
export function walkTree(root, {
  skip = null,
  onFile = null,
  onDir = null,
  links = 'skip',
  onError = 'ignore',
  onSkip = null,
  sort = true,
  allowNestedCheckouts = false,
} = {}) {
  if (links !== 'skip' && links !== 'follow' && links !== 'reject') {
    throw new TypeError(`walkTree: links must be 'skip', 'follow' or 'reject' (got ${JSON.stringify(links)})`);
  }
  if (onError !== 'ignore' && onError !== 'throw') {
    throw new TypeError(`walkTree: onError must be 'ignore' or 'throw' (got ${JSON.stringify(onError)})`);
  }

  const files = [];
  // The real folders between the root and the one being read, only for followed links.
  const chain = new Set();
  if (links === 'follow') {
    try { chain.add(realpathSync(root)); } catch { /* a missing root throws in walk(), with its own errno */ }
  }

  const walk = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (depth > 0 && onError === 'ignore' && err?.code === 'ENOENT') return;
      throw err;
    }
    if (sort) entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const entry of entries) {
      if (skip && skip(entry, dir, depth)) continue;
      const abs = join(dir, entry.name);

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        if (links === 'skip') {
          if (onSkip) onSkip(abs, entry, depth);
          continue;
        }
        if (links === 'reject') throw new Error(`walkTree: refusing to follow symlink: ${abs}`);
        try {
          const st = statSync(abs);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue; // broken link
        }
      }

      if (isDir) {
        // A checkout has `.git`. The scratch folder that a stopped test leaves has only its name. A file with that name is source.
        if (!allowNestedCheckouts && (isNestedCheckout(abs) || isScratchDir(entry.name))) continue;

        // A followed link can point at one of its own parents and never end. Only the parents count: two links to one
        // folder are no circle, and a copy needs both.
        if (links === 'follow') {
          let real;
          try { real = realpathSync(abs); } catch { continue; }
          if (chain.has(real)) continue;
          chain.add(real);
          if (onDir) onDir(abs, entry);
          walk(abs, depth + 1);
          chain.delete(real);
          continue;
        }

        if (onDir) onDir(abs, entry);
        walk(abs, depth + 1);
      } else if (isFile) {
        files.push(abs);
        if (onFile) onFile(abs, entry);
      }
    }
  };

  walk(root, 0);
  return files;
}

/**
 * Every file below `root`, instead of `readdirSync(dir, { recursive: true })` and `globSync`, which walk into other checkouts.
 *
 * @param {string} root
 * @param {object} [options]
 * @param {RegExp} [options.match] - Only paths that match.
 * @param {(entry: import('fs').Dirent, dir: string, depth: number) => boolean} [options.skip] - As in walkTree().
 * @param {'skip'|'follow'|'reject'} [options.links='skip'] - As in walkTree().
 * @param {boolean} [options.allowNestedCheckouts=false] - As in walkTree().
 * @returns {string[]} Absolute paths, in the order of the walk.
 */
export function listTree(root, { match = null, skip = null, links = 'skip', allowNestedCheckouts = false } = {}) {
  const files = walkTree(root, { skip, links, allowNestedCheckouts });
  if (!match) return files;
  const matcher = match instanceof RegExp ? new RegExp(match.source, match.flags.replace(/[gy]/g, '')) : match;
  return files.filter((f) => matcher.test(f));
}
