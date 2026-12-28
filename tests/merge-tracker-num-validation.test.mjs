// A tracker number must be a whole positive integer (parseInt reads "17.5" as 17). A zero padded "035", as
// reserve-report-num.mjs writes it, must still be accepted.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { pass, fail, rmSync, NODE, ROOT } from './helpers.mjs';

console.log('\nmerge-tracker.mjs — tracker number validation');

const TRACKER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '',
].join('\n');

const D = '2026-09-04';
const HEADER = 'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes';
const cells = (n) => [n, D, 'Acme', 'Engineer', 'Evaluated', '4.0/5', '❌', `[${n}](reports/${n}-acme-${D}.md)`, 'note'];

const shapes = {
  tabs: (n) => `${HEADER}\n${cells(n).join('\t')}\n`,
  pipes: (n) => `| ${HEADER.replaceAll('\t', ' | ')} |\n| ${cells(n).join(' | ')} |\n`,
};

function mergeOne(shape, num) {
  const work = mkdtempSync(join(tmpdir(), 'cops-num-'));
  try {
    const tracker = join(work, 'applications.md');
    const adds = join(work, 'adds');
    mkdirSync(adds, { recursive: true });
    writeFileSync(tracker, TRACKER);
    writeFileSync(join(adds, 'a.tsv'), shapes[shape](num));
    let out = '';
    try {
      out = execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
        encoding: 'utf-8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: adds },
      });
    } catch (e) { out = String(e.stdout ?? '') + String(e.stderr ?? ''); }
    const row = readFileSync(tracker, 'utf-8').split('\n').find((l) => /^\|\s*\d/.test(l));
    return { row: row ?? null, out };
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

const REJECT = ['17oops', '17.5', '1e3', '-3', '0', '000', 'N/A', '', ' ', '4 2', '0x11', '+7', '17,5'];

for (const shape of Object.keys(shapes)) {
  for (const bad of REJECT) {
    const { row } = mergeOne(shape, bad);
    if (row === null) pass(`${shape}: refuses num "${bad}"`);
    else fail(`${shape}: num "${bad}" merged as row "${row.trim()}" — a number the file never claimed`);
  }
}

for (const shape of Object.keys(shapes)) {
  for (const [text, want] of [['035', '35'], ['007', '7'], ['42', '42'], ['100', '100']]) {
    const { row, out } = mergeOne(shape, text);
    if (row && new RegExp(`^\\|\\s*${want}\\s*\\|`).test(row)) {
      pass(`${shape}: accepts num "${text}" as ${want}`);
    } else {
      fail(`${shape}: num "${text}" did not merge as ${want} — reserve-report-num.mjs pads to 3 digits, so this is the canonical shape below 100. row: ${row ?? '(none)'} | ${out.trim().split('\n').pop()}`);
    }
  }
}
