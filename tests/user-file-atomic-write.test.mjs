// tests/user-file-atomic-write.test.mjs — replaceUserFile() replaces a file of
// the user atomically.
//
// A bare writeFileSync overwrites it in place, which truncates
// first: a crash or a full disk mid-write left the only copy empty or cut
// short. The replacement is a temp file renamed over the original, written
// through the real path so a symlinked cv.md stays a symlink, with the
// original's permission bits.
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  lstatSync,
  statSync,
  chmodSync,
  readdirSync,
  mkdirSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail, warn, rmSync } from './helpers.mjs';
import { replaceUserFile } from '../engine/tracker-utils.mjs';

console.log('\nreplaceUserFile replaces a file atomically');

const IS_WINDOWS = process.platform === 'win32';
const tmp = mkdtempSync(join(tmpdir(), 'co-user-file-'));
try {
  // ── 1. replaceUserFile: a new inode, the same content, the same mode ──
  {
    const file = join(tmp, 'portals.yml');
    writeFileSync(file, 'tracked_companies: []\n');
    if (!IS_WINDOWS) chmodSync(file, 0o600);
    const before = statSync(file);
    replaceUserFile(file, 'tracked_companies:\n  - name: Acme\n');
    const after = statSync(file);
    if (readFileSync(file, 'utf8') === 'tracked_companies:\n  - name: Acme\n') pass('replaceUserFile writes the new content');
    else fail(`replaceUserFile content = ${JSON.stringify(readFileSync(file, 'utf8'))}`);
    if (IS_WINDOWS) {
      warn('skipping inode/mode checks on Windows');
    } else {
      if (after.ino !== before.ino) pass('replaceUserFile renames a new file into place instead of truncating the original');
      else fail('replaceUserFile wrote the original file in place (same inode)');
      if ((after.mode & 0o777) === 0o600) pass('replaceUserFile keeps the original permission bits');
      else fail(`replaceUserFile mode = ${(after.mode & 0o777).toString(8)}, expected 600`);
    }
    const leftovers = readdirSync(tmp).filter((f) => f.endsWith('.tmp'));
    if (leftovers.length === 0) pass('replaceUserFile leaves no temp file behind');
    else fail(`replaceUserFile left temp files: ${leftovers.join(', ')}`);
  }

  // ── 1a. A read-only file is refused, as the in-place write refused it. A
  //    rename needs only the directory to be writable, so without the check
  //    the file would be replaced.
  {
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
    if (IS_WINDOWS || isRoot) {
      warn('skipping the read-only case (Windows or root: mode bits do not deny the write)');
    } else {
      const file = join(tmp, 'read-only-cv.md');
      writeFileSync(file, '# Locked\n');
      chmodSync(file, 0o444);
      let threw = null;
      try { replaceUserFile(file, '# Changed\n'); } catch (e) { threw = e; }
      if (threw && ['EACCES', 'EPERM'].includes(threw.code) && readFileSync(file, 'utf8') === '# Locked\n') {
        pass('replaceUserFile refuses a read-only file and leaves it unchanged');
      } else {
        fail(`replaceUserFile on a read-only file: threw=${threw?.code}, content=${JSON.stringify(readFileSync(file, 'utf8'))}`);
      }
      chmodSync(file, 0o644);
    }
  }

  // ── 1b. A dangling symlink (article-digest.md before its first entry): the
  //    link stays and its target is created, as an in-place write would do.
  {
    const dir = join(tmp, 'dangling');
    mkdirSync(dir);
    const link = join(dir, 'article-digest.md');
    let linked = false;
    try { symlinkSync(join('targets', 'digest.md'), link); linked = true; } catch (e) { warn(`skipping the dangling-symlink case: ${e.code || e.message}`); }
    if (linked) {
      mkdirSync(join(dir, 'targets'));
      replaceUserFile(link, '# Article Digest\n');
      if (lstatSync(link).isSymbolicLink() && readFileSync(join(dir, 'targets', 'digest.md'), 'utf8') === '# Article Digest\n') {
        pass('replaceUserFile creates a dangling symlink\'s target and keeps the link');
      } else {
        fail(`replaceUserFile replaced the dangling symlink (isSymbolicLink=${lstatSync(link).isSymbolicLink()})`);
      }
    }
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
