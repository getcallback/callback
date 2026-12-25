import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { candidateOwnWords, voiceDashWarning, voiceIssues, voiceTellMessage } from '../engine/cv-voice.mjs';


const SOURCE = `# Jane Doe

jane@example.com

## Experience

### Program Manager, Northwind Payments
2021 - 2024

- Ran the weekly release train for the payments app
- Cut deploy time from 2 weeks to 4 hours by writing a checklist the engineers follow
- Worked with support to rewrite the refund help page
`;

const WITH_OWN_VERB = `${SOURCE}- Spearheaded the on-call rota the team already had\n`;

test('markdown emphasis in the source still counts as the candidate phrase', () => {
  const bold = `${SOURCE}- Followed the team best **practices** for the refund page\n`;
  const italic = `${SOURCE}- Followed the team best *practices* for the refund page\n`;
  const generated = 'Followed best practices when rewriting the refund desk';
  assert.equal(voiceIssues(generated, bold).some((issue) => issue.value === 'best practices'), false);
  assert.equal(voiceIssues(generated, italic).some((issue) => issue.value === 'best practices'), false);
  const split = `${SOURCE}best\n**practices** for the refund page\n`;
  assert.equal(voiceIssues(generated, split).some((issue) => issue.value === 'best practices'), true);
  const joined = 'best practices for the refund page';
  assert.equal(voiceIssues(joined, split).some((issue) => issue.value === 'best practices'), true);
  const onOneLine = `${SOURCE}- Followed the team best practices for the refund page\n`;
  assert.equal(voiceIssues(joined, onOneLine).some((issue) => issue.value === 'best practices'), false);
  const absent = `${SOURCE}- Followed the team **refund** process\n`;
  assert.equal(voiceIssues(generated, absent).some((issue) => issue.value === 'best practices'), true);
});

test('a line the candidate wrote is kept, stock verb included', () => {
  const copied = 'Spearheaded the on-call rota the team already had';
  assert.deepEqual(voiceIssues(copied, WITH_OWN_VERB).filter((issue) => issue.kind !== 'invented-number'), []);
  const reused = voiceIssues('Spearheaded the refund help page with support', WITH_OWN_VERB);
  assert.equal(reused.some((issue) => issue.value === 'spearheaded'), false);
});

