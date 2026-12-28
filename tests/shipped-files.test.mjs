// The files that everyone gets are there, and the person's own rules survive an update.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, run, fileExists, ROOT } from './helpers.mjs';

const readFile = (path) => readFileSync(join(ROOT, path), 'utf-8');

console.log('Data contract validation');

// Check system files exist
const systemFiles = [
  'docs/DATA_CONTRACT.md', 'modes/_profile.template.md',
  'templates/states.yml', 'templates/cv-template.html',
];

for (const f of systemFiles) {
  if (fileExists(f)) {
    pass(`System file exists: ${f}`);
  } else {
    fail(`Missing system file: ${f}`);
  }
}

// .gitignore does not take a file out of git that is already in it.
const theirs = ['cv.md', 'portals.yml', 'config/profile.yml', 'modes/_profile.md', 'data/applications.md'];
run('git', ['ls-files', '--', ...theirs]) === '' ? pass('no file of a person is in git') : fail('a file of a person is in git');

console.log('Output language contract');

const profileExample = readFile('config/profile.example.yml').replace(/\r\n/g, '\n');
if (/language:\s*\n(?:\s*#.*\n)*\s*output:\s*["']?en["']?/.test(profileExample)) {
  pass('profile.example.yml documents language.output default');
} else {
  fail('profile.example.yml is missing language.output default');
}

console.log('Custom instructions extension point (modes/_custom.md)');

try {
  // The template MUST ship — it seeds the user file on first run.
  if (existsSync(join(ROOT, 'modes', '_custom.template.md'))) {
    pass('modes/_custom.template.md exists (seed for the user custom-instructions file)');
  } else {
    fail('modes/_custom.template.md is missing — the custom-instructions seed is not shipped');
  }

  // The user file MUST be in USER_PATHS so an update never overwrites the
  // user's house rules — that is the whole point.
  const { USER_PATHS } = await import(pathToFileURL(join(ROOT, 'engine', 'lib', 'user-paths.mjs')).href);
  if (USER_PATHS.includes('modes/_custom.md')) {
    pass('modes/_custom.md is in USER_PATHS (custom rules survive an update)');
  } else {
    fail('modes/_custom.md is NOT in USER_PATHS — custom instructions would be wiped on update');
  }
} catch (e) {
  fail(`custom instructions test crashed: ${e.message}`);
}
