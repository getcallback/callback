// tests/market-at-rules.test.mjs: the rules of modes/at/: pay is monthly and paid 14 times, a stated
// minimum is a floor, and no euro amount or rate is written into the files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const AT = join(ROOT, 'modes', 'at');
const read = (name) => readFileSync(join(AT, name), 'utf-8').replace(/\r\n/g, '\n');
const shared = read('_shared.md');

test('monthly pay is annualised on 14 salaries', () => {
  assert.match(shared, /annual gross = monthly × 14/);
  assert.match(shared, /Never multiply an annual figure/);
});

test('the posting\'s minimum pay is a floor, not a band', () => {
  assert.match(shared, /The salary statement is a floor, not a band/);
  assert.match(shared, /Never treat the minimum as the offer/);
});

test('a missing salary statement is an observation, never a violation', () => {
  assert.match(shared, /Never call it illegal or a violation/);
});

test('no euro amounts or percentage rates are hardcoded in the Austrian mode files', () => {
  // A written amount would go out of date. Placeholders are fine.
  for (const name of readdirSync(AT).filter((f) => f.endsWith('.md'))) {
    const hits = read(name).match(/€\s?\d|\d[\d.,]*\s?(?:€|EUR\b|%|percent\b|Prozent\b)/g) ?? [];
    assert.deepEqual(hits, [], `modes/at/${name} hardcodes an amount or rate: ${hits.join(', ')}`);
  }
});
