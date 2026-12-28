// Accents are ignored on both sides: some boards publish titles in capitals without them.
// Run: node --test tests/title-filter-accent-folding.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTitleFilter } from '../engine/title-keywords.mjs';

test('an accented keyword matches an unaccented title', () => {
  const f = buildTitleFilter({ positive: ['Producción'] });
  assert.equal(f('TECNICO CONTROL DE PRODUCCION'), true);
});

test('an unaccented keyword matches an accented title', () => {
  const f = buildTitleFilter({ positive: ['Produccion'] });
  assert.equal(f('Jefe de Producción'), true);
});

test('an accented negative still vetoes an unaccented title', () => {
  const f = buildTitleFilter({ positive: ['Analista'], negative: ['Bioquímic'] });
  assert.equal(f('ANALISTA BIOQUIMICO DE PLANTA'), false);
});

test('plain matching and negatives are unchanged', () => {
  const f = buildTitleFilter({ positive: ['Calidad'], negative: ['Software'] });
  assert.equal(f('Analista de Calidad'), true);
  assert.equal(f('Software Quality Analyst'), false);
});

test('short-acronym word-boundary matching is unchanged', () => {
  const f = buildTitleFilter({ positive: ['it'] });
  assert.equal(f('IT Communications Network Engineer'), true);
  assert.equal(f('Digital Transformation Lead'), false);
});
