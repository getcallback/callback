// The rows of assessment-log.mjs: what is read, and what is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRow, parseAssessments, parsePct } from '../engine/assessment-log.mjs';

test('a percentage is a number or nothing', () => {
  assert.deepEqual(['70', '70%', '70.5 %', '-', '', '?', 'n/a', 'high'].map(parsePct), [70, 70, 70.5, null, null, null, null, null]);
});

test('a row of an older version is still read, with its score', () => {
  const { rows, malformed } = parseAssessments([
    '# a comment', '2026-07-01\tAcme\t042\teSkill\tOffice\t70\t92\tasks about a version from 2008', '2026-07-02\tGlobex\t-\tHackerRank\tJavaScript\t-\t85\t',
    '2026-07-04\tHooli\t-\tPredictive Index\tBehavioral', '2026-07-06\tAcme',
  ].join('\n'));
  assert.deepEqual([rows.length, malformed.length], [3, 1]);
  assert.deepEqual([rows[0].reportNum, rows[0].threshold, rows[0].score, rows[0].staleNote, rows[1].reportNum, rows[1].threshold, rows[2].kind], ['042', 70, 92, 'asks about a version from 2008', null, null, 'skills-test']);
});

test('a new row can be read back, and a bad one is not written', () => {
  const fields = { kind: 'take-home', company: 'Acme', platform: 'Email', subject: 'A small service' };
  const row = buildRow({ ...fields, report: '042' }, '2026-07-07');
  assert.equal(row, '2026-07-07\tAcme\t042\tEmail\tA small service\t-\t-\t\ttake-home\t-\t-\t-\t-\t-');
  assert.deepEqual(parseAssessments(row).rows.map(({ subject, kind }) => [subject, kind]), [['A small service', 'take-home']]);
  for (const [bad, message] of [[{ company: undefined }, /--company is required/], [{ kind: 'skills-test' }, /--kind must be take-home/], [{ kind: undefined }, /--kind must be take-home/], [{ company: 'A\tcme' }, /tabs/]]) assert.throws(() => buildRow({ ...fields, ...bad }, '2026-07-07'), message);
});
