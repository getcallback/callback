// The posting-api nests pay in tiers[].components[]; the shape is from a live payload.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCompensation } from '../../engine/providers/ashby.mjs';

const salary = (over = {}) => ({
  id: 'feaef96f-559f-4df8-a38c-3eee072a8d74',
  summary: '$128K - $180K • Offers Equity',
  compensationType: 'Salary',
  interval: '1 YEAR',
  currencyCode: 'USD',
  minValue: 128000,
  maxValue: 180000,
  ...over,
});

const equity = (over = {}) => ({
  id: 'a1',
  summary: 'Offers Equity',
  compensationType: 'EquityPercentage',
  interval: 'NONE',
  currencyCode: null,
  minValue: null,
  maxValue: null,
  ...over,
});

const jobWith = (components, tierOver = {}) => ({
  compensation: {
    compensationTierSummary: '$128K – $180K • Offers Equity',
    scrapeableCompensationSalarySummary: '$128K - $180K',
    compensationTiers: [{ id: 't1', tierSummary: '$128K – $180K', components, ...tierOver }],
  },
});

test('reads the salary range from compensationTiers[].components[]', () => {
  const result = parseCompensation(jobWith([salary(), equity()]));
  assert.equal(result.min, 128000);
  assert.equal(result.max, 180000);
  assert.equal(result.currency, 'USD');
});

test('does not mistake an equity component for the salary range', () => {
  // EquityPercentage has no min/max.
  const result = parseCompensation(jobWith([equity(), salary()]));
  assert.equal(result.min, 128000);
  assert.equal(result.max, 180000);
});

test('an equity-only tier has no salary to report', () => {
  assert.equal(parseCompensation(jobWith([equity()])), null);
});

test('picks the widest band when a tier carries several salary components', () => {
  const narrow = salary({ minValue: 140000, maxValue: 150000, currencyCode: 'USD' });
  const wide = salary({ minValue: 128000, maxValue: 180000, currencyCode: 'USD' });
  const result = parseCompensation(jobWith([narrow, wide]));
  assert.equal(result.min, 128000);
  assert.equal(result.max, 180000);
});

test('annualizes a non-year interval from a component', () => {
  const hourly = salary({ interval: '1 HOUR', minValue: 50, maxValue: 70 });
  const result = parseCompensation(jobWith([hourly]));
  assert.equal(result.min, 50 * 2080);
  assert.equal(result.max, 70 * 2080);
});

test('tiers spread across several entries are all considered', () => {
  const job = {
    compensation: {
      compensationTiers: [
        { id: 't1', components: [equity()] },
        { id: 't2', components: [salary()] },
      ],
    },
  };
  const result = parseCompensation(job);
  assert.equal(result.min, 128000);
  assert.equal(result.max, 180000);
});

test('the flat shape still parses, so existing callers are unaffected', () => {
  const flat = parseCompensation({
    compensation: { interval: '1 YEAR', minValue: 90000, maxValue: 110000, currency: 'EUR' },
  });
  assert.equal(flat.min, 90000);
  assert.equal(flat.max, 110000);
  assert.equal(flat.currency, 'EUR');
});

test('a malformed tier degrades to null rather than throwing', () => {
  assert.equal(parseCompensation({ compensation: { compensationTiers: 'nope' } }), null);
  assert.equal(parseCompensation({ compensation: { compensationTiers: [null] } }), null);
  assert.equal(
    parseCompensation(jobWith([salary({ minValue: 'abc', maxValue: null })])),
    null,
  );
});

test('an unknown interval on a component is rejected', () => {
  assert.equal(parseCompensation(jobWith([salary({ interval: '7 MOON' })])), null);
});

test('a nested component with no interval is rejected, not assumed yearly', () => {
  // Defaulting a missing interval to 1 YEAR would annualize a monthly figure.
  assert.equal(parseCompensation(jobWith([salary({ interval: undefined })])), null);
  assert.equal(parseCompensation(jobWith([salary({ interval: '' })])), null);
});

test('only a Salary component is read, so an equity number is never the range', () => {
  // A bonus component must not be read as the annual band.
  const bonus = {
    id: 'b1',
    summary: '10% bonus',
    compensationType: 'Bonus',
    interval: '1 YEAR',
    currencyCode: 'USD',
    minValue: 500000,
    maxValue: 900000,
  };
  const result = parseCompensation(jobWith([salary(), bonus]));
  assert.equal(result.min, 128000);
  assert.equal(result.max, 180000);

  assert.equal(parseCompensation(jobWith([bonus, equity()])), null);
});

test('the flat shape keeps its 1 YEAR default', () => {
  const flat = parseCompensation({ compensation: { minValue: 80000, maxValue: 100000, currency: 'EUR' } });
  assert.equal(flat.min, 80000);
  assert.equal(flat.max, 100000);
});

test('a wider component with an unusable interval does not mask a readable one', () => {
  // A wider component with an unknown interval must not beat a readable narrower one.
  const wide = salary({ minValue: 100000, maxValue: 200000, interval: 'BIWEEKLY' });
  const narrow = salary({ minValue: 120000, maxValue: 150000, interval: '1 YEAR' });

  for (const [label, comps] of [['widest first', [wide, narrow]], ['narrowest first', [narrow, wide]]]) {
    const result = parseCompensation(jobWith(comps));
    assert.equal(result?.min, 120000, `the readable component must win (${label})`);
    assert.equal(result?.max, 150000, `the readable component must win (${label})`);
  }
});

test('a nested set with no readable interval at all still refuses', () => {
  // Nested components get no default interval; the flat shape does.
  assert.equal(
    parseCompensation(jobWith([salary({ minValue: 100000, maxValue: 200000, interval: 'BIWEEKLY' })])),
    null,
  );
  assert.equal(
    parseCompensation(jobWith([salary({ minValue: 90000, maxValue: 95000, interval: '' })])),
    null,
  );
});

test('a wider component with no interval does not mask a readable narrower one', () => {
  // Nor may one with no interval. Spread by hand: salary() would default it to '1 YEAR'.
  const bare = (over = {}) => {
    const c = {compensationType: 'Salary', currencyCode: 'USD', ...over};
    if (!('interval' in over)) delete c.interval;
    return c;
  };

  const variants = [
    ['missing key', bare({minValue: 100000, maxValue: 200000})],
    ['empty string', bare({minValue: 100000, maxValue: 200000, interval: ''})],
    ['whitespace only', bare({minValue: 100000, maxValue: 200000, interval: '   '})],
    ['explicit null', bare({minValue: 100000, maxValue: 200000, interval: null})],
    ['unknown word', bare({minValue: 100000, maxValue: 200000, interval: 'FORTNIGHTLY'})]
  ];

  for (const [label, wide] of variants) {
    const narrow = bare({minValue: 120000, maxValue: 150000, interval: '1 YEAR'});

    for (const [order, comps] of [['widest first', [wide, narrow]], ['narrowest first', [narrow, wide]]]) {
      const result = parseCompensation(jobWith(comps));
      assert.equal(result?.min, 120000, `readable component must win (${label}, ${order})`);
      assert.equal(result?.max, 150000, `readable component must win (${label}, ${order})`);
    }
  }

  assert.equal(parseCompensation(jobWith([bare({minValue: 100000, maxValue: 200000})])), null);
});
