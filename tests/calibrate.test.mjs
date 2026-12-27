// The rules of calibrate.mjs: whether a higher score really led to more interviews, said only
// when there are enough results.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { computeCalibration, loadClosedNoResponse, parseOutcomeJournal } from '../engine/calibrate.mjs';
import { loadCanonicalStates } from '../engine/tracker-utils.mjs';

const row = (num, score, status = 'Applied') => ({ num, company: `C${num}`, score, status });
const journal = (types) => new Map(Object.entries(types).map(([num, latestType]) => [Number(num), { latestType, feedback: [] }]));
const band = (result, name) => result.bands.find((b) => b.band === name);
const FOUR = [row(1, 4.6), row(2, 4.7), row(3, 3.2), row(4, 3.1)];

test('the last entry of a journal is the result, and the words of the employer are kept', () => {
  const entry = (date, type, feedback) => `## Entry: ${date}\n- **Outcome Type**: ${type}\n- **Verbatim Feedback**:\n> ${feedback}\n- **Notes**: n\n`;
  const read = parseOutcomeJournal(`# Application Outcome Log\n\n${entry('2026-08-01', 'interview_progress', 'None recorded')}\n${entry('2026-08-20', 'rejected', 'Gaps in Go depth')}`);
  assert.deepEqual([read.latestType, read.feedback.length], ['rejected', 1]);
  assert.match(read.feedback[0], /Go depth/);
});

test('the scores separate, are the wrong way round, or there is too little to say', () => {
  const good = computeCalibration([...FOUR, row(5, 4.0, 'Responded')], journal({ 1: 'hired', 2: 'interview_only', 3: 'no_response', 4: 'rejected' }), { minBandN: 2 });
  assert.deepEqual([good.verdict.kind, good.resolved, good.inFlight, band(good, '>=4.5').offers], ['separating', 4, 1, 1]);
  assert.equal(computeCalibration(FOUR, journal({ 1: 'no_response', 2: 'rejected', 3: 'hired', 4: 'interview_only' }), { minBandN: 2 }).verdict.kind, 'inverted');
  const thin = computeCalibration([row(1, 4.6)], journal({ 1: 'hired' }), { minBandN: 5 });
  assert.deepEqual([thin.verdict.kind, thin.bands.every((b) => b.interviewRate === null)], ['insufficient', true]);
});

test('the best proof of a result wins: the journal, then the dates, then the status', () => {
  const both = { reachedInterview: true, reachedOffer: true };
  const byDates = computeCalibration([row(1, 4.6, 'Discarded'), row(2, 4.2, 'Discarded')], new Map(), { minBandN: 1, reached: new Map([[1, both]]) });
  assert.deepEqual([byDates.resolved, band(byDates, '>=4.5').offers, band(byDates, '4.0-4.4').n], [1, 1, 0], 'a job never applied to is not a result');
  const byJournal = computeCalibration([row(1, 4.6, 'Discarded')], journal({ 1: 'rejected' }), { minBandN: 1, reached: new Map([[1, both]]) });
  assert.equal(band(byJournal, '>=4.5').offers, 0);
  const closed = computeCalibration([row(1, 4.2, 'Discarded'), row(2, 4.6, 'Discarded'), row(3, 4.2, 'Responded')], new Map(),
    { minBandN: 1, reached: new Map([[2, { reachedInterview: true, reachedOffer: false }]]), closedNoResponse: new Map([[1, 'discarded'], [2, 'discarded']]) });
  assert.deepEqual([closed.resolved, closed.inFlight, band(closed, '4.0-4.4').interviews, band(closed, '>=4.5').interviews], [2, 1, 0, 1]);
});

test('a row an older version closed after a long silence is read from the log, after an undo, past a bad line, and never for a shared #', () => {
  const dir = mkdtempSync(join(tmpdir(), 'calibrate-closed-'));
  try {
    writeFileSync(join(dir, 'status-log.tsv'), [
      '1\t2026-10-20\tApplied\tDiscarded\tclose-stale\t60d',
      '1\t2026-10-20\tDiscarded\tApplied\tset-status\t',
      '1\t2026-10-20\t-\t-\tset-status\tundo Discarded → Applied',
      '2\t2026-10-20\tApplied\tDiscarded\tclose-stale\t60d',
      '2\tnot-a-date',
      '3\t2026-10-20\tApplied\tDiscarded\tclose-stale\t60d',
      '',
    ].join('\n'));
    const states = loadCanonicalStates(fileURLToPath(new URL('../templates/states.yml', import.meta.url)));
    const rows = [{ num: 1 }, { num: 2 }, { num: 3 }, { num: 3 }];
    assert.deepEqual(loadClosedNoResponse(join(dir, 'applications.md'), rows, states), new Map([[1, 'discarded'], [2, 'discarded']]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
