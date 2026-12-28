// `?` rows (employer not disclosed) share one empty company key: only Via tells two of them apart,
// and two empty Vias must not count as the same one.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDITION_LABELS } from './helpers.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const HEADER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|-----|------|-------|--------|-----|--------|-------|',
];

/**
 * Merge one addition into a one-row `?` tracker and report what happened.
 *
 * @param {{existingVia: string, existingRole?: string, additionRole: string,
 *          additionVia?: string|null, additionReport?: number}} opts
 */
function merge(opts) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-merge-conf-'));
  try {
    const tracker = join(dir, 'applications.md');
    const addsDir = join(dir, 'adds');
    mkdirSync(addsDir, { recursive: true });

    writeFileSync(tracker, [
      ...HEADER,
      `| 1 | 2026-01-05 | ? | ${opts.existingVia} | ${opts.existingRole ?? 'Program Manager'} | 4.2/5 | Applied | ✅ | [1](../reports/001-a-2026-01-05.md) | first application |`,
      '',
    ].join('\n'));

    const report = opts.additionReport ?? 2;
    const fields = ['2', '2026-02-10', '?', opts.additionRole, 'Evaluated', '3.6/5', '❌',
      `[${report}](reports/00${report}-b-2026-02-10.md)`, 'second application'];
    if (opts.additionVia) fields.push(opts.additionVia);
    writeFileSync(join(addsDir, '002-b.tsv'), `${ADDITION_LABELS.replace('url', 'via')}${fields.join('\t')}\n`);

    execFileSync(process.execPath, [join(ROOT, 'engine/merge-tracker.mjs')], {
      encoding: 'utf-8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir },
    });

    const text = readFileSync(tracker, 'utf-8');
    const rows = text.split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
    return { rows, text };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
}

test('two `?` rows with no Via stay distinct instead of merging', () => {
  // Both sides carry the direct-application marker, which normalizes to empty.
  const { rows, text } = merge({ existingVia: '—', additionRole: 'Senior Program Manager' });
  assert.equal(rows.length, 2, `two unrelated confidential rows merged into one:\n${text}`);

  // The first row must be intact, not only present.
  const first = rows.find((r) => /^\|\s*1\s*\|/.test(r));
  assert.match(first, /4\.2\/5/, 'the original score was overwritten');
  assert.match(first, /001-a-2026-01-05/, 'the original report link was overwritten');
  assert.match(first, /2026-01-05/, 'the original date was overwritten');
  assert.doesNotMatch(first, /Superseded/, 'the untouched report was marked superseded');
});

test('an empty Via is unknown, not a matching value', () => {
  // An empty Via cell, as in rows older than Via.
  const { rows } = merge({ existingVia: '', additionRole: 'Program Manager' });
  assert.equal(rows.length, 2);
});

test('the same agency on both sides still merges', () => {
  // One agency sending one listing twice is still a duplicate.
  const { rows } = merge({ existingVia: 'Hays', additionRole: 'Program Manager', additionVia: 'Hays' });
  assert.equal(rows.length, 1, 'a same-channel duplicate should still collapse');
});

test('two different agencies still stay distinct', () => {
  const { rows } = merge({ existingVia: 'Hays', additionRole: 'Program Manager', additionVia: 'Insight Global' });
  assert.equal(rows.length, 2);
});

test('a LEGACY tracker with no Via column keeps its existing behaviour', () => {
  // With no Via column every via is '', so empty against empty is a normal re-send and must still merge.
  const dir = mkdtempSync(join(tmpdir(), 'callback-merge-legacy-'));
  try {
    const tracker = join(dir, 'applications.md');
    const addsDir = join(dir, 'adds');
    mkdirSync(addsDir, { recursive: true });
    writeFileSync(tracker, [
      '# Applications Tracker',
      '',
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|',
      '| 1 | 2026-01-05 | ? | Data Engineer | 4.1/5 | Applied | ✅ | — | blind listing |',
      '',
    ].join('\n'));
    writeFileSync(join(addsDir, '002-b.tsv'),
      ADDITION_LABELS.replace('url', 'via') + ['2', '2026-02-10', '?', 'Data Engineer', 'Applied', '4.3/5', '✅', '—', 're-blast', 'Hays'].join('\t') + '\n');
    execFileSync(process.execPath, [join(ROOT, 'engine/merge-tracker.mjs')], {
      encoding: 'utf-8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir },
    });
    const rows = readFileSync(tracker, 'utf-8').split('\n').filter((l) => /^\|\s*\d+\s*\|/.test(l));
    assert.equal(rows.length, 1, 'a legacy same-agency re-blast must still update in place');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a genuine re-evaluation still merges on its report number', () => {
  // The report number is certain identity and is matched before this guard.
  const { rows } = merge({ existingVia: '—', additionRole: 'Program Manager', additionReport: 1 });
  assert.equal(rows.length, 1, 'a re-eval carrying the same report number must still update in place');
});
