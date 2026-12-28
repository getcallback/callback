// @ts-check
/**
 * tests/ashby-compensation.test.mjs — the pay an Ashby posting names.
 * Run: node tests/test-all.mjs --only ashby-compensation
 *      Running the file directly prints the same ✅/❌ lines, but a
 *      discovered suite reports through the shared counters and never
 *      exits — so a direct run returns 0 even when assertions fail.
 *
 * Tests cover:
 *   - parseCompensation (Ashby): interval normalization, malformed data, ordering
 */

import { parseCompensation } from '../engine/providers/ashby.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nAshby compensation parsing');

// ── Test runner ──────────────────────────────────────────────────────


function assert(condition, testName) {
  if (condition) pass(testName);
  else fail(testName);
}

function section(name) {
  console.log(`\n━━━ ${name} ━━━`);
}

section('parseCompensation — basic cases');

assert(
  parseCompensation(null) === null,
  'null job → null'
);

assert(
  parseCompensation({}) === null,
  'empty job (no compensation) → null'
);

assert(
  parseCompensation({ compensation: null }) === null,
  'compensation: null → null'
);

assert(
  parseCompensation({ compensation: {} }) === null,
  'compensation: {} (no minValue/maxValue) → null'
);

section('parseCompensation — yearly interval');

{
  const result = parseCompensation({
    compensation: { minValue: 100000, maxValue: 150000, currency: 'usd', interval: '1 YEAR' }
  });
  assert(result != null, 'yearly salary returns non-null');
  assert(result.min === 100000, 'yearly min = 100000');
  assert(result.max === 150000, 'yearly max = 150000');
  assert(result.currency === 'USD', 'currency uppercased to USD');
}

section('parseCompensation — hourly interval (annualization)');

{
  const result = parseCompensation({
    compensation: { minValue: 50, maxValue: 75, currency: 'USD', interval: '1 HOUR' }
  });
  assert(result != null, 'hourly salary returns non-null');
  assert(result.min === 50 * 2080, `hourly min annualized: ${result?.min} = ${50 * 2080}`);
  assert(result.max === 75 * 2080, `hourly max annualized: ${result?.max} = ${75 * 2080}`);
}

{
  // 50-65 USD per hour
  const result = parseCompensation({
    compensation: { minValue: 50, maxValue: 65, currency: 'USD', interval: '1 HOUR' }
  });
  assert(result != null, 'hourly 50-65 USD returns non-null');
  assert(result.min === 104000, 'hourly min annualized to 104000');
  assert(result.max === 135200, 'hourly max annualized to 135200');
  assert(result.currency === 'USD', 'currency is USD');
  assert(result.period === 'hour', 'period is "hour"');
  assert(result.posted?.min === 50, 'posted.min is 50');
  assert(result.posted?.max === 65, 'posted.max is 65');
}

section('parseCompensation — monthly interval');

{
  const result = parseCompensation({
    compensation: { minValue: 8000, maxValue: 12000, currency: 'EUR', interval: '1 MONTH' }
  });
  assert(result != null, 'monthly salary returns non-null');
  assert(result.min === 8000 * 12, `monthly min annualized: ${result?.min} = ${8000 * 12}`);
  assert(result.max === 12000 * 12, `monthly max annualized: ${result?.max} = ${12000 * 12}`);
}

section('parseCompensation — weekly interval');

{
  const result = parseCompensation({
    compensation: { minValue: 2000, maxValue: 3000, currency: 'GBP', interval: '1 WEEK' }
  });
  assert(result != null, 'weekly salary returns non-null');
  assert(result.min === 2000 * 52, `weekly min annualized: ${result?.min}`);
  assert(result.max === 3000 * 52, `weekly max annualized: ${result?.max}`);
}

section('parseCompensation — bi-weekly interval');

{
  const result = parseCompensation({
    compensation: { minValue: 4000, maxValue: 5000, currency: 'USD', interval: '2 WEEK' }
  });
  assert(result != null, 'bi-weekly salary returns non-null');
  assert(result.min === 4000 * 26, `bi-weekly min annualized: ${result?.min}`);
  assert(result.max === 5000 * 26, `bi-weekly max annualized: ${result?.max}`);
}

section('parseCompensation — partial range (min only, max only)');

{
  const minOnly = parseCompensation({
    compensation: { minValue: 80000, maxValue: null, currency: 'USD', interval: '1 YEAR' }
  });
  assert(minOnly != null, 'min-only returns non-null');
  assert(minOnly.min === 80000, 'min-only: min = 80000');
  assert(minOnly.max === 80000, 'min-only: max falls back to min = 80000');
}

