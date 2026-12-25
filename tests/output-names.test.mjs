// tests/output-names.test.mjs — the artifact filename standard.
//
//   {NNN}-{company-slug}-{kind}-{candidate-slug}-{YYYY-MM-DD}[-{variant}].{ext}
//
// Covers engine/lib/output-names.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { padReportNum } from '../engine/lib/output-names.mjs';

test('padReportNum: pads, keeps wider numbers', () => {
  assert.equal(padReportNum('5'), '005');
  assert.equal(padReportNum(1234), '1234');
});
