// The rules of funnel-velocity.mjs: how the log of status changes is read.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { foldObservations, parseStatusLog } from '../engine/funnel-velocity.mjs';
import { loadCanonicalStates } from '../engine/tracker-utils.mjs';

const states = loadCanonicalStates(fileURLToPath(new URL('../templates/states.yml', import.meta.url)));
const log = (...rows) => rows.map((row) => { const [num, date, from, to, source = 'set-status', note = ''] = row.split(' '); return [num, date, from, to, source, note].join('\t'); }).join('\n');

const LOG = log(
  '1 2026-06-01 Evaluated Applied', '1 2026-06-08 Applied Responded', '1 2026-06-15 Responded Interview', '1 2026-06-30 Interview Offer',
  '2 2026-06-01 - Applied', '2 2026-06-11 Applied Responded', '2 2026-06-09 Applied Responded correction',
  '3 2026-06-05 Evaluated Applied', '3 2026-06-05 Applied Responded',
  '4 2026-06-20 Evaluated Applied',
  '5 2026-06-01 Evaluated Applied', '5 2026-06-02 Applied Interview', '5 2026-06-02 - -',
  '6 2026-06-03 Evaluated Applied future-import',
  '99 2026-06-01 Evaluated Applied',
  'x 2026-06-01 Evaluated Applied', '7 06/01/2026 Evaluated Applied', '8 2026-06-01 Evaluated Shortlisted',
);

test('a line that cannot be read is reported, and an unknown source is kept out of the days', () => {
  const { observations, unparseable, unknownSources } = parseStatusLog(`${LOG}\n\n# a comment`, states);
  assert.deepEqual(unparseable.map((u) => u.reason), ['bad tracker# "x"', 'bad date "06/01/2026"', 'unknown to-state "Shortlisted"']);
  assert.deepEqual(unknownSources.map((u) => u.source), ['future-import']);
  assert.equal(observations.find((o) => o.source === 'future-import').dayMath, false);
  assert.equal(observations.find((o) => o.num === 2).from, null);
  for (const source of ['web', 'reply-watch']) assert.equal(parseStatusLog(log(`1 2026-06-01 Evaluated Applied ${source}`), states).observations[0].dayMath, true, source);
});

test('a correction replaces the date, and a line taken back is gone', () => {
  const lines = foldObservations(parseStatusLog(LOG, states).observations);
  assert.deepEqual(lines.get(2).map((o) => o.date), ['2026-06-01', '2026-06-09']);
  assert.deepEqual(lines.get(5).map((o) => o.to), ['Applied']);
});
