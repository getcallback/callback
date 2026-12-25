// A coding agent loads AGENTS.md whole in every session, so it stays short, and
// CLAUDE.md only imports it. tests/agent-docs-script-refs.test.mjs checks the
// scripts it names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

test('AGENTS.md stays under 60 lines, and CLAUDE.md is one line that imports it', () => {
  assert.ok(read('AGENTS.md').trimEnd().split('\n').length < 60);
  assert.equal(read('CLAUDE.md').trim(), '@AGENTS.md');
});

test('every file and folder AGENTS.md links or names is there', () => {
  const text = read('AGENTS.md');
  const named = [...text.matchAll(/\]\(([^)#]+)\)|`([\w./-]+(?:\/|\.(?:md|mjs|yml)))`/g)].map(([, link, code]) => link ?? code);
  const missing = named.filter((name) => name !== 'data/applications.md' && !existsSync(join(ROOT, name))); // that one is the person's own
  assert.ok(named.length > 10);
  assert.deepEqual(missing, []);
});
