// parseCompText reads the pay period a posting states in its own language:
// "R$ 8.000 - R$ 10.000 por mês" is a monthly band, not R$8,000 a year.
// advertised_comp is copied verbatim from the JD, so the words arrive in
// Portuguese, Spanish, German or French.
// Run: node --test tests/comp-fields-local-periods.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compensationPeriod } from '../engine/providers/_salary-text.mjs';

test('the provider classifier reads "pcm" across any dash, and a payroll note does not override "p.a."', () => {
  assert.equal(compensationPeriod('Salary: £2,000 - 2,500 pcm'), 'monthly');
  assert.equal(compensationPeriod('Salary: £2,000 \u2013 2,500 pcm'), 'monthly');
  assert.equal(compensationPeriod('Salary: £2,000 \u2014 2,500 pcm'), 'monthly');
  assert.equal(compensationPeriod('£3,000 per calendar month'), 'monthly');
  assert.equal(compensationPeriod('£45,000 p.a. (paid per calendar month)'), 'annual');
  assert.equal(compensationPeriod('Band 3 \u2014 4 PCM Engineer £45,000'), null);
});

test('a code on the top of a range that opens with a sign may be lower case', () => {
  assert.equal(compensationPeriod('£2,000 - 2,500 gbp pcm'), 'monthly');
  assert.equal(compensationPeriod('£2,000 \u2013 2,500 gbp pcm'), 'monthly');
  assert.equal(compensationPeriod('£2,000 \u2014 2,500 gbp pcm'), 'monthly');
  assert.equal(compensationPeriod('£2,000 to 2,500 gbp per calendar month'), 'monthly');
  // An unsigned range still needs an upper-case code, and the code must be a currency.
  assert.equal(compensationPeriod('2,000 - 2,500 gbp pcm'), null);
  assert.equal(compensationPeriod('2,000 - 2,500 GBP pcm'), 'monthly');
  assert.equal(compensationPeriod('£2,000 - 2,500 abc pcm'), null);
});

