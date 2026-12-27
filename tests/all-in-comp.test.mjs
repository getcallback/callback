// tests/all-in-comp.test.mjs — what a package is worth in a year.
//
// Run:  node --test tests/all-in-comp.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { computeAllIn } from '../engine/all-in-comp.mjs';

test('the formula sums cash, match, health, PTO and equity, less the commute', () => {
  const r = computeAllIn({ base: 100000, bonusPct: 10, matchPct: 5, health: 10000, ptoDays: 26, commuteMonthly: 100, equity: 5000 });
  assert.equal(r.cashTC, 110000);
  assert.equal(r.matchAmount, 5000);
  assert.ok(Math.abs(r.ptoValue - 11000) < 1e-6);
  assert.equal(r.commuteAnnual, 1200);
  assert.ok(Math.abs(r.allIn - 139800) < 1e-6);
});
