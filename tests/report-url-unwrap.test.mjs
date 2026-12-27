#!/usr/bin/env node
/**
 * Report **URL:** tokens often arrive as markdown autolinks with trailing
 * punctuation from the inline header: `<https://…/job>,` or `<https://…>).`.
 * Strip punctuation before the angle brackets. The other order leaves a
 * trailing `>`, which breaks URL dedup and duplicate-report checks.
 *
 * Run: node tests/test-all.mjs --only report-url-unwrap
 */

import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { unwrapReportUrlToken } from '../engine/tracker-parse.mjs';
import { normalizeUrl } from '../engine/url-key.mjs';

console.log('\nReport URL token unwrap (angle brackets + trailing punctuation)');

const cases = [
  ['<https://boards.greenhouse.io/acme/jobs/123>,', 'https://boards.greenhouse.io/acme/jobs/123'],
  ['<https://boards.greenhouse.io/acme/jobs/123>).', 'https://boards.greenhouse.io/acme/jobs/123'],
  ['<https://boards.greenhouse.io/acme/jobs/123>', 'https://boards.greenhouse.io/acme/jobs/123'],
  ['https://boards.greenhouse.io/acme/jobs/123,', 'https://boards.greenhouse.io/acme/jobs/123'],
  ['https://boards.greenhouse.io/acme/jobs/123', 'https://boards.greenhouse.io/acme/jobs/123'],
  ['N/A', 'N/A'],
];

for (const [input, expected] of cases) {
  const got = unwrapReportUrlToken(input);
  if (got === expected) pass(`unwrap ${JSON.stringify(input)}`);
  else fail(`unwrap ${JSON.stringify(input)}: got ${JSON.stringify(got)}, want ${JSON.stringify(expected)}`);
}

{
  const dirty = unwrapReportUrlToken('<https://boards.greenhouse.io/acme/jobs/123>,');
  const clean = unwrapReportUrlToken('https://boards.greenhouse.io/acme/jobs/123');
  if (normalizeUrl(dirty) === normalizeUrl(clean) && normalizeUrl(dirty) !== '') {
    pass('unwrapped angle+comma URL shares a normalizeUrl key with the bare URL');
  } else {
    fail(`normalizeUrl keys diverge: dirty=${JSON.stringify(normalizeUrl(dirty))} clean=${JSON.stringify(normalizeUrl(clean))}`);
  }
}

{
  const work = mkdtempSync(join(tmpdir(), 'co-url-unwrap-merge-'));
  try {
    mkdirSync(join(work, 'reports'), { recursive: true });
    mkdirSync(join(work, 'adds'), { recursive: true });
    writeFileSync(join(work, 'applications.md'), `# Applications Tracker

| # | Date | Company | Role | Status | Score | PDF | Report | Notes | URL |
|---|------|---------|------|--------|-------|-----|--------|-------|-----|
| 1 | 2026-10-01 | Acme | Platform Engineer | Evaluated | 4.1/5 | ❌ | [1](reports/001-acme-2026-10-01.md) | |  |
`);
    writeFileSync(
      join(work, 'reports/001-acme-2026-10-01.md'),
      '# Acme — Platform Engineer\n\n**Score:** 4.1/5 | **URL:** <https://boards.greenhouse.io/acme/jobs/123>, | **PDF:** -\n',
    );
    writeFileSync(
      join(work, 'adds/002.tsv'),
      'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n'
        + '2\t2026-10-02\tAcme\tData Analyst\tEvaluated\t4.0/5\t❌\t[2](reports/002-acme-2026-10-02.md)\tre\thttps://boards.greenhouse.io/acme/jobs/123\n',
    );
    writeFileSync(
      join(work, 'reports/002-acme-2026-10-02.md'),
      '# Acme — Data Analyst\n\n**Score:** 4.0/5 | **URL:** https://boards.greenhouse.io/acme/jobs/123\n',
    );
    const mergeOut = execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        CALLBACK_TRACKER: join(work, 'applications.md'),
        CALLBACK_ADDITIONS: join(work, 'adds'),
        CALLBACK_DATA_DIR: work,
        CALLBACK_ROOT: work,
      },
      timeout: 30000,
    });
    const rows = readFileSync(join(work, 'applications.md'), 'utf8').split('\n').filter((l) => /^\| \d+/.test(l));
    if (rows.length === 1 && rows[0].includes('Data Analyst') && /🔄1 updated/.test(mergeOut)) {
      pass('an addition with the URL that an angle+comma report header names updates instead of adding a duplicate row');
    } else {
      fail(`same-URL addition produced ${rows.length} rows:\n${rows.join('\n')}\n${mergeOut}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
