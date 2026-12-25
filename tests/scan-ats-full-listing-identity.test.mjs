// tests/scan-ats-full-listing-identity.test.mjs: the sweep and scan.mjs share
// the provider listing identity, so a posting whose URL changed is saved once.
//
// scan.mjs records each match's `listing_key` in scan-history.tsv and skips a
// later URL with the same key. scan-ats-full.mjs writes to the same
// history and pipeline but neither stored that key nor read it, so a posting
// one script had saved came back as new from the other under an edited URL:
// two Pending entries and two `added` rows.
//
// Driven end to end: the greenhouse provider is stubbed with a --import preload
// to return one posting with a fixed listingIdentity, at the URL in
// STUB_POSTING. Run 1 sees the original title, run 2 the edited one (same
// posting, so the same identity, but a new title in the URL of the employer). No
// network is involved; a real request fails the run.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { computeListingFingerprint } from '../engine/listing-fingerprint.mjs';
import { SCAN_HISTORY_COLUMNS, parseScanHistoryLine } from '../engine/lib/scan-history-columns.mjs';

const identity = { ats_provider: 'greenhouse', board_slug: 'acme', posting_id: '123' };
const listingKey = computeListingFingerprint({ strong: identity }).listing_key;
const original = { title: 'Staff Engineer', url: 'https://careers.acme.example/roles/staff-engineer' };
const edited = { title: 'Senior Staff Engineer', url: 'https://careers.acme.example/roles/senior-staff-engineer' };

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'ats-full-identity-'));
  mkdirSync(join(dir, 'data', 'cache', 'ats-companies'), { recursive: true });
  writeFileSync(join(dir, 'data', 'cache', 'ats-companies', 'greenhouse.json'), JSON.stringify(['acme']), 'utf-8');
  writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n## Pending\n', 'utf-8');
  writeFileSync(join(dir, 'data', 'applications.md'), '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n', 'utf-8');
  writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive:\n    - Engineer\ntracked_companies:\n  - name: acme\n    careers_url: https://job-boards.greenhouse.io/acme\n', 'utf-8');
  // A --import preload, so each script runs as the entry point itself and its
  // main-module guard needs no argv[1] rewrite (main-guard-convention).
  const preload = join(dir, 'preload.mjs');
  writeFileSync(preload, `
import provider from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine', 'providers', 'greenhouse.mjs')).href)};
provider.fetchListing = undefined;
provider.fetch = async () => {
  const postings = [].concat(JSON.parse(process.env.STUB_POSTING));
  return postings.map((posting) => ({ ...posting, company: 'acme', location: 'Remote', postedAt: Date.now(), description: '',
    listingIdentity: ${JSON.stringify(identity)} }));
};
globalThis.fetch = async (url) => { throw new Error('Unexpected network request ' + url); };
`, 'utf-8');
  return dir;
}

function run(dir, script, posting) {
  const args = ['--import', pathToFileURL(join(dir, 'preload.mjs')).href, join(ROOT, script)];
  if (script === 'engine/scan-ats-full.mjs') args.push('--ats', 'greenhouse');
  const result = spawnSync(NODE, args, {
    cwd: dir, encoding: 'utf-8', timeout: 120_000,
    env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml'), CALLBACK_DATA_DIR: '',
      CALLBACK_DNS_LOOKUPS_PER_MIN: '0', CALLBACK_HOST_PACING: '0', STUB_POSTING: JSON.stringify(posting) },
  });
  if (result.status !== 0) fail(`${script} exited ${result.status}\n${String(result.stderr).slice(-800)}`);
}

