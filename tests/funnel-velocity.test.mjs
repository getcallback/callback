// The rules of funnel-velocity.mjs: how a stage is dated, what counts in a rate, and when a
// comparison with usual numbers may be made.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyze, classify, computeVelocity, foldObservations, loadBenchmarks, median, p75, parseStatusLog, renderSummary } from '../engine/funnel-velocity.mjs';
import { loadCanonicalStates } from '../engine/tracker-utils.mjs';

const file = (name) => fileURLToPath(new URL(`../templates/${name}`, import.meta.url));
const states = loadCanonicalStates(file('states.yml'));
const usual = loadBenchmarks(file('benchmarks.yml')).benchmarks;
const TODAY = '2026-07-08';
const log = (...rows) => rows.map((row) => { const [num, date, from, to, source = 'set-status', note = ''] = row.split(' '); return [num, date, from, to, source, note].join('\t'); }).join('\n');
const tracker = (...rows) => ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', '|---|------|---------|------|-------|--------|-----|--------|-------|',
  ...rows.map(([status, notes = ''], i) => `| ${i + 1} | 2026-06-01 | Co${i + 1} | Role | 4.0/5 | ${status} | ❌ | - | ${notes} |`)].join('\n');
const times = (n, row) => Array.from({ length: n }, () => row);
const run = (trackerContent, logContent = '', benchmarks = usual) => analyze({ trackerContent, logContent, benchmarks, states, todayStr: TODAY });
const velocity = (text) => computeVelocity(foldObservations(parseStatusLog(text, states).observations), TODAY);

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
  for (const source of ['web', 'reply-watch']) assert.equal(velocity(log(`1 2026-06-01 Evaluated Applied ${source}`, `1 2026-06-08 Applied Responded ${source}`)).appliedToResponded.n, 1, source);
});

test('a correction replaces the date, and a line taken back is gone', () => {
  const lines = foldObservations(parseStatusLog(LOG, states).observations);
  assert.deepEqual(lines.get(2).map((o) => o.date), ['2026-06-01', '2026-06-09']);
  assert.deepEqual(lines.get(5).map((o) => o.to), ['Applied']);
});

test('the days of a step need three finished steps, and those still waiting are counted apart', () => {
  assert.deepEqual([median([3, 6, 20]), median([3, 6]), p75([3, 6, 20]), p75([5])], [6, 4.5, 13, 5]);
  const { appliedToResponded: few, appliedToRejected, interviewToOffer } = velocity(LOG);
  assert.deepEqual([few.n, few.insufficientData, few.median, few.sameDayExcluded, few.censored], [2, true, null, 1, 3]);
  assert.deepEqual([appliedToRejected.censored, interviewToOffer.n, interviewToOffer.insufficientData], [0, 1, true]);
  const { appliedToResponded: enough } = velocity(`${LOG}\n${log('4 2026-06-27 Applied Responded')}`);
  assert.deepEqual([enough.n, enough.median, enough.censored], [3, 7, 2]);
  const steps = velocity(log('10 2026-06-01 Applied Responded', '10 2026-06-04 Responded Assessment', '10 2026-06-09 Assessment Interview'));
  assert.deepEqual([steps.respondedToAssessment.n, steps.assessmentToInterview.n, steps.respondedToInterview.n], [1, 1, 0]);
});

test('a rate is compared with the usual ones, both ends included', () => {
  assert.equal('time_to_fill' in usual, false, 'that number is about employers');
  assert.deepEqual([1.5, 2, 6, 13, 14].map((pct) => classify(pct, usual.response_rate).band), ['below-range', 'within-range', 'within-range', 'within-range', 'above-range']);
  assert.equal(classify(6, usual.response_rate).vsTypical, 2);
});

test('the words fit the numbers: no claim on few applications, no praise, no blame', () => {
  const summary = (applied, answered) => renderSummary(run(tracker(...times(applied, ['Applied']), ...times(answered, ['Responded', 'Applied 2026-06-01']))), TODAY);
  const few = summary(16, 1);
  assert.match(few, /directional only/);
  assert.doesNotMatch(few, /[\d.]+× typical/);
  assert.match(summary(38, 2), /within the typical band/);
  assert.match(summary(25, 15), /above the typical band/);
  assert.match(summary(40, 0), /\(2025, directional\)/);
  const noYear = structuredClone(usual);
  delete noYear.response_rate.year;
  const undated = renderSummary(run(tracker(...times(40, ['Applied'])), '', noYear), TODAY);
  assert.match(undated, /\(n\/a, directional\)/);
  assert.doesNotMatch(undated, /null, directional/);
  const empty = renderSummary(run(''), TODAY);
  assert.match(empty, /calibration starts at your first Applied row/);
  assert.match(empty, /ledger is empty/);
});

