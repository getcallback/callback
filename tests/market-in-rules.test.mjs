// tests/market-in-rules.test.mjs — the India market layer (modes/in/) keeps
// the rules that make it different from the English defaults.
//
// Each assertion pins a rule whose loss would silently produce a wrong
// evaluation for an Indian posting:
//
//   - Indian postings quote CTC. Read as take-home pay, it overstates every
//     offer and makes a cross-market comparison wrong.
//   - Fresher postings name eligible batches. A batch outside a required list
//     is a critical gap with an HR question.
//   - Rates, ceilings and tax figures change, so no rupee amount or percentage
//     rate is written into these files: the agent verifies them at runtime.
//
// Run:  node --test tests/market-in-rules.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const IN = join(ROOT, 'modes', 'in');
const read = (name) => readFileSync(join(IN, name), 'utf-8').replace(/\r\n/g, '\n');
const shared = read('_shared.md');

test('CTC is never presented as take-home pay', () => {
  assert.match(shared, /\*\*Never present CTC as take-home pay\*\*/);
  assert.match(shared, /Never estimate in-hand pay from memory/);
});

test('a batch outside the posting\'s required list is a critical Block B row with an HR question', () => {
  assert.match(shared, /A year outside a list the posting makes a requirement \("only", "eligible batches"\) is a `critical` row in Block B/);
  assert.match(shared, /Is the \{year\} batch eligible for this role\?/);
});

test('the candidate\'s stage is decided before Block A', () => {
  assert.match(shared, /### Which stage rules apply/);
  assert.match(shared, /less than 12 months of full-time work after graduation/);
});

test('identity numbers are never asked for or written', () => {
  assert.match(read('apply.md'), /\*\*Aadhaar, PAN, bank, passport, UAN:\*\* never fill these in/);
});

test('no rupee amounts or percentage rates are hardcoded in the Indian mode files', () => {
  // A literal amount or rate here would go stale with the next budget, EPFO
  // notification or labour-code rule. Placeholders like ₹ {amount} are fine.
  for (const name of readdirSync(IN).filter((f) => f.endsWith('.md'))) {
    const hits = read(name).match(/₹\s?\d|\b(?:Rs\.?|INR)\s?\d|\d[\d.,]*\s?(?:₹|INR\b|%|percent\b|lakhs?\b|crores?\b|LPA\b)/gi) ?? [];
    assert.deepEqual(hits, [], `modes/in/${name} hardcodes an amount or rate: ${hits.join(', ')}`);
  }
});

