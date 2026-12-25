// engine/lib/cv-markdown.mjs finds the experience section of a CV whose headings are Spanish.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

const { findExperienceSections, isExperienceHeading, EXPERIENCE_HEADING_NAMES } = await import(
  pathToFileURL(join(ROOT, 'engine', 'lib', 'cv-markdown.mjs')).href
);

test('a Spanish Experience heading is recognized by the CV checks', () => {
  assert.ok(isExperienceHeading('Experiencia Laboral'), 'isExperienceHeading(Experiencia Laboral)');
  assert.ok(isExperienceHeading('Experiencia'), 'isExperienceHeading(Experiencia)');
  assert.ok(isExperienceHeading('EXPERIENCIA PROFESIONAL'), 'isExperienceHeading(EXPERIENCIA PROFESIONAL)');
  assert.ok(EXPERIENCE_HEADING_NAMES.includes('Experiencia Laboral'), 'EXPERIENCE_HEADING_NAMES lists the Spanish name');
  const cv = ['## Experiencia Laboral', '', '### Example Corp — Santiago, Chile', '', '**Ingeniera**', '2020', ''].join('\n');
  const sections = findExperienceSections(cv);
  assert.equal(sections.length, 1, 'one Experience section found');
  const headings = sections.flat().filter((line) => line.startsWith('### '));
  assert.equal(headings.length, 1, 'one entry heading in the Experience section');
  assert.match(headings[0], /Example Corp/, 'the entry heading names the company');
});
