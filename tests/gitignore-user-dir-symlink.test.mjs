// A person's folders can be links to storage outside the checkout, and git must not stage the link.

import { spawnSync } from 'child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail, warn, rmSync, ROOT } from './helpers.mjs';

console.log('\n🔗 user-layer directory rules cover symlinks without hiding placeholders');

const names = ['data', 'output', 'jds', 'documents', 'writing-samples'];
const lines = readFileSync(join(ROOT, '.gitignore'), 'utf-8').split(/\r?\n/).map((line) => line.trim());

// The rule without a slash also ignores a link. `!name/` takes back a real directory only,
// and without it every negation below the directory stops applying.
for (const name of names) {
  const ignore = lines.indexOf(`/${name}`);
  const dirOnly = lines.includes(`/${name}/`);
  if (ignore !== -1 && !dirOnly) pass(`${name} ignores the root entry without a directory-only rule`);
  else fail(`${name} needs an un-slashed /${name} rule`);
}

const dir = mkdtempSync(join(tmpdir(), 'gitignore-user-dir-link-'));
try {
  spawnSync('git', ['init', '-q', '.'], { cwd: dir });
  writeFileSync(join(dir, '.gitignore'), readFileSync(join(ROOT, '.gitignore'), 'utf-8'));
  mkdirSync(join(dir, 'target'));
  const ask = (path) => spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: dir }).status;

  if (ask('definitely-not-ignored.txt') === 1) pass('control: check-ignore reports an unignored path as unignored');
  else fail('control failed: check-ignore did not report an unignored path as unignored');

  for (const name of names) {
    // 'dir', never 'junction': git reads a junction as a real directory. lstat checks what was made.
    let link = null;
    try {
      symlinkSync('target', join(dir, name), 'dir');
      link = lstatSync(join(dir, name));
    } catch (err) {
      warn(`${name} symlink probe skipped (${err.code}) — static rule check still applies`);
    }
    if (link && !link.isSymbolicLink()) {
      warn(`${name} symlink probe skipped (created a non-symlink) — static rule check still applies`);
    } else if (link) {
      if (ask(name) === 0) pass(`symlink named ${name} is ignored`);
      else fail(`symlink named ${name} is NOT ignored — git add could stage it`);
    }
  }

  // .gitignore does not untrack these.
  const trackedPlaceholders = [
    'data/.gitkeep', 'data/offers/.gitkeep', 'data/parser-output/.gitkeep',
    'output/.gitkeep', 'jds/.gitkeep',
  ];
  for (const path of trackedPlaceholders) {
    const result = spawnSync('git', ['ls-files', '--error-unmatch', '--', path], { cwd: ROOT, encoding: 'utf-8' });
    if (result.status === 0) pass(`${path} remains tracked`);
    else fail(`${path} is no longer tracked`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// git exits 128 for a path below a linked directory, so real directories are probed here.
const contentDir = mkdtempSync(join(tmpdir(), 'gitignore-user-dir-content-'));
try {
  spawnSync('git', ['init', '-q', '.'], { cwd: contentDir });
  writeFileSync(join(contentDir, '.gitignore'), readFileSync(join(ROOT, '.gitignore'), 'utf-8'));
  const contentProbes = [
    ['data', 'generated.json'],
    ['output', 'generated.txt'],
    ['jds', 'generated.md'],
    ['documents', 'private.pdf'],
    ['writing-samples', 'letter.md'],
  ];
  for (const [name, filename] of contentProbes) {
    mkdirSync(join(contentDir, name));
    writeFileSync(join(contentDir, name, filename), 'generated');
    const path = `${name}/${filename}`;
    const result = spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: contentDir });
    if (result.status === 0) pass(`${path} is ignored`);
    else fail(`${path} has unexpected ignore status ${result.status}`);
  }
} finally {
  rmSync(contentDir, { recursive: true, force: true });
}

// A tracked file proves nothing about the patterns, so --no-index asks them directly.
{
  const probe = mkdtempSync(join(tmpdir(), 'gitignore-user-dir-negations-'));
  try {
    spawnSync('git', ['init', '-q', '.'], { cwd: probe });
    writeFileSync(join(probe, '.gitignore'), readFileSync(join(ROOT, '.gitignore'), 'utf-8'));
    const ignored = (path) =>
      spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: probe }).status === 0;

    if (ignored('data/whatever-the-user-wrote.md')) {
      pass('control: real user content under data/ is still ignored');
    } else {
      fail('control failed: data/ content is not ignored, so the probe proves nothing');
    }

    const scaffolds = [
      'data/.gitkeep', 'data/offers/.gitkeep', 'data/parser-output/.gitkeep',
      'output/.gitkeep', 'jds/.gitkeep',
    ];
    const claimed = scaffolds.filter(ignored);
    if (claimed.length === 0) {
      pass('every system scaffold survives the anchored rule as an un-ignored path');
    } else {
      fail(`the anchored rule switched off the negations for: ${claimed.join(', ')}`);
    }
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}