test('an interview that ended in a no still counts as an interview', () => {
  const rows = tracker(...times(21, ['Applied']), ...times(4, ['Rejected']));
  const history = log(...['22', '23'].flatMap((n) => [`${n} 2026-06-02 Applied Responded`, `${n} 2026-06-09 Responded Interview`, `${n} 2026-06-20 Interview Rejected`]), '24 2026-06-03 Applied Responded', '24 2026-06-18 Responded Rejected');
  const rates = ({ calibration: c }) => [c.basis, c.everApplied, c.interviewRate.ownPct, c.responseRate.ownPct];
  const now = rates(run(rows));
  assert.deepEqual(now.slice(0, 3), ['snapshot', 25, 0]);
  assert.deepEqual(rates(run(rows, history)), ['ledger', 25, 8, 16]);
  assert.deepEqual(rates(run(rows, history.split('\n').flatMap((line) => [line, line]).join('\n'))), ['ledger', 25, 8, 16], 'a line written twice');
  for (const nothing of ['#\tdate\tfrom\tto', '# no changes yet', 'x\t2026-06-02\tApplied\tResponded', '   \n\t\n']) assert.deepEqual(rates(run(rows, nothing)), now, nothing);
  const twice = log('2 2026-06-02 Applied Responded', '2 2026-06-09 Responded Interview', '2 2026-06-12 Interview Responded', '2 2026-06-15 Responded Interview');
  assert.equal(run(rows, twice).calibration.interviewRate.ownPct, 4);
  const discarded = tracker(...times(10, ['Applied']), ['Discarded']);
  for (const text of ['', log('1 2026-06-05 Applied Responded')]) assert.equal(run(discarded, text).calibration.everApplied, 10);
});

test('what still waits has the date it was sent, or none', () => {
  const rows = tracker(['Applied'], ['Applied', 'Applied 2026-07-01'], ['Applied', 'evaluated only'], ['Responded', 'Applied 2026-06-01']);
  const { inFlight, items } = run(rows, log('1 2026-06-10 Evaluated Applied')).waiting;
  assert.equal(inFlight, 3);
  assert.deepEqual([1, 2, 3].map((num) => { const i = items.find((item) => item.num === num); return [i.dateSource, i.appliedDate, i.elapsedDays, i.beyondTypicalWindow]; }).slice(0, 2), [['status-log', '2026-06-10', 28, true], ['tracker-notes', '2026-07-01', 7, false]]);
  const unknown = items.find((item) => item.num === 3);
  assert.deepEqual([unknown.dateSource, unknown.appliedDate], ['unknown', null]);
  const spelled = run(tracker(...['Applied', 'applied', 'Applied 2026-06-01', 'Aplicado', '**Applied**'].map((status) => [status, 'Applied 2026-07-01'])));
  assert.deepEqual([spelled.waiting.inFlight, spelled.calibration.everApplied], [5, 5]);
});

test('the summary says what it left out', () => {
  const rows = tracker(...times(4, ['Applied']));
  const { dataQuality, velocity: steps } = run(rows, LOG);
  assert.ok(dataQuality.orphans.includes(99));
  assert.deepEqual([dataQuality.unparseable.length, dataQuality.newestObservation], [3, '2026-06-30']);
  assert.equal('benchmark' in steps.interviewToOffer, false, 'one offer is no median to compare');
  const summary = renderSummary(run(rows, LOG), TODAY);
  for (const words of ['velocity data for', 'still waiting, excluded', '3 unparseable ledger lines', 'unrecognized source', 'orphaned tracker#']) assert.ok(summary.includes(words), words);
  const offers = run(rows, log(...[['1', '22'], ['2', '26'], ['3', '31']].flatMap(([n, day]) => [`${n} 2026-05-01 Responded Interview`, `${n} 2026-05-${day} Interview Offer`])));
  assert.equal(offers.velocity.interviewToOffer.median, 25);
  assert.match(renderSummary(offers, TODAY), /vs 20–28d typical \(2019, directional\)/);
});
