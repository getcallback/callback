// A TSV that merge-tracker refuses stays in the additions folder for the re-run that its warning asks for.
// A deliberate skip is still archived: there is nothing in it to retry.
import { pass, fail, rmSync, NODE, ROOT } from './helpers.mjs';
import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

const TRACKER = [
  '# Applications Tracker', '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '',
].join('\n');
const HEADER = 'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes';
const tsv = (...cells) => `${HEADER}\n${cells.join('\t')}\n`;
const GOOD = tsv('1', '2026-10-01', 'Acme', 'Platform Engineer', 'Evaluated', '4.2/5', '❌', '[1](reports/001-acme-2026-10-01.md)', 'ok');
// `score` is labelled twice, so the parser refuses to guess.
const TWO_SCORES = `num\tdate\tcompany\trole\tscore\tscore\tpdf\treport\tnotes\n`
  + '2\t2026-10-02\tGlobex\tData Engineer\tEvaluated\t4.0/5\t❌\t[2](reports/002-globex-2026-10-02.md)\tfirst evaluation\n';
const FIXED = tsv('2', '2026-10-02', 'Globex', 'Data Engineer', 'Evaluated', '4.0/5', '❌', '[2](reports/002-globex-2026-10-02.md)', 'first evaluation');

function workspace(rows = '') {
  const work = mkdtempSync(join(tmpdir(), 'cops-keep-refused-'));
  const adds = join(work, 'adds');
  mkdirSync(adds, { recursive: true });
  writeFileSync(join(work, 'applications.md'), TRACKER.replace(/\n$/, `\n${rows}`));
  return {
    work,
    adds,
    write: (name, text) => writeFileSync(join(adds, name), text),
    run() {
      const r = spawnSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
        encoding: 'utf-8', timeout: 30000,
        env: { ...process.env, CALLBACK_TRACKER: join(work, 'applications.md'), CALLBACK_ADDITIONS: adds },
      });
      const merged = join(adds, 'merged');
      return {
        status: r.status,
        out: `${r.stdout}${r.stderr}`,
        pending: readdirSync(adds).filter(f => f.endsWith('.tsv')).sort(),
        archived: existsSync(merged) ? readdirSync(merged).sort() : [],
        rows: readFileSync(join(work, 'applications.md'), 'utf-8').split('\n').filter(l => /^\|\s*\d+\s*\|/.test(l)),
      };
    },
    close: () => rmSync(work, { recursive: true, force: true }),
  };
}

console.log('\nmerge-tracker — a refused addition is kept for the re-run, not archived');

ok('a TSV the parser refuses stays pending while the good one merges and is archived', () => {
  const ws = workspace();
  try {
    ws.write('001-acme.tsv', GOOD);
    ws.write('002-globex.tsv', TWO_SCORES);
    const r = ws.run();
    assert.match(r.out, /Skipping 002-globex\.tsv: header labels the same column twice/, 'premise: the parser refuses it');
    assert.deepStrictEqual(r.archived, ['001-acme.tsv'], 'only the applied TSV is archived');
    assert.deepStrictEqual(r.pending, ['002-globex.tsv'], 'the refused TSV must stay where the re-run looks');
    assert.strictEqual(r.rows.length, 1);
    assert.strictEqual(r.status, 0, 'a refusal is still a skip, not a failed run');
    assert.match(r.out, /⏭️1 skipped/);
    assert.match(r.out, /1 skipped addition\(s\) left in .* for a re-run: 002-globex\.tsv/, 'the user is told the file is still there');
  } finally { ws.close(); }
});

ok('fixing the kept TSV in place and re-running merges it', () => {
  const ws = workspace();
  try {
    ws.write('002-globex.tsv', TWO_SCORES);
    assert.deepStrictEqual(ws.run().pending, ['002-globex.tsv']);
    ws.write('002-globex.tsv', FIXED);
    const r = ws.run();
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(r.pending, []);
    assert.deepStrictEqual(r.archived, ['002-globex.tsv']);
    assert.strictEqual(r.rows.length, 1);
  } finally { ws.close(); }
});

ok('an empty TSV is named and kept, not archived in silence', () => {
  const ws = workspace();
  try {
    ws.write('003-empty.tsv', '');
    const r = ws.run();
    assert.match(r.out, /Skipping 003-empty\.tsv: the file is empty/);
    assert.deepStrictEqual(r.pending, ['003-empty.tsv']);
    assert.strictEqual(r.status, 0);
  } finally { ws.close(); }
});

ok('the deliberate unscoreable re-eval skip is still archived, exit 0', () => {
  const ws = workspace('| 1 | 2026-10-01 | Acme | Platform Engineer | 4.2/5 | Evaluated | ❌ | [1](../reports/001-acme-2026-10-01.md) | ok |\n');
  try {
    ws.write('009-acme.tsv', tsv('1', '2026-10-09', 'Acme', 'Platform Engineer', 'Evaluated', 'N/A', '❌', '[1](reports/001-acme-2026-10-01.md)', 'fetch failed'));
    const r = ws.run();
    assert.match(r.out, /⏭️1 skipped/, 'premise: this is the deliberate skip');
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(r.pending, []);
    assert.deepStrictEqual(r.archived, ['009-acme.tsv']);
    assert.doesNotMatch(r.out, /left in .* for a re-run/);
  } finally { ws.close(); }
});
