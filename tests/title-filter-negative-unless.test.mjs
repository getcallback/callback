// tests/title-filter-negative-unless.test.mjs — a negative entry with an
// `unless` clause vetoes a title only when no exception term is present.

import { pass, fail } from './helpers.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';

console.log('\ntitle filter — negative `unless` exceptions');

const keep = buildTitleFilter({
  positive: ['Compliance', 'word:KYC', 'Sanctions'],
  negative: ['Alert unless Manager | Director | Head | Lead | word:VP', 'word:Case unless Manager | Lead', 'Junior'],
});

const cases = [
  ['Compliance Alert Tuning Manager', true],
  ['Sanctions Alert Review Analyst', false],
  ['Compliance Alerts Investigator', false],
  ['Head of Compliance Alert Operations', true],
  ['KYC Case Management Lead', true],
  ['KYC Case Analyst', false],
  ['Junior Compliance Manager', false],
  ['Compliance Program Manager', true],
  ['Compliance Alert VP', true],
];
for (const [title, want] of cases) {
  if (keep(title) === want) pass(`negative unless: "${title}" -> ${want}`);
  else fail(`negative unless: "${title}" expected ${want}, got ${!want}`);
}

const plain = buildTitleFilter({ positive: ['Compliance'], negative: ['unless'] });
if (plain('Compliance Manager') && !plain('Compliance unless Manager')) pass('negative unless: a bare "unless" entry is an ordinary keyword');
else fail('negative unless: a bare "unless" entry changed meaning');

const accented = buildTitleFilter({ positive: ['Compliance'], negative: ['Alert unless Directeur Général'] });
if (accented('Compliance Alert Directeur General') && !accented('Compliance Alert Analyst')) pass('negative unless: the exception folds accents');
else fail('negative unless: the exception did not fold accents');
