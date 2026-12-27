// tests/scan-ignored-settings.test.mjs. The scan paths share one
// portals.yml but not one reader, and a key the running path never reads used
// to be dropped without a word: the run reported success having ignored it, and
// the same file gave different results depending on which path ran. Each path
// now names the keys it ignores, and the machine-readable result carries the
// same list so a caller can tell two runs of one portals.yml apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { ignoredSettings, retiredSettings, warnIgnoredSettings } from '../engine/lib/scan-settings.mjs';
import { filterFingerprints } from '../engine/scan-ats-full.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = join(ROOT, 'engine/scan.mjs');

// One portals.yml that touches every axis the three paths read differently.
const CONFIG = {
  title_filter: { positive: ['Help Desk'], seniority_boost: ['senior'] },
  title_filter_full: { positive: ['Support Engineer'] },
  domain_filter: ['example.invalid'],
  location_filter: ['Remote'],
  max_posting_age_days: 45,
};

test('the full sweep names the portals.yml keys it does not read', () => {
  assert.deepEqual(ignoredSettings(CONFIG, 'scan-ats-full.mjs'), [
    'max_posting_age_days',
    'title_filter',
  ]);
});

test('title_filter is applied by the full sweep only while title_filter_full is absent', () => {
  // resolveTitleFilterConfig() is title_filter_full ?? title_filter
  const both = { title_filter: { positive: ['a'] }, title_filter_full: { positive: ['b'] } };
  assert.deepEqual(ignoredSettings(both, 'scan-ats-full.mjs'), ['title_filter']);
  assert.deepEqual(ignoredSettings({ title_filter: { positive: ['a'] } }, 'scan-ats-full.mjs'), []);
  assert.deepEqual(ignoredSettings({ title_filter_full: { positive: ['b'] } }, 'scan-ats-full.mjs'), []);
});

test('scan.mjs names the keys only the full sweep reads, and the unread sub-key', () => {
  assert.deepEqual(ignoredSettings(CONFIG, 'scan.mjs'), [
    'domain_filter',
    'title_filter.seniority_boost',
    'title_filter_full',
  ]);
});

test('a key set to nothing worth honouring is not reported', () => {
  assert.deepEqual(ignoredSettings({ max_posting_age_days: 0, staffing_agency_filter: {} }, 'scan-ats-full.mjs'), []);
  assert.deepEqual(ignoredSettings({}, 'scan.mjs'), []);
  assert.deepEqual(ignoredSettings(null, 'scan.mjs'), []);
});

test('a sub-key is not repeated when its parent is already reported', () => {
  const ignored = ignoredSettings({ title_filter_full: { positive: ['x'], seniority_boost: ['senior'] } }, 'scan.mjs');
  assert.deepEqual(ignored, ['title_filter_full']);
});

test('the registry agrees with the filters the full sweep fingerprints', () => {
  // filterFingerprints() is what scan-ats-full.mjs records a run under, so a key
  // it names must never be reported as ignored by that path.
  for (const key of Object.keys(filterFingerprints(CONFIG))) {
    assert.ok(!ignoredSettings(CONFIG, 'scan-ats-full.mjs').includes(key), `${key} is applied there`);
  }
});

test('the warning says one line per key and never fails a run', () => {
  const lines = [];
  warnIgnoredSettings(['domain_filter', 'title_filter_full'], 'scan.mjs', (line) => lines.push(line));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /portals\.yml sets domain_filter; scan\.mjs does not read it/);
  assert.match(lines[1], /portals\.yml sets title_filter_full; scan\.mjs does not read it/);
});

function workspace(portals) {
  const root = mkdtempSync(join(tmpdir(), 'callback-ignored-settings-'));
  mkdirSync(join(root, 'data'), { recursive: true });
  mkdirSync(join(root, 'config'), { recursive: true });
  writeFileSync(join(root, 'portals.yml'), portals);
  writeFileSync(join(root, 'config', 'profile.yml'), '{}\n');
  return root;
}

