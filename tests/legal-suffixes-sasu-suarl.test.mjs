// tests/legal-suffixes-sasu-suarl.test.mjs: SASU and SUARL (used in French-speaking Africa) are corporate
// forms like SAS and SARL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCompanyName } from '../engine/invite-match.mjs';
import { companiesMatchIgnoringCorporateForm, LEGAL_SUFFIXES } from '../engine/tracker-utils.mjs';

test('SASU and SUARL are stripped like SAS and SARL', () => {
  for (const name of ['Acme SAS', 'Acme SASU', 'Acme SARL', 'Acme SUARL']) {
    assert.equal(normalizeCompanyName(name), 'acme', name);
  }
  assert.equal(normalizeCompanyName('Wave Mobile Money SUARL'), 'wave mobile money');
  assert.ok(LEGAL_SUFFIXES.includes('sasu') && LEGAL_SUFFIXES.includes('suarl'));
});

test('a name with SASU or SUARL matches the bare name', () => {
  assert.ok(companiesMatchIgnoringCorporateForm('Acme', 'Acme SASU'));
  assert.ok(companiesMatchIgnoringCorporateForm('Acme', 'Acme SUARL'));
});

test('the words are stripped only as a trailing form', () => {
  assert.equal(normalizeCompanyName('Sasu Studio'), 'sasu studio');
  assert.equal(normalizeCompanyName('Suarl Conseil'), 'suarl conseil');
  assert.equal(companiesMatchIgnoringCorporateForm('Acme', 'Globex SASU'), false);
});
