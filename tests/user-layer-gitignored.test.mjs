// Every user-layer path must be git-ignored, or `git add .` can stage a CV into a fork.

import { spawnSync } from 'child_process';
import { copyFileSync, lstatSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { USER_PATHS } from '../engine/lib/user-paths.mjs';
import { pass, fail, warn, ROOT, hermeticGitRunner } from './helpers.mjs';

/**
 * check-ignore exits 1 for "not ignored" and 128 for a pathspec beyond a symlink, which is
 * not a verdict (--no-index does not help).
 *
 * @param {string} probe - Repo-relative path to test.
 * @returns {{verdict: 'ignored'|'not-ignored'|'unanswerable', stderr: string}}
 */
function checkIgnore(probe) {
  const r = spawnSync('git', ['check-ignore', '-q', '--no-index', probe], { cwd: ROOT, encoding: 'utf-8' });
  if (r.status === 0) return { verdict: 'ignored', stderr: '' };
  if (r.status === 1) return { verdict: 'not-ignored', stderr: '' };
  const stderr = (r.stderr || r.error?.message || `git exited ${r.status}`).trim();
  return { verdict: 'unanswerable', stderr };
}

/**
 * lstat: the link itself, not what it points at.
 *
 * @param {string} rel - Repo-relative path.
 * @returns {boolean}
 */
function isSymlink(rel) {
  try {
    return lstatSync(join(ROOT, rel)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The outermost symlink on the way to `rel`: git stops at the first one.
 *
 * @param {string} rel - Repo-relative path.
 * @returns {string|null}
 */
function symlinkedAncestor(rel) {
  const parts = rel.split('/').filter(Boolean);
  for (let i = 1; i <= parts.length; i += 1) {
    const prefix = parts.slice(0, i).join('/');
    if (isSymlink(prefix)) return prefix;
  }
  return null;
}

/**
 * When git refuses a path beyond a symlink, ask about the link: it decides what
 * `git add .` stages there.
 *
 * @param {string} probe - Repo-relative path to test.
 * @returns {{verdict: 'ignored'|'not-ignored'|'unanswerable', stderr: string, via: string|null}}
 */
function checkIgnoreThroughSymlinks(probe) {
  const direct = checkIgnore(probe);
  if (direct.verdict !== 'unanswerable') return { ...direct, via: null };

  const ancestor = symlinkedAncestor(probe);
  if (!ancestor) return { ...direct, via: null };

  return { ...checkIgnore(ancestor), via: ancestor };
}

console.log('\n🔒 user-layer files are git-ignored');

{
  const paths = USER_PATHS;

  for (const p of paths) {
    // A directory is probed with a file inside it.
    const entry = p.endsWith('/') ? p.slice(0, -1) : p;
    const probe = p.endsWith('/') ? `${p}__gitignore_probe__.md` : p;
    const first = checkIgnore(probe);

    if (first.verdict === 'ignored') {
      pass(`${p} is git-ignored`);
      continue;
    }
    if (first.verdict === 'not-ignored') {
      fail(`${p} is in engine/lib/user-paths.mjs but is NOT git-ignored — personal data could be committed`);
      continue;
    }

    if (!isSymlink(entry)) {
      fail(`${p}: git check-ignore could not answer — ${first.stderr}`);
      continue;
    }

    const link = checkIgnore(entry);
    if (link.verdict === 'ignored') {
      pass(`${p} is git-ignored (symlinked out of the repo; checked the link entry itself)`);
    } else if (link.verdict === 'not-ignored') {
      // Only a warning: staging a symlink commits its target path, not the data. `data/*` does
      // not match a `data` link.
      warn(`${p} is symlinked out of the repo and the link entry itself is NOT ignored — `
        + `\`git add .\` would commit the link (its target path, not your data). `
        + `Add a rule matching the entry itself, e.g. \`/${entry}\` alongside \`${entry}/*\`.`);
    } else {
      fail(`${p}: git check-ignore could not answer for the link entry either — ${link.stderr}`);
    }
  }
}

// safe-write.ts names backups `cv.md.bak-<timestamp>`, which `*.bak` does not match.
const timestampedBackupProbes = [
  'cv.md.bak-2026-08-05T16-55-08-641Z',
  'config/profile.yml.bak-2026-08-05T16-55-08-641Z',
  'portals.yml.bak-2026-08-05T16-55-08-641Z',
  'cv.md.bak10',
];

for (const path of timestampedBackupProbes) {
  const { verdict, stderr } = checkIgnore(path);
  if (verdict === 'ignored') pass(`${path} is git-ignored`);
  else if (verdict === 'not-ignored') fail(`${path} is NOT git-ignored — a timestamped backup could expose PII`);
  else fail(`${path}: git check-ignore could not answer — ${stderr}`);
}

// Temp files of an atomic write stay behind when the rename fails, with the same PII.
// The last shape is an older one.
const atomicWriteTempProbes = [
  '.cv.md.4821.1755900000000.1e0d6a0e-1b7c-4a1a-9f4a-7c1d2b3e4f56.tmp',
  '.applications.md.4821.1755900000000.1e0d6a0e.tmp',
  'cv.md.tmp-4821-1e0d6a0e-1b7c-4a1a-9f4a-7c1d2b3e4f56',
  'config/profile.yml.tmp-4821-1e0d6a0e',
  'portals.yml.tmp-4821-1e0d6a0e',
];

for (const path of atomicWriteTempProbes) {
  const { verdict, stderr } = checkIgnore(path);
  if (verdict === 'ignored') pass(`${path} is git-ignored`);
  else if (verdict === 'not-ignored') fail(`${path} is NOT git-ignored — a leaked atomic-write temp file holds the same PII as the original`);
  else fail(`${path}: git check-ignore could not answer — ${stderr}`);
}

// resolveTrackerPath() falls back to <root>/applications.md, and the SQLite index follows
// it. A relative CALLBACK_ROOT puts both in a subfolder, so a root-anchored rule is not enough.
const rootLayoutTrackerProbes = [
  'applications.md',
  'follow-ups.md',
  'career-data/applications.md',
  'career-data/follow-ups.md',
  'career-data/data/applications.md',
];

for (const path of rootLayoutTrackerProbes) {
  const { verdict, stderr } = checkIgnore(path);
  if (verdict === 'ignored') pass(`${path} is git-ignored`);
  else if (verdict === 'not-ignored') fail(`${path} is NOT git-ignored — the tracker holds the user's entire job search`);
  else fail(`${path}: git check-ignore could not answer — ${stderr}`);
}

const derivedIndexLocations = [
  'applications',                // legacy layout: tracker markdown in the root
  'data/applications',           // standard layout
  'career-data/applications',    // a relative CALLBACK_ROOT / .callback-data root
];
const derivedIndexProbes = derivedIndexLocations.flatMap(
  (base) => ['.db', '.db-wal', '.db-shm'].map((suffix) => `${base}${suffix}`),
);

for (const path of derivedIndexProbes) {
  const { verdict, stderr, via } = checkIgnoreThroughSymlinks(path);
  if (verdict === 'ignored') {
    pass(via ? `${path} is git-ignored (reached through the ${via} symlink; checked that entry)` : `${path} is git-ignored`);
  } else if (verdict === 'not-ignored' && via) {
    warn(`${path} sits behind the ${via} symlink and that entry is NOT ignored — `
      + `\`git add .\` would commit the link, not the index. Add a rule matching the entry itself, e.g. \`/${via}\`.`);
  } else if (verdict === 'not-ignored') {
    fail(`${path} is NOT git-ignored — the derived index holds the same PII as the tracker`);
  } else {
    fail(`${path}: git check-ignore could not answer — ${stderr}`);
  }
}

// Exported copies of reports and CVs. Rules are root-anchored (the docs/ probe), and the
// uppercase probes pin the casing. A throwaway repository, so that a contributor's global
// excludes and a symlinked reports/ cannot change the answer.
const exportedCopyProbes = [
  'reports/001-acme-2026-11-06.pdf',
  'reports/001-acme-2026-11-06.html',
  'reports/superseded/001-acme-2026-11-06.pdf',
  'cv.pdf',
  'resume.pdf',
  'cv.docx',
  'CV.PDF',
  'Resume.Docx',
  'templates/cv-jane-acme.html',
  'templates/cover-jane-acme.html',
];
const committableProbes = ['reports/.gitkeep', 'docs/__gitignore_probe__.pdf', 'templates/cv-template.html', 'templates/one-page/cv-template.one-page.html'];

const rulesRepo = mkdtempSync(join(tmpdir(), 'callback-gitignore-rules-'));
try {
  const g = hermeticGitRunner(rulesRepo, { stdio: ['pipe', 'pipe', 'pipe'] });
  g('init', '--quiet');
  g('config', 'core.ignorecase', 'false');
  copyFileSync(join(ROOT, '.gitignore'), join(rulesRepo, '.gitignore'));

  /**
   * check-ignore in the rules repository: exit 0 ignored, 1 not ignored.
   *
   * @param {string} probe - Repo-relative path to test.
   * @returns {{verdict: 'ignored'|'not-ignored'|'unanswerable', stderr: string}}
   */
  const checkRule = (probe) => {
    try {
      g('check-ignore', '-q', '--no-index', probe);
      return { verdict: 'ignored', stderr: '' };
    } catch (err) {
      if (err.status === 1) return { verdict: 'not-ignored', stderr: '' };
      return { verdict: 'unanswerable', stderr: String(err.stderr || err.message).trim() };
    }
  };

  for (const path of exportedCopyProbes) {
    const { verdict, stderr } = checkRule(path);
    if (verdict === 'ignored') pass(`${path} is git-ignored`);
    else if (verdict === 'not-ignored') fail(`${path} is NOT git-ignored — it holds the same PII as the report or CV it was exported from`);
    else fail(`${path}: git check-ignore could not answer — ${stderr}`);
  }

  for (const path of committableProbes) {
    const { verdict, stderr } = checkRule(path);
    if (verdict === 'not-ignored') pass(`${path} stays committable`);
    else if (verdict === 'ignored') fail(`${path} is git-ignored — a rule meant for user data swallowed a system path`);
    else fail(`${path}: git check-ignore could not answer — ${stderr}`);
  }
} catch (err) {
  fail(`exported-copy ignore probes crashed: ${err.stack || err.message}`);
} finally {
  rmSync(rulesRepo, { recursive: true, force: true });
}

// An interrupted test-all.mjs leaves a large sandbox copy in the repo root.
const scratchProbes = [
  '.tmp-script-test-abc123/AGENTS.md',
  '.tmp-script-test-abc123/nested/deep/file.mjs',
];

for (const path of scratchProbes) {
  const { verdict, stderr } = checkIgnore(path);
  if (verdict === 'ignored') pass(`${path} is git-ignored`);
  else if (verdict === 'not-ignored') fail(`${path} is NOT git-ignored — an interrupted test run leaves it stageable`);
  else fail(`${path}: git check-ignore could not answer — ${stderr}`);
}
