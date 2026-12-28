import { resolve, dirname, join, basename } from 'path';
import { fileURLToPath } from 'url';
import { existsSync, readFileSync, realpathSync } from 'fs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * The folder with the person's files: CALLBACK_ROOT or CALLBACK_DATA_DIR, else the one named in .callback-data, else the
 * program's own folder.
 *
 * @returns {string} Absolute path to the data root
 */
function getDataRoot() {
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
      // not readable: the program's own folder
    }
    if (content) {
      return resolve(CODE_ROOT, content);
    }
  }
  return CODE_ROOT;
}

export const getCallbackRoot = getDataRoot;

/**
 * Does CALLBACK_PROFILE name a profile? Comparing paths does not tell: it may name the usual one.
 *
 * @returns {boolean}
 */
export function hasProfileOverride() {
  return Boolean(process.env.CALLBACK_PROFILE?.trim());
}

/**
 * The person's config/profile.yml: under rootDir when it is given, else CALLBACK_PROFILE, else in the data root. A
 * relative CALLBACK_PROFILE counts from the working directory. Every reader of the profile asks here.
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
 * The real path of the tracker, with every symlink resolved. The lock is named after it, so every reader and writer must
 * get it here: /var and /private/var would be two locks for one file.
 * This file imports only fs, path and url, because tests copy it alone.
 */
export function canonicalizeTrackerPath(path) {
  const absolutePath = resolve(path);
  // A tracker that does not exist yet gets the path it will have, or its lock would change its name when it is made.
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
 * The tracker, for reading: CALLBACK_TRACKER, else data/applications.md, else applications.md. A relative CALLBACK_TRACKER
 * counts from the program's folder, not from the working directory.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string} Canonical absolute path to the tracker file
 */
export function resolveTrackerPath(rootDir) {
  return canonicalizeTrackerPath(rawTrackerPath(rootDir));
}

/**
 * The tracker's path with its symlinks. The workspace is read from this one: the real path of a linked `data/` would lead
 * out of the folder.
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
 * The usual list of links, also when CALLBACK_PIPELINE names another.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string}
 */
export function defaultPipelinePath(rootDir) {
  return join(rootDir, 'data', 'pipeline.md');
}

/**
 * The list of links: CALLBACK_PIPELINE as it is given (relative to the working directory), else the usual one.
 *
 * @param {string} rootDir The Callback data root directory
 * @returns {string}
 */
export function resolvePipelinePath(rootDir) {
  return process.env.CALLBACK_PIPELINE?.trim() || defaultPipelinePath(rootDir);
}

/**
 * The tracker, for writing: CALLBACK_TRACKER, else data/applications.md. The file need not exist.
 * Without CALLBACK_TRACKER its links are not followed: use canonicalizeTrackerPath() before you lock it.
 *
 * @param {string} root The Callback data root directory
 * @returns {string} Absolute path to the tracker file for writing
 */
export function resolveTrackerPathForWrite(root) {
  const env = process.env.CALLBACK_TRACKER?.trim();
  if (env) {
    return canonicalizeTrackerPath(resolve(CODE_ROOT, env));
  }
  return join(root, 'data/applications.md');
}