const pending = (dir) => readFileSync(join(dir, 'data', 'pipeline.md'), 'utf-8')
  .split('\n').filter((line) => /^- \[ \] https:\/\/(careers|jobs)\.acme\.example\//.test(line));
const historyRows = (dir) => {
  const path = join(dir, 'data', 'scan-history.tsv');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf-8').split('\n').filter((line) => line && !line.startsWith('url\t')).map(parseScanHistoryLine);
};
const describe = (dir) => JSON.stringify({ pending: pending(dir), history: historyRows(dir).map((r) => [r.portal, r.status, r.url, r.listing_key]) });

console.log('\nscan-ats-full: listing identity shared with scan.mjs');

{
  const dir = sandbox();
  try {
    run(dir, 'engine/scan-ats-full.mjs', original);
    const added = historyRows(dir).filter((r) => r.status === 'added');
    if (added.length === 1 && added[0].portal === 'greenhouse-full' && added[0].listing_key === listingKey) {
      pass('a sweep history row carries the posting\'s listing_key');
    } else fail(`sweep history row has no listing_key: ${describe(dir)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [first, second] of [['engine/scan-ats-full.mjs', 'engine/scan.mjs'], ['engine/scan.mjs', 'engine/scan-ats-full.mjs']]) {
  const dir = sandbox();
  try {
    run(dir, first, original);
    run(dir, second, edited);
    const lines = pending(dir);
    if (lines.length === 1 && lines[0].includes(original.url)) {
      pass(`${first} then ${second} under an edited URL: one Pending entry`);
    } else fail(`${first} then ${second} saved the posting twice: ${describe(dir)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A verification rejection pins its own URL but lends its identity to no
// other URL, as in scan.mjs (tests/scan-listing-fingerprint.test.mjs).
{
  const dir = sandbox();
  try {
    const row = { url: original.url, first_seen: new Date().toISOString().slice(0, 10), portal: 'greenhouse-api',
      title: original.title, company: 'acme', status: 'skipped_expired', location: 'Remote', listing_key: listingKey };
    writeFileSync(join(dir, 'data', 'scan-history.tsv'),
      `${SCAN_HISTORY_COLUMNS.join('\t')}\n${SCAN_HISTORY_COLUMNS.map((name) => row[name] ?? '').join('\t')}\n`, 'utf-8');
    run(dir, 'engine/scan-ats-full.mjs', edited);
    const lines = pending(dir);
    if (lines.length === 1 && lines[0].includes(edited.url)) {
      pass('a skipped_expired row with a listing_key does not stop a live alias');
    } else fail(`a skipped_expired row suppressed a live alias: ${describe(dir)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A legacy history row (no listing_key) pins the posting's URL. When the
// sweep matches that URL, it claims the listing identity as scan.mjs does,
// so the same posting at another URL stays a duplicate.
{
  const dir = sandbox();
  try {
    const row = { url: original.url, first_seen: new Date().toISOString().slice(0, 10), portal: 'greenhouse-full',
      title: original.title, company: 'acme', status: 'added', location: 'Remote' };
    writeFileSync(join(dir, 'data', 'scan-history.tsv'),
      `${SCAN_HISTORY_COLUMNS.join('\t')}\n${SCAN_HISTORY_COLUMNS.map((name) => row[name] ?? '').join('\t')}\n`, 'utf-8');
    const alias = { title: original.title, url: 'https://jobs.acme.example/staff-engineer' };
    run(dir, 'engine/scan-ats-full.mjs', [original, alias]);
    const lines = pending(dir);
    if (lines.length === 0) {
      pass('a URL matched on a legacy history row claims the listing identity, so its alias is not saved');
    } else fail(`a legacy row's alias was saved again: ${describe(dir)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A match the blacklist drops at the end of the run claims no identity, as
// scan.mjs rejects it before its dedup check: the allowed URL of the same
// posting is still saved.
{
  const dir = sandbox();
  try {
    writeFileSync(join(dir, 'data', 'blacklist.md'),
      '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| jobs.acme.example | 2026-01-01 | domain | test |\n', 'utf-8');
    const blocked = { title: original.title, url: 'https://jobs.acme.example/staff-engineer' };
    run(dir, 'engine/scan-ats-full.mjs', [blocked, original]);
    const lines = pending(dir);
    if (lines.length === 1 && lines[0].includes(original.url)) {
      pass('a blacklisted alias does not claim the identity; the allowed URL is saved');
    } else fail(`a blacklisted alias blocked the allowed URL: ${describe(dir)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A resumed sweep: a checkpoint match whose identity this data root already
// holds is not saved again, and a fresh one gets its listing_key.
{
  const { claimSweepOffer } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const seen = new Set([`listing:${listingKey}`]);
  const other = { title: 'Platform Engineer', url: 'https://careers.acme.example/roles/platform-engineer', listingIdentity: { ...identity, posting_id: '456' } };
  if (!claimSweepOffer({ ...edited, listingIdentity: identity }, seen) && claimSweepOffer(other, seen)
    && other.listingKey === computeListingFingerprint({ strong: other.listingIdentity }).listing_key) {
    pass('a checkpoint offer whose listing identity is already seen is not resumed');
  } else fail(`checkpoint identity ignored: ${JSON.stringify([...seen])}`);
}
