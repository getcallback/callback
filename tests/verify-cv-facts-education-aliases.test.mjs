// Degrees are read under every heading that maps to Education.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { structuredAssociationClaims } from '../engine/verify-cv-facts.mjs';

const cv = (heading) => `# Alex Doe

## ${heading}

- MS Computer Science, UT Austin (2018)
- BS Computer Science, UC Berkeley (2016)
`;

function eduItem(degree, school, year) {
  return `<div class="edu-item"><div class="edu-title">${degree} <span class="edu-org">${school}</span></div>
    <span class="edu-year">${year}</span></div>`;
}

const HEADINGS = [
  'Education',
  'Educación',
  'Ausbildung',
  'Education & Certifications',
];

for (const heading of HEADINGS) {
  test(`a degree paired with the wrong school is blocked under "${heading}"`, () => {
    const result = structuredAssociationClaims(eduItem('MS Computer Science', 'UC Berkeley', '2018'), [cv(heading)]);
    assert.deepEqual(result.blocked.map((claim) => claim.kind), ['education-association']);
    assert.deepEqual(result.warnings, []);
  });

  test(`the recorded degree and school pass with no warning under "${heading}"`, () => {
    assert.deepEqual(
      structuredAssociationClaims(eduItem('MS Computer Science', 'UT Austin', '2018'), [cv(heading)]),
      { blocked: [], advisory: [], warnings: [] },
    );
  });
}

test('a section the table maps to something else is still not read as Education', () => {
  const result = structuredAssociationClaims(eduItem('MS Computer Science', 'UC Berkeley', '2018'), [cv('Certifications')]);
  assert.deepEqual(result.blocked, []);
  assert.ok(result.warnings.some((warning) => warning.includes('Education')), JSON.stringify(result.warnings));
});
