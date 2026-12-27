// tests/merge-tracker-rows-by-hand.test.mjs: what a person types into the tracker by hand is neither lost nor doubled by a merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HEAD = ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |', '|---|------|---------|------|-------|--------|-----|--------|-------|-----|'];
const LINK = '[lever](https://jobs.lever.co/acme/1111)';
const row = (n, notes, tail = ` ${LINK} |`, company = 'Acme') => `| ${n} | 2026-10-01 | ${company} | Backend Engineer | 4.2/5 | Applied | ❌ | [${n}](../reports/00${n}-acme-2026-10-01.md) | ${notes} |${tail}`;

/** The tracker after a merge, with a new look at the job of row 5, which is report `again`. */
function merge(lines, { again = 0, title = 'Backend Engineer', eol = '\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'merge-by-hand-'));
  try {
    for (const folder of ['data', 'reports', 'batch/tracker-additions']) mkdirSync(join(dir, folder), { recursive: true });
    const tracker = join(dir, 'data', 'applications.md');
    writeFileSync(tracker, lines.join(eol));
    if (again) {
      writeFileSync(join(dir, 'reports', `00${again}-acme-2026-10-01.md`), '# Acme\n\n**URL:** https://jobs.lever.co/acme/1111\n');
      writeFileSync(join(dir, 'batch', 'tracker-additions', '005-acme.tsv'), [
        'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl',
        `${again}\t2026-10-01\tAcme\t${title}\tEvaluated\t4.3/5\t❌\t[${again}](reports/00${again}-acme-2026-10-01.md)\tStrong match\thttps://jobs.lever.co/acme/1111`,
      ].join('\n'));
    }
    const result = spawnSync(process.execPath, [join(ROOT, 'engine/merge-tracker.mjs')], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' } });
    assert.equal(result.status, 0, describeSpawn(result));
    return readFileSync(tracker, 'utf8').split(eol);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
}

test('a second look at a job keeps all of its note, with a pipe in it, and one URL', () => {
  for (const look of [{ again: 5 }, { again: 6, title: 'Senior Backend Engineer' }]) {
    const [, , updated, ...rest] = merge([...HEAD, row(5, 'asked about C|C++'), ''], look);
    assert.deepEqual(rest, [''], 'the same address is the same job, not a second row');
    assert.match(updated, /^\| 5 \|.*\| 4\.3\/5 \| Applied \|.*asked about C \/ C\+\+\. Re-eval/);
    assert.equal(updated.split('|').length, 12, updated);
    assert.equal(updated.split(LINK).length, 2, updated);
  }
});

test('a second look at a job whose row has no URL cell yet changes that row and writes it whole', () => {
  const [, , updated, ...rest] = merge([...HEAD, row(5, 'nice team', ''), ''], { again: 5 });
  assert.deepEqual(rest, ['']);
  assert.match(updated, /\| 4\.3\/5 \| Applied \|.*nice team.*\| \[lever\]\(https:\/\/jobs\.lever\.co\/acme\/1111\) \|$/);
});

test('the tracker is sorted, and a table of the person above it is not', () => {
  const mine = ['| Rank | Dream company |', '|---|---|', '| 3 | Zeta |', '| 1 | Alpha |', ''];
  assert.deepEqual(merge([...mine, ...HEAD, row(9, 'x'), row(7, 'y'), '']), [...mine, ...HEAD, row(7, 'y'), row(9, 'x'), '']);
});

test('rows that a merge does not change keep every byte', () => {
  const lines = [
    '# Applications', '', `${HEAD[0]} Who told me |`, `${HEAD[1]}---|`,
    `${row(1, 'a|b', ` ${LINK} | Priya 🙂 |`, '株式会社さくら')}`,
    `|2|2026-10-01|  नमस्ते टेक |Engineer|4.2/5|**applied** 2026-10-03|❌|—|C\\|C++ ||  |`,
    row(3, 'no cell for the URL', '', 'Acme \\| Labs'),
    row(4, 'open at the end', '').slice(0, -2), '',
  ];
  for (const eol of ['\n', '\r\n']) assert.deepEqual(merge(lines, { eol }), lines);
});
