// The marker line is the interface: alone on its line, with the old banner unchanged below it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCAN_SUMMARY_MARKER, scanSummaryHeaderLines, printScanSummaryHeader } from '../engine/lib/scan-summary-marker.mjs';

const RULE = '━'.repeat(45);

// A literal, not only the imported constant: a rename would break every consumer.
test('the marker token is exactly this string', () => {
  assert.equal(SCAN_SUMMARY_MARKER, '::callback:scan-summary::');
  assert.equal(scanSummaryHeaderLines('Portal Scan', '2026-09-03')[1], '::callback:scan-summary::');
});

test('the marker is a whole line of its own, immediately above the banner', () => {
  const lines = scanSummaryHeaderLines('Portal Scan', '2026-09-03');
  assert.deepEqual(lines, ['', SCAN_SUMMARY_MARKER, RULE, 'Portal Scan — 2026-09-03', RULE]);
  assert.equal(lines[1].trim(), SCAN_SUMMARY_MARKER);
  assert.equal(lines[1], SCAN_SUMMARY_MARKER);
});

test('printed output keeps the pre-marker banner byte-for-byte', () => {
  const out = [];
  printScanSummaryHeader('Reverse ATS Scan', '2026-09-03', (l) => out.push(l));
  const printed = out.map((l) => `${l}\n`).join('');
  const before = `\n${RULE}\n` + `Reverse ATS Scan — 2026-09-03\n` + `${RULE}\n`;
  assert.equal(printed, `\n${SCAN_SUMMARY_MARKER}\n${before.slice(1)}`);
  assert.equal(printed.split('\n')[1], SCAN_SUMMARY_MARKER);
});

test('emit defaults to console.log and receives one call per line', () => {
  const calls = [];
  const original = console.log;
  console.log = (...a) => calls.push(a);
  try {
    printScanSummaryHeader('Interamt Scan', '2026-09-03');
  } finally {
    console.log = original;
  }
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map((c) => c[0]), scanSummaryHeaderLines('Interamt Scan', '2026-09-03'));
  assert.ok(calls.every((c) => c.length === 1));
});

test('the title is the only thing that varies between scanners', () => {
  for (const title of ['Portal Scan', 'Reverse ATS Scan', 'Interamt Scan', 'HN Scan']) {
    const lines = scanSummaryHeaderLines(title, '2026-09-03');
    assert.equal(lines[1], SCAN_SUMMARY_MARKER);
    assert.equal(lines[3], `${title} — 2026-09-03`);
  }
});

// Every scanner must emit the marker. Scanners are discovered, so a new one fails until it is listed below.
const SCANNER_TITLES = {
  'engine/scan.mjs': 'Portal Scan',
  'engine/scan-ats-full.mjs': 'Reverse ATS Scan',
};

test('every scanner has a known summary title', async () => {
  const { readdirSync } = await import('node:fs');
  const found = readdirSync(new URL('../engine/', import.meta.url))
    .filter((f) => /^scan(-.+)?\.mjs$/.test(f))
    .map((f) => `engine/${f}`)
    .sort();
  for (const file of found) {
    assert.ok(
      Object.hasOwn(SCANNER_TITLES, file),
      `${file} looks like a scanner: print its summary with printScanSummaryHeader() and add it to SCANNER_TITLES`,
    );
  }
  assert.deepEqual(Object.keys(SCANNER_TITLES).sort(), found, 'SCANNER_TITLES names only files that exist');
});
test('every scanner imports the module and prints the header', async () => {
  const { readFileSync } = await import('node:fs');
  for (const [file, title] of Object.entries(SCANNER_TITLES)) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf-8');
    assert.match(src, /from '\.\/lib\/scan-summary-marker\.mjs'/, `${file} imports the module`);
    assert.ok(
      src.includes(`printScanSummaryHeader('${title}'`),
      `${file} prints the summary header with the banner title "${title}"`,
    );
  }
});
