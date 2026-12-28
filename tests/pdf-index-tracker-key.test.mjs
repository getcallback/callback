// A `tracker:<#>` row in data/pdf-index.tsv (a CV on a row with no report) must never be
// read as report <#>: they are different counters.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { livePdfIndex, parsePdfIndex } from '../engine/find.mjs';
import { applyManifestRow } from '../engine/generate-pdf.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const GENERATED = 'output/cv-jane-doe-002-northwind-2026-06-01.pdf';
const ATTACHED = 'output/larkspur-analytics-cv-jane-doe-2026-05-12.pdf';
const REPORT_ROW = `002\t${GENERATED}\toutput/cv-jane-doe-002-northwind-2026-06-01.html\ta4\t2026-06-01\tcv`;
const ATTACHED_ROW = `tracker:2\t${ATTACHED}\t\t\t2026-05-12\tcv`;
const HEADER = '# report\tpdf\thtml\tformat\tdate\tkind - written by generate-pdf.mjs, do not edit';
// Both orders, so neither "first wins" nor "last wins" can pass.
const INDEXES = {
  'attached row last': [HEADER, REPORT_ROW, ATTACHED_ROW, ''].join('\n'),
  'attached row first': [HEADER, ATTACHED_ROW, REPORT_ROW, ''].join('\n'),
};
const TRACKER = [
  '# Applications Tracker', '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '| 1 | 2026-06-01 | Northwind Grocers | Data Analyst | 4.2/5 | Applied | ❌ | [2](reports/002-northwind-grocers-2026-06-01.md) | |',
  '| 2 | 2026-05-12 | Larkspur Analytics | Analytics Engineer | N/A | Applied | ❌ | — | imported |',
  '',
].join('\n');

function workspace(index) {
  const root = mkdtempSync(join(tmpdir(), 'cops-tracker-key-'));
  mkdirSync(join(root, 'output'));
  mkdirSync(join(root, 'data'));
  mkdirSync(join(root, 'reports'));
  writeFileSync(join(root, 'reports', '002-northwind-grocers-2026-06-01.md'), '# r\n');
  writeFileSync(join(root, 'data', 'applications.md'), TRACKER);
  writeFileSync(join(root, 'data', 'pdf-index.tsv'), index);
  for (const rel of [GENERATED, ATTACHED]) writeFileSync(join(root, rel), '%PDF-1.4\n');
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function runSync(root, args) {
  return spawnSync(process.execPath, [join(ROOT, 'engine/sync-pdf-flags.mjs'), ...args], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 30000,
    env: {
      ...process.env,
      CALLBACK_ROOT: root,
      CALLBACK_TRACKER: join(root, 'data', 'applications.md'),
      CALLBACK_PDF_INDEX: join(root, 'data', 'pdf-index.tsv'),
    },
  });
}

for (const [order, index] of Object.entries(INDEXES)) {
  test(`find.mjs keeps report 2 and tracker:2 apart (${order})`, () => {
    const map = parsePdfIndex(index);
    assert.equal(map.get('2'), GENERATED);
    assert.equal(map.get('tracker:2'), ATTACHED);
  });

  test(`livePdfIndex keeps a tracker:<#> row whose file exists, under its own key (${order})`, () => {
    const { root, cleanup } = workspace(index);
    try {
      const warnings = [];
      const live = livePdfIndex(parsePdfIndex(index), root, (message) => warnings.push(message));
      assert.deepEqual([...live.keys()].sort(), ['2', 'tracker:2']);
      assert.deepEqual(warnings, []);
    } finally {
      cleanup();
    }
  });

  test(`sync-pdf-flags.mjs flags only the row whose report is indexed (${order})`, () => {
    const { root, cleanup } = workspace(index);
    try {
      const result = runSync(root, []);
      assert.equal(result.status, 0, result.stderr);
      const lines = readFileSync(join(root, 'data', 'applications.md'), 'utf-8').split('\n');
      assert.match(lines.find((line) => line.includes('Northwind')), /\|\s*✅\s*\|\s*\[2\]/);
      assert.match(lines.find((line) => line.includes('Larkspur')), /\|\s*❌\s*\|\s*—/);
    } finally {
      cleanup();
    }
  });

  test(`applyManifestRow replaces only the row with the same key (${order})`, () => {
    const lines = index.split('\n');
    const regenerated = applyManifestRow(lines, {
      reportNum: '2', pdf: 'output/cv-jane-doe-002-northwind-2026-07-01.pdf', html: 'output/cv-jane-doe-002-northwind-2026-07-01.html', format: 'a4', date: '2026-07-01', kind: 'cv',
    });
    assert.ok(regenerated.includes(ATTACHED_ROW));
    assert.ok(!regenerated.includes(REPORT_ROW));
    const reattached = applyManifestRow(lines, {
      reportNum: 'tracker:2', pdf: 'output/larkspur-analytics-cv-jane-doe-2026-05-20.pdf', html: '', format: '', date: '2026-05-20', kind: 'cv',
    });
    assert.ok(reattached.includes(REPORT_ROW));
    assert.ok(!reattached.includes(ATTACHED_ROW));
  });
}
