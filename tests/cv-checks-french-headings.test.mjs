// tests/cv-checks-french-headings.test.mjs — a French cv.md must expose its
// Experience and Skills sections to the checks that read cv.md, the way a
// Polish, Portuguese or Italian one does (tests/cv-markdown-pl-pt-it-headings).
//
// SECTION_ALIASES already reads most French titles, but three common ones
// still fell through:
//   - `## Expériences` (the bare plural) was not an Experience heading, so
//     doctor warned and cv-title-check / verify-cv-structure reported "did not
//     run" for such a cv.md;
//   - `## Compétences` was not a skills heading for jd-skill-gap, unlike the
//     English "Competencies", the Spanish "Competencias", the Portuguese
//     "Competências" and the Italian "Competenze", so every skill a French CV
//     listed there was reported as a gap;
//   - `Synthèse`, a usual title for the summary, resolved no section key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const { findExperienceSections, isExperienceHeading } = await import(
  pathToFileURL(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs')).href
);
const { sectionKey } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);


test('the bare French plural "Expériences" is an Experience heading', () => {
  for (const heading of ['Expériences', 'EXPÉRIENCES', 'Experiences']) {
    assert.ok(isExperienceHeading(heading), `isExperienceHeading(${heading})`);
  }
  const cv = [
    '## Expériences', '',
    '### Exemple SA — Paris', '', '**Ingénieur backend**', '2020 – 2022', '',
    '## Formation', '', '### École — Orsay', '',
  ].join('\n');
  const sections = findExperienceSections(cv);
  assert.equal(sections.length, 1, 'one Experience section found');
  const entries = sections.flat().filter((line) => line.startsWith('### '));
  assert.deepEqual(entries, ['### Exemple SA — Paris'], 'the Formation entry stays out of the Experience section');
});

test('unrelated French headings are still not Experience', () => {
  for (const heading of ['Expérience client', 'Formation', 'Compétences', 'Langues']) {
    assert.ok(!isExperienceHeading(heading), `isExperienceHeading(${heading}) should be false`);
  }
});

test('"Synthèse" resolves to the summary section', () => {
  assert.equal(sectionKey('Synthèse'), 'summary');
  assert.equal(sectionKey('Synthese'), 'summary');
});
