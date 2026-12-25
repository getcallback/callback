// The rules of analyze-patterns.mjs: what it reads in a report, how it counts, and which
// files it never opens.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyOutcome, extractBlockerType, parseMachineSummary } from '../engine/analyze-patterns.mjs';

const SCRIPT = fileURLToPath(new URL('../engine/analyze-patterns.mjs', import.meta.url));

test('the summary of a report keeps its lists and its small tables', () => {
  const read = parseMachineSummary(['## Machine Summary', '', '```yaml', 'company: "Acme"', 'score: 4.4', 'hard_stops: []', 'soft_gaps:', '  - "No healthcare experience"', 'next_action: "Follow up on ticket #42"',
    'company_confidential: true', 'risk_summary:', '  culture: caution', 'requirement_importance:', '  - requirement: "Fluent German (C1)"', '    match: "missing"', '  - requirement: "Kubernetes"', '    jd_signal: null', '```'].join('\n'));
  assert.deepEqual([read.score, read.hard_stops, read.soft_gaps, read.next_action, read.company_confidential], [4.4, [], ['No healthcare experience'], 'Follow up on ticket #42', true]);
  assert.equal(read.risk_summary.culture, 'caution');
  assert.deepEqual(read.requirement_importance.map((r) => [r.requirement, r.match, r.jd_signal]), [['Fluent German (C1)', 'missing', undefined], ['Kubernetes', undefined, null]]);
  assert.equal('risk_summary' in parseMachineSummary('## Machine Summary\n\n```yaml\ncompany: "Acme"\nscore: 4\n```'), false);
});

test('each status is a good end, a bad end or no end yet', () => {
  assert.deepEqual(['Hired', 'Offer', 'Interview', 'Rejected', 'Applied', 'Discarded'].map(classifyOutcome), ['positive', 'positive', 'positive', 'negative', 'awaiting', 'discarded']);
});

test('what was missing is put in one group, in Chinese too', () => {
  for (const [description, expected] of [
    ['US-only remote', 'geo-restriction'], ['工作地点冲突：上海徐汇每周 4 天到岗且不支持纯远程', 'geo-restriction'], ['每周 4 天到岗，不支持纯远程', 'onsite-requirement'],
    ['要求 8 年以上经验，年限不足', 'seniority-mismatch'], ['薪资上限低于底线', 'other'],
  ]) assert.equal(extractBlockerType({ description, severity: 'hard stop' }), expected, description);
});

test('a link in the tracker cannot make it read a file outside the reports', () => {
  const root = mkdtempSync(join(tmpdir(), 'patterns-'));
  const report = (archetype) => `# Evaluation\n\n## Machine Summary\n\n\`\`\`yaml\ncompany: "Acme"\narchetype: "${archetype}"\nscore: 4.1\n\`\`\`\n`;
  try {
    for (const dir of ['data', 'reports', 'reports-other']) mkdirSync(join(root, dir));
    writeFileSync(join(root, 'reports', '001-a.md'), report('Inside'));
    for (const file of ['outside.md', 'reports-other/x.md']) writeFileSync(join(root, file), report('Outside'));
    symlinkSync(join(root, 'outside.md'), join(root, 'reports', '004-link.md'));
    writeFileSync(join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n'
      + ['reports/001-a.md', 'reports/../outside.md', 'reports/../reports-other/x.md', 'reports/004-link.md'].map((link, i) => `| ${i + 1} | 2026-01-01 | Acme ${i} | Engineer | 4.1/5 | Rejected | ❌ | [${i + 1}](${link}) | |\n`).join(''));
    const out = execFileSync(process.execPath, [SCRIPT, '--min-threshold', '1'], { encoding: 'utf8', env: { ...process.env, CALLBACK_ROOT: root }, stdio: ['ignore', 'pipe', 'ignore'] });
    assert.match(out, /Inside/);
    assert.doesNotMatch(out, /Outside/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
