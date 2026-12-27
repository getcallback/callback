import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { saveKit } from '../../agent/kits.mjs';
import { howFar, whereItStops } from '../../agent/stuck.mjs';

const some = (n, reached, over = true, more = {}) => Array.from({ length: n }, () => ({ reached, over, ...more }));

test('names the step where most stop, and nothing on few applications', () => {
  assert.equal(whereItStops([]), null);
  assert.deepEqual(whereItStops([...some(18, 0), ...some(1, 1, false)]), { sent: 19, steps: [{ came: 19, passed: 1 }, { came: 0, passed: 0 }, { came: 0, passed: 0 }], at: null, early: 20 }, 'nineteen is too few');
  assert.equal(whereItStops([...some(19, 0), ...some(1, 1, false)]).at, 'sent');
  assert.deepEqual([whereItStops([...some(12, 0), ...some(8, 0, false)]).at, whereItStops(some(30, 0, false)).early], [null, 20], 'one that still waits for an answer counts for nothing yet');
  assert.equal(whereItStops([...some(12, 0), ...some(8, 1), ...some(1, 2, false)]).at, 'call', 'one in nine went on');
  assert.equal(whereItStops([...some(12, 0), ...some(8, 1, true, { unsure: true }), ...some(1, 2, false)]).at, null, 'a no after an interview, and I do not know which round it was');
  assert.equal(whereItStops([...some(10, 0), ...some(2, 1), ...some(8, 2)]).at, 'rounds');
  const well = whereItStops([...some(14, 0), ...some(4, 1), ...some(4, 2), ...some(2, 3)]);
  assert.deepEqual([well.at, well.early], [null, null], 'no step stands out');
});

test('counts the furthest step each one reached, and not what it says today', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-stuck-'));
  try {
    mkdirSync(path.join(root, 'data'), { recursive: true });
    const rows = [['Evaluated', '2026-11-01'], ['Rejected', '2026-11-01'], ['Rejected', '2026-11-01'], ['Rejected', '2026-11-01'], ['Applied', '2026-11-25'], ['Applied', '2026-10-01'], ['Offer', '2026-10-01'], ['Discarded', '2026-10-01'], ['SKIP', '2026-10-01'], ['Applied', '2026-10-01']];
    writeFileSync(path.join(root, 'data', 'applications.md'), `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([status, date], i) => `| ${i + 1} | ${date} | Demo ${i} | Engineer | 4.5/5 | ${status} | ❌ | [00${i + 1}](../reports/00${i + 1}-demo.md) | |`).join('\n')}\n`);
    writeFileSync(path.join(root, 'data', 'status-log.tsv'), '3\t2026-11-10\tApplied\tInterview\tset-status\n3\t2026-11-20\tInterview\tRejected\tset-status\n10\t2026-11-25\tEvaluated\tApplied\tset-status\n');
    saveKit(4, { outcome: { stage: 'The later rounds', reason: 'Pay', said: null, at: '2026-11-20T10:00:00Z' } }, root);
    assert.deepEqual(howFar(root, '2026-12-01').map(({ n, ...entry }) => entry), [
      { reached: 0, over: true, unsure: false }, { reached: 1, over: true, unsure: true }, { reached: 2, over: true, unsure: false },
      { reached: 0, over: false, unsure: false }, { reached: 0, over: true, unsure: false }, { reached: 3, over: false, unsure: false },
      { reached: 0, over: false, unsure: false }, // studied in October and sent in November
    ], 'one never sent is not counted, and a month without a word is an answer');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