function runJson(root) {
  return spawnSync(process.execPath, [SCAN, '--dry-run', '--json'], {
    cwd: root,
    env: {
      ...process.env,
      CALLBACK_ROOT: root,
      CALLBACK_PORTALS: join(root, 'portals.yml'),
      CALLBACK_PROFILE: join(root, 'config', 'profile.yml'),
      CALLBACK_PIPELINE: join(root, 'data', 'pipeline.md'),
      CALLBACK_SCAN_HISTORY: join(root, 'data', 'scan-history.tsv'),
    },
    encoding: 'utf-8',
    maxBuffer: 8 * 1024 * 1024,
  });
}

test('scan --json warns about an ignored key and carries it in the receipt', (t) => {
  const root = workspace(`title_filter:
  positive: ["Help Desk"]
title_filter_full:
  positive: ["Support Engineer"]
domain_filter:
  - example.invalid
tracked_companies: []
job_boards: []
`);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runJson(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /portals\.yml sets domain_filter; scan\.mjs does not read it/);
  assert.match(result.stderr, /portals\.yml sets title_filter_full; scan\.mjs does not read it/);
  const receipt = JSON.parse(result.stdout);
  assert.deepEqual(receipt.ignored_settings, ['domain_filter', 'title_filter_full']);
});

test('a portals.yml this path reads whole stays quiet and keeps the receipt shape', (t) => {
  const root = workspace(`title_filter:
  positive: ["Help Desk"]
location_filter:
  - Remote
max_posting_age_days: 45
tracked_companies: []
job_boards: []
`);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runJson(root);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stderr, /does not read it/);
  const receipt = JSON.parse(result.stdout);
  assert.equal('ignored_settings' in receipt, false);
  assert.equal('retired_settings' in receipt, false);
});

test('settings of an older version are named once, on their own and on one company or board', (t) => {
  assert.deepEqual(retiredSettings(null, null), {});
  const root = workspace(`title_filter:
  positive: ["Help Desk"]
visa_filter:
  enabled: true
salary_filter:
  min: 60000
location_filter:
  allow: [Remote]
  workplace_policy:
    onsite_locations: [Oslo]
tracked_companies:
  - name: Alder Works
    careers_url: https://alder.example.invalid
    enabled: false
    skip_tiers: [intern]
job_boards:
  - name: Birch Board
    provider: nodesk
    enabled: false
    filter_on: noc
`);
  writeFileSync(join(root, 'config', 'profile.yml'), 're_apply_windows:\n  default_days: 90\n');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runJson(root);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stderr.match(/.*settings are not used any more.*/g), ['⚠️  Some settings are not used any more. You can delete salary_filter, skip_tiers, visa_filter, filter_on, workplace_policy from portals.yml and re_apply_windows from config/profile.yml.']);
  assert.deepEqual(JSON.parse(result.stdout).retired_settings, { 'portals.yml': ['salary_filter', 'skip_tiers', 'visa_filter', 'filter_on', 'workplace_policy'], 'config/profile.yml': ['re_apply_windows'] });
});

test('the unread seniority_boost warning does not claim another path applies it', () => {
  const lines = [];
  warnIgnoredSettings(['title_filter.seniority_boost'], 'scan.mjs', (line) => lines.push(line));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no scan path reads it/);
  assert.doesNotMatch(lines[0], /Another scan path applies it/);
});

test('the full sweep SIGTERM payload carries ignoredSettings', () => {
  const src = readFileSync(join(ROOT, 'engine/scan-ats-full.mjs'), 'utf-8');
  const early = src.slice(src.indexOf('stoppedEarly: true'));
  const block = early.slice(0, early.indexOf('offers: partial'));
  assert.match(block, /ignoredSettings: ignoredScanSettings/);
});

test('a clean install sets nothing a scan ignores: the shipped portals template has no unread key', async () => {
  const { load } = await import('js-yaml');
  const template = load(readFileSync(join(ROOT, 'templates', 'portals.example.yml'), 'utf-8'));
  assert.deepEqual(ignoredSettings(template, 'scan.mjs'), [], 'every new user would see this warning on every scan');
  assert.deepEqual(retiredSettings(template), {});
});
