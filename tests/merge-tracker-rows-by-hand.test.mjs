// tests/merge-tracker-rows-by-hand.test.mjs: what a person types into the tracker by hand is neither lost nor doubled by a merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const HEAD = ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |', '|---|------|---------|------|-------|--------|-----|--------|-------|-----|'];
const LINK = '[lever](https://jobs.lever.co/acme/1111)';
const row = (n, notes, tail = ` ${LINK} |`, company = 'Acme') => `| ${n} | 2026-10-01 | ${company} | Backend Engineer | 4.2/5 | Applied | ❌ | [${n}](../reports/00${n}-acme-2026-10-01.md) | ${notes} |${tail}`;

/** A merge with a new look at the job of row 5, which is report `again`: the tracker after it, what it said, and if the new look still waits. */
function mergeRun(lines, { again = 0, title = 'Backend Engineer', eol = '\n', pdf = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'merge-by-hand-'));
  try {
    for (const folder of ['data', 'reports', 'batch/tracker-additions']) mkdirSync(join(dir, folder), { recursive: true });
    const tracker = join(dir, 'data', 'applications.md');
    writeFileSync(tracker, lines.join(eol));
    if (pdf) {
      mkdirSync(join(dir, 'output'));
      writeFileSync(join(dir, 'output', 'cv.pdf'), '%PDF-1.4');
      writeFileSync(join(dir, 'data', 'pdf-index.tsv'), '5\toutput/cv.pdf\toutput/cv.html\ta4\t2026-10-01\tcv\n');
    }
    if (again) {
      writeFileSync(join(dir, 'reports', `00${again}-acme-2026-10-01.md`), '# Acme\n\n**URL:** https://jobs.lever.co/acme/1111\n');
      writeFileSync(join(dir, 'batch', 'tracker-additions', '005-acme.tsv'), [
        'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl',
        `${again}\t2026-10-01\tAcme\t${title}\tEvaluated\t4.3/5\t❌\t[${again}](reports/00${again}-acme-2026-10-01.md)\tStrong match\thttps://jobs.lever.co/acme/1111`,
      ].join('\n'));
    }
    const result = spawnSync(process.execPath, [join(ROOT, 'engine/merge-tracker.mjs')], { cwd: dir, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' } });
    assert.equal(result.status, 0, describeSpawn(result));
    return { after: readFileSync(tracker, 'utf8').split(eol), said: result.stderr, waits: existsSync(join(dir, 'batch', 'tracker-additions', '005-acme.tsv')) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
}

const merge = (lines, options) => mergeRun(lines, options).after;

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

test('a second look at a job whose row has no last cell changes that row, and adds no second one', () => {
  const nine = HEAD.map((line) => line.replace(/ URL \|$|-----\|$/, ''));
  const link = '[5](../reports/005-acme-2026-10-01.md)';
  const start = '| 5 | 2026-10-01 | Acme | Backend Engineer |';
  for (const [head, line] of [
    [nine, `${start} 4.2/5 | Applied | ❌ | — |`],
    [nine, `${start} | Applied | | |`],
    [[`${nine[0]} Via |`, `${nine[1]}---|`], `${start} 4.2/5 | Applied | ❌ | ${link} | nice team |`],
    [HEAD, `${start} 4.2 / 5 | Applied | ❌ | none | nice team |`],
  ]) {
    const [, , updated, ...rest] = merge([...head, line, ''], { again: 5 });
    assert.deepEqual(rest, [''], line);
    assert.match(updated, /^\| 5 \|.*\| 4\.3\/5 \| Applied \| ❌ \| \[5\]\(/);
    assert.equal(updated.includes('nice team'), line.includes('nice team'), updated);
    assert.equal(updated.split('|').length, head[0].split('|').length, updated);
  }
});

test('a row that is open at the end and has no URL cell is written with its own cells and no more', () => {
  const open = row(5, 'nice team', '').slice(0, -2);
  for (const look of [{ again: 5 }, { pdf: true }]) {
    const [, , updated] = merge([...HEAD, open, ''], look);
    assert.notEqual(updated, open);
    assert.equal(updated.split('|').length, 12, updated);
  }
});

test('words under URL or Report stay in the note when a link takes their place', () => {
  const [, , pipe] = merge([...HEAD, row(5, 'spoke to Priya | call Monday', ''), ''], { again: 5 });
  assert.match(pipe, /spoke to Priya\. Re-eval.* \/ call Monday \| \[lever\]\(https:\/\/jobs\.lever\.co\/acme\/1111\) \|$/);
  // Without its PDF cell, the note of this row stands under Report.
  const [, , short] = merge([...HEAD, `| 5 | 2026-10-01 | Acme | Backend Engineer | 4.2/5 | Applied | — | nice team | ${LINK} |`, ''], { again: 5 });
  assert.match(short, /\[5\]\([^)]*\) \| .*nice team/);
});

test('a row with a "|" in its title is left as it is, and the new look waits with the reason', () => {
  for (const cells of ['Remote | 4.2/5 | Applied', 'Python | Remote | 4.2/5 | Applied', 'Remote | — | Applied 2026-10-03']) {
    const lines = [...HEAD, row(5, 'nice team').replace('4.2/5 | Applied', cells), ''];
    const { after, said, waits } = mergeRun(lines, { again: 5 });
    assert.deepEqual(after, lines);
    assert.equal(waits, true, cells);
    assert.match(said, /Row #5 has "[^"]+" under Status, where a status should be\. .*a "\|" in the company or the title/);
  }
});

test('a row with too few cells is named and left as it is, and its number is not given to another job', () => {
  const [short, open] = ['| 5 | 2026-10-01 | Globex | Analyst | 4.1/5 | Applied |', '7 | 2026-10-02 | Initech | Tester | 4.1/5 | Applied | ❌ | — | typed by hand | |'];
  // A table of their own is no list of jobs, and 2030 is no number of one.
  const lines = [...HEAD, short, open, '', '| Year | Jobs |', '|---|---|', '| 2030 | 4 |', ''];
  const { after, said } = mergeRun(lines, { again: 5 });
  assert.match(after[2], /^\| 5 \| .* Globex /);
  assert.deepEqual(after.filter((line) => lines.includes(line)), lines);
  assert.match(after.find((line) => !lines.includes(line)), /^\| 8 \| 2026-10-01 \| Acme \|/);
  assert.deepEqual(said.match(/Row #\d+ cannot be read.*/g).map((line) => line.split('ends: ')[1]), [short, open]);
});
