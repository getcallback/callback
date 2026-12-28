// The files that git holds: what the tests that read the whole repository look at.
import { execFileSync } from 'child_process';
import { lstatSync } from 'fs';
import { join } from 'path';

/**
 * Stat failures that mean "this indexed path is not in the working tree", and
 * are therefore skipped rather than fatal. `throwIfNoEntry: false` already
 * suppresses ENOENT; these two are the same condition arriving by a different
 * errno. Every other code is a filesystem this scan could not read, and it ends
 * the scan — see the catch below.
 */
const UNSTATTABLE_SKIP_CODES = new Set(['ENOTDIR', 'EACCES']);

/**
 * Every file `root` TRACKS, as absolute paths, sorted.
 *
 * The index needs no list of folders to skip: `node_modules`, `output/`, `data/`
 * and a half-finished scratch file are left out because git already knows that
 * they are not repository content.
 *
 * Every hand-maintained walker in this repo carried the defect in some
 * form: it scanned directories it should not, it missed newly tracked files
 * under a directory its skip-list excluded, and a green run looked identical
 * either way. A skip-list narrows silently. An index does not.
 *
 * THE INDEX, THOUGH — NOT THE COMMIT, AND NOT THE WORKING TREE. The sharp edge
 * of grading what the repository ships is that a file you have written but not
 * `git add`ed is not yet part of what it ships, so it does not exist to any
 * guard built on this: the new suite that skips its own `main` guard, the new
 * mode file carrying mojibake, the new scanner with a private walk. The guard
 * does not fail on it and does not mention it — it reports a clean sweep of the
 * files that WERE staged, which is the exact shape of green-that-checked-less
 * this module was written to remove, arriving through the fix rather than the
 * bug. It is the deliberate trade and not a defect to route around: the
 * alternative is the skip-list, and the failure lands one `git add` later
 * rather than never. But it means a pre-commit run and a CI run legitimately
 * disagree, and a contributor debugging that discrepancy should find the reason
 * written down here rather than infer it from `ls-files`. Stage first, then
 * trust the guard.
 *
 * `filter` receives the repo-relative path with FORWARD slashes on every
 * platform (`ls-files` emits POSIX separators), so `rel.startsWith('modes/')`
 * is written once rather than per-OS. It is applied before the lstat below, so
 * a caller scoping to a subtree does not pay a stat for the whole tree.
 *
 * Only regular files come back: a symlink, a submodule directory and a path the
 * index names but the tree does not have are each skipped with a warning that
 * says which. See the comment on the loop for why each one is not readable.
 *
 * @param {string} root - Absolute path to a git working tree.
 * @param {(rel: string) => boolean} [filter] - Tested against the relative path.
 * @returns {string[]} Absolute paths, lexicographically sorted.
 */
export function trackedFiles(root, filter = () => true) {
  // What is graded is the INDEX, not the working tree: a file that exists on
  // disk but has not been `git add`ed is invisible to every guard routed through
  // here. CI never sees that case, because it checks out a commit where
  // everything is staged by definition — so the contributor who hits it is
  // always running locally, and `git add` is the fix.
  //
  // Deliberately uncaught. A `git` that cannot run, or a `root` that is not a
  // working tree, is a scan that did not happen — and the one thing this module
  // exists to prevent is a scan that did not happen reading as a scan that
  // passed.
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], {
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // De-duplicated because `ls-files` prints one line PER INDEX STAGE, so a path
  // in an unresolved merge arrives two or three times. Left alone, every hit
  // inside a conflicted file would be reported once per stage and every
  // "n files scanned" figure would be wrong for the duration of the merge.
  const listed = [...new Set(out.split('\0').filter(Boolean))];

  // A repository-local `core.hooksPath` is not consulted here: this shells out to
  // `git ls-files`, which reads the index and runs no hook.
  // Empty is never "nothing to check" — it means this call could not look.
  // `ls-files` exits 0 with no output when run from an untracked directory.
  // Callers filter afterwards, so
  // this is the LISTING being empty, not the caller's slice of it.
  if (listed.length === 0) {
    throw new Error(
      `git ls-files listed no tracked files under ${root} — this scan could not inspect anything. ` +
        'An empty listing usually means the caller is running from an untracked directory ' +
        '(a temp copy, a fixture dir), where git reports nothing and the guard is meaningless.',
    );
  }

  // Only REGULAR FILES are returned, and `lstatSync` rather than `existsSync`
  // is what decides that. The index names three things a caller cannot simply
  // open, and the walkers being replaced here excluded all three for free —
  // `readdirSync` told them what each entry was:
  //
  //   MISSING     Mid-merge the index holds stages for a path the working tree
  //               may not have: a delete/modify conflict whose deletion is the
  //               resolution being accepted, still unstaged, is a `DU` path
  //               that `ls-files` names and `readFileSync` cannot open. An
  //               ordinary state during conflict resolution, not a corrupt
  //               repository — a sparse checkout and an uninitialised
  //               submodule land here too. A guard that crashes while you are
  //               resolving a merge is a guard people learn to skip, which
  //               costs more than the guard was worth.
  //   SYMLINK     `ls-files` lists tracked symlinks, and
  //               `existsSync`/`readFileSync` follow them. Following costs
  //               twice: the target is usually tracked in its own right, so
  //               one offender gets reported once per link, and a link
  //               pointing outside the checkout puts source this repository
  //               does not own under a guard that grades it — the hazard
  //               `isNestedCheckout` exists for.
  //   DIRECTORY   An initialised submodule is a gitlink: one index entry, a
  //               directory on disk. `existsSync` says yes and `readFileSync`
  //               throws EISDIR.
  //
  //   UNSTATTABLE `throwIfNoEntry: false` suppresses ENOENT only. On POSIX the
  //               index naming `a/b` while the tree has `a` as a regular file
  //               throws ENOTDIR, and an unreadable parent directory throws
  //               EACCES. Both are the MISSING case wearing a different errno,
  //               so both are skipped rather than allowed to end the scan.
  //               Windows reports the first of those as ERROR_PATH_NOT_FOUND,
  //               which libuv maps to ENOENT, so there it arrives through the
  //               MISSING branch below instead. Same outcome either
  //               way, which is why the branches share one warning.
  //
  // Skipped LOUDLY in every case, and named with its reason — a scan quietly
  // covering less than it claims is the defect this module is named after.
  const files = [];
  const skipped = [];
  for (const rel of listed) {
    if (!filter(rel)) continue;
    let stat;
    try {
      stat = lstatSync(join(root, rel), { throwIfNoEntry: false });
    } catch (err) {
      // `throwIfNoEntry: false` suppresses ENOENT and nothing else, so the
      // UNSTATTABLE case above still arrives as a throw. Named with the errno,
      // since the reason is the errno.
      //
      // Only the codes that mean "not in the working tree" are survivable. An
      // unrecognised failure — EIO on a failing disk, ENAMETOOLONG, anything
      // else — is a path this scan could not read, and skipping it would turn
      // a scan that could not look into a scan that found nothing. That is the
      // defect this module is named after, so it ends the scan instead.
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
