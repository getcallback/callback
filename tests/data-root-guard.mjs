// Checks that a test run left the developer's data alone. It sees only what still differs at the end:
// a file overwritten and put back is invisible. No import of helpers.mjs: helpers imports this, and
// the snapshot is taken before the data root is moved.
import { createHash } from 'crypto';
import { existsSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import { walkTree } from '../engine/lib/walk-tree.mjs';

/**
 * The part of `USER_PATHS` (engine/lib/user-paths.mjs) that is fingerprinted, relative to the data
 * root. Entries are files or folders and may be missing.
 */
export const GUARDED_PATHS = [
  '.env',
  'cv.md',
  'article-digest.md',
  'voice-dna.md',
  'portals.yml',
  'config/profile.yml',
  'config/cv-facts.json',
  'config/privacy.yml',
  'config/benchmarks.yml',
  'modes/_profile.md',
  'modes/_custom.md',
  'modes/_brief.md',
  'data',
  'applications.md',
  'status-log.tsv',
  'follow-ups.md',
  'reports',
  'batch/tracker-additions',
  'interview-prep',
  'documents',
  'output',
  'jds',
  'writing-samples',
];

/**
 * The rest of `USER_PATHS`, each with the reason it is not fingerprinted.
 * data-root-guard.test.mjs checks that every user path is in one of the two lists.
 */
export const UNGUARDED_USER_PATHS = {
  '.callback-web': "the dashboard's run logs and memory under the data root, written whenever it is in use: a suite run beside an open dashboard would report it every time",
};

/** The marker beside the code that moves the data root: left stale, it sends every script to an empty folder. */
export const MARKER_FILE = '.callback-data';

// Content, through any link.
function fingerprint(abs) {
  return createHash('sha256').update(readFileSync(abs)).digest('hex');
}

/**
 * Fingerprint the user layer under `dataRoot`, plus the marker in `codeRoot`.
 *
 * @param {string} dataRoot - The data root to protect.
 * @param {string} codeRoot - The checkout, where the marker file lives.
 * @returns {Map<string, string>} Path (`/`-separated, relative to its root) → fingerprint.
 */
export function snapshotDataRoot(dataRoot, codeRoot) {
  const snapshot = new Map();
  const record = (key, abs) => {
    try {
      snapshot.set(key, fingerprint(abs));
    } catch (err) {
      // Recorded, not dropped, so it still differs from a snapshot that had content.
      snapshot.set(key, `unreadable:${err?.code ?? 'error'}`);
    }
  };
  for (const entry of GUARDED_PATHS) {
    const abs = join(dataRoot, entry);
    if (!existsSync(abs)) continue;
    // statSync: a data/ that is a link is walked.
    if (!statSync(abs).isDirectory()) {
      record(entry, abs);
      continue;
    }
    walkTree(abs, {
      // A checkout nested in the user's data is still the user's.
      allowNestedCheckouts: true,
      links: 'follow',
      onFile: (file) => record(relative(dataRoot, file).split(sep).join('/'), file),
    });
  }
  const marker = join(codeRoot, MARKER_FILE);
  if (existsSync(marker)) record(MARKER_FILE, marker);
  return snapshot;
}

/**
 * Every path that differs between two snapshots.
 *
 * @param {Map<string, string>} before
 * @param {Map<string, string>} after
 * @returns {Array<{path: string, change: 'added'|'removed'|'modified'}>} Sorted by path.
 */
export function diffSnapshots(before, after) {
  const drift = [];
  for (const [path, hash] of before) {
    if (!after.has(path)) drift.push({ path, change: 'removed' });
    else if (after.get(path) !== hash) drift.push({ path, change: 'modified' });
  }
  for (const path of after.keys()) {
    if (!before.has(path)) drift.push({ path, change: 'added' });
  }
  return drift.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** How many drifted paths a report lists before it summarises the rest. */
const MAX_LISTED = 20;

/**
 * Render a drift list for the terminal.
 *
 * @param {string} dataRoot - The root the paths are relative to.
 * @param {Array<{path: string, change: string}>} drift - From `diffSnapshots`.
 * @returns {string[]} Lines, unindented.
 */
export function describeDrift(dataRoot, drift) {
  const lines = [`the test run changed the real data root (${dataRoot}):`];
  for (const { path, change } of drift.slice(0, MAX_LISTED)) {
    lines.push(`  ${change.padEnd(8)} ${path}`);
  }
  if (drift.length > MAX_LISTED) lines.push(`  … and ${drift.length - MAX_LISTED} more`);
  lines.push(
    'A suite must write to the scratch data root tests/helpers.mjs pins (SANDBOX_DATA_ROOT), never to this one.',
    'If something else wrote these files while the suite ran (the web UI, an agent, you), run it again.',
  );
  return lines;
}
