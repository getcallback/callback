// The rules of company-history.mjs: what a company did with you before, and what cannot be
// said about a job board.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCompanyCards, getCompanyCard, renderSummary } from '../engine/company-history.mjs';
import { normalizeCompanyName } from '../engine/invite-match.mjs';

const row = (num, company, status, date) => ({ num, date, company, role: 'Engineer', score: '4/5', status, pdf: '✅', report: `reports/${num}.md`, notes: '' });
const build = (trackerRows, more = {}) => buildCompanyCards(
  { trackerRows, followupRows: [], repostClusters: [], sourcesLoaded: { tracker: true, followups: true, scanHistory: true, statusLog: false }, ...more },
  { now: new Date('2026-07-09T00:00:00Z'), silenceWindowDays: 28 },
);

test('each company gets one label from what it did', () => {
  const result = build([
    row(1, 'Silent Co', 'Applied', '2026-05-01'), row(2, 'Answered Co', 'Rejected', '2026-06-01'), row(3, 'Hired Co', 'Hired', '2026-06-01'),
    row(4, 'Both Co', 'Applied', '2026-05-01'), row(5, 'Both Co', 'Rejected', '2026-06-20'),
    row(6, 'Waiting Co', 'Applied', '2026-07-05'), row(7, 'Old Co', 'Applied', '2025-01-01'), row(8, 'Read Co', 'Evaluated', '2026-06-01'),
  ]);
  const label = (name) => getCompanyCard(result, name).responsiveness.label;
  assert.deepEqual(['Silent Co', 'Answered Co', 'Hired Co', 'Both Co', 'Waiting Co', 'Old Co', 'Read Co', 'Unknown Co'].map(label),
    ['silent-on-you', 'responded-before', 'responded-before', 'mixed', 'no-history', 'no-history', 'no-history', 'no-history']);
  assert.equal(getCompanyCard(result, 'Both Co').responsiveness.facts.length, 2);
  assert.doesNotMatch(renderSummary(result), /risk|ghost/i);
});

test('two follow-ups without an answer make the silence sure', () => {
  const followup = (date) => ({ appNum: 1, date, company: 'A', role: 'x', channel: 'Email', contact: '', notes: '' });
  const result = build([row(1, 'Asked Twice Co', 'Applied', '2026-05-01'), row(2, 'Not Asked Co', 'Applied', '2026-05-01')], { followupRows: [followup('2026-06-01'), followup('2026-06-08')] });
  assert.deepEqual(['Asked Twice Co', 'Not Asked Co'].map((name) => getCompanyCard(result, name).responsiveness.facts[0].confidence), ['confirmed-by-followups', 'unconfirmed']);
});

test('names in one spelling are one company, and names in other scripts are not mixed up', () => {
  const result = build([['Acme Inc.', 1], ['ACME, INC', 2], ['アクメ株式会社', 3], ['グロベックス合同会社', 4], ['Яндекс', 5], ['?', 6]].map(([name, num]) => row(num, name, 'Applied', '2026-01-01')));
  assert.deepEqual([result.companies.length, result.dataQuality.unjoinable], [4, 1]);
});

test('a job board says that reposts were not looked at', () => {
  const aggregators = new Map([[normalizeCompanyName('board.example'), 'board.example']]);
  const cluster = { company: 'Regular Co', role: 'Engineer', repostCount: 2, daysSpan: 30, lastSeen: '2026-06-20' };
  const result = build([row(1, 'board.example', 'Applied', '2026-05-01'), row(2, 'Regular Co', 'Evaluated', '2026-06-01')], { repostClusters: [cluster], aggregators });
  const board = getCompanyCard(result, 'board.example');
  assert.deepEqual([board.postingChurn.label, board.postingChurn.clusters.length, board.explanations.length], ['aggregator-not-evaluated', 0, 2]);
  assert.equal(renderSummary(result).split('note:').length - 1, 2, 'the summary prints both notes');
  assert.equal(getCompanyCard(result, 'Regular Co').postingChurn.label, 'reposts-detected');
  const alone = build([], { aggregators });
  assert.deepEqual(alone.companies.map((card) => [card.company, card.postingChurn.label]), [['board.example', 'aggregator-not-evaluated']]);
  assert.equal(getCompanyCard({ ...alone, companies: [] }, 'board.example').postingChurn.label, 'aggregator-not-evaluated');
  assert.equal(getCompanyCard(build([row(1, 'board.example', 'Evaluated', '2026-06-01')]), 'board.example').postingChurn.label, 'none-detected');
});
