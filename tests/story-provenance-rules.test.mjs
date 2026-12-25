// The rules of story-provenance-check.mjs: where the number in a story comes from, and what
// is said when there is nothing to compare.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyStoryBank, diagnose, parseStoryBlocks } from '../engine/story-provenance-check.mjs';

const CV = `# Experience

## Course Designer — Acme University (2022-2025)
- Reduced onboarding time from 8 hours to 2 hours per cohort by automating manual configuration steps.
- Led a cross-functional team through a full LMS migration with zero data loss.

# Filler

Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.

# Summary

Brings 15 years of unrelated professional background in adult education prior to course design work.
`;
const story = (title, action, provenance = '') => `### [Theme] ${title}\n${provenance ? `**Provenance:** ${provenance}\n` : ''}**Situation:** New hires needed help.\n**Action:** ${action}\n**Best for questions about:** training\n\n`;
const TRAINING = 'Built a training program covering core software skills. Delivered training to 275 employees across each cohort rotation.';
const where = (bank) => { const result = classifyStoryBank(bank, CV); return ['existing', 'supportedByResume', 'derivedUnverified', 'userCannotConfirm'].filter((key) => result[key].length > 0); };

test('a number is sorted by what proves it', () => {
  for (const [bank, expected] of [
    [story('Onboarding', 'Time dropped from 8 hours to 2 hours per cohort.'), 'existing'],
    [story('Migration', 'Led a 15-person team through the full LMS migration.'), 'supportedByResume'],
    [story('Rollout', '500+ employees completed the rollout within the quarter.'), 'derivedUnverified'],
    [story('Vendor', 'Estimated 40% savings on licensing costs.', 'user-cannot-confirm'), 'userCannotConfirm'],
  ]) assert.deepEqual(where(bank), [expected]);
});

test('what the person said about the source of a number decides', () => {
  assert.deepEqual(where(story('Program', TRAINING)), ['supportedByResume']);
  for (const provenance of ['user-stated 2026-02-01', 'source: cv.md']) assert.deepEqual(where(story('Program', TRAINING, provenance)), ['existing'], provenance);
  const [first, second] = parseStoryBlocks(story('Program', TRAINING) + story('Vendor', '40% saved.', 'User-Cannot-Confirm'));
  assert.deepEqual([first.title, first.provenance, second.provenance], ['Program', null, 'user-cannot-confirm']);
});

test('nothing to compare is explained, never read as a good result', () => {
  assert.deepEqual([diagnose(false, true, 0, 0), diagnose(true, false, 0, 0), diagnose(true, true, 0, 0), diagnose(true, true, 3, 0)].map((d) => d.reason),
    ['no-story-bank', 'no-cv', 'no-stories-parsed', 'no-numeric-claims-found']);
  assert.equal(diagnose(true, true, 3, 2), null);
});
