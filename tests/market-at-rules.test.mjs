// tests/market-at-rules.test.mjs — the Austria market layer (modes/at/) keeps
// the rules that make Austria different.
//
// Each assertion pins a rule whose loss would silently produce a wrong
// evaluation for an Austrian posting:
//
//   - Austrian pay is quoted monthly and paid 14 times; scoring a monthly
//     figure on a 12- or 13-salary basis understates every offer.
//   - The minimum pay an Austrian posting states (§ 9 (2) GlBG) is a floor.
//     Read as a band, it makes a market-rate role look underpaid.
//   - Thresholds and rates change, so no euro amount or percentage rate is
//     written into the mode files: the agent verifies figures at runtime.
//
// Run:  node --test tests/market-at-rules.test.mjs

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
  // A literal amount or rate here would go stale with the next KV round,
  // threshold update or contribution change. Placeholders like € {amount} are fine.
  for (const name of readdirSync(AT).filter((f) => f.endsWith('.md'))) {
    const hits = read(name).match(/€\s?\d|\d[\d.,]*\s?(?:€|EUR\b|%|percent\b|Prozent\b)/g) ?? [];
    assert.deepEqual(hits, [], `modes/at/${name} hardcodes an amount or rate: ${hits.join(', ')}`);
  }
});
