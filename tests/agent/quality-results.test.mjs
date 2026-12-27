import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { compare, startResult } from './quality-results.mjs';
import { CASES, studied } from './quality-study.mjs';
import { standIn } from './stand-in.mjs';

const GIVEN = { tasks: ['evaluate'], prompts: ['agent/prompts/evaluate.md'] };
const yes = (...scores) => ({ right: true, scores });
const no = (...scores) => ({ right: false, scores });

test('a first run is kept with its date, model and prompts, and the next one says what is different', async (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'callback-results-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  assert.match(startResult('study', GIVEN, folder)({ baker: yes(4.5, 4.6), miller: no(3.1, 3.1) }), /^Now: 1 of 2 right.*\nThere is no older result/);
  const [file] = readdirSync(path.join(folder, 'study'));
  const kept = JSON.parse(readFileSync(path.join(folder, 'study', file), 'utf8'));
  assert.match(kept.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.match(kept.models.evaluate, /^claude-.+ \(\w+\)$/);
  assert.match(kept.prompts, /^[0-9a-f]{8}$/);
  assert.deepEqual([kept.passed, kept.of, kept.cases.baker.scores], [1, 2, [4.5, 4.6]]);

  await wait(5); // a result is named by its time
  const other = startResult('study', { ...GIVEN, prompts: ['agent/prompts/read-job.md'] }, folder)({ baker: yes(4.5, 4.6), miller: yes(4.1, 4.1) });
  assert.match(other, /^Before, on .+: 1 of 2 right.+\nNow: 2 of 2 right.+\n {2}miller: wrong \(3\.1 3\.1\) before, right \(4\.1 4\.1\) now\nThis result/);
  assert.equal(new Set(other.match(/prompts [0-9a-f]{8}/g)).size, 2, 'another prompt has another mark');
  assert.equal(readdirSync(path.join(folder, 'study')).length, 2);

  assert.match(startResult('read', GIVEN, folder)({ baker: { right: null, scores: [] } }), /kept no result/);
  assert.deepEqual(readdirSync(folder), ['study'], 'a run without one answer is nothing to compare with');
});

test('two results differ in the cases that came out another way, and in how far their scores spread', () => {
  const before = { cases: { same: yes(4, 4.2), moved: yes(4.4, 4.6), wider: yes(4.1, 4.2), calmer: no(2, 3), cut: yes(4, 4.6, 4.1) } };
  const now = { cases: { same: yes(4.1, 4.3), moved: no(3.8, 4), wider: yes(3.6, 4.4), calmer: no(2, 2.1), cut: { right: null, scores: [4, 4.1] }, added: yes(5) } };
  assert.deepEqual(compare(before, now), [
    'moved: right (4.4 4.6) before, wrong (3.8 4) now',
    'wider: right (4.1 4.2) before, right (3.6 4.4) now. The scores spread more',
    'calmer: wrong (2 3) before, wrong (2 2.1) now. The scores spread less',
    'cut: right (4 4.6 4.1) before, did not finish (4 4.1) now',
    'added: not there before, right (5) now',
  ]);
});

test('a study that fails does not lose the other two of its job', async (t) => {
  const root = process.env.CALLBACK_ROOT;
  t.after(() => { if (root === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = root; });
  const parts = (value) => ({ work: value, skills: value, level: value, place: value, company: value });
  const answer = { fit_why: parts('It is the work they do now.'), fit: parts(4.5), dealbreakers: [], decision: 'Apply', verdict: 'Apply.', closes_on: null, where: { quote: null, countries: ['India'], permission: null, permission_quote: null },
    needs: [], strengths: [], gaps: [], level_plan: 'Yours.', pay: { stated: null, market: 'I found no figures.', ask: 'Ask for the range first.', found: null, more: null }, legitimacy: { tier: 'High Confidence', signals: [], doubt: null }, risks: [], ask_first: [], ask_you: null };
  const claude = standIn(t);
  claude.now(['answers', 'refuses', 'answers'], [answer]);
  const { right, scores, decisions, error } = await studied(CASES[0]);
  assert.deepEqual([right, scores, decisions], [null, [4.5, 4.5], ['Apply', 'Apply']]);
  assert.match(error, /safety checks/);
  assert.equal(claude.told().length, 3);
  claude.now('answers', [{ ...answer, fit: parts(2) }]); // under 4 it is never "Apply", so each draft is sent back
  assert.equal((await studied(CASES[0])).right, false, 'drafts that all failed are a wrong answer, and not a missing one');
  claude.now('answers', [{ ...answer, decision: 'Skip' }]);
  assert.deepEqual([(await studied(CASES[0])).right, (await studied(CASES.find((one) => one.decision === 'Skip' && !one.low_pay))).right], [false, true]);
});
