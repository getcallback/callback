// An entry's own title_filter replaces the global one for that entry, global negatives included.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';

console.log('\nscan.mjs — per-entry title_filter');

function runScan(portalsContent) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-title-filter-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'data', 'applications.md'), `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`);
    const pipeline = join(dir, 'data', 'pipeline.md');
    const scanHistory = join(dir, 'data', 'scan-history.tsv');
    writeFileSync(pipeline, '# Pipeline\n\n');
    const portals = join(dir, 'portals.yml');
    writeFileSync(portals, portalsContent);
    const stdout = execFileSync(NODE, [join(ROOT, 'engine/scan.mjs'), '--json'], {
      cwd: dir,
      env: {
        ...process.env,
        CALLBACK_ROOT: dir,
        CALLBACK_DATA_DIR: '',
        CALLBACK_PORTALS: portals,
        CALLBACK_PIPELINE: pipeline,
        CALLBACK_SCAN_HISTORY: scanHistory,
      },
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const urls = existsSync(pipeline)
      ? readFileSync(pipeline, 'utf-8').split('\n').filter(l => /^- \[[ x]\]\s+https?:\/\//.test(l))
      : [];
    return { stdout, urls };
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // A handle that Windows still locks must not crash the suite.
    }
  }
}

const kept = urls => [1, 2, 3, 4].filter(n => urls.some(u => u.includes(`/jobs/${n}`)));

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Global Only Board
    careers_url: https://example.invalid/jobs
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { stdout, urls } = runScan(portals);
  if (JSON.stringify(kept(urls)) === '[2]') {
    pass('the global title_filter applies to an entry without its own');
  } else {
    fail(`expected only job 2 (Software Engineer), got ${JSON.stringify(urls)}`);
  }
  if (JSON.parse(stdout).filtered === 3) {
    pass('the receipt counts the titles the filter removed');
  } else {
    fail(`expected 3 filtered:\n${stdout}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Library Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positive:
        - "Librarian"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  if (JSON.stringify(kept(urls)) === '[4]') {
    pass('per-entry title_filter replaces global positive list for that entry');
  } else {
    fail(`expected only job 4 (Librarian), got ${JSON.stringify(urls)}`);
  }
}

{
  const portalsDefault = `title_filter:
  positive:
    - "Contract"
  negative:
    - "Compliance"
tracked_companies:
  - name: Default Board
    careers_url: https://example.invalid/jobs
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls: urlsDefault } = runScan(portalsDefault);
  if (!urlsDefault.some(u => u.includes('/jobs/1')) && urlsDefault.some(u => u.includes('/jobs/3'))) {
    pass('global negative drops matching title for entry using global filter');
  } else {
    fail(`expected job 1 dropped by global negative, got: ${JSON.stringify(urlsDefault)}`);
  }

  const portalsOverride = `title_filter:
  positive:
    - "Contract"
  negative:
    - "Compliance"
tracked_companies:
  - name: Override Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positive:
        - "Contract"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls: urlsOverride } = runScan(portalsOverride);
  if (urlsOverride.some(u => u.includes('/jobs/1')) && urlsOverride.some(u => u.includes('/jobs/3'))) {
    pass('per-entry title_filter replaces global negative list for that entry only');
  } else {
    fail(`expected job 1 and 3 kept by override board, got: ${JSON.stringify(urlsOverride)}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Contract"
tracked_companies:
  - name: Negative Override Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positive:
        - "Contract"
      negative:
        - "Senior"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  if (JSON.stringify(kept(urls)) === '[1]') {
    pass('per-entry negative filter drops matching titles');
  } else {
    fail(`expected only job 1, got ${JSON.stringify(urls)}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Bad Entry Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positve:
        - "Librarian"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  try {
    runScan(portals);
    fail('expected invalid title_filter key to be rejected');
  } catch (err) {
    const stderr = String(err.stderr ?? '') + String(err.stdout ?? '');
    if (/title_filter\.positve is not a recognized key/.test(stderr)) {
      pass('an unknown key in entry title_filter is rejected by name');
    } else {
      fail(`expected config error for title_filter.positve, got:\n${stderr}`);
    }
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Negative Only Board
    careers_url: https://example.invalid/jobs
    title_filter:
      negative:
        - "Contract"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  // Not every title matches, so the global positives were kept.
  if (JSON.stringify(kept(urls)) === '[2]') {
    pass('an entry with negatives but no positives keeps the global positives');
  } else {
    fail(`expected only job 2, got ${JSON.stringify(urls)}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Negative Drop Board
    careers_url: https://example.invalid/jobs
    title_filter:
      negative:
        - "Engineer"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  if (urls.length === 0) {
    pass('an entry with negatives only drops matching titles while keeping global positives');
  } else {
    fail(`expected 0 jobs kept, got ${JSON.stringify(urls)}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Blank Positives Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positive:
        - ""
        - "   "
      negative:
        - "Contract"
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  if (JSON.stringify(kept(urls)) === '[2]') {
    pass('an entry with blank-string positives falls back to global positives');
  } else {
    fail(`expected only job 2, got ${JSON.stringify(urls)}`);
  }
}

{
  const portals = `title_filter:
  positive:
    - "Software"
tracked_companies:
  - name: Blank Positives No Negatives Board
    careers_url: https://example.invalid/jobs
    title_filter:
      positive:
        - ""
        - "   "
    parser:
      command: node
      script: tests/fixtures/title-filter-board.mjs
`;
  const { urls } = runScan(portals);
  if (JSON.stringify(kept(urls)) === '[2]') {
    pass('an entry with blank-only positives and no negatives falls back to global positives');
  } else {
    fail(`expected only job 2, got ${JSON.stringify(urls)}`);
  }
}