{
  const maxOnly = parseCompensation({
    compensation: { minValue: null, maxValue: 200000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(maxOnly != null, 'max-only returns non-null');
  assert(maxOnly.min === 200000, 'max-only: min falls back to max = 200000');
  assert(maxOnly.max === 200000, 'max-only: max = 200000');
}

{
  // From 120000 EUR per year
  const result = parseCompensation({
    compensation: { minValue: 120000, maxValue: null, currency: 'EUR', interval: '1 YEAR' }
  });
  assert(result != null, 'from 120000 EUR returns non-null');
  assert(result.min === 120000, 'min is 120000');
  assert(result.max === 120000, 'max falls back to min = 120000');
  assert(result.currency === 'EUR', 'currency is EUR');
  assert(result.period === 'year', 'period is "year"');
  assert(result.posted?.min === 120000, 'posted.min is 120000');
  assert(!('max' in (result.posted ?? {})), 'posted.max is absent');
}

section('parseCompensation — unknown interval');

{
  const result = parseCompensation({
    compensation: { minValue: 5000, maxValue: 10000, currency: 'USD', interval: 'QUARTERLY' }
  });
  assert(result === null, 'unknown interval → null');
}

section('parseCompensation — default interval (missing)');

{
  const result = parseCompensation({
    compensation: { minValue: 120000, maxValue: 180000, currency: 'USD' }
  });
  assert(result != null, 'missing interval defaults to 1 YEAR');
  assert(result.min === 120000, 'default interval: min = 120000');
  assert(result.max === 180000, 'default interval: max = 180000');
}

section('parseCompensation — malformed data (CodeRabbit hardening)');

{
  const nanResult = parseCompensation({
    compensation: { minValue: 'not-a-number', maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(nanResult != null, 'NaN minValue treated as null, maxValue used');
  assert(nanResult.min === 100000, 'NaN min: falls back to max = 100000');
  assert(nanResult.max === 100000, 'NaN min: max = 100000');
}

{
  const infResult = parseCompensation({
    compensation: { minValue: Infinity, maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(infResult != null, 'Infinity minValue treated as null, maxValue used');
  assert(infResult.min === 100000, 'Infinity min: falls back to max = 100000');
}

{
  const negInfResult = parseCompensation({
    compensation: { minValue: -Infinity, maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(negInfResult != null, '-Infinity minValue treated as null, maxValue used');
  assert(negInfResult.min === 100000, '-Infinity min: falls back to max = 100000');
}

{
  const negativeResult = parseCompensation({
    compensation: { minValue: -50000, maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(negativeResult != null, 'Negative minValue treated as null, maxValue used');
  assert(negativeResult.min === 100000, 'Negative min: falls back to max = 100000');
}

{
  const numericCurrency = parseCompensation({
    compensation: { minValue: 100000, maxValue: 150000, currency: 12345, interval: '1 YEAR' }
  });
  assert(numericCurrency != null, 'numeric currency does not crash');
  assert(numericCurrency.currency === '', 'numeric currency treated as empty string');
}

{
  const boolCurrency = parseCompensation({
    compensation: { minValue: 100000, maxValue: 150000, currency: true, interval: '1 YEAR' }
  });
  assert(boolCurrency != null, 'boolean currency does not crash');
  assert(boolCurrency.currency === '', 'boolean currency treated as empty string');
}

{
  const stringMin = parseCompensation({
    compensation: { minValue: '100000', maxValue: 150000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(stringMin != null, 'string minValue coerced to number');
  assert(stringMin.min === 100000, 'string "100000" coerced to 100000');
}

section('parseCompensation — blank string values (normalizeNum)');

{
  const blankMin = parseCompensation({
    compensation: { minValue: '', maxValue: 150000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(blankMin != null, 'blank minValue treated as null, maxValue used');
  assert(blankMin.min === 150000, 'blank min: falls back to max = 150000');
}

{
  const blankBoth = parseCompensation({
    compensation: { minValue: '', maxValue: '', currency: 'USD', interval: '1 YEAR' }
  });
  assert(blankBoth === null, 'both blank → null');
}

{
  const spacesOnly = parseCompensation({
    compensation: { minValue: '   ', maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(spacesOnly != null, 'whitespace-only minValue treated as null');
  assert(spacesOnly.min === 100000, 'whitespace min: falls back to max');
}

section('parseCompensation — trimmed currency');

{
  const spacedCurrency = parseCompensation({
    compensation: { minValue: 100000, maxValue: 150000, currency: '  usd  ', interval: '1 YEAR' }
  });
  assert(spacedCurrency != null, 'whitespace-padded currency does not crash');
  assert(spacedCurrency.currency === 'USD', 'whitespace-padded currency trimmed to USD');
}

section('parseCompensation — min/max ordering (reversed values)');

{
  const reversed = parseCompensation({
    compensation: { minValue: 200000, maxValue: 100000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(reversed != null, 'reversed min/max returns non-null');
  assert(reversed.min === 100000, 'reversed: min corrected to 100000');
  assert(reversed.max === 200000, 'reversed: max corrected to 200000');
}

section('parseCompensation — zero values');

{
  const zeroMin = parseCompensation({
    compensation: { minValue: 0, maxValue: 150000, currency: 'USD', interval: '1 YEAR' }
  });
  assert(zeroMin != null, 'zero minValue preserved (not treated as null)');
  assert(zeroMin.min === 0, 'zero min = 0');
  assert(zeroMin.max === 150000, 'zero min: max = 150000');
}

{
  const bothZero = parseCompensation({
    compensation: { minValue: 0, maxValue: 0, currency: 'USD', interval: '1 YEAR' }
  });
  // A { 0, 0 } range is a placeholder, not a salary.
  assert(bothZero === null, 'both zero is a placeholder and returns null');
}
