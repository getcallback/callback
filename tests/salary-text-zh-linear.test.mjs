// The "N薪" month count must be read in linear time: Zoho Recruit, Homerun and d.vinci pass free text salary
// fields to parseAnnualCompensation.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAmount, parseAnnualCompensation } from '../engine/providers/_salary-text.mjs';
import { parseZohoSalary } from '../engine/providers/zoho-recruit.mjs';

// Ten times the input may take ten times as long. The large run must also pass one second, for slow runners.
function assertLinear(label, read, build, small = 5000, large = 50000) {
  const time = (n) => {
    const text = build(n);
    const started = performance.now();
    read(text);
    return performance.now() - started;
  };
  const smallRun = Math.max(time(small), 1);
  const largeRun = time(large);
  assert.ok(largeRun < 1000 || largeRun / smallRun < 40,
    `${label} scaled superlinearly: ${Math.round(smallRun)} ms for ${small}, ${Math.round(largeRun)} ms for ${large}`);
}

test('a long run of digits in a Chinese salary string is read in linear time', () => {
  assertLinear('digits after 年薪', parseAnnualCompensation, (n) => `年薪 ${'1'.repeat(n)}`);
  assertLinear('digits after a month count', parseAnnualCompensation, (n) => `13薪 ${'1'.repeat(n)}x`);
  assertLinear('digits in a Zoho salary field', (text) => parseZohoSalary(text), (n) => `年薪 ${'1'.repeat(n)}`);
  assertLinear('separators before the digits', parseAmount, (n) => `年薪 ${'·'.repeat(n)}1`);
});

test('the month count still reads the same', () => {
  const range = (raw) => {
    const got = parseAmount(raw);
    return got && [got.min, got.max];
  };
  assert.deepEqual(range('25-40K·15薪'), [375000, 600000]);
  assert.deepEqual(range('25-40k · 15 薪'), [375000, 600000]);
  assert.deepEqual(range('20-30K*16薪'), [320000, 480000]);
  assert.deepEqual(range('税前月薪 2.5万-4万，13薪'), [325000, 520000]);
  assert.deepEqual(range('25-40K（15薪）'), [375000, 600000]);
  assert.equal(range('25-40K·13薪·15薪'), null);
});
