// French headings in cv.md must be read as Experience, Skills and Summary.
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
