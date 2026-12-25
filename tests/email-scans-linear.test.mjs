// tests/email-scans-linear.test.mjs
// The email patterns in the privacy guard, the ATS audit and the URL check must scan a long
// run of address characters in linear time, so a large attachment or an encoded blob cannot
// stall them.
//
// Run:  node --test tests/email-scans-linear.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { auditAts } from '../engine/verify-ats.mjs';
const timed = (fn) => {
  const start = process.hrtime.bigint();
  const value = fn();
  return { value, ms: Number(process.hrtime.bigint() - start) / 1e6 };
};

test('the ATS audit reads a long unbroken token quickly and still finds an address', () => {
  const page = (body) => `<html><body><h1>Jane Doe</h1><p>${body}</p></body></html>`;
  const long = timed(() => auditAts(page('a'.repeat(60000))));
  assert.ok(long.ms < 1000, `auditAts took ${long.ms.toFixed(0)} ms`);
  const withEmail = auditAts(page(`${'b'.repeat(5000)} jane.doe@example.com`));
  const without = auditAts(page('b'.repeat(5000)));
  assert.notDeepEqual(withEmail.checks ?? withEmail, without.checks ?? without);
});

