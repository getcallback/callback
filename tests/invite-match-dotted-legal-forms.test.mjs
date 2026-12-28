// tests/invite-match-dotted-legal-forms.test.mjs: "S.A.", "N.V." and "L.L.C." are stripped from the
// company key like their undotted spelling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCompanyName } from '../engine/invite-match.mjs';
import { companiesMatchIgnoringCorporateForm } from '../engine/tracker-utils.mjs';

const DOTTED = ['Acme S.A.', 'Acme S.A.S.', 'Acme S.A.R.L.', 'Acme N.V.', 'Acme B.V.', 'Acme S.p.A.', 'Acme S.r.l.', 'Acme L.L.C.', 'Acme S.L.', 'Acme A.G.', 'Acme G.m.b.H.'];

test('a dotted legal form strips like its undotted spelling', () => {
  for (const name of DOTTED) assert.equal(normalizeCompanyName(name), 'acme', name);
  assert.equal(normalizeCompanyName('Globex Holdings S.A.'), normalizeCompanyName('Globex Holdings SA'));
  assert.equal(normalizeCompanyName('Acme S.A., Inc.'), 'acme');
  // A single letter before the form stays.
  assert.equal(normalizeCompanyName('Plan B S.A.'), 'plan b');
  assert.equal(normalizeCompanyName('Plan B S.A.S.'), 'plan b');
  assert.equal(normalizeCompanyName('Acme S.A.S.'), 'acme');
});

test('a dotted form matches the bare name through the corporate-form rule too', () => {
  for (const company of DOTTED) assert.ok(companiesMatchIgnoringCorporateForm('Acme', company), company);
});

test('initials that are not a legal form, or that are the whole name, stay', () => {
  assert.equal(normalizeCompanyName('Acme X.Y.'), 'acme x y');
  assert.equal(normalizeCompanyName('J.P. Morgan'), 'j p morgan');
  assert.equal(normalizeCompanyName('S.A.'), 's a');
  assert.equal(normalizeCompanyName('S.A.S.'), 's a s');
  assert.equal(normalizeCompanyName('G.m.b.H.'), 'g m b h');
  assert.equal(normalizeCompanyName('A.B.C.D.'), 'a b c d');
  assert.equal(normalizeCompanyName('A.B.C. Studios'), 'a b c studios');
  assert.notEqual(normalizeCompanyName('Acme S.A.'), normalizeCompanyName('Globex S.A.'));
});

test('a dotted group is read whole: one that spells no form keeps all its letters', () => {
  // Only whole groups count: the tail "S.A." of "N.A.S.A." is not a form.
  assert.equal(normalizeCompanyName('Acme N.A.S.A.'), 'acme n a s a');
});

test('the invite key and companiesMatchIgnoringCorporateForm() agree on repeated and mixed forms', () => {
  // Only one dotted form is stripped: "S.A. S.A." reads as "sasa".
  for (const name of ['Acme S.A. S.A.', 'Acme S.A., Inc.', 'Acme SA SA', 'Acme S.A.', 'Acme N.A.S.A.']) {
    assert.equal(normalizeCompanyName(name) === 'acme', companiesMatchIgnoringCorporateForm('Acme', name), name);
  }
});
