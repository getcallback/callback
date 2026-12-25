// A JD salary written with a Swiss apostrophe grouping, a "~" range, a trailing
// € or £, an Indian-grouped ₹ figure, or a currency code the parser did not
// know used to read as no salary, one half of a range, or the wrong magnitude.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount } from '../engine/providers/_salary-text.mjs';

test('parseAmount reads an apostrophe as thousands grouping', () => {
  assert.deepEqual(parseAmount('CHF 120’000 - 150’000'), { min: 120000, max: 150000, mid: 135000 });
  assert.deepEqual(parseAmount("120'000"), { min: 120000, max: 120000, mid: 120000 });
  assert.equal(parseAmount("5'12"), null);
});

test('parseAmount reads ~ as a range connector', () => {
  assert.deepEqual(parseAmount('8,000,000 ~ 12,000,000'), { min: 8000000, max: 12000000, mid: 10000000 });
  assert.deepEqual(parseAmount('¥8,000,000〜¥12,000,000'), { min: 8000000, max: 12000000, mid: 10000000 });
});

