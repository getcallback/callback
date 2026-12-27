// tests/status-log-sources.test.mjs — a status log written by an older version
// still reads: its rows count, and their dates stay out of the day counts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
import { parseStatusLog, foldObservations } from '../engine/funnel-velocity.mjs';
import { loadCanonicalStates } from '../engine/tracker-utils.mjs';

test('a row an older version logged for a merged duplicate counts, but stays out of day-math', () => {
  const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));
  const { observations, unknownSources } = parseStatusLog('1\t2026-10-20\tEvaluated\tApplied\tdedup-tracker\tfrom #2\n', states);
  assert.deepEqual(unknownSources, []);
  assert.equal(observations.length, 1);
  assert.equal(observations[0].dayMath, false);
  assert.equal(foldObservations(observations).get(1)?.[0]?.to, 'Applied');
});

test('a row an older version closed after a long silence counts, but stays out of day-math', () => {
  const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));
  const { observations, unknownSources, unparseable } = parseStatusLog('1\t2026-10-20\tApplied\tDiscarded\tclose-stale\t60d\n', states);
  assert.deepEqual([unknownSources, unparseable], [[], []]);
  assert.equal(observations.length, 1);
  assert.equal(observations[0].dayMath, false, 'a declared silence is not an observed hop');
});
