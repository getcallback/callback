// The rules of check-jd-archive.mjs: what counts as the saved text of a job post.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectNonContentMarker, hasEmbeddedJdArchive } from '../engine/check-jd-archive.mjs';

const saved = (body, heading = '## Job Description (archived verbatim)') => hasEmbeddedJdArchive(`${heading}\n\n${body}\n\n## Machine Summary\nfoo`);
const REST = 'Director of Marketing, owns demand generation and reports to the CMO.';

test('real text of a post counts, also when it uses the same words as a page that is not a post', () => {
  for (const body of [
    'We are looking for a Senior Widget Engineer.\n\n## Responsibilities\n\nShip widgets and mentor the team.',
    'Posted: 3 days ago\nWe are looking for a Senior Widget Engineer to join our growing platform team.',
    'This role owns curriculum design end to end. See jds/legacy-notes.md for historical context on the prior version of this posting.',
    'This role manages our online course catalog. Please log in to our internal LMS after onboarding to review the current curriculum.',
    'Once hired, you will sign in to our internal LMS daily to manage learner rosters and publish course updates.',
    'You will paraphrase dense source material into plain language for our course catalog and edit copy.',
    'Our earlier course catalog was paraphrased from legacy vendor manuals, and you will rewrite those entries.',
    'Create training notes (a close paraphrase of the technical specifications) for new hires across three teams.',
    'Your deliverable is a faithful paraphrase of customer interviews, written for our product team.',
    'Create a summary that is not a literal copy of source notes, and review it with three regional leads.',
    'You cannot quote customer data verbatim in external reports, so you will summarize findings for the leads.',
  ]) assert.equal(saved(body), true, body);
});

test('a page that is not the post, a placeholder or a retelling does not count', () => {
  for (const body of [
    '<!-- paste JD here -->', '<!--<!---->-->', 'TBD',
    "(the posting's full text,\n   pasted verbatim — see requirement below)",
    'See jds/042-acme-corp-2026-01-15.md for the full archive (archive-posting.mjs --report=042).',
    'See jds/042-2026-01-15_acme_director.pdf for the full archive (archive-posting.mjs --report=42).',
    'Sign in to view this job · Join LinkedIn to see who you know at Acme Corporation.',
    'Please log in to continue. You must sign in to view this content and manage your job alerts.',
    'This job posting is no longer available. It may have been filled or removed by the employer.',
    `Note: the fetch tool would not return the literal text. What follows is a close paraphrase, not a literal copy. ${REST}`,
    `**Mandate (paraphrased):** ${REST}`, `Paraphrased from the original posting: ${REST}`, `**Restated from the original posting:** ${REST}`,
    `This description was paraphrased from the original posting. ${REST}`, `This is a paraphrase of the original posting. ${REST}`,
    `The tool could not reproduce the verbatim text, so this section restates it. ${REST}`,
  ]) assert.equal(saved(body), false, body);
  for (const heading of ['(paraphrase, not verbatim)', '- paraphrased', '— paraphrased', '(not verbatim)', ', not verbatim']) assert.equal(saved(REST, `## Job Description ${heading}`), false, heading);
  assert.equal(hasEmbeddedJdArchive('# Evaluation: Acme — Engineer\n\n**URL:** https://example.com\n'), false);
});

test('the reason is named', () => {
  for (const [text, category] of [
    ['Sign in to view this job · Join LinkedIn to see who you know at Acme.', 'login-wall'], ['404 Not Found. Page not found.', '404-shell'],
    ['Subscribe to continue reading this article.', 'paywall'], ['Please enable JavaScript to run this application.', 'js-required'],
    ['This is a close paraphrase, not a literal copy of the posting.', 'paraphrase'],
  ]) assert.equal(detectNonContentMarker(text)?.category, category);
});
