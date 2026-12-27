// A new row never takes the number of another row.
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ADDITION_LABELS, pass, fail, run, rmSync, ROOT, NODE } from './helpers.mjs';

// The report-number dedup check was not company-guarded: a TSV for NewCo
// with report [1] would find the existing tracker row [1] for OtherCo and
// update it in-place instead of appending NewCo as a new row.
console.log('merge-tracker report-number cross-company collision...');
try {
  const col912Tmp = mkdtempSync(join(tmpdir(), 'callback-merge-912-'));
  try {
    mkdirSync(join(col912Tmp, 'data'));
    mkdirSync(join(col912Tmp, 'reports'));
    const col912Additions = join(col912Tmp, 'additions');
    mkdirSync(col912Additions);

    const col912Tracker = join(col912Tmp, 'data', 'applications.md');
    writeFileSync(col912Tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-01 | OtherCo | Staff Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-otherco-2026-01-01.md) | original |\n');
    writeFileSync(join(col912Tmp, 'reports', '001-otherco-2026-01-01.md'), '# fixture\n');
    writeFileSync(join(col912Tmp, 'reports', '001-newco-2026-01-05.md'), '# fixture\n');

    // NewCo TSV also carries report number [1] — cross-company collision
    writeFileSync(join(col912Additions, '001-newco.tsv'),
      ADDITION_LABELS + '1\t2026-01-05\tNewCo\tNew Role\tEvaluated\t2.7/5\t❌\t[1](reports/001-newco-2026-01-05.md)\tcollision\n');

    const col912Result = run(NODE, ['engine/merge-tracker.mjs'], {
      env: { ...process.env, CALLBACK_TRACKER: col912Tracker, CALLBACK_ADDITIONS: col912Additions },
    });
    if (col912Result === null) {
      fail('merge-tracker crashed during report-number collision test');
    } else {
      const col912Merged = readFileSync(col912Tracker, 'utf-8');
      const col912Rows = col912Merged.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| #') && !l.startsWith('|---'));
      const expectedOtherCoRow = '| 1 | 2026-01-01 | OtherCo | Staff Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-otherco-2026-01-01.md) | original |';

      if (col912Rows.length === 2) {
        pass('report-number collision: merged tracker has exactly 2 rows');
      } else {
        fail(`report-number collision: expected 2 rows, got ${col912Rows.length}`);
      }

      if (col912Rows.some(r => r.trim() === expectedOtherCoRow.trim())) {
        pass('report-number collision: existing OtherCo row left untouched (exact match)');
      } else {
        fail('report-number collision: OtherCo row was overwritten by NewCo addition');
      }

      const expectedNewCoRow = '| 2 | 2026-01-05 | NewCo | New Role | 2.7/5 | Evaluated | ❌ | [1](../reports/001-newco-2026-01-05.md) | collision |';
      if (col912Rows.some(r => r.trim() === expectedNewCoRow.trim())) {
        pass('report-number collision: NewCo appended as a new entry with correct data');
      } else {
        fail('report-number collision: NewCo entry was swallowed or has incorrect data');
      }
    }
  } finally {
    rmSync(col912Tmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker report-number collision test crashed: ${e.message}`);
}

// Different from the test above: that one is a same-run collision where
// the incoming TSV's num equals an EXISTING row's num (addition.num <= maxNum,
// already handled by the old ++maxNum fallback). This one exercises the actual
// the gap: an existing row's number is invisible to the plain maxNum scan
// (merge-tracker's own header/separator-skip heuristic excludes any row whose
// company/role text happens to contain "Empresa" or "---" — a real Spanish-
// market company name is a realistic trigger), so the naive
// `addition.num > maxNum` check trusted a colliding number as free. The fix
// builds a Set of every number actually on the tracker (independent of that
// heuristic) and refuses to trust a number already in it.
console.log('merge-tracker stale-number collision with a hidden existing row...');
try {
  const staleNumTmp = mkdtempSync(join(tmpdir(), 'callback-merge-1704-'));
  try {
    mkdirSync(join(staleNumTmp, 'data'));
    const staleNumAdditions = join(staleNumTmp, 'additions');
    mkdirSync(staleNumAdditions);

    const staleNumTracker = join(staleNumTmp, 'data', 'applications.md');
    // Row #9's company text contains "Empresa" — merge-tracker's existingApps
    // loop skips this line entirely (the same heuristic it uses to skip the
    // Spanish-locale header row), so its number is NOT counted toward the old
    // plain maxNum scan.
    writeFileSync(staleNumTracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 9 | 2026-01-02 | Empresa Digital SA | Analyst | 3.5/5 | Evaluated | ❌ | — | original |\n');

    // Stale TSV for an unrelated company also embeds num=9 — numerically
    // "ahead" of the naive maxNum(0) computed from the hidden row, but already
    // used.
    writeFileSync(join(staleNumAdditions, '001-newco.tsv'),
      ADDITION_LABELS + '9\t2026-01-10\tNewCo\tFresh Role\tEvaluated\t2.9/5\t❌\t—\tstale number\n');

    const staleNumResult = run(NODE, ['engine/merge-tracker.mjs'], {
      env: { ...process.env, CALLBACK_TRACKER: staleNumTracker, CALLBACK_ADDITIONS: staleNumAdditions },
    });
    if (staleNumResult === null) {
      fail('merge-tracker crashed during stale-number collision test');
    } else {
      const staleNumMerged = readFileSync(staleNumTracker, 'utf-8');
      const staleNumRows = staleNumMerged.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| #') && !l.startsWith('|---'));

      if (staleNumRows.length === 2) {
        pass('stale-number collision: merged tracker has exactly 2 rows');
      } else {
        fail(`stale-number collision: expected 2 rows, got ${staleNumRows.length}`);
      }

      const numsUsed = staleNumRows.map(r => parseInt(r.split('|')[1].trim(), 10));
      if (new Set(numsUsed).size === numsUsed.length) {
        pass('stale-number collision: no two rows share a tracker number');
      } else {
        fail(`stale-number collision: duplicate tracker number produced — ${numsUsed.join(', ')}`);
      }

      if (staleNumRows.some(r => r.includes('Empresa Digital SA') && /^\| 9 \|/.test(r))) {
        pass('stale-number collision: hidden existing row #9 (Empresa Digital SA) untouched');
      } else {
        fail(`stale-number collision: existing #9 row was overwritten\n${staleNumMerged}`);
      }

      if (staleNumRows.some(r => r.includes('NewCo') && !/^\| 9 \|/.test(r))) {
        pass('stale-number collision: NewCo bumped to a truly free number instead of reusing #9');
      } else {
        fail(`stale-number collision: NewCo was not bumped off the colliding number\n${staleNumMerged}`);
      }
    }
  } finally {
    rmSync(staleNumTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker stale-number collision test crashed: ${e.message}`);
}

// Parallel workers may reserve numbers in order but finish out of order. A
// free reserved number remains valid even when a later number has already
// reached the tracker; merge-tracker must preserve it, and only renumber on a
// real collision (with a visible warning).
console.log('merge-tracker reserved-number fidelity...');
try {
  const reservedTmp = mkdtempSync(join(tmpdir(), 'callback-merge-reserved-'));
  try {
    mkdirSync(join(reservedTmp, 'data'));
    const reservedAdditions = join(reservedTmp, 'additions');
    mkdirSync(reservedAdditions);
    const reservedTracker = join(reservedTmp, 'data', 'applications.md');
    writeFileSync(reservedTracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 10 | 2026-01-10 | LaterCo | Engineer | 4.0/5 | Evaluated | ❌ | — | finished first |\n');

    writeFileSync(join(reservedAdditions, '005-early.tsv'),
      ADDITION_LABELS + '5\t2026-01-05\tEarlyCo\tEngineer\tEvaluated\t4.1/5\t❌\t[5](reports/005-early-2026-01-05.md)\treserved first\n');
    const preserveResult = run(NODE, ['engine/merge-tracker.mjs'], {
      env: { ...process.env, CALLBACK_TRACKER: reservedTracker, CALLBACK_ADDITIONS: reservedAdditions },
    });
    const afterPreserve = readFileSync(reservedTracker, 'utf-8');
    if (preserveResult !== null && /^\| 5 \|[^\n]*\| EarlyCo \|/m.test(afterPreserve)) {
      pass('merge-tracker preserves a free reserved ID below the current maximum');
    } else {
      fail(`merge-tracker renumbered a free reserved ID\n${afterPreserve}`);
    }

    writeFileSync(join(reservedAdditions, '005-collision.tsv'),
      ADDITION_LABELS + '5\t2026-01-11\tCollisionCo\tAnalyst\tEvaluated\t3.8/5\t❌\t—\tstale reservation\n');
    const collisionResult = spawnSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
      cwd: ROOT,
      encoding: 'utf-8',
      env: { ...process.env, CALLBACK_TRACKER: reservedTracker, CALLBACK_ADDITIONS: reservedAdditions },
    });
    const afterCollision = readFileSync(reservedTracker, 'utf-8');
    const collisionOutput = `${collisionResult.stdout || ''}\n${collisionResult.stderr || ''}`;
    if (collisionResult.status === 0
        && /^\| 11 \|[^\n]*\| CollisionCo \|/m.test(afterCollision)
        && /#5[^\n]*(?:already|collision)[^\n]*#11/i.test(collisionOutput)) {
      pass('merge-tracker renumbers only a real collision and warns with both IDs');
    } else {
      fail(`merge-tracker collision fallback was not loud and deterministic\n${collisionOutput}\n${afterCollision}`);
    }
  } finally {
    rmSync(reservedTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker reserved-number fidelity test crashed: ${e.message}`);
}
