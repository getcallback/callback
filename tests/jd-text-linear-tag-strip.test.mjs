// The tag strip must be linear: `/<[^>]*>/g` is quadratic on many `<` with no `>`. It matches `<[^>]*(>?)` and
// replaces only closed ones, so the output is unchanged. `[^<>]` would change it for a `<` in an attribute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FILES = ['engine/lib/jd-page-fetch.mjs'];

test('no generic tag strip in these files has the quadratic <[^>]*> or <[^>]+> shape', () => {
  const offenders = [];
  for (const file of FILES) {
    readFileSync(join(ROOT, file), 'utf8').split('\n').forEach((line, i) => {
      if (line.trimStart().startsWith('//') || line.trimStart().startsWith('*')) return;
      if (/<\[\^>\][*+]>/.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(offenders, [],
    `replace /<[^>]*(>?)/g with (tag, close) => (close ? r : tag), so an unclosed "<" cannot make the strip quadratic:\n${offenders.join('\n')}`);
});
