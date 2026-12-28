// tests/gitignore-symlink-escape.test.mjs: a trailing slash in .gitignore ignores folders only, so a
// linked node_modules (usual in a git worktree) would be committed.

import { spawnSync } from 'child_process';
import { mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail, warn, rmSync, ROOT } from './helpers.mjs';

console.log('\n🔗 .gitignore rules cover a symlink of that name');

{
  const lines = readFileSync(join(ROOT, '.gitignore'), 'utf-8').split('\n').map((l) => l.trim());
  const covers = lines.some((l) => l === 'node_modules');
  const dirOnly = lines.some((l) => l === 'node_modules/');
  if (covers && !dirOnly) pass('.gitignore ignores node_modules whatever its file type');
  else if (dirOnly) fail('.gitignore still carries the directory-only `node_modules/`, so a symlink escapes it');
  else fail('.gitignore has no node_modules rule at all');
}

// Against the file git really reads.
{
  const dir = mkdtempSync(join(tmpdir(), 'gitignore-symlink-'));
  try {
    spawnSync('git', ['init', '-q', '.'], { cwd: dir });
    writeFileSync(join(dir, '.gitignore'), readFileSync(join(ROOT, '.gitignore'), 'utf-8'));
    mkdirSync(join(dir, 'realdir'));

    let linked = true;
    try {
      symlinkSync('realdir', join(dir, 'node_modules'));
    } catch (err) {
      // Windows refuses symlinks without the privilege; the static check still ran.
      linked = false;
      warn(`symlink probe skipped (${err.code}) — the static rule check above still applies`);
    }

    const ask = (p) => spawnSync('git', ['check-ignore', '-q', '--no-index', p], { cwd: dir }).status;

    // Control: the check can say "not ignored".
    if (ask('definitely-not-ignored.txt') === 1) pass('control: check-ignore reports an unignored path as unignored');
    else fail('control failed: check-ignore did not report an unignored path, so the probe below proves nothing');

    if (linked) {
      if (ask('node_modules') === 0) pass('a symlink named node_modules is ignored');
      else fail('a symlink named node_modules is NOT ignored — `git add -A` would stage it');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
