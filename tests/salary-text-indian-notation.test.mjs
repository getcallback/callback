// tests/salary-text-indian-notation.test.mjs: parseAmount reads Indian spellings ("12,00,000", ₹, "Rs.",
// "per annum", "p.a.") and "a year".
import { pass, fail } from './helpers.mjs';
import { parseAmount, compensationPeriod, compensationCurrency } from '../engine/providers/_salary-text.mjs';

console.log('\n_salary-text — Indian notation, "a year" and "p.a." suffixes');

function expect(raw, expected) {
  const got = parseAmount(raw);
  const same = expected === null
    ? got === null
    : got !== null && got.min === expected.min && got.max === expected.max;
  same
    ? pass(`${JSON.stringify(raw)} -> ${JSON.stringify(expected)}`)
    : fail(`${JSON.stringify(raw)} -> ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
}

expect('6,00,000 - 9,00,000 INR per annum', { min: 600000, max: 900000 });
expect('12,00,000', { min: 1200000, max: 1200000 });
expect('1,23,45,678', { min: 12345678, max: 12345678 });
expect('6,50,000', { min: 650000, max: 650000 });

expect('₹6,50,000 – ₹9,75,000', { min: 650000, max: 975000 });
expect('₹12,00,000 per annum', { min: 1200000, max: 1200000 });
expect('Rs. 12,00,000 p.a.', { min: 1200000, max: 1200000 });
expect('Rs 8,00,000', { min: 800000, max: 800000 });

expect('$100,000 - $120,000 a year', { min: 100000, max: 120000 });
expect('$100k - $120k a year', { min: 100000, max: 120000 });
expect('$80,000-$95,000 p.a.', { min: 80000, max: 95000 });
expect('90,000 USD a year', { min: 90000, max: 90000 });

{
  const ok = compensationPeriod('$100,000 - $120,000 a year') === 'annual'
    && compensationPeriod('12,00,000 p.a.') === 'annual';
  ok ? pass('"a year" and "p.a." read as annual') : fail('"a year" and "p.a." read as annual');
}

// A stated period that is not a year beats a trailing "a year".
expect('$5,000 USD • per month; review after a year', null);
expect('5,000 USD per month, reviewed a year', null);
expect('60,000 per month p.a.', null);
{
  const ok = compensationPeriod('$5,000 USD • per month; review after a year') === 'monthly'
    && compensationPeriod('5,000 USD per month, reviewed a year') === 'monthly'
    && compensationPeriod('$25/hr, reviewed a year') === 'hourly';
  ok ? pass('explicit non-annual period beats "a year" prose') : fail('explicit non-annual period beats "a year" prose');
}

// "Rs" is used by several currencies, so it is not guessed.
{
  const ok = compensationCurrency('₹12,00,000 – ₹18,00,000') === 'INR'
    && compensationCurrency('Rs. 12,00,000') === undefined;
  ok ? pass('₹ is INR, "Rs" stays unread') : fail('₹ is INR, "Rs" stays unread');
}

expect('100,000', { min: 100000, max: 100000 });
expect('1,000,000', { min: 1000000, max: 1000000 });
expect('85,000 - 95,000', { min: 85000, max: 95000 });
expect('12,345', { min: 12345, max: 12345 });
expect('45.000,00 EUR', { min: 45000, max: 45000 });
expect('$123,684—$254,644 USD', { min: 123684, max: 254644 });
expect('kr 1.100.000 – 1.400.000', { min: 1100000, max: 1400000 });

expect('12-18 LPA', { min: 1200000, max: 1800000 });
expect('1.2 Cr per annum', { min: 12000000, max: 12000000 });
