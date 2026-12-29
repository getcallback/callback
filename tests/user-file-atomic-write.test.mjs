// replaceUserFile() writes a temp file and renames it over the real path: no cut-off file, and a
// symlinked cv.md stays a link.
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

  // The app and the agent do the same: they asked for the change, and it stays read-only for every other program.
  if (IS_WINDOWS) {
    warn('skipping the read-only case on Windows');
  } else {
    const file = join(tmp, 'read-only.yml');
    writeFileSync(file, 'before\n');
    chmodSync(file, 0o444);
    replaceUserFile(file, 'after\n');
    if (readFileSync(file, 'utf8') === 'after\n' && (statSync(file).mode & 0o777) === 0o444) pass('replaceUserFile changes a read-only file and keeps it read-only');
    else fail(`replaceUserFile on a read-only file: ${JSON.stringify(readFileSync(file, 'utf8'))}, mode ${(statSync(file).mode & 0o777).toString(8)}`);
  }

  // A dangling symlink (article-digest.md before its first entry): the link stays, the target is created.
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
