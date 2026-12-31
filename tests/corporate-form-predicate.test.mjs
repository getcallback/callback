// "Acme Widgets, APC" is "Acme Widgets". The rule is a token prefix plus a corporate form,
// never a stripped key, so the cases that stay apart matter as much.
import { pass, fail } from './helpers.mjs';
import { companiesMatchIgnoringCorporateForm } from '../engine/tracker-utils.mjs';

console.log('\ncompany names — corporate-form suffix twins');

const SAME = [
  ['Acme Widgets, APC', 'Acme Widgets', true],
  ['Acme Widgets', 'Acme Widgets, APC', true],
  ['Foo GmbH', 'Foo', true],
  ['Foo SRL', 'Foo', true],
  ['Foo, Inc', 'Foo', true],
  // A dotted initialism is one token per letter.
  ['Acme', 'Acme G.m.b.H.', true],
  ['Acme', 'Acme L.L.C.', true],
  ['Acme', 'Acme S.A.', true],
  ['Acme', 'Acme S.A. Holdings', true],
  ['Acme L.L.C.', 'Acme', true],
  // How most employers in India are written in a letter or an email.
  ['Acme Private Limited', 'Acme', true],
  ['Acme Pvt. Ltd.', 'Acme Private Limited', true],
  ['Acme Technologies Private Limited', 'Acme Technologies', true],
  ['Acme Inc.', 'Acme Incorporated', true],
];
const DISTINCT = [
  ['Acme Solutions', 'Acme Technologies', false],
  ['Acme Robotics', 'Acme', false],
  ['Barco', 'Bar', false],
  // Only a run that spells a form word is collapsed, never the stem.
  ['Acme', 'Acme C', false],
  ['Acme', 'Acme X Y', false],
  ['Acme S', 'Acme S.A.', false],
  // "Private" alone is part of a name.
  ['Acme Private', 'Acme', false],
  ['Acme Private Bank Ltd', 'Acme', false],
  ['Acme Ltd', 'Acme Inc', false],
];
for (const [a, b, exp] of [...SAME, ...DISTINCT]) {
  const got = companiesMatchIgnoringCorporateForm(a, b);
  if (got === exp) pass(`companiesMatchIgnoringCorporateForm(${JSON.stringify(a)}, ${JSON.stringify(b)}) === ${exp}`);
  else fail(`companiesMatchIgnoringCorporateForm(${JSON.stringify(a)}, ${JSON.stringify(b)}) returned ${got}, expected ${exp}`);
}
