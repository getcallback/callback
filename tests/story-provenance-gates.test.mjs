// tests/story-provenance-gates.test.mjs — a story-bank figure reaches an
// interviewer, a negotiation or an ATS form only on the terms AGENTS.md's
// Source-of-Truth Boundary sets.
//
// story-provenance-check.mjs once let an unverified one through: `existing`
// matched digits, not units, inside a window that crossed sentences, so a cv.md
// "40%" verified a story's "40-person team".
//
// Run:  node --test tests/story-provenance-gates.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyStoryBank } from '../engine/story-provenance-check.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';


const CV = [
  '# Jane Doe',
  '## Experience',
  '### Acme Corp — Remote',
  '**Staff Engineer**',
  '2019 – 2024',
  '- Led the platform engineering team; cut deploy time 40%.',
  '- Provided 8 hours of on-call coverage each week.',
  '- Ran a 2 hours onboarding workshop for new hires.',
  '',
].join('\n');

const SCALING = [
  '### [Leadership] Scaling the platform team',
  '**S (Situation):** The platform team was too small for the roadmap.',
  '**T (Task):** Grow it without losing velocity.',
  '**A (Action):** Hired aggressively, growing to a 40-person team.',
  '**R (Result):** Reduced incident rate 40% and onboarded 500+ customers.',
  '**Reflection:** Hiring is slower than planned.',
  '',
].join('\n');

const REPORTING = [
  '### [Automation] Weekly reporting',
  '**S (Situation):** Weekly reporting was manual.',
  '**T (Task):** Automate it.',
  '**A (Action):** Built a reporting pipeline.',
  '**R (Result):** Cut reporting from 8 hours to 2 hours, weekly, at $60/hr.',
  '**Reflection:** Automate early.',
  '**Best for questions about:** automation, process improvement',
  '**Provenance:** user-cannot-confirm',
  '',
].join('\n');

const bucketOf = (result, claim) => Object.keys(result).find((k) => result[k].some((c) => c.claim === claim));

// ── story-provenance-check ───────────────────────────────────────────

test('a cv.md percentage does not verify a story headcount with the same digits', () => {
  const result = classifyStoryBank(SCALING, CV);
  assert.equal(result.existing.length, 0, `nothing in this story is in cv.md: ${JSON.stringify(result.existing)}`);
  // cv.md does describe a team, just not its size: supported, not verified.
  assert.equal(bucketOf(result, '40-person'), 'supportedByResume');
});

test('a percentage about a different metric, in a different sentence, is not verified', () => {
  const result = classifyStoryBank(SCALING, CV);
  // cv.md's 40% is deploy time; the story's is incident rate. Their only
  // shared word ("team") sat in the neighbouring Action line, not this one.
  assert.equal(bucketOf(result, '40%'), 'derivedUnverified');
  assert.equal(bucketOf(result, '500+ customers'), 'derivedUnverified');
});

test('the same number and unit in context still verifies', () => {
  const bank = SCALING.replace('Reduced incident rate 40%', 'Cut deploy time 40%');
  assert.equal(bucketOf(classifyStoryBank(bank, CV), '40%'), 'existing');
  // A headcount in other words is the same claim: "a team of 40 people".
  const cv = CV.replace('Led the platform engineering team;', 'Grew the platform team to 40 people;');
  assert.equal(bucketOf(classifyStoryBank(SCALING, cv), '40-person'), 'existing');
});

test('a percentage needs shared words about the metric, not one shared word', () => {
  // Same number, same unit, same sentence shape; "team" is the only word the
  // two have in common, and it says nothing about what the 40% measures.
  const bank = '### Story\n**A (Action):** The team reduced incident rate 40%.\n';
  const cv = '- The team cut deploy time 40%.\n';
  assert.notEqual(bucketOf(classifyStoryBank(bank, cv), '40%'), 'existing');
  // A unit that names the metric needs only one placing word.
  const people = classifyStoryBank('### Story\n**A (Action):** Grew the team to 40 people.\n', '- Led a team of 40 people.\n');
  assert.equal(bucketOf(people, '40 people'), 'existing');
});

test('both endpoints of an hour range must sit in one cv.md sentence', () => {
  const bank = REPORTING.replace('**Provenance:** user-cannot-confirm\n', '');
  assert.notEqual(bucketOf(classifyStoryBank(bank, CV), '8 hours to 2 hours'), 'existing',
    'two unrelated bullets verified an 8-to-2-hours reduction');
  const cv = `${CV}- Cut weekly reporting from 8 hours to 2 hours.\n`;
  assert.equal(bucketOf(classifyStoryBank(bank, cv), '8 hours to 2 hours'), 'existing');
});

test('story-provenance-check rejects --cv or --story-bank without a path', () => {
  const script = join(dirname(dirname(fileURLToPath(import.meta.url))), 'engine/story-provenance-check.mjs');
  for (const args of [['--cv'], ['--cv='], ['--cv', '--summary'], ['--story-bank'], ['--story-bank='], ['--story-bank', '--cv', 'cv.md'], ['--cv', ''], ['--story-bank', ''], ['--cv', '', '--help'], ['--cv', 'cv.md', '--cv', '']]) {
    const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(r.status, 1, describeSpawn(r));
    assert.match(r.stderr, /requires a value/);
  }
});
