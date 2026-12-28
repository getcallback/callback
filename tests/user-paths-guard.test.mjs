// The person's files can be in another folder. No script looks for them next to itself: engine/path-resolver.mjs finds them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

const ROOT = join(import.meta.dirname, '..');
const THEIRS = String.raw`(?:data|reports|output|jds|interview-prep|cv\.md|article-digest\.md|portals\.yml|config/profile\.yml)\b`;

function nextToItself(source) {
  const code = source.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
  const roots = [...code.matchAll(/const (\w+) = [^;\n]*(?:import\.meta\.(?:url|dirname)|process\.cwd\(\))/g)].map((m) => m[1]);
  if (roots.length === 0) return [];
  return code.match(new RegExp(String.raw`\b(?:join|resolve)\(\s*(?:${roots.join('|')})\s*,\s*['"]${THEIRS}[^)\n]*`, 'g')) ?? [];
}

test('no script builds a path to the person\'s files from its own place', () => {
  assert.equal(nextToItself("const HERE = dirname(fileURLToPath(import.meta.url));\nconst cv = join(HERE, 'cv.md');").length, 1);
  const found = trackedFiles(ROOT, (rel) => /^(?:engine|agent)\/.*\.mjs$/.test(rel))
    .flatMap((file) => nextToItself(readFileSync(file, 'utf8')).map((line) => `${relative(ROOT, file)}: ${line}`));
  assert.deepEqual(found, []);
});
