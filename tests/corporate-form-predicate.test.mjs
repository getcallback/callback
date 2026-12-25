// tests/corporate-form-predicate.test.mjs
//
// "Acme Widgets, APC" and "Acme Widgets" are one employer. The rule is a token
// PREFIX plus a corporate-form tail, NOT a stripped key: stripping suffixes would
// map "Acme Solutions" and "Acme Technologies" to the same "acme", so the cases
// that must stay apart are as important as the ones that match.
import { pass, fail } from './helpers.mjs';
import { companiesMatchIgnoringCorporateForm } from '../engine/tracker-utils.mjs';

console.log('\ncompany names — corporate-form suffix twins');

const SAME = [
  ['Acme Widgets, APC', 'Acme Widgets', true],
  ['Acme Widgets', 'Acme Widgets, APC', true],
  ['Foo GmbH', 'Foo', true],
  ['Foo SRL', 'Foo', true],
  ['Foo, Inc', 'Foo', true],
  // A dotted initialism tokenizes one letter per token and has to
  // collapse back into its form word before the tail check.
  ['Acme', 'Acme G.m.b.H.', true],
  ['Acme', 'Acme L.L.C.', true],
  ['Acme', 'Acme S.A.', true],
  ['Acme', 'Acme S.A. Holdings', true],
  ['Acme L.L.C.', 'Acme', true],
];
const DISTINCT = [
  // Both strip to "acme" under a naive suffix-strip key — the exact fold the
  // prefix rule exists to prevent. Equal token length → no match.
  ['Acme Solutions', 'Acme Technologies', false],
  // "Robotics" is not a corporate form, so "Acme" is not a prefix match.
  ['Acme Robotics', 'Acme', false],
  // "Barco" merely ends in the letters "co"; no separator-delimited tail.
  ['Barco', 'Bar', false],
  // A collapsed run counts only when it spells a form word. "xy" and a
  // lone "c" do not, and the stem itself is never collapsed, so "Acme S"
  // leaves a bare "a" tail against "Acme S.A.".
  ['Acme', 'Acme C', false],
  ['Acme', 'Acme X Y', false],
  ['Acme S', 'Acme S.A.', false],
];
for (const [a, b, exp] of [...SAME, ...DISTINCT]) {
  const got = companiesMatchIgnoringCorporateForm(a, b);
  if (got === exp) pass(`companiesMatchIgnoringCorporateForm(${JSON.stringify(a)}, ${JSON.stringify(b)}) === ${exp}`);
  else fail(`companiesMatchIgnoringCorporateForm(${JSON.stringify(a)}, ${JSON.stringify(b)}) returned ${got}, expected ${exp}`);
}
