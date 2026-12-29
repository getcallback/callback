// tests/company-history.test.mjs: the rows of the tracker, and none before there is a tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';

test('every row of the tracker is read, and a missing tracker has no rows', () => {
  const root = mkdtempSync(join(tmpdir(), 'company-history-'));
  try {
    assert.deepEqual(loadTrackerRows(root).rows, []);
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', 'applications.md'), [
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|',
      '| 1 | 2026-01-01 | Acme | Engineer | 4/5 | Applied | ✅ | [1](reports/1.md) | Applied 2026-01-05 |',
      '| 2 | 2026-01-02 | Globex | Analyst | 4/5 | Evaluated | ✅ | [2](reports/2.md) | |',
    ].join('\n'));
    assert.deepEqual(loadTrackerRows(root).rows.map(({ company, status }) => [company, status]), [['Acme', 'Applied'], ['Globex', 'Evaluated']]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a status in other letters, in bold, with a date or in another language is the same word for every reader', () => {
  const root = mkdtempSync(join(tmpdir(), 'company-history-'));
  try {
    mkdirSync(join(root, 'data'));
    const written = ['applied', '**Applied**', 'Applied 2026-11-20', 'Aplicado', 'Rejected 2026-11-01', 'skip', 'Phone screen'];
    writeFileSync(join(root, 'data', 'applications.md'), [
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|',
      ...written.map((status, i) => `| ${i + 1} | 2026-01-01 | Acme ${i + 1} | Engineer | 4/5 | ${status} | ❌ | — | |`),
    ].join('\n'));
    assert.deepEqual(loadTrackerRows(root).rows.map(({ status }) => status), ['Applied', 'Applied', 'Applied', 'Applied', 'Rejected', 'SKIP', 'Phone screen']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the tracker is read again as soon as it changed, and only then', () => {
  const root = mkdtempSync(join(tmpdir(), 'company-history-'));
  try {
    mkdirSync(join(root, 'data'));
    const file = join(root, 'data', 'applications.md');
    const save = (company, secondsAgo) => {
      writeFileSync(file, `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-01-01 | ${company} | Engineer | 4/5 | Applied | ❌ | — | |`);
      const at = Math.floor(Date.now() / 1000) - secondsAgo;
      utimesSync(file, at, at);
      return loadTrackerRows(root).rows;
    };
    const [mine] = save('Acme', 60);
    mine.company = 'Mine'; // an own copy
    assert.equal(loadTrackerRows(root).rows[0].company, 'Acme');
    assert.equal(save('Bolt', 60)[0].company, 'Acme', 'same time and same size, so it is not opened');
    assert.equal(save('Bolt', 30)[0].company, 'Bolt');
    assert.equal(save('Globex', 30)[0].company, 'Globex');
    rmSync(file);
    assert.deepEqual(loadTrackerRows(root).rows, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
