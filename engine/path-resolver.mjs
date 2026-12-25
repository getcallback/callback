import { resolve, dirname, join, basename } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, readFileSync, realpathSync } from 'fs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Returns the resolved Callback data directory root: the User Layer.
 * Priority: process.env.CALLBACK_ROOT or process.env.CALLBACK_DATA_DIR >
 * .callback-data marker file > codebase root (CODE_ROOT).
 *
 * @returns {string} Absolute path to the data root
 */
export function getDataRoot() {
  const env = process.env.CALLBACK_ROOT?.trim() || process.env.CALLBACK_DATA_DIR?.trim();
  if (env) {
    return resolve(CODE_ROOT, env);
  }
  const markerFile = join(CODE_ROOT, '.callback-data');
  if (existsSync(markerFile)) {
    let content = '';
    try {
      content = readFileSync(markerFile, 'utf-8').trim();
    } catch {
      // ignore read errors
    }
    if (content) {
      return resolve(CODE_ROOT, content);
    }
  }
  return CODE_ROOT;
}

/**
 * The data root under its original name, kept so existing callers and copies
 * of this module keep working. New code calls getDataRoot().
 */
export const getCallbackRoot = getDataRoot;

/**
 * True when CALLBACK_PROFILE names a profile. Callers that must tell "an
 * override is set" from "none" use this instead of comparing paths: an override
 * may name the data-root profile itself.
 *
 * @returns {boolean}
 */
export function hasProfileOverride() {
  return Boolean(process.env.CALLBACK_PROFILE?.trim());
}

/**
 * Returns the path to the user's config/profile.yml.
 * Priority: rootDir argument > process.env.CALLBACK_PROFILE > data root.
 * A relative override resolves against the working directory, like the other
 * lane variables (CALLBACK_PORTALS, CALLBACK_PIPELINE, CALLBACK_SCAN_HISTORY).
 *
 * Every reader of the profile resolves it here. The override used to be
 * copied by hand into a handful of modules while the rest built the data-root
 * path themselves, so one install could read two different profiles.
 * A caller that passes its own rootDir has already said which workspace it
 * means, so the environment does not redirect it.
 *
 * @param {string} [rootDir] Explicit workspace root, when the caller has one
 * @returns {string} Path to the profile file: absolute unless the caller passed a relative rootDir
 */
export function getProfilePath(rootDir) {
  if (rootDir) return join(rootDir, 'config', 'profile.yml');
  const override = process.env.CALLBACK_PROFILE?.trim();
  return override ? resolve(override) : join(getCallbackRoot(), 'config', 'profile.yml');
}

/**
 * Canonicalize a tracker path: absolute + realpath (macOS's symlinked tmpdir
 * among others). This must be applied by EVERY resolver of the same tracker:
 * two implementations briefly coexisted, the un-canonicalized one derived
 * different lock paths (/var vs /private/var) for the same file, and shared
 * writer exclusion silently broke. This module is the single source of truth;
 * tracker-utils.mjs re-exports from here so both import paths agree.
 * Deliberately dependency-light (fs/path only): test fixtures copy this file
 * standalone next to the scripts they exercise.
 */
export function canonicalizeTrackerPath(path) {
  const absolutePath = resolve(path);
  // A tracker that does not exist yet (first merge) still gets the identity it
  // will have once created: resolve the nearest existing ancestor and keep the
  // rest as written. Returning the lexical path here made the lock key differ
  // before and after creation whenever an ancestor (e.g. data/) is a symlink.
  let existing = absolutePath;
  const missing = [];
  for (;;) {
    try {
      return join(realpathSync(existing), ...missing);
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return absolutePath;
      missing.unshift(basename(existing));
      existing = parent;
    }
  }
}

/**
 * Returns the canonical path to the tracker applications.md file for reading.
 * Priority: process.env.CALLBACK_TRACKER > root/data/applications.md > root/applications.md.
 * Relative overrides are anchored to this codebase, not cwd or rootDir.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string} Canonical absolute path to the tracker file
 */
export function resolveTrackerPath(rootDir) {
  return canonicalizeTrackerPath(rawTrackerPath(rootDir));
}

/**
 * The tracker path before canonicalization: the lexical location, with no
 * symlink along the path resolved. resolveTrackerPath() realpaths this for the
 * lock key, but workspace derivation uses the raw form instead (see
 * resolveWorkspaceRootFor) so a symlinked `data/` does not realpath the
 * workspace out of the repo.
 * A relative CALLBACK_TRACKER is anchored to this codebase before any
 * consumer derives a workspace or link directory from it.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string} Uncanonicalized tracker path
 */
export function rawTrackerPath(rootDir) {
  const env = process.env.CALLBACK_TRACKER?.trim();
  return env
    ? resolve(CODE_ROOT, env)
    : existsSync(join(rootDir, 'data/applications.md'))
      ? join(rootDir, 'data/applications.md')
      : join(rootDir, 'applications.md');
}

/**
 * The default pipeline inbox, root/data/pipeline.md, whatever lane is set.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string}
 */
export function defaultPipelinePath(rootDir) {
  return join(rootDir, 'data', 'pipeline.md');
}

/**
 * The pipeline inbox: CALLBACK_PIPELINE when set (a lane's own inbox, used
 * as given, so a relative value is relative to the working directory), else
 * the default inbox. engine/lib/pipeline-md.mjs parses what this names.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string}
 */
export function resolvePipelinePath(rootDir) {
  return process.env.CALLBACK_PIPELINE?.trim() || defaultPipelinePath(rootDir);
}

/**
 * Returns the resolved path to the tracker applications.md file for writing.
 * Priority: process.env.CALLBACK_TRACKER > root/data/applications.md.
 * Does not check for file existence, providing a deterministic write target.
 * 
 * @param {string} root The Callback data root directory
 * @returns {string} Absolute path to the tracker file for writing
 */
export function resolveTrackerPathForWrite(root) {
  const env = process.env.CALLBACK_TRACKER?.trim();
  if (env) {
    // Same canonicalization as the read path (see canonicalizeTrackerPath): an
    // un-canonicalized env override derives divergent lock paths on symlinked
    // tmpdirs and breaks shared writer exclusion.
    return canonicalizeTrackerPath(resolve(CODE_ROOT, env));
  }
  return join(root, 'data/applications.md');
}


/**
 * Every batch/batch-state.tsv to take report numbers from. An older version kept
 * the file in the checkout, wherever the data root is. A data root can hold a copy
 * of its own, and the failed rows in it still name reports that must not be
 * merged or handed out again. The runner never copies them into the checkout's
 * file, so both are read: preferring the checkout's once it existed dropped
 * them. In the default layout the two are one file.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string[]} Absolute paths, the checkout's first; a reader skips one that does not exist
 */
export function resolveBatchStatePaths(rootDir) {
  const checkout = join(CODE_ROOT, 'batch', 'batch-state.tsv');
  const dataRoot = resolve(rootDir, 'batch', 'batch-state.tsv');
  return dataRoot === checkout ? [checkout] : [checkout, dataRoot];
}
