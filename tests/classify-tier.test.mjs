// The level in a job title, in the plain cases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyTier } from '../engine/classify-tier.mjs';

test('the title gives the level', () => {
  for (const [tier, ...titles] of [
    ['intern', 'Software Engineer Intern', 'Engineering Intern Program', 'Graduate Engineer Program'],
    ['entry', 'Junior Software Engineer', 'Software Engineer I'],
    ['mid', 'Software Engineer', 'Software Engineer II', 'Graduate Engineer', 'A.I. Researcher', 'I.T. Specialist II'],
    ['senior', 'Senior Software Engineer', 'Staff Engineer', 'Principal Engineer', 'VP of Engineering', 'Senior Intern Coordinator'],
  ]) for (const title of titles) assert.equal(classifyTier(title), tier, title);
});
