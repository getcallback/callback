// The access control and lock modules stay type-checked: each needs `// @ts-check` and a place in
// web/tsconfig.json. TypeScript is not installed where this runs, so only those two switches are checked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

const WEB_CHECKED = [
  'src/lib/bind-host.mjs',
  'src/lib/origin-guard.mjs',
];

const firstLine = (rel) => readFileSync(join(ROOT, rel), 'utf8').split(/\r?\n/, 1)[0];

test('each checked module opens with // @ts-check', () => {
  for (const rel of [...WEB_CHECKED.map((p) => `web/${p}`), 'engine/lib/dir-lock.mjs']) {
    assert.equal(firstLine(rel), '// @ts-check', `${rel} must start with "// @ts-check" or tsc skips it`);
  }
});

test('web/tsconfig.json includes each checked module', () => {
  const { include } = JSON.parse(readFileSync(join(ROOT, 'web', 'tsconfig.json'), 'utf8'));
  for (const rel of WEB_CHECKED) {
    assert.ok(include.includes(rel), `web/tsconfig.json "include" must list ${rel}`);
  }
});
