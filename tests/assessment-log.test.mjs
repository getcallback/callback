// The rows of assessment-log.mjs: what is read, what is refused, and no pass that nobody saw.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRow, parseAssessments, parsePct, summarize } from '../engine/assessment-log.mjs';

test('a percentage is a number or nothing', () => {
  assert.deepEqual(['70', '70%', '70.5 %', '-', '', '?', 'n/a', 'high'].map(parsePct), [70, 70, 70.5, null, null, null, null, null]);
});

test('the log is counted by platform, and a missing number is not a pass', () => {
  const { rows, malformed } = parseAssessments([
    '# a comment', '2026-07-01\tAcme\t042\teSkill\tOffice\t70\t92\tasks about a version from 2008', '2026-07-02\tGlobex\t-\tHackerRank\tJavaScript\t-\t85\t',
    '2026-07-03\tInitech\t013\tCriteria\tAptitude\t65\t60\t', '2026-07-04\tHooli\t-\tPredictive Index\tBehavioral', '2026-07-06\tAcme',
  ].join('\n'));
  assert.deepEqual([rows.length, malformed.length], [4, 1]);
  assert.deepEqual([rows[0].reportNum, rows[0].threshold, rows[0].score, rows[1].reportNum, rows[1].threshold], ['042', 70, 92, null, null]);
  const { quality, aggregates } = summarize(rows, malformed);
  assert.deepEqual([quality.total, quality.staleFlagged, quality.malformedLines.length], [4, 1, 1]);
  const outcome = (name) => { const p = aggregates.byPlatform[name]; return [p.passed, p.failed, p.unknownOutcome]; };
  assert.deepEqual(['eSkill', 'Criteria', 'HackerRank', 'Predictive Index'].map(outcome), [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1]]);
});

test('a new row can be read back, and a bad one is not written', () => {
  const fields = { company: 'Acme', platform: 'eSkill', subject: 'Excel' };
  assert.equal(buildRow(fields, '2026-07-07'), '2026-07-07\tAcme\t-\teSkill\tExcel\t-\t-\t');
  const full = buildRow({ ...fields, report: '042', threshold: '70', score: '92', stale: 'old version' }, '2026-07-07');
  assert.deepEqual([parseAssessments(full).rows[0].score, parseAssessments(full).rows[0].staleNote], [92, 'old version']);
  for (const [bad, message] of [[{ company: undefined }, /--company is required/], [{ threshold: 'high' }, /--threshold must be a percentage/], [{ company: 'A\tcme' }, /tabs/]]) assert.throws(() => buildRow({ ...fields, ...bad }, '2026-07-07'), message);
});
