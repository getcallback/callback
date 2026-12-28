// Every `*.mjs` that an agent document names must exist: agents act on those paths.
// Only .mjs: other paths may be made at run time or belong to the user.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { listTree } from '../engine/lib/walk-tree.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const AGENT_DOCS = [
  'AGENTS.md', 'CLAUDE.md', 
  'docs/DATA_CONTRACT.md',
  ...listTree(join(ROOT, 'modes'), { match: /\.md$/ })
    .map((path) => relative(ROOT, path))
    .sort(),
];

// Backticked only: prose and code fences may name a script that the user might write.
const MJS_REF = /`([A-Za-z0-9_./-]+\.mjs)`/g;

// The updater does not ship web/, so a CLI install lacks that tree.
function missingScriptRefs(src, root) {
  const webInstalled = existsSync(join(root, 'web'));
  return [...new Set([...src.matchAll(MJS_REF)].map((m) => m[1]))]
    .filter((ref) => !(ref.startsWith('web/') && !webInstalled))
    .filter((ref) => !existsSync(join(root, ref)))
    .sort();
}

for (const doc of AGENT_DOCS) {
  test(`${doc} names no script that does not exist`, () => {
    const path = join(ROOT, doc);
    if (!existsSync(path)) return;   // not every CLI's file ships in every fork
    const src = readFileSync(path, 'utf-8');
    const missing = missingScriptRefs(src, ROOT);
    assert.deepEqual(
      missing,
      [],
      `${doc} names ${missing.length} script(s) that do not exist: ${missing.join(', ')}. `
      + 'An agent reading this will spend a tool call looking for each one.',
    );
  });
}

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'co-agent-doc-script-refs-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
  return root;
}

test('CLI-only installs allow references to the absent optional web tree', (t) => {
  const root = fixture(t);
  writeFileSync(join(root, 'core.mjs'), '');
  assert.deepEqual(missingScriptRefs('`core.mjs` and `web/scripts/optional.mjs`', root), []);
});

test('CLI-only installs still report missing core scripts', (t) => {
  const root = fixture(t);
  assert.deepEqual(
    missingScriptRefs('`missing-core.mjs` and `web/scripts/optional.mjs`', root),
    ['missing-core.mjs'],
  );
});

test('full checkouts still report missing web scripts', (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'web'));
  assert.deepEqual(missingScriptRefs('`web/scripts/missing.mjs`', root), ['web/scripts/missing.mjs']);
});

test('full checkouts accept existing web scripts', (t) => {
  const root = fixture(t);
  mkdirSync(join(root, 'web', 'scripts'), { recursive: true });
  writeFileSync(join(root, 'web', 'scripts', 'present.mjs'), '');
  assert.deepEqual(missingScriptRefs('`web/scripts/present.mjs`', root), []);
});
