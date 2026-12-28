// tests/legal-suffixes-kg-lda-sro.test.mjs: KG, OHG, Lda, s.r.o., ASA, K.K. and G.K. are corporate forms,
// so "Acme GmbH & Co. KG" matches "Acme".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCompanyName } from '../engine/invite-match.mjs';
import { companiesMatchIgnoringCorporateForm, LEGAL_SUFFIXES } from '../engine/tracker-utils.mjs';

const FORMS = ['kg', 'ohg', 'lda', 'sro', 'asa', 'kk', 'gk'];

test('each form is a legal suffix', () => {
  for (const form of FORMS) assert.ok(LEGAL_SUFFIXES.includes(form), form);
});

test('a name with one of these forms matches the bare name', () => {
  for (const name of [
    'Acme KG', 'Acme GmbH & Co. KG', 'Acme OHG', 'Acme Lda', 'Acme, Lda.',
    'Acme s.r.o.', 'Acme ASA', 'Acme K.K.', 'Acme G.K.',
  ]) {
    assert.ok(companiesMatchIgnoringCorporateForm('Acme', name), name);
  }
});

test('the undotted forms leave the company key', () => {
  for (const name of ['Acme KG', 'Acme OHG', 'Acme Lda', 'Acme SRO', 'Acme ASA', 'Acme KK', 'Acme GK']) {
    assert.equal(normalizeCompanyName(name), 'acme', name);
  }
  assert.equal(normalizeCompanyName('Robert Bosch KG'), 'robert bosch');
});

test('a form never stands for a substantive word', () => {
  assert.equal(companiesMatchIgnoringCorporateForm('Acme', 'Acme Robotics KG'), false);
  assert.equal(companiesMatchIgnoringCorporateForm('Acme Robotics KG', 'Acme Software KG'), false);
});
