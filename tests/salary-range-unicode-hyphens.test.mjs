// A pay range whose bounds are joined by a hyphen look-alike: the non-breaking
// hyphen (U+2011) word processors insert, the Unicode hyphen (U+2010), the
// figure dash (U+2012), the minus sign (U+2212) or the full-width hyphen-minus.
//
// Before: parseAmount() read "80k‑90k" and "$168,000 ‑ $210,000" as
// nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, parseAnnualCompensation } from '../engine/providers/_salary-text.mjs';
const DASHES = ['‐', '‑', '‒', '−', '﹣', '－'];
const hex = (c) => c.codePointAt(0).toString(16);

test('parseAmount reads a range joined by any hyphen look-alike', () => {
  for (const d of DASHES) {
    assert.deepEqual(parseAmount(`80k${d}90k`), { min: 80000, max: 90000, mid: 85000 }, `U+${hex(d)} tight`);
    assert.deepEqual(parseAmount(`$120,000 ${d} $150,000 USD`), { min: 120000, max: 150000, mid: 135000 }, `U+${hex(d)} spaced`);
    assert.deepEqual(parseAmount(`€60.000${d}€75.000`), { min: 60000, max: 75000, mid: 67500 }, `U+${hex(d)} period-grouped`);
  }
  assert.deepEqual(parseAnnualCompensation('65.000 EUR‑75.000 EUR per year'), { min: 65000, max: 75000, mid: 70000 });
  assert.deepEqual(parseAmount('25‑40万'), { min: 250000, max: 400000, mid: 325000 }, 'Chinese range');
});

test('parseAmount still reads the dashes it already read, and a lone dash as nothing', () => {
  for (const d of ['-', '–', '—']) {
    assert.deepEqual(parseAmount(`80k${d}90k`), { min: 80000, max: 90000, mid: 85000 });
  }
  assert.equal(parseAmount('‑'), null);
  assert.equal(parseAmount('−'), null);
});
