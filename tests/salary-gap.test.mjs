// The rules of salary-gap.mjs: how a noted figure is read, and which ones a later round is reminded of.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAmount } from '../engine/providers/_salary-text.mjs';
import { getStatedObservations, normalizeId, parseObservations } from '../engine/salary-gap.mjs';

const log = (...rows) => parseObservations(rows.join('\n'));

test('an amount is read in the ways people write it, and prose is not an amount', () => {
  for (const [text, mid] of [
    ['84k', 84000], ['80-90k', 85000], ['90-80k', 85000], ['$80k', 80000], ['82.5k', 82500], ['82,5k', 82500],
    ['$123,684—$254,644 USD', 189164], ['€35.000 - €45.000', 40000], ['40.000', 40000], ['€45.000,00', 45000],
    ['45.000,50', 45000.5], ['45000,50', 45000.5], ['€1.250.000,75', 1250000.75], ['€40.000,00 - €55.000,00', 47500],
    ['$123,684.50', 123684.5], ['1,250', 1250],
  ]) assert.equal(parseAmount(text)?.mid, mid, text);
  for (const text of ['?', '', 'competitive', '9ok']) assert.equal(parseAmount(text), null, text);
});

test('a line of the log is read whole, and an empty currency is unknown', () => {
  assert.deepEqual(parseObservations(''), []);
  assert.equal(log('008\t2026-07-01\tactual\t91k\t\toffer-letter\t')[0].currency, 'UNKNOWN');
  const stated = log(
    '020\t2026-07-01\tstated\t90-95k\tCAD\tuser\ttold them our range\tprescreen\tJane Recruiter',
    '020\t2026-07-08\tstated\t92k\tCAD\tuser\t\tpanel\tJohn Manager',
    '021\t2026-07-02\tstated\t80k\tCAD\tuser\t',
  );
  assert.deepEqual([stated[0].round, stated[0].interviewer, stated[2].round, stated[2].interviewer], ['prescreen', 'Jane Recruiter', '', '']);
  // The number is the same with and without its zeros, and the oldest figure comes first.
  for (const num of ['020', '20']) assert.deepEqual(getStatedObservations(stated, num).map((o) => o.interviewer), ['Jane Recruiter', 'John Manager']);
  assert.equal(getStatedObservations(stated, '21').length, 1);
  assert.deepEqual(getStatedObservations(stated, '999'), []);
});

test('a number is the same with and without its zeros, and other text stays as it is', () => {
  assert.deepEqual(['029', 29, '*', '', '0'].map(normalizeId), ['29', '29', '*', '', '0']);
});
