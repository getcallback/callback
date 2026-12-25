// tests/discover-new-companies-tracked-join.test.mjs — a JOIN board that
// portals.yml already tracks is not proposed as a new company.
//
// The reverse sweep (scan-ats-full.mjs) names a JOIN company by its board slug,
// so its rows for "examplejoin" never match the entry "Example Join Co".
// discover-new-companies.mjs falls back to the board a row was read from, but
// its board check (coverage-check.mjs atsFromUrl) does not read JOIN addresses,
// so the board came back as a new company on every run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { formatScanHistoryRow } from '../engine/scan.mjs';
import { SCAN_HISTORY_COLUMNS } from '../engine/lib/scan-history-columns.mjs';
import { localToday } from '../engine/lib/local-today.mjs';

const SCRIPT = fileURLToPath(new URL('../engine/discover-new-companies.mjs', import.meta.url));

// The board is tracked under a display name, not its slug, in the URL form
// templates/portals.example.yml uses. A disabled entry still counts.
const TRACKED = [
  { name: 'Example Join Co', careers_url: 'https://join.com/companies/examplejoin', enabled: false },
];

/**
 * Write the reverse sweep's history rows and TRACKED under a scratch data
 * root, run the script there, and return the company names it proposes.
 *
 * @param {import('node:test').TestContext} t
 * @param {Array<[string, string, string]>} postings  [company, url, source] per row
 * @returns {string[]}
 */
function proposedNames(t, postings) {
  const root = mkdtempSync(join(tmpdir(), 'co-discover-boards-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'data'));
  const rows = postings.map(([company, url, source]) => formatScanHistoryRow(
    { url, title: 'Software Engineer', company, location: 'Remote', source }, localToday(), 'added'));
  writeFileSync(join(root, 'data', 'scan-history.tsv'), [SCAN_HISTORY_COLUMNS.join('\t'), ...rows, ''].join('\n'));
  writeFileSync(join(root, 'portals.yml'), yaml.dump({ tracked_companies: TRACKED }));
  const out = execFileSync(process.execPath, [SCRIPT, '--json'], {
    cwd: root, encoding: 'utf-8', timeout: 20000,
    env: {
      ...process.env,
      CALLBACK_ROOT: root,
      CALLBACK_DATA_DIR: '',
      CALLBACK_SCAN_HISTORY: '',
      CALLBACK_PORTALS: '',
      CALLBACK_BLACKLIST: '',
    },
  });
  return JSON.parse(out).companies.map((company) => company.name);
}

test('a tracked JOIN board is not proposed under its slug', (t) => {
  assert.deepEqual(proposedNames(t, [
    ['examplejoin', 'https://join.com/companies/examplejoin/11', 'join-full'],
    ['examplejoin', 'https://join.com/companies/examplejoin/12', 'join-full'],
  ]), []);
});

test('a JOIN board that portals.yml does not track is still proposed', (t) => {
  assert.deepEqual(proposedNames(t, [
    ['otherjoin', 'https://join.com/companies/otherjoin/21', 'join-full'],
    ['otherjoin', 'https://join.com/companies/otherjoin/22', 'join-full'],
  ]), ['otherjoin']);
});