test('a generated line that adds spearheaded, leveraged, or an em dash fails', () => {
  const generated = [
    'Results-driven program manager who spearheaded cross-functional launches \u2014 leveraging SQL \u2014 to drive significant impact.',
    'Ran the weekly release train for the payments app',
  ].join('\n');
  const issues = voiceIssues(generated, SOURCE);
  const values = issues.map((issue) => issue.value);
  assert.ok(values.includes('spearheaded'));
  assert.ok(values.includes('leveraging'));
  assert.ok(values.includes('results-driven'));
  assert.ok(values.includes('significant impact'));
  assert.ok(values.includes('em dash'));
  assert.match(voiceTellMessage(issues, 'cv.html'), /Voice check failed for cv\.html/);
  assert.match(voiceTellMessage(issues, 'cv.html'), /Keep the candidate's own words/);
  assert.equal(/em dash/.test(voiceTellMessage(issues, 'cv.html')), false);
  assert.match(voiceDashWarning(issues, 'cv.html'), /Voice check warning for cv\.html/);
  assert.match(voiceDashWarning(issues, 'cv.html'), /an em dash/);
});

test('an en dash in a new line warns and a copied en dash does not', () => {
  const source = 'Northwind Payments \u2013 2021 to 2024';
  assert.deepEqual(voiceIssues(source, source).filter((issue) => issue.kind === 'em-dash'), []);
  const fresh = voiceIssues('Owned the payments calendar \u2013 the one the team prints', source);
  assert.deepEqual(fresh.filter((issue) => issue.kind === 'em-dash').map((issue) => issue.value), ['en dash']);
  assert.equal(voiceTellMessage(fresh), null);
  const warning = voiceDashWarning(fresh);
  assert.match(warning, /an en dash/);
  assert.match(warning, /PDF generation normalizes long dashes/);
});

test('a stock phrase written with a long dash or curly quote still fails', () => {
  const issues = voiceIssues('Results\u2013driven lead for the refund page', SOURCE);
  assert.ok(issues.some((issue) => issue.kind === 'banned-phrase' && issue.value === 'results-driven'));
  assert.ok(issues.some((issue) => issue.kind === 'em-dash' && issue.value === 'en dash'));
  assert.match(voiceTellMessage(issues), /"results-driven"/);
  const edge = voiceIssues('Shipped cutting\u2014edge refund tools', SOURCE);
  assert.ok(edge.some((issue) => issue.value === 'cutting-edge'));
  const quote = voiceIssues('Calm in today\u2019s fast-paced world of refunds', SOURCE);
  assert.ok(quote.some((issue) => issue.value === "in today's fast-paced world"));
  const own = `${SOURCE}- Results-driven about the refund queue\n`;
  const copied = voiceIssues('Results\u2013driven lead for the refund page', own);
  assert.equal(copied.some((issue) => issue.kind === 'banned-phrase'), false);
});

test('bold or a tag next to a hyphen does not split a stock phrase', () => {
  const bold = `${SOURCE}- **Results**-driven about the refund queue\n`;
  const copied = voiceIssues('Results\u2013driven lead for the refund page', bold);
  assert.equal(copied.some((issue) => issue.kind === 'banned-phrase'), false);
  const html = voiceIssues('<p><strong>Results</strong>-driven lead for the refund page</p>', SOURCE);
  assert.ok(html.some((issue) => issue.value === 'results-driven'));
  const edge = voiceIssues('<p>Shipped cutting-<em>edge</em> refund tools</p>', SOURCE);
  assert.ok(edge.some((issue) => issue.value === 'cutting-edge'));
});

test('a short line copied whole from the CV keeps its dash', () => {
  const source = 'Program Manager\n2021\u20132024\n';
  assert.deepEqual(voiceIssues('2021\u20132024', source).filter((issue) => issue.kind === 'em-dash'), []);
});

test('a date range dash and the page title are not stock wording', () => {
  const html = [
    '<html><head><title>Jane Doe \u2014 CV</title></head><body>',
    '<p>Northwind Payments</p><p>2022\u20132024</p><p>Mar 2020 \u2013 Present</p>',
    '<p>Ran the weekly release train for the payments app</p>',
    '</body></html>',
  ].join('\n');
  assert.deepEqual(voiceIssues(html, SOURCE).filter((issue) => issue.kind === 'em-dash'), []);
  assert.deepEqual(voiceIssues('Program Manager, Mar 2020 \u2013 Dec 2022', SOURCE).filter((issue) => issue.kind === 'em-dash'), []);
  assert.deepEqual(voiceIssues('Program Manager, March 2020 \u2013 December 2022', SOURCE).filter((issue) => issue.kind === 'em-dash'), []);
  const prose = voiceIssues('<p>Shipped in 2024 \u2013 on time</p>', SOURCE);
  assert.deepEqual(prose.filter((issue) => issue.kind === 'em-dash').map((issue) => issue.value), ['en dash']);
});

test('a metric range written with a dash warns and does not fail the check', () => {
  const source = 'Improved conversion by 20 to 30% on the refund page';
  const generated = 'Improved conversion by 20\u201330% on the refund page';
  const issues = voiceIssues(generated, source);
  assert.deepEqual(issues.filter((issue) => issue.kind === 'em-dash').map((issue) => issue.value), ['en dash']);
  assert.equal(voiceTellMessage(issues), null);
  assert.match(voiceDashWarning(issues), /an en dash/);
});

test('a number that is not in the source fails, and one that is does not', () => {
  const invented = voiceIssues('Cut deploy time by 40% with the same checklist', SOURCE);
  assert.ok(invented.some((issue) => issue.kind === 'invented-number' && issue.value === '40%'));
  assert.equal(voiceTellMessage(invented), null);
  const kept = voiceIssues('Cut deploy time from 2 weeks to 4 hours by writing a checklist the engineers follow', SOURCE);
  assert.deepEqual(kept, []);
});

test('leverage does not match inside a longer word the candidate used', () => {
  const source = 'Wrote the unleveraged cash report';
  assert.deepEqual(voiceIssues('Wrote the unleveraged cash report', source), []);
});

test('a stock word under a Windows line ending in patterns to avoid stays blocked', () => {
  const root = mkdtempSync(join(tmpdir(), 'cv-voice-crlf-'));
  try {
    writeFileSync(join(root, 'voice-dna.md'), [
      '# Voice',
      '## 4. AI WRITING PATTERNS TO AVOID',
      'Do not write pivotal.',
      '## 5. Later',
      'I write spearheaded when I started the rota.',
    ].join('\r\n'));
    const own = candidateOwnWords(root);
    const pivotal = voiceIssues('This was a pivotal release for the payments app', `${SOURCE}\n${own}`);
    assert.ok(pivotal.some((issue) => issue.value === 'pivotal'));
    const started = voiceIssues('She spearheaded the rota the team already had', `${SOURCE}\n${own}`);
    assert.equal(started.some((issue) => issue.value === 'spearheaded'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a stock word quoted only under patterns to avoid stays blocked', () => {
  const root = mkdtempSync(join(tmpdir(), 'cv-voice-avoid-'));
  try {
    writeFileSync(join(root, 'voice-dna.md'), [
      '# Voice',
      '## 4. AI WRITING PATTERNS TO AVOID',
      '### 4A. Puffery',
      'Do not write pivotal.',
      '## 5. Later',
      'I write spearheaded when I started the rota.',
    ].join('\n'));
    const own = candidateOwnWords(root);
    const pivotal = voiceIssues('This was a pivotal release for the payments app', `${SOURCE}\n${own}`);
    assert.ok(pivotal.some((issue) => issue.value === 'pivotal'));
    const started = voiceIssues('She spearheaded the rota the team already had', `${SOURCE}\n${own}`);
    assert.equal(started.some((issue) => issue.value === 'spearheaded'), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a word in the cv-facts allow list or in voice-dna outside the banned list is kept', () => {
  const root = mkdtempSync(join(tmpdir(), 'cv-voice-own-'));
  try {
    mkdirSync(join(root, 'config'));
    writeFileSync(join(root, 'config', 'cv-facts.json'), JSON.stringify({
      allow_metrics: [],
      allow_facts: ['spearheaded the on-call rota'],
      forbidden_phrases: ['leveraged'],
      warn_phrases: [],
    }));
    writeFileSync(join(root, 'voice-dna.md'), [
      '# Voice',
      'I write leveraged when I mean the loan book at Northwind.',
      '## 3. BANNED LIST',
      'spearheaded, leveraged, delve',
      '## 4. After',
      'Short sentences.',
    ].join('\n'));
    const own = candidateOwnWords(root);
    const spear = voiceIssues('She spearheaded the on-call rota for Northwind', `${SOURCE}\n${own}`);
    assert.equal(spear.some((issue) => issue.value === 'spearheaded'), false);
    const loan = voiceIssues('She leveraged the loan book at Northwind', `${SOURCE}\n${own}`);
    assert.equal(loan.some((issue) => issue.value === 'leveraged'), false);
    writeFileSync(join(root, 'voice-dna.md'), '# Voice\n## Banned list\nspearheaded\n');
    writeFileSync(join(root, 'config', 'cv-facts.json'), JSON.stringify({
      allow_metrics: [],
      allow_facts: [],
      forbidden_phrases: ['spearheaded'],
      warn_phrases: [],
    }));
    const bannedOnly = voiceIssues('She spearheaded the weekly release train', `${SOURCE}\n${candidateOwnWords(root)}`);
    assert.ok(bannedOnly.some((issue) => issue.value === 'spearheaded'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

