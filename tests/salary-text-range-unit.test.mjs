// A unit on one bound ("80-90k") must not scale a bound already written in full.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAmount, parseAnnualCompensation } from '../engine/providers/_salary-text.mjs';
const bounds = (text) => {
  const amount = parseAmount(text);
  return amount && [amount.min, amount.max];
};

test('a bound written out in full keeps its own value', () => {
  for (const [text, min, max] of [
    ['$90,000 - 120k', 90000, 120000],
    ['$90,000 - $120k', 90000, 120000],
    ['$90k - 120,000', 90000, 120000],
    ['€90.000 - 120k', 90000, 120000],
    ['120000 - 150k', 120000, 150000],
    ['$900,000 - 1.2M', 900000, 1200000],
    ['8,00,000 - 12 LPA', 800000, 1200000],
    ['950 - 1.1k', 950, 1100],
    ['6000-1万', 6000, 10000],
    ['8000-1.2万', 8000, 12000],
    // 万 takes a plain decimal only.
    ['6,000-1万', 6000, 10000],
    ['8,000-1.2万', 8000, 12000],
    ['0k-120000', 0, 120000],
  ]) {
    assert.deepEqual(bounds(text), [min, max], text);
  }
});

test('a bound with no unit still takes the other bound\'s unit', () => {
  for (const [text, min, max] of [
    ['80-90k', 80000, 90000],
    ['80 - 90k', 80000, 90000],
    ['100k - 150', 100000, 150000],
    ['1.5 - 2k', 1500, 2000],
    ['$1.2 - 1.5M', 1200000, 1500000],
    ['8-12 LPA', 800000, 1200000],
    ['60-80 万', 600000, 800000],
    ['1.5-2万', 15000, 20000],
    ['25k-3万', 25000, 30000],
  ]) {
    assert.deepEqual(bounds(text), [min, max], text);
  }
  assert.equal(parseAmount('80-90k (in thousands)'), null);
});

test('a yearly band keeps its full bound', () => {
  assert.deepEqual(parseAnnualCompensation('$90,000 - 120k'), { min: 90000, max: 120000, mid: 105000 });
});
