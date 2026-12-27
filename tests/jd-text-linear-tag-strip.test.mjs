// tests/jd-text-linear-tag-strip.test.mjs — the script that strips
// a fetched page does it in linear time.
//
// A generic tag strip (`/<[^>]*>/g`, `/<[^>]+>/g`) is quadratic on text with
// many `<` and no closing `>`: each opener scans to the end of the input
// before it fails. The time grows with the square of the length.
//
// It matches `/<[^>]*(>?)/g` (or `/<([^>]*)(>?)/g` for the `+` form) and
// replaces a match only when it closed. A run that never closes is consumed
// once and handed back unchanged, so the later `<` in it are never tried
// again; every other match is the one the old pattern made, so the output is
// the same as before on every input. Keeping `<` out of the tag body (`[^<>]`)
// is also linear, but it changes the output when an attribute value holds a
// `<`, and it made apify's strip-until-nothing-changes loop quadratic on
// nested `<a<a…>>` instead.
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
