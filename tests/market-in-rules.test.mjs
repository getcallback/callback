// tests/market-in-rules.test.mjs — the India market layer (modes/in/) keeps
// the rules that make it different from the English defaults.
//
// Each assertion pins a rule whose loss would silently produce a wrong
// evaluation for an Indian posting:
//
//   - Indian postings quote CTC. Read as take-home pay, it overstates every
//     offer and makes a cross-market comparison wrong.
//   - Posts for new graduates name eligible batches. A batch outside a required
//     list is a demand they do not meet, to ask about before they spend time.
//   - Rates, ceilings and tax figures change, so no rupee amount or percentage
//     rate is written into these files: the engineer is told where to check.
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
  assert.match(shared, /\*\*Never call a CTC take-home pay\*\*/);
  assert.match(shared, /Never work out in-hand pay yourself/);
});

test('a batch outside the list the post requires is a demand they do not meet, with a question to ask', () => {
  assert.match(shared, /A year outside a list that the post makes a condition \("only", "eligible batches"\) is a demand they do not meet/);
  assert.match(shared, /ask whether their batch is eligible/);
});

test('the law on bonds and on clauses after the job is kept, as a question for a lawyer', () => {
  assert.match(shared, /section 74 of the Indian Contract Act/);
  assert.match(shared, /section 27 of the Indian Contract Act, 1872[\s\S]*a question for a lawyer/);
});

test('identity numbers are never asked for or written', () => {
  assert.match(read('apply.md'), /\*\*Aadhaar, PAN, bank, passport, UAN:\*\* never fill these in/);
  assert.match(shared, /Never ask for, keep or write the number of an identity paper/);
});

test('no rupee amounts or percentage rates are hardcoded in the Indian mode files', () => {
  // A literal amount or rate here would go stale with the next budget, EPFO
  // notification or labour-code rule. Placeholders like ₹ {amount} are fine.
  for (const name of readdirSync(IN).filter((f) => f.endsWith('.md'))) {
    const hits = read(name).match(/₹\s?\d|\b(?:Rs\.?|INR)\s?\d|\d[\d.,]*\s?(?:₹|INR\b|%|percent\b|lakhs?\b|crores?\b|LPA\b)/gi) ?? [];
    assert.deepEqual(hits, [], `modes/in/${name} hardcodes an amount or rate: ${hits.join(', ')}`);
  }
});

