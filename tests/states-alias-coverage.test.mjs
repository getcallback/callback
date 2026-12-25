// tests/states-alias-coverage.test.mjs — the loose spellings an older tracker can
// hold resolve through templates/states.yml, and no alias hides a real state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
import { loadCanonicalStates, resolveCanonicalState } from '../engine/tracker-utils.mjs';

const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));

test('older spellings resolve to their state', () => {
  for (const [alias, expected] of [
    ['hold', 'Evaluated'], ['verificar', 'Evaluated'], ['condicional', 'Evaluated'], ['evaluar', 'Evaluated'],
    ['geo blocker', 'SKIP'], ['geo_blocker', 'SKIP'], ['Lapsed', 'Discarded'],
    ['screening', 'Assessment'], ['online assessment', 'Assessment'], ['entrevista', 'Interview'], ['oferta', 'Offer'],
    ['contratado', 'Hired'], ['accepted', 'Hired'], ['**Rechazado**', 'Rejected'],
  ]) assert.equal(resolveCanonicalState(alias, states), expected, alias);
});

test('every label resolves to itself', () => {
  for (const { label } of states) assert.equal(resolveCanonicalState(label, states), label);
});
