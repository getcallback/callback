// The rules of check-jd-archive.mjs: what counts as the saved text of a job post, and which
// reports are named when it is missing.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkJdArchive, detectNonContentMarker, findUnarchivedApplications, hasEmbeddedJdArchive, hasMissingArchive, isGambitReport, mapTrackerCaptureLinks, parseReportFilename } from '../engine/check-jd-archive.mjs';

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

test('the name of a report gives its number and company, or nothing', () => {
  assert.deepEqual([parseReportFilename('042-hays-group-2026-01-15.md').reportNum, parseReportFilename('042-hays-group-2026-01-15.md').companySlug], [42, 'hays-group']);
  for (const name of ['not-a-report.md', '042-acme-2026-01-15.txt']) assert.equal(parseReportFilename(name), null);
});

test('a report on a job that nobody posted needs no saved post, and only its own header says so', () => {
  assert.equal(isGambitReport('# Gambit: Acme\n\n**Mode:** gambit (speculative)\n'), true);
  assert.equal(isGambitReport('# Evaluation: Acme\n\n**URL:** https://example.com\n\n## Notes\n\n```\n**Mode:** gambit\n```\n'), false);
});

const HEAD = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n';

test('a report is named when its post is not saved, more softly when the tracker knows the job', () => {
  const root = mkdtempSync(join(tmpdir(), 'jd-archive-'));
  const [reports, jds, tracker] = ['reports', 'jds', 'applications.md'].map((name) => join(root, name));
  const report = (name, body = '') => writeFileSync(join(reports, name), `# Evaluation: X\n\n**URL:** https://example.com\n\n${body}`);
  const row = (num, status, link, notes = '') => `| ${num} | 2026-01-01 | X | Analyst | 4.0/5 | ${status} | ✅ | ${link} | ${notes} |\n`;
  try {
    for (const dir of [reports, jds]) mkdirSync(dir);
    for (const name of ['001-acme-2026-01-01.md', '002-globex-2026-01-02.md', '003-initech-2026-01-03.md', '004-umbrella-2026-01-04.md', '005-cyber-2026-01-05.md', 'by-hand.md']) report(name);
    report('006-oscorp-2026-01-06.md', '## Job Description (archived verbatim)\nSee jds/006-oscorp-2026-01-06.md for the full archive (archive-posting.mjs --report=006).\n');
    report('007-wayne-2026-01-07.md', '## Job Description (archived verbatim)\nSee jds/007-wayne-2026-01-07.md for the full archive (archive-posting.mjs --report=007).\n');
    for (const name of ['001-2026-01-01_othercorp_analyst.pdf', '006-2026-01-06_oscorp_analyst.pdf']) writeFileSync(join(jds, name), 'pdf');
    writeFileSync(join(jds, 'any-name.md'), 'A'.repeat(200));
    const alone = checkJdArchive(reports, jds);
    assert.deepEqual(alone.findings.map((f) => f.file).sort(), ['001-acme-2026-01-01.md', '002-globex-2026-01-02.md', '003-initech-2026-01-03.md', '004-umbrella-2026-01-04.md', '005-cyber-2026-01-05.md', '007-wayne-2026-01-07.md', 'by-hand.md']);
    assert.equal(alone.findings.find((f) => f.file === 'by-hand.md').report, null, 'no number is guessed');
    assert.equal(hasMissingArchive(alone.findings), true);

    writeFileSync(tracker, HEAD + row(1, 'Rejected', '[1](reports/001-acme-2026-01-01.md)') + row(2, 'Applied', '[2](reports/002-globex-2026-01-02.md)', 'see jds/gone.md')
      + row(4, 'Applied', '[4](reports/004-umbrella-2026-01-04.md)') + row(5, 'Interview', '[4](reports/004-umbrella-2026-01-04.md)') + row(6, 'Applied', '[5](reports/005-cyber-2026-01-05.md)', 'see jds/any-name.md')
      + row(8, 'Interview', '[8](jds/any-name.md)') + row(9, 'Applied', '—') + row(10, 'SKIP', '—'));
    const joined = new Map(checkJdArchive(reports, jds, { trackerPath: tracker }).findings.map((f) => [f.file, f.type]));
    assert.equal(joined.has('001-acme-2026-01-01.md'), false, 'the job is over');
    assert.equal(joined.has('005-cyber-2026-01-05.md'), false, 'the row links a saved post');
    for (const file of ['002-globex-2026-01-02.md', '003-initech-2026-01-03.md', '004-umbrella-2026-01-04.md']) assert.equal(joined.get(file), 'jd-archive-review-due', file);
    const links = mapTrackerCaptureLinks(tracker, jds);
    assert.deepEqual([5, 8, 2].map((num) => links.has(num)), [true, true, false]);
    assert.deepEqual(findUnarchivedApplications(tracker, reports, jds).map((r) => String(r.row)), ['9']);
    assert.deepEqual(findUnarchivedApplications(null, reports, jds), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
