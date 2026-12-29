import test from 'node:test';
import assert from 'node:assert/strict';
import { metricClaims } from '../engine/verify-cv-facts.mjs';
test('ERP brand 1C does not become a fabricated workflow count after rephrasing', () => {
  assert.deepEqual([...metricClaims('Used 1C warehouse and order workflows')], []);
  assert.deepEqual([...metricClaims('Used 1C warehouse/order workflows')], []);
  assert.deepEqual([...metricClaims('Worked with 1C accounting systems')], []);
});
test('ordinary counts, units and nearby real metrics still reach the fact gate', () => {
  assert.deepEqual([...metricClaims('Built 10 workflows')], ['10 workflows']);
  assert.deepEqual([...metricClaims('Built 1 of the workflows')], ['1 workflows']);
  assert.deepEqual([...metricClaims('Shipped 50kg servers')], ['50 servers']);
  assert.deepEqual([...metricClaims('Used 1C to automate 12 workflows')], ['12 workflows']);
});

test('a year that ends its sentence counts nobody, and a count that looks like a year still does', () => {
  assert.deepEqual([...metricClaims('In our hostel since January 2026. Students mark if they will eat')], []);
  assert.deepEqual([...metricClaims('Used by 2026 students')], ['2026 students']);
});
