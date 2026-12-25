// tests/local-time-stamps.test.mjs — writers that stamp a record with the
// UTC clock now use the local one.
//
//   generate-pdf.mjs       the date column of data/pdf-index.tsv.
//   fix-slugs.mjs          the `(slug migrated … <date>, verify-portals)` note
//                          it writes into portals.yml.
//   discover-new-companies.mjs  the date in the banner of its YAML.
//
// Every other "today" in the repo already goes through engine/lib/local-today.mjs. These were missed because they stamp
// rather than gate.
//
// PINNED INSTANT in a zone far from UTC: Pacific/Kiritimati is UTC+14, so
// 20:30Z on the 17th is 10:30 on the 18th there, and no two readings of the
// clock can agree by accident.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rmSync } from './helpers.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TZ = 'Pacific/Kiritimati';
const INSTANT = '2026-08-17T20:30:00Z';
const LOCAL_DAY = '2026-08-18';
const UTC_DAY = '2026-08-17';

// Replace Date so `new Date()` and Date.now() return INSTANT; dated
// constructions are untouched.
const FREEZE = `
const RealDate = Date;
const FROZEN = new RealDate('${INSTANT}').getTime();
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length === 0) super(FROZEN); else super(...a); }
  static now() { return FROZEN; }
};
`;

test('premise: at this instant the UTC day and the local day differ in Kiritimati', () => {
  const day = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(INSTANT));
  assert.equal(day('UTC'), UTC_DAY);
  assert.equal(day(TZ), LOCAL_DAY);
});

/** Runs a module in a child pinned to TZ and to `instant`; `source` is written next to it. */
function runPinned(dir, { source, script, args = [], env = {}, instant = INSTANT }) {
  const preload = join(dir, 'freeze.mjs');
  writeFileSync(preload, FREEZE.replace(INSTANT, instant));
  if (source) writeFileSync(script = join(dir, 'run.mjs'), source);
  return spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, script, ...args], {
    cwd: dir, encoding: 'utf-8', timeout: 60000,
    env: { ...process.env, TZ, ...env },
  });
}
const href = (file) => JSON.stringify(pathToFileURL(join(ROOT, file)).href);

test('generate-pdf dates its PDF index row with the local day, not UTC', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'pdf-index-stamp-')));
  try {
    mkdirSync(join(dir, 'output'));
    const manifest = join(dir, 'pdf-index.tsv');
    // The browser is a test double, as in generate-pdf-manifest-concurrency.test.mjs.
    const r = runPinned(dir, {
      source: `
const { renderHtmlToPdf } = await import(${href('engine/generate-pdf.mjs')});
const pdf = Buffer.from('%PDF-1.7\\n1 0 obj\\n<< /Type /Catalog /Pages 2 0 R >>\\nendobj\\n'
  + '2 0 obj\\n<< /Type /Pages /Count 1 >>\\nendobj\\n%%EOF');
const launchBrowser = async () => ({
  async newPage() { return { async goto() {}, async evaluate() {}, async pdf() { return pdf; } }; },
  async close() {},
});
await renderHtmlToPdf('<!doctype html><html><body>cv</body></html>', ${JSON.stringify(join(dir, 'output', 'cv.pdf'))}, {
  reportNum: '7', workspaceRoot: ${JSON.stringify(dir)}, styleTokens: {}, launchBrowser, kind: 'cv',
});
`,
      env: { CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '', CALLBACK_PDF_INDEX: manifest },
    });
    assert.equal(r.status, 0, r.stderr);
    const row = readFileSync(manifest, 'utf-8').split('\n').find((l) => l.startsWith('7\t'));
    assert.ok(row, 'no manifest row was written');
    assert.equal(row.split('\t')[4], LOCAL_DAY, `the row was not dated with the local day: ${row}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fix-slugs dates the note it writes into portals.yml with the local day, not UTC', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fix-slugs-stamp-'));
  try {
    const r = runPinned(dir, {
      source: `
const { computeFixes } = await import(${href('engine/fix-slugs.mjs')});
const text = ['tracked_companies:', '  - name: Foo Bar', '    careers_url: https://job-boards.greenhouse.io/foobar', ''].join('\\n');
const results = [{ name: 'Foo Bar', status: 'missing', ats: 'greenhouse', suggested: { ats: 'lever', slug: 'foobar' } }];
process.stdout.write(computeFixes(text, results).text);
`,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`(slug migrated greenhouse->lever ${LOCAL_DAY}, verify-portals)`), r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discover-new-companies dates its YAML banner with the local day, not UTC', () => {
  const dir = mkdtempSync(join(tmpdir(), 'discover-stamp-'));
  try {
    const hist = join(dir, 'scan-history.tsv');
    const rows = [1, 2].map((n) => [`https://boards.greenhouse.io/acme/jobs/${n}`, UTC_DAY, 'greenhouse', 'Engineer', 'Acme', 'skipped', 'Remote'].join('\t'));
    writeFileSync(hist, `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n${rows.join('\n')}\n`);
    writeFileSync(join(dir, 'portals.yml'), '{}\n');
    const r = runPinned(dir, {
      script: join(ROOT, 'engine/discover-new-companies.mjs'),
      env: { CALLBACK_SCAN_HISTORY: hist, CALLBACK_PORTALS: join(dir, 'portals.yml'), CALLBACK_BLACKLIST: join(dir, 'blacklist.md') },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith(`# Generated by discover-new-companies.mjs — ${LOCAL_DAY}\n`), r.stdout);
    assert.match(r.stdout, /name: Acme/, 'the run must emit the company, or the banner proves nothing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
