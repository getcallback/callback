// web/ loads liveness-browser.mjs from the core but installs only its own packages, so
// nothing in that import closure may import from npm.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY_POINTS = ['engine/liveness-browser.mjs'];
const BUILTINS = new Set(builtinModules);
const SPECIFIER = /(?:^|[\s;])(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;

function packageImports(entry) {
  const seen = new Set();
  const queue = [resolve(ROOT, entry)];
  const found = [];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(SPECIFIER)) {
      const spec = match[1] ?? match[2] ?? match[3];
      if (spec.startsWith('.')) {
        const target = resolve(dirname(file), spec);
        if (existsSync(target)) queue.push(target);
      } else if (!spec.startsWith('node:') && !BUILTINS.has(spec)) {
        found.push(`${relative(ROOT, file)} imports '${spec}'`);
      }
    }
  }
  return found;
}

for (const entry of ENTRY_POINTS) {
  test(`${entry}: its import closure uses only Node built-ins`, () => {
    assert.deepEqual(packageImports(entry), []);
  });
}
