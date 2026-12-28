// One read of each file per scan gives all that dedup needs. The expected values are written by hand and never made by the
// code under test. The fixture has a row for each rule: an old `added` row, a closed posting, the cooldown of an older
// version, a row with 7 columns and a utm parameter.
import { pass, fail } from './helpers.mjs';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { loadDedupSnapshot } from '../engine/scan.mjs';

console.log('\nscan.mjs — dedup snapshot: one read per source, golden outputs');

const HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\tfingerprint\tposted_at\ttrust_score\ttrust_flags\tnormalized_company';

const HISTORY = [
  HISTORY_HEADER,
  // fresh `added`, with a cosmetic utm param
  'https://boards.greenhouse.io/acme/jobs/1?utm_source=x\t2026-08-01\tgreenhouse\tPlatform Engineer\tAcme\tadded\tRemote\tfp-acme-1\t2026-07-30\t\t\tacme',
  // `added` more than 90 days before today=2026-08-07: the URL is known, the role key is not
  'https://jobs.lever.co/beta/2\t2026-01-01\tlever\tData Engineer\tBeta\tadded\tBerlin\tfp-beta-2\t2025-12-28\t\t\tbeta',
  // closed posting: the URL is known, and it never seeds a role key
  'https://boards.greenhouse.io/gamma/3\t2026-07-01\tgreenhouse\tML Engineer\tGamma\tskipped_expired\tRemote\tfp-gamma-3\t2026-06-28\t\t\tgamma',
  // cooldown rows of an older version hold nothing back
  'https://jobs.example.com/delta/4\t2026-07-15\tashby\tBackend Engineer\tDelta\tcooldown:refused:2026-12-31\tRemote\t\t\t\t\tdelta',
  'https://jobs.example.com/eps/5\t2026-06-01\tashby\tFrontend Engineer\tEpsilon\tcooldown:refused:2026-07-01\tRemote\t\t\t\t\tepsilon',
  // legacy 7-col row, fresh `added`: the URL is known and it seeds a role key
  'https://old.example.com/zeta/6\t2026-08-05\tpersonio-feed\tSRE\tZeta\tadded\tMunich',
  '',
].join('\n');

const PIPELINE = `# Pipeline — Pending URLs

## Pending

- [ ] https://boards.greenhouse.io/pipeco/jobs/7 | PipeCo | Staff Engineer | Remote
- [x] https://jobs.lever.co/doneco/8 | DoneCo | Principal Engineer

## Processed
`;

const APPLICATIONS = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-07-20 | TrackCo | Head of Platform | 4.2/5 | Applied | ✅ | [12](reports/012-trackco-2026-07-20.md) | https://trackco.example.com/careers/9 |
`;

const TODAY = '2026-08-07';

const GOLDEN = {
  seen: [
    'greenhouse:1',
    'greenhouse:7',
    'https://boards.greenhouse.io/gamma/3',
    'https://jobs.lever.co/beta/2',
    'https://jobs.lever.co/doneco/8',
    'https://old.example.com/zeta/6',
    'https://trackco.example.com/careers/9',
  ],
  companyRoles: [
    'acme::platform engineer@@remote',
    'doneco::principal engineer',
    'pipeco::staff engineer@@remote',
    'trackco::head of platform',
    'zeta::sre@@munich',
  ],
};

// Each call gets explicit paths, because the module's own are fixed when it loads.
function inSandbox(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dedup-snapshot-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, 'data', name), content, 'utf-8');
  }
  const paths = {
    scanHistoryPath: join(dir, 'data', 'scan-history.tsv'),
    pipelinePath: join(dir, 'data', 'pipeline.md'),
    applicationsPath: join(dir, 'data', 'applications.md'),
  };
  try {
    return fn(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function sameArray(actual, expected) {
  return actual.length === expected.length && actual.every((v, i) => v === expected[i]);
}

{
  const snapshot = inSandbox(
    { 'scan-history.tsv': HISTORY, 'pipeline.md': PIPELINE, 'applications.md': APPLICATIONS },
    (paths) => loadDedupSnapshot({ ...paths, today: TODAY }),
  );

  if (sameArray([...snapshot.seen].sort(), GOLDEN.seen)) {
    pass('snapshot seen-URL set matches the expected one');
  } else {
    fail(`seen-URL set diverged from golden: [${[...snapshot.seen].sort().join(', ')}]`);
  }

  if (sameArray([...snapshot.seenCompanyRoles].sort(), GOLDEN.companyRoles)) {
    pass('snapshot company+role key set matches golden (closed and cooldown rows excluded, old row free again)');
  } else {
    fail(`company+role keys diverged from golden: [${[...snapshot.seenCompanyRoles].sort().join(', ')}]`);
  }
}

// The day reaches the readers.
{
  const files = { 'scan-history.tsv': HISTORY, 'pipeline.md': PIPELINE, 'applications.md': APPLICATIONS };
  const early = inSandbox(files, (paths) => loadDedupSnapshot({ ...paths, today: '2026-02-01' }));
  if (early.seenCompanyRoles.has('beta::data engineer@@berlin')) {
    pass('a month later the same row still seeds its role key (the day is live, not defaulted)');
  } else {
    fail('the `added` row of a month ago did not seed its role key');
  }
}

// A fresh install: missing files are empty.
{
  try {
    const snapshot = inSandbox({}, (paths) => loadDedupSnapshot({ ...paths, today: TODAY }));
    if (
      snapshot.seen.size === 0 &&
      snapshot.seenCompanyRoles.size === 0
    ) {
      pass('absent dedup sources degrade to empty sets on a fresh install');
    } else {
      fail(`fresh-install snapshot not empty: seen=${snapshot.seen.size} roles=${snapshot.seenCompanyRoles.size}`);
    }
  } catch (err) {
    fail(`fresh-install snapshot threw: ${err.message}`);
  }
}

// An empty file is the same as none.
{
  const snapshot = inSandbox(
    { 'scan-history.tsv': '', 'pipeline.md': '', 'applications.md': '' },
    (paths) => loadDedupSnapshot({ ...paths, today: TODAY }),
  );
  if (snapshot.seen.size === 0 && snapshot.seenCompanyRoles.size === 0) {
    pass('zero-byte dedup sources behave exactly like absent ones');
  } else {
    fail(`zero-byte sources diverged: seen=${snapshot.seen.size} roles=${snapshot.seenCompanyRoles.size}`);
  }
}
