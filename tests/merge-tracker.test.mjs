// tests/merge-tracker.test.mjs: merge-tracker.mjs run as a command, because importing it runs the merge.
import { ADDITION_LABELS, pass, fail, NODE, ROOT } from './helpers.mjs';
import { refused } from './helpers/refusal.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { execFileSync } from 'child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'fs';
import { tmpdir } from 'os';

console.log('\nmerge-tracker.mjs — status validation');

const TRACKER_HEADER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '',
].join('\n');

function runMerge(additions) {
  return runMergeDetailed(additions).tracker;
}

/**
//  * Like runMerge, also returning the output, exit code and archived TSVs.
//  *
//  * @param {Record<string,string>} additions - TSV filename → file content.
//  * @param {{rows?: string, header?: string, keepWorkspace?: boolean, reuse?: object}} [opts] -
//  *   `reuse` runs again in a workspace that `keepWorkspace` kept.
//  * @returns {{tracker: string, output: string, exitCode: number, archived: string[], pending: string[], work?: string}}
//  */
function runMergeDetailed(additions, opts = {}) {
  const work = opts.reuse?.work ?? mkdtempSync(join(tmpdir(), 'cops-merge-'));
  try {
    const tracker = join(work, 'applications.md');
    const addsDir = join(work, 'adds');
    mkdirSync(addsDir, { recursive: true });
    writeFileSync(tracker, (opts.header ?? TRACKER_HEADER) + (opts.rows ?? ''));
    // On a reused workspace the pending TSVs are already there.
    if (!opts.reuse) {
      for (const [name, line] of Object.entries(additions)) {
        writeFileSync(join(addsDir, name), line);
      }
    }
    let output = '';
    let exitCode = 0;
    let killedBy = null;
    try {
      output = execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
        encoding: 'utf-8',
        timeout: 30000,
        // Keep the expected error out of the suite's log.
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir },
      });
    } catch (e) {
      output = String(e.stdout ?? '') + String(e.stderr ?? '');
      // A kill (such as the timeout) has a signal and no status, so a hang cannot pass as a non-zero exit.
      if (typeof e.status === 'number') {
        exitCode = e.status;
      } else {
        killedBy = e.signal ?? 'unknown';
        exitCode = null;
      }
    }
    const mergedDir = join(addsDir, 'merged');
    return {
      tracker: readFileSync(tracker, 'utf-8'),
      output,
      exitCode,
      killedBy,
      archived: existsSync(mergedDir) ? readdirSync(mergedDir) : [],
      pending: readdirSync(addsDir).filter(f => f.endsWith('.tsv')),
      work: opts.keepWorkspace ? work : undefined,
    };
  } finally {
    if (!opts.keepWorkspace) rmSync(work, { recursive: true, force: true });
  }
}

/** Data rows of a merged tracker, in file order. */
function dataRows(trackerText) {
  return trackerText.split('\n').filter(l => /^\|\s*\d+\s*\|/.test(l));
}

try {
  // TSV order is status before score. "Hired" must not be turned into "Evaluated".
  const hired = runMerge({
    '1-acme.tsv': ADDITION_LABELS + '1\t2026-01-01\tAcme\tML Eng\tHired\t4.5/5\t✅\t[1](reports/1-acme-2026-01-01.md)\tlanded the job\n',
  });
  const hiredRow = hired.split('\n').find(l => /\bAcme\b/.test(l)) || '';
  if (/\|\s*Hired\s*\|/.test(hiredRow) && !/\|\s*Evaluated\s*\|/.test(hiredRow)) {
    pass('merge-tracker preserves the canonical Hired status (no silent downgrade)');
  } else {
    fail(`merge-tracker mishandled Hired: ${hiredRow.trim()}`);
  }

  const accepted = runMerge({
    '2-globex.tsv': ADDITION_LABELS + '2\t2026-01-02\tGlobex\tData Eng\taccepted\t4.0/5\t✅\t[2](reports/2-globex-2026-01-02.md)\toffer accepted\n',
  });
  const acceptedRow = accepted.split('\n').find(l => /\bGlobex\b/.test(l)) || '';
  if (/\|\s*Hired\s*\|/.test(acceptedRow)) {
    pass('merge-tracker resolves the "accepted" alias to Hired');
  } else {
    fail(`merge-tracker did not resolve accepted -> Hired: ${acceptedRow.trim()}`);
  }

  // A lower re-evaluation must be written too, not dropped with its TSV archived.
  const SEED = '| 7 | 2026-02-01 | Initech | Payments PM | 3.8/5 | Evaluated | ✅ | '
    + '[7](../reports/7-initech-2026-02-01.md) | Req R5639. stretch apply |\n';

  const down = runMergeDetailed({
    '8-initech.tsv': ADDITION_LABELS + '8\t2026-03-01\tInitech\tPayments PM\tEvaluated\t3.0/5\t✅\t[8](reports/8-initech-2026-03-01.md)\tre-scored: req is 12 months old, rails gap is a gate\n',
  }, { rows: SEED });
  const downRow = down.tracker.split('\n').find(l => /\bInitech\b/.test(l)) || '';

  if (/\|\s*3\.0\/5\s*\|/.test(downRow) && !/\|\s*3\.8\/5\s*\|/.test(downRow)) {
    pass('re-evaluation with a LOWER score writes through (no silent skip)');
  } else {
    fail(`lower-scored re-eval did not write through: ${downRow.trim()}`);
  }

  if (/\[8\]/.test(downRow) && !/\[7\]\(/.test(downRow)) {
    pass('downgrade re-points the Report link at the newer report');
  } else {
    fail(`downgrade left a stale report link: ${downRow.trim()}`);
  }

  // The fuzzy matcher can pair two different roles, so a downgrade must stay recoverable.
  if (/Superseded report \[7\] \(was 3\.8\/5\)/.test(downRow)) {
    pass('downgrade records the superseded report number in Notes');
  } else {
    fail(`downgrade did not record the superseded report: ${downRow.trim()}`);
  }

  // The old notes stay first: the guard for sibling roles reads the Req number there.
  if (/Req R5639/.test(downRow)) {
    pass('downgrade preserves the existing Notes (req number still readable)');
  } else {
    fail(`downgrade discarded the existing Notes: ${downRow.trim()}`);
  }

  if (/DOWNGRADE/.test(down.output) && /🔽/.test(down.output)) {
    pass('downgrade is announced on stdout, not merged silently');
  } else {
    fail(`downgrade was not announced: ${down.output.trim()}`);
  }

  if (/🔄1 updated/.test(down.output) && /⏭️0 skipped/.test(down.output)) {
    pass('downgrade counts as an update, not a skip');
  } else {
    fail(`downgrade counters wrong: ${down.output.trim()}`);
  }

  const up = runMergeDetailed({
    '9-initech.tsv': ADDITION_LABELS + '9\t2026-03-01\tInitech\tPayments PM\tEvaluated\t4.5/5\t✅\t[9](reports/9-initech-2026-03-01.md)\tre-scored up after JD refresh\n',
  }, { rows: SEED });
  const upRow = up.tracker.split('\n').find(l => /\bInitech\b/.test(l)) || '';

  if (/\|\s*4\.5\/5\s*\|/.test(upRow) && /Re-eval 2026-03-01 \(3\.8→4\.5\)/.test(upRow)) {
    pass('re-evaluation with a HIGHER score still writes through unchanged');
  } else {
    fail(`upgrade path regressed: ${upRow.trim()}`);
  }

  if (!/Superseded report/.test(upRow) && !/DOWNGRADE/.test(up.output)) {
    pass('upgrade does not add the superseded-report marker');
  } else {
    fail(`upgrade wrongly marked as a downgrade: ${upRow.trim()}`);
  }

  // Equal scores write too (fresher notes and report), with no superseded mark.
  const same = runMergeDetailed({
    '10-initech.tsv': ADDITION_LABELS + '10\t2026-03-02\tInitech\tPayments PM\tEvaluated\t3.8/5\t✅\t[10](reports/10-initech-2026-03-02.md)\tsame score, fresher read\n',
  }, { rows: SEED });
  const sameRow = same.tracker.split('\n').find(l => /\bInitech\b/.test(l)) || '';

  if (/\[10\]/.test(sameRow) && /Re-eval 2026-03-02 \(3\.8→3\.8\)/.test(sameRow)
      && !/Superseded report/.test(sameRow) && /🔄1 updated/.test(same.output)) {
    pass('equal-scored re-evaluation writes through without a superseded marker');
  } else {
    fail(`equal-score re-eval mishandled: ${sameRow.trim()} | ${same.output.trim()}`);
  }

  // "No score" is not zero: a failed re-evaluation must not replace a real score.
  const NA_SEED = '| 4 | 2026-06-01 | DoorDash | Senior Associate, Finance & Strategy | 4.0/5 | Evaluated | ❌ | '
    + '[4](../reports/4-dd.md) | good |\n';
  for (const sentinel of ['N/A', '—', '-']) {
    // Another report number ([9]) shows that the row keeps its own link.
    const r = runMergeDetailed({
      '9-dd.tsv': ADDITION_LABELS + `9\t2026-06-25\tDoorDash\tSenior Associate, Finance & Strategy\tEvaluated\t${sentinel}\t❌\t[9](reports/9-dd.md)\tfetch failed\n`,
    }, { rows: NA_SEED });
    const row = r.tracker.split('\n').find(l => /DoorDash/.test(l)) || '';
    const scoreKept = /\|\s*4\.0\/5\s*\|/.test(row);
    const reportKept = /\[4\]\(/.test(row) && !/\[9\]/.test(row);
    const skippedCleanly = /⏭️1 skipped/.test(r.output)
      && !/🔄1 updated/.test(r.output) && !/DOWNGRADE/.test(r.output);
    if (scoreKept && reportKept && skippedCleanly) {
      pass(`an unscoreable "${sentinel}" re-eval keeps the score and report link, and is skipped`);
    } else {
      fail(`"${sentinel}" re-eval mishandled — row: ${row.trim()} | out: ${r.output.trim()}`);
    }
  }

  // A row with no score has nothing to lose, so it is refreshed.
  const NOSCORE_SEED = '| 6 | 2026-06-01 | Globex | Data Eng | N/A | Evaluated | ❌ | '
    + '[6](../reports/6-globex.md) | pending eval |\n';
  const naOntoNa = runMergeDetailed({
    '6-globex.tsv': ADDITION_LABELS + '6\t2026-06-25\tGlobex\tData Eng\tEvaluated\tN/A\t❌\t[6](reports/6-globex.md)\trefetch, still no score\n',
  }, { rows: NOSCORE_SEED });
  const naOntoNaRow = naOntoNa.tracker.split('\n').find(l => /Globex/.test(l)) || '';
  const wroteThrough = /🔄1 updated/.test(naOntoNa.output) && !/⏭️1 skipped/.test(naOntoNa.output);
  // Check the row itself, not only the counters.
  const refreshed = /\|\s*2026-06-25\s*\|/.test(naOntoNaRow)
    && /\[6\]\(reports\/6-globex\.md\)/.test(naOntoNaRow)
    && /pending eval\. Re-eval 2026-06-25.*refetch, still no score/.test(naOntoNaRow);
  if (wroteThrough && refreshed) {
    pass('a sentinel re-eval of an already-unscored row writes through, refreshing date/report/notes (nothing to lose)');
  } else {
    fail(`sentinel re-eval of an unscored row was mishandled: ${naOntoNaRow.trim()} | ${naOntoNa.output.trim()}`);
  }
} catch (e) {
  fail(`merge-tracker.mjs tests crashed: ${e.message}`);
}

// A second update to the same row must not be dropped because the first one changed the line.
console.log('\nmerge-tracker.mjs — repeated updates to one row');
try {
  const seeded =
    '| 1 | 2026-01-01 | Acme | Staff Data Platform Engineer | 4.0/5 | Evaluated | ❌ | ' +
    '[1](reports/001-acme-2026-01-01.md) | original eval |\n';
  const res = runMergeDetailed({
    // Filenames sort a → b, so the better score comes second.
    'a-001-acme.tsv': ADDITION_LABELS + '1\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tsecond look\n',
    'b-001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tthird look\n',
  }, { rows: seeded });

  const rows = dataRows(res.tracker);
  if (rows.length === 1 && /4\.7\/5/.test(rows[0])) {
    pass('second update to the same row lands (4.0 → 4.2 → 4.7, one row)');
  } else {
    fail(`second update to the same row was dropped: ${rows.length} row(s): ${rows.join(' // ')}`);
  }

  if (/🔄2 updated/.test(res.output)) {
    pass('summary counts both in-place updates');
  } else {
    fail(`summary undercounted the updates: ${res.output.split('\n').find(l => l.includes('Summary:')) || '(no summary)'}`);
  }

  // The mark must compare with the current row, not the score read at the start.
  const downgrade = runMergeDetailed({
    'a-001-acme.tsv': ADDITION_LABELS + '1\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\thigh\n',
    'b-001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tlow\n',
  }, { rows: seeded });
  const downgradeRows = dataRows(downgrade.tracker);
  if (downgradeRows.length === 1
      && /4\.2\/5/.test(downgradeRows[0])
      && /Re-eval 2026-03-01 \(4\.7→4\.2\)/.test(downgradeRows[0])
      && /🔄2 updated/.test(downgrade.output)) {
    pass('a later lower-scored addition writes through against the CURRENT score, not the parse-time one');
  } else {
    fail(`stale score comparison mishandled the downgrade: ${downgradeRows.join(' // ')} | ${downgrade.output.split('\n').find(l => l.includes('Summary:')) || '(no summary)'}`);
  }
} catch (e) {
  fail(`merge-tracker repeated-update tests crashed: ${e.message}`);
}

// Two TSVs for one role in one run must not both be added.
console.log('\nmerge-tracker.mjs — intra-run dedup');
try {
  const sameRole = runMergeDetailed({
    '010-acme.tsv': ADDITION_LABELS + '10\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[10](reports/010-acme-2026-02-01.md)\tfirst pass\n',
    '011-acme.tsv': ADDITION_LABELS + '11\t2026-02-02\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.6/5\t❌\t[11](reports/011-acme-2026-02-02.md)\tsecond pass\n',
  });
  const sameRows = dataRows(sameRole.tracker);
  if (sameRows.length === 1) {
    pass('two TSVs for one company+role in one run produce a single tracker row');
  } else {
    fail(`intra-run duplicate rows appended: ${sameRows.length} rows: ${sameRows.join(' // ')}`);
  }
  if (sameRows.length === 1 && /4\.6\/5/.test(sameRows[0])) {
    pass('the higher-scored of two same-run evaluations wins the merged row');
  } else {
    fail(`same-run dedup kept the wrong evaluation: ${sameRows.join(' // ')}`);
  }

  // Different roles at one company are two applications.
  const distinct = runMergeDetailed({
    '020-acme.tsv': ADDITION_LABELS + '20\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[20](reports/020-acme-2026-02-01.md)\tplatform\n',
    '021-acme.tsv': ADDITION_LABELS + '21\t2026-02-02\tAcme\tDirector of Product Marketing\tEvaluated\t4.6/5\t❌\t[21](reports/021-acme-2026-02-02.md)\tmarketing\n',
  });
  const distinctRows = dataRows(distinct.tracker);
  if (distinctRows.length === 2) {
    pass('distinct roles at one company in the same run stay separate rows');
  } else {
    fail(`same-run dedup collapsed two distinct roles: ${distinctRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker intra-run dedup tests crashed: ${e.message}`);
}

// A score upgrade must keep the old notes: other scripts read the apply date and Req number there.
console.log('\nmerge-tracker.mjs — Notes preserved across a score upgrade');
try {
  const APPLIED_ROW =
    '| 1 | 2026-01-01 | Acme | Staff Data Platform Engineer | 4.0/5 | Applied | ❌ | ' +
    '[1](reports/001-acme-2026-01-01.md) | Applied 2026-01-15. Req R_1488728. recruiter jane@acme.example |\n';
  const upgraded = runMergeDetailed({
    '001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tre-scored after JD refresh\n',
  }, { rows: APPLIED_ROW });
  const upgradedRow = dataRows(upgraded.tracker)[0] || '';

  if (/4\.7\/5/.test(upgradedRow) && /re-scored after JD refresh/.test(upgradedRow) && /Re-eval 2026-03-01/.test(upgradedRow)) {
    pass('score upgrade still records the new score, new notes and the re-eval marker');
  } else {
    fail(`score upgrade lost the new evaluation's own content: ${upgradedRow}`);
  }

  if (/Applied 2026-01-15/.test(upgradedRow) && /R_1488728/.test(upgradedRow) && /jane@acme\.example/.test(upgradedRow)) {
    pass('score upgrade preserves the existing Notes (apply marker, req number, contact)');
  } else {
    fail(`score upgrade destroyed the existing Notes: ${upgradedRow}`);
  }

  // Consequence 1: the follow-up clock. followup-cadence prefers the
  // "Applied YYYY-MM-DD" marker in Notes over the Date column, so losing it
  // silently re-dates the application to the evaluation date.
  const { analyzeFromContent } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const cadence = analyzeFromContent(upgraded.tracker, '');
  const entry = (cadence.entries || []).find(e => e.num === 1);
  if (entry && entry.appliedDate === '2026-01-15' && entry.appDateSource === 'notes') {
    pass('followup-cadence still measures from the notes apply date after a merge upgrade');
  } else {
    fail(`follow-up clock reset by the merge: ${JSON.stringify(entry && { appliedDate: entry.appliedDate, appDateSource: entry.appDateSource })}`);
  }

  // The fuzzy title matches, so only the req number in the notes keeps this posting apart.
  const sibling = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-04-01\tAcme\tSenior Staff Data Platform Engineer\tEvaluated\t4.9/5\t❌\t[2](reports/002-acme-2026-04-01.md)\tReq R_1499999 separate posting\n',
  }, { rows: `${upgradedRow}\n` });
  const siblingRows = dataRows(sibling.tracker);
  if (siblingRows.length === 2) {
    pass('sibling-req guard still fires after a merge upgrade (req number survived in Notes)');
  } else {
    fail(`sibling req folded into the upgraded row — req number was lost: ${siblingRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker Notes-preservation tests crashed: ${e.message}`);
}

// A placeholder cell (`—`, `-`, `N/A`) must be replaced, not gain a separator.
console.log('\nmerge-tracker.mjs — placeholder Notes collapse on upgrade');
try {
  for (const ph of ['—', '-', 'N/A']) {
    const row =
      '| 1 | 2026-01-01 | Acme | Staff Data Platform Engineer | 4.0/5 | Evaluated | ❌ | ' +
      `[1](reports/001-acme-2026-01-01.md) | ${ph} |\n`;
    const upgraded = runMergeDetailed({
      '001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tre-scored after JD refresh\n',
    }, { rows: row });
    const notes = (dataRows(upgraded.tracker)[0] || '').split('|').map(c => c.trim())[9] ?? '';
    if (notes === 'Re-eval 2026-03-01 (4→4.7): re-scored after JD refresh') {
      pass(`placeholder Notes "${ph}" collapses to the marker alone`);
    } else {
      fail(`placeholder "${ph}" leaked into the merged Notes: "${notes}"`);
    }
  }
} catch (e) {
  fail(`merge-tracker placeholder-notes tests crashed: ${e.message}`);
}

// A req number only the addition has does not prove a duplicate. Only the row having one still merges:
// that is the ordinary re-evaluation.
console.log('\nmerge-tracker.mjs — one-sided req number blocks the merge');
try {
  const NO_REQ_ROW =
    '| 1 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | on-site, general admin support |\n';
  const oneSided = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.2/5\t✅\t[2](reports/002-acme-2026-01-15.md)\treq ADMIN-4471, different department\n',
  }, { rows: NO_REQ_ROW });
  const oneSidedRows = dataRows(oneSided.tracker);
  if (oneSidedRows.length === 2) {
    pass('addition with a req number does not merge into a req-less existing row');
  } else {
    fail(`one-sided req number (addition has one, existing row does not) still merged: ${oneSidedRows.join(' // ')}`);
  }

  const HAS_REQ_ROW =
    '| 1 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | req ADMIN-1001, first posting |\n';
  const oneSidedReverse = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.9/5\t✅\t[2](reports/002-acme-2026-01-15.md)\tre-scored, JD refreshed\n',
  }, { rows: HAS_REQ_ROW });
  const reverseRows = dataRows(oneSidedReverse.tracker);
  if (reverseRows.length === 1 && /3\.9\/5/.test(reverseRows[0]) && /ADMIN-1001/.test(reverseRows[0])) {
    pass('addition with no req number still merges into a row that has one (ordinary re-eval)');
  } else {
    fail(`re-eval regressed: addition with no req number failed to merge into a row that has one: ${reverseRows.join(' // ')}`);
  }

  const SAME_REQ_ROW =
    '| 1 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | req ADMIN-4471, first pass |\n';
  const sameReq = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t4.0/5\t✅\t[2](reports/002-acme-2026-01-15.md)\treq ADMIN-4471, re-scored\n',
  }, { rows: SAME_REQ_ROW });
  const sameReqRows = dataRows(sameReq.tracker);
  if (sameReqRows.length === 1 && /4\.0\/5/.test(sameReqRows[0])) {
    pass('matching req numbers on both sides still merge as one re-evaluated row');
  } else {
    fail(`same req number on both sides failed to merge as a re-evaluation: ${sameReqRows.join(' // ')}`);
  }

  const twoReqs = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-01-15\tAcme\tLearning Development Curriculum Designer\tEvaluated\t4.5/5\t✅\t[2](reports/002-acme-2026-01-15.md)\tReq R_1000002, distinct posting\n',
  }, { rows: '| 1 | 2026-01-01 | Acme | Learning Development Designer III | 3.8/5 | Evaluated | ✅ | [1](reports/001-acme-2026-01-01.md) | Req R_1000001 |\n' });
  const twoReqRows = dataRows(twoReqs.tracker);
  if (twoReqRows.length === 2 && twoReqRows.some((r) => /Designer III/.test(r) && /3\.8\/5/.test(r) && /R_1000001/.test(r))) {
    pass('different req numbers on titles that look alike stay two rows');
  } else {
    fail(`different req numbers were merged: ${twoReqRows.join(' // ')}`);
  }

  // No req number and no link: the same title is one job, whatever its capitals.
  const NEITHER_REQ_ROW =
    '| 1 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | on-site, general admin support |\n';
  const neitherReq = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '2\t2026-01-15\tAcme\tAdministrative assistant\tEvaluated\t4.0/5\t✅\t[2](reports/002-acme-2026-01-15.md)\tre-scored, still no req number\n',
  }, { rows: NEITHER_REQ_ROW });
  const neitherReqRows = dataRows(neitherReq.tracker);
  if (neitherReqRows.length === 1 && /4\.0\/5/.test(neitherReqRows[0])) {
    pass('no req number on either side: the same title is one job');
  } else {
    fail(`the same title was not merged: ${neitherReqRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker one-sided req-number tests crashed: ${e.message}`);
}

// The entry-number tier runs first, so it must respect different req numbers too.
console.log('\nmerge-tracker.mjs — entry-number match rejects different req IDs');
try {
  const REQ_ROW =
    '| 5 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | req JR-10423, first posting |\n';

  const differentReqs = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '5\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.9/5\t✅\t[2](reports/002-acme-2026-01-15.md)\treq JR-10424, second posting\n',
  }, { rows: REQ_ROW });
  const distinctRows = dataRows(differentReqs.tracker);
  const original = distinctRows.find((row) => /^\|\s*5\s*\|/.test(row)) || '';
  const addition = distinctRows.find((row) => /^\|\s*6\s*\|/.test(row)) || '';
  if (distinctRows.length === 2
      && /3\.5\/5/.test(original)
      && /001-acme-2026-01-01/.test(original)
      && /JR-10423/.test(original)
      && /3\.9\/5/.test(addition)
      && /002-acme-2026-01-15/.test(addition)
      && /JR-10424/.test(addition)) {
    pass('same company and entry number do not merge rows with different req IDs');
  } else {
    fail(`entry-number tier merged or damaged distinct reqs: ${distinctRows.join(' // ')}`);
  }

  const sameReq = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '5\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.9/5\t✅\t[2](reports/002-acme-2026-01-15.md)\treq JR-10423, re-scored\n',
  }, { rows: REQ_ROW });
  const sameReqRows = dataRows(sameReq.tracker);
  if (sameReqRows.length === 1 && /3\.9\/5/.test(sameReqRows[0]) && /JR-10423/.test(sameReqRows[0])) {
    pass('same req ID on both sides still matches by entry number');
  } else {
    fail(`same req ID entry-number re-evaluation did not merge: ${sameReqRows.join(' // ')}`);
  }

  const unknownReq = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '5\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.9/5\t✅\t[2](reports/002-acme-2026-01-15.md)\tre-scored, req ID not restated\n',
  }, { rows: REQ_ROW });
  const unknownReqRows = dataRows(unknownReq.tracker);
  if (unknownReqRows.length === 1 && /3\.9\/5/.test(unknownReqRows[0]) && /JR-10423/.test(unknownReqRows[0])) {
    pass('a req ID missing from the addition remains unknown and does not block an entry-number match');
  } else {
    fail(`missing req ID changed entry-number matching: ${unknownReqRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker tests crashed: ${e.message}`);
}

// A shared number must not merge what the fuzzy tier keeps apart, such as a `?` row from another agency.
console.log('\nmerge-tracker.mjs — entry-number match applies the fuzzy tier guards');
try {
  const NO_REQ_ROW =
    '| 5 | 2026-01-01 | Acme | Administrative Assistant | 3.5/5 | Applied | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | first posting, applied 2026-01-02 |\n';
  const oneSidedReq = runMergeDetailed({
    '002-acme.tsv': ADDITION_LABELS + '5\t2026-01-15\tAcme\tAdministrative Assistant\tEvaluated\t3.9/5\t✅\t[2](reports/002-acme-2026-01-15.md)\treq JR-10424, second posting\n',
  }, { rows: NO_REQ_ROW });
  const reqRows = dataRows(oneSidedReq.tracker);
  const kept = reqRows.find((row) => /001-acme-2026-01-01/.test(row)) || '';
  const added = reqRows.find((row) => /002-acme-2026-01-15/.test(row)) || '';
  if (reqRows.length === 2 && /Applied/.test(kept) && /3\.5\/5/.test(kept) && !/JR-10424/.test(kept)
      && /JR-10424/.test(added) && /3\.9\/5/.test(added)) {
    pass('an addition with a req number the row lacks does not take over the row by entry number');
  } else {
    fail(`one-sided req number merged by entry number: ${reqRows.join(' // ')}`);
  }

  const VIA_HEADER = '# Applications Tracker\n\n'
    + '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n'
    + '|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n';
  const VIA_ROW =
    '| 5 | 2026-01-01 | ? | Robert Half | Program Manager | 4.4/5 | Applied | ✅ | ' +
    '[1](reports/001-conf-2026-01-01.md) | fintech client, applied 2026-01-02 |\n';
  const VIA_TSV_HEAD = 'num\tdate\tcompany\tvia\trole\tstatus\tscore\tpdf\treport\tnotes\n';
  const otherAgency = runMergeDetailed({
    '002-conf.tsv': VIA_TSV_HEAD + '5\t2026-01-15\t?\tHays\tProgram Manager\tEvaluated\t2.5/5\t❌\t[2](reports/002-conf-2026-01-15.md)\thealthcare client\n',
  }, { header: VIA_HEADER, rows: VIA_ROW });
  const viaRows = dataRows(otherAgency.tracker);
  const robertHalf = viaRows.find((row) => /Robert Half/.test(row)) || '';
  const hays = viaRows.find((row) => /Hays/.test(row)) || '';
  if (viaRows.length === 2 && /Applied/.test(robertHalf) && /001-conf-2026-01-01/.test(robertHalf)
      && /4\.4\/5/.test(robertHalf) && /002-conf-2026-01-15/.test(hays)) {
    pass('a `?` row via another agency does not take over the row by entry number');
  } else {
    fail(`cross-agency addition merged by entry number: ${viaRows.join(' // ')}`);
  }

  const sameAgency = runMergeDetailed({
    '002-conf.tsv': VIA_TSV_HEAD + '5\t2026-01-15\t?\tRobert Half\tProgram Manager\tEvaluated\t4.1/5\t✅\t[2](reports/002-conf-2026-01-15.md)\tre-scored\n',
  }, { header: VIA_HEADER, rows: VIA_ROW });
  const sameRows = dataRows(sameAgency.tracker);
  if (sameRows.length === 1 && /Robert Half/.test(sameRows[0]) && /4\.1\/5/.test(sameRows[0])) {
    pass('a re-evaluation through the same agency still matches by entry number');
  } else {
    fail(`same-agency re-evaluation did not merge by entry number: ${sameRows.join(' // ')}`);
  }

  // With a Via column, two blank Vias are no sign of one channel.
  const BLANK_VIA_ROW =
    '| 5 | 2026-01-01 | ? |  | Program Manager | 4.0/5 | Evaluated | ✅ | ' +
    '[1](reports/001-conf-2026-01-01.md) | fintech client |\n';
  const blankVias = runMergeDetailed({
    '002-conf.tsv': VIA_TSV_HEAD + '5\t2026-01-15\t?\t\tProgram Manager\tEvaluated\t3.0/5\t❌\t[2](reports/002-conf-2026-01-15.md)\thealthcare client\n',
  }, { header: VIA_HEADER, rows: BLANK_VIA_ROW });
  const blankRows = dataRows(blankVias.tracker);
  if (blankRows.length === 2 && blankRows.some((row) => /001-conf-2026-01-01/.test(row) && /4\.0\/5/.test(row))) {
    pass('two `?` rows with blank Vias do not match by entry number');
  } else {
    fail(`blank-Via addition merged by entry number: ${blankRows.join(' // ')}`);
  }

  const LEGACY_ROW =
    '| 5 | 2026-01-01 | ? | Program Manager | 4.0/5 | Evaluated | ✅ | ' +
    '[1](reports/001-conf-2026-01-01.md) | fintech client |\n';
  const legacy = runMergeDetailed({
    '002-conf.tsv': ADDITION_LABELS + '5\t2026-01-15\t?\tProgram Manager\tEvaluated\t4.2/5\t✅\t[2](reports/002-conf-2026-01-15.md)\tre-scored\n',
  }, { rows: LEGACY_ROW });
  const legacyRows = dataRows(legacy.tracker);
  if (legacyRows.length === 1 && /4\.2\/5/.test(legacyRows[0])) {
    pass('a `?` re-evaluation on a tracker without a Via column still matches by entry number');
  } else {
    fail(`legacy-layout re-evaluation did not merge by entry number: ${legacyRows.join(' // ')}`);
  }

  // The req number must win over the row that merely has the TSV's number.
  const TWO_ROWS =
    '| 5 | 2026-01-01 | Acme | Product Manager | 3.5/5 | Evaluated | ✅ | ' +
    '[1](reports/001-acme-2026-01-01.md) | first posting |\n' +
    '| 9 | 2026-01-05 | Acme | Product Manager | 3.8/5 | Evaluated | ✅ | ' +
    '[3](reports/003-acme-2026-01-05.md) | req JR-77 |\n';
  const rightRow = runMergeDetailed({
    '004-acme.tsv': ADDITION_LABELS + '5\t2026-01-15\tAcme\tProduct Manager\tEvaluated\t4.3/5\t✅\t[4](reports/004-acme-2026-01-15.md)\treq JR-77, re-scored\n',
  }, { rows: TWO_ROWS });
  const rightRows = dataRows(rightRow.tracker);
  const row5 = rightRows.find((row) => /^\|\s*5\s*\|/.test(row)) || '';
  const row9 = rightRows.find((row) => /^\|\s*9\s*\|/.test(row)) || '';
  if (rightRows.length === 2 && /3\.5\/5/.test(row5) && /001-acme/.test(row5) && /4\.3\/5/.test(row9)) {
    pass('a req re-evaluation updates the row with that req, not the row with its number');
  } else {
    fail(`req re-evaluation claimed the wrong row: ${rightRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker entry-number guard tests crashed: ${e.message}`);
}

// A tracker with no separator row must fail loudly and keep the TSVs, not archive them.
console.log('\nmerge-tracker.mjs — tracker with no table separator row');
try {
  const ADDITION = ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-03-01.md)\tonly evaluation\n';
  const broken = runMergeDetailed(
    { '001-acme.tsv': ADDITION },
    { header: '# Applications Tracker\n\n', keepWorkspace: true },
  );

  // A hang must not pass as the loud failure.
  if (broken.killedBy) {
    fail(`merge-tracker was killed by ${broken.killedBy} instead of exiting`);
  } else if (refused({ status: broken.exitCode, signal: broken.killedBy, stderr: broken.output }, { stderr: 'separator row' })) {
    pass('merge fails loudly when the tracker table has no separator row');
  } else {
    fail(`merge reported success against a separator-less tracker (exit ${broken.exitCode})`);
  }

  if (broken.archived.length === 0 && broken.pending.includes('001-acme.tsv')) {
    pass('the unmerged TSV stays in the additions dir instead of being archived');
  } else {
    fail(`TSV archived despite never reaching the tracker: archived=[${broken.archived.join(', ')}] pending=[${broken.pending.join(', ')}]`);
  }

  if (!/\+1 added/.test(broken.output) && /separator row/.test(broken.output)) {
    pass('the failure names the missing separator row rather than reporting rows added');
  } else {
    fail(`merge misreported the outcome: ${broken.output.split('\n').filter(l => /added|Summary/.test(l)).join(' // ') || '(no summary line)'}`);
  }

  // Replay for real: same workspace and pending TSV, only the header repaired.
  try {
    const repaired = runMergeDetailed({}, { reuse: broken, keepWorkspace: true });
    if (repaired.killedBy) {
      fail(`replay was killed by ${repaired.killedBy} instead of exiting`);
    } else if (dataRows(repaired.tracker).length === 1 && repaired.exitCode === 0) {
      pass('the TSV left pending by the abort merges on replay once the header is repaired');
    } else {
      fail(`pending addition did not merge after header repair (exit ${repaired.exitCode}, rows ${dataRows(repaired.tracker).length})`);
    }
    if (repaired.archived.includes('001-acme.tsv') && repaired.pending.length === 0) {
      pass('the replayed TSV is archived once it has actually landed in the tracker');
    } else {
      fail(`replay left the TSV unarchived: archived=[${repaired.archived.join(', ')}] pending=[${repaired.pending.join(', ')}]`);
    }
  } finally {
    rmSync(broken.work, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker separator-row tests crashed: ${e.message}`);
}

// Names in other scripts normalize to '' and must not all compare equal.
console.log('\nmerge-tracker.mjs — non-Latin company names stay distinct');
try {
  const twoCompanies = runMergeDetailed({
    '030-zeta.tsv': ADDITION_LABELS + '30\t2026-02-01\t株式会社ゼータ\tデータエンジニア\tEvaluated\t4.2/5\t❌\t[30](reports/030-zeta-2026-02-01.md)\tzeta eval\n',
    '031-omega.tsv': ADDITION_LABELS + '31\t2026-02-02\t合同会社オメガ\tデータエンジニア\tEvaluated\t4.6/5\t❌\t[31](reports/031-omega-2026-02-02.md)\tomega eval\n',
  });
  const twoCompanyRows = dataRows(twoCompanies.tracker);
  if (twoCompanyRows.length === 2 && /株式会社ゼータ/.test(twoCompanies.tracker) && /合同会社オメガ/.test(twoCompanies.tracker)) {
    pass('two distinct Japanese companies with the same role produce two rows');
  } else {
    fail(`non-Latin companies collapsed: ${twoCompanyRows.length} row(s): ${twoCompanyRows.join(' // ')}`);
  }

  const sameCompany = runMergeDetailed({
    '040-zeta.tsv': ADDITION_LABELS + '40\t2026-02-01\t株式会社ゼータ\tデータエンジニア\tEvaluated\t4.2/5\t❌\t[40](reports/040-zeta-2026-02-01.md)\tfirst pass\n',
    '041-zeta.tsv': ADDITION_LABELS + '41\t2026-02-02\t株式会社ゼータ\tデータエンジニア\tEvaluated\t4.6/5\t❌\t[41](reports/041-zeta-2026-02-02.md)\tsecond pass\n',
  });
  const sameCompanyRows = dataRows(sameCompany.tracker);
  if (sameCompanyRows.length === 1 && /4\.6\/5/.test(sameCompanyRows[0])) {
    pass('the same Japanese company twice still dedups to one row (higher score kept)');
  } else {
    fail(`same non-Latin company did not dedup: ${sameCompanyRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker non-Latin company tests crashed: ${e.message}`);
}

// A new note that is only part of an old sentence is not a repeat.
console.log('\nmerge-tracker.mjs — substring notes survive a score upgrade');
try {
  const REMOTE_ROW =
    '| 1 | 2026-01-01 | Acme | Staff Data Platform Engineer | 4.0/5 | Applied | ❌ | ' +
    '[1](reports/001-acme-2026-01-01.md) | Applied 2026-01-15. Remote OK |\n';
  const substringNote = runMergeDetailed({
    '001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tRemote\n',
  }, { rows: REMOTE_ROW });
  const substringRow = dataRows(substringNote.tracker)[0] || '';
  if (/Remote OK/.test(substringRow) && /\(4→4\.7\): Remote\s*\|/.test(substringRow)) {
    pass('an incoming note that is a substring of an existing clause is still appended');
  } else {
    fail(`substring note was dropped: ${substringRow}`);
  }

  const repeatNote = runMergeDetailed({
    '001-acme.tsv': ADDITION_LABELS + '1\t2026-03-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.7/5\t❌\t[1](reports/001-acme-2026-01-01.md)\tRemote OK\n',
  }, { rows: REMOTE_ROW });
  const repeatRow = dataRows(repeatNote.tracker)[0] || '';
  const remoteOkCount = (repeatRow.match(/Remote OK/g) || []).length;
  if (remoteOkCount === 1 && /Re-eval 2026-03-01/.test(repeatRow)) {
    pass('an incoming note identical to an existing clause is not duplicated');
  } else {
    fail(`clause-level repeat detection failed (${remoteOkCount} copies): ${repeatRow}`);
  }
} catch (e) {
  fail(`merge-tracker substring-note tests crashed: ${e.message}`);
}

// Two roles that claimed the same number in one run are a reservation race, not a re-evaluation.
console.log('\nmerge-tracker.mjs — same-run num collision with distinct roles');
try {
  const collision = runMergeDetailed({
    '050-acme-a.tsv': ADDITION_LABELS + '5\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[5](reports/005-acme-2026-02-01.md)\tplatform\n',
    '051-acme-b.tsv': ADDITION_LABELS + '5\t2026-02-02\tAcme\tDirector of Product Marketing\tEvaluated\t4.6/5\t❌\t[6](reports/006-acme-2026-02-02.md)\tmarketing\n',
  });
  const collisionRows = dataRows(collision.tracker);
  if (collisionRows.length === 2
      && /Staff Data Platform Engineer/.test(collision.tracker)
      && /Director of Product Marketing/.test(collision.tracker)) {
    pass('two same-run TSVs sharing one num but distinct roles stay two rows');
  } else {
    fail(`same-run num collision folded distinct roles: ${collisionRows.join(' // ')}`);
  }
  // The first keeps the number, the second gets the next free one.
  const marketingRow = collisionRows.find(r => /Director of Product Marketing/.test(r)) || '';
  if (/^\|\s*6\s*\|/.test(marketingRow) && collisionRows.some(r => /^\|\s*5\s*\|/.test(r))) {
    pass('the losing TSV of a same-run num collision is renumbered to the next free id');
  } else {
    fail(`same-run num collision was not renumbered: ${collisionRows.join(' // ')}`);
  }

  const sameRoleCollision = runMergeDetailed({
    '060-acme-a.tsv': ADDITION_LABELS + '7\t2026-02-01\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.2/5\t❌\t[7](reports/007-acme-2026-02-01.md)\tfirst pass\n',
    '061-acme-b.tsv': ADDITION_LABELS + '7\t2026-02-02\tAcme\tStaff Data Platform Engineer\tEvaluated\t4.6/5\t❌\t[8](reports/008-acme-2026-02-02.md)\tsecond pass\n',
  });
  const sameRoleRows = dataRows(sameRoleCollision.tracker);
  if (sameRoleRows.length === 1 && /4\.6\/5/.test(sameRoleRows[0])) {
    pass('the same num with the same role in one run still dedups to one row');
  } else {
    fail(`same-run same-role collision mishandled: ${sameRoleRows.join(' // ')}`);
  }
} catch (e) {
  fail(`merge-tracker same-run num collision tests crashed: ${e.message}`);
}

console.log('\nmerge-tracker.mjs — PDF-flag synchronization');
try {
  const seed = '| 1 | 2026-01-01 | Acme | Eng | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | |\n';
  
  const work = mkdtempSync(join(tmpdir(), 'cops-merge-pdf-sync-'));
  try {
    const tracker = join(work, 'applications.md');
    const addsDir = join(work, 'adds');
    const pdfIndex = join(work, 'pdf-index.tsv');
    
    mkdirSync(addsDir, { recursive: true });
    writeFileSync(tracker, TRACKER_HEADER + seed);
    writeFileSync(pdfIndex, '# report\tpdf\thtml\tformat\tdate\n1\toutput/1.pdf\toutput/1.html\ta4\t2026-01-01\n');
    mkdirSync(join(work, 'output'), { recursive: true });
    writeFileSync(join(work, 'output', '1.pdf'), '%PDF-1.4\n');
    
    execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs')], {
      encoding: 'utf-8',
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir, CALLBACK_PDF_INDEX: pdfIndex },
    });
    
    const trackerContent = readFileSync(tracker, 'utf-8');
    if (/\|\s*✅\s*\|\s*\[1\]/.test(trackerContent)) {
      pass('merge-tracker invokes sync-pdf-flags after a real merge');
    } else {
      fail(`merge-tracker did not sync PDF flags: row is ${trackerContent.split('\n').find(l => /Acme/.test(l))}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  const workDry = mkdtempSync(join(tmpdir(), 'cops-merge-pdf-sync-dry-'));
  try {
    const tracker = join(workDry, 'applications.md');
    const addsDir = join(workDry, 'adds');
    const pdfIndex = join(workDry, 'pdf-index.tsv');
    
    mkdirSync(addsDir, { recursive: true });
    writeFileSync(tracker, TRACKER_HEADER + seed);
    writeFileSync(pdfIndex, '# report\tpdf\thtml\tformat\tdate\n1\toutput/1.pdf\toutput/1.html\ta4\t2026-01-01\n');
    // The PDF is on disk, so only --dry-run can keep the ❌.
    mkdirSync(join(workDry, 'output'), { recursive: true });
    writeFileSync(join(workDry, 'output', '1.pdf'), '%PDF-1.4\n');
    
    writeFileSync(join(addsDir, '2-globex.tsv'), ADDITION_LABELS + '2\t2026-01-02\tGlobex\tEng\tEvaluated\t4.0/5\t❌\t[2](reports/2.md)\t\n');
    
    execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs'), '--dry-run'], {
      encoding: 'utf-8',
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir, CALLBACK_PDF_INDEX: pdfIndex },
    });
    
    const trackerContent = readFileSync(tracker, 'utf-8');
    if (/\|\s*❌\s*\|\s*\[1\]/.test(trackerContent)) {
      pass('merge-tracker skips sync-pdf-flags on dry-run');
    } else {
      fail(`merge-tracker incorrectly synced PDF flags on dry-run: row is ${trackerContent.split('\n').find(l => /Acme/.test(l))}`);
    }
  } finally {
    rmSync(workDry, { recursive: true, force: true });
  }

  // A manifest row can outlive its PDF. All three readers must ignore it then.
  // Each case runs with and without the PDF, so ❌ cannot pass because the manifest went unread.
  const pdfCellOf = (trackerText, rowPrefix) => {
    const row = trackerText.split('\n').find((l) => l.startsWith(rowPrefix)) || '';
    return { row: row.trim(), pdf: (row.split('|')[7] || '').trim() };
  };
  const runManifestMerge = ({ rows, manifest, additions = {}, pdfs = [], dryRun = false }) => {
    const workGone = mkdtempSync(join(tmpdir(), 'cops-merge-pdf-gone-'));
    try {
      const tracker = join(workGone, 'applications.md');
      const addsDir = join(workGone, 'adds');
      const pdfIndex = join(workGone, 'pdf-index.tsv');
      mkdirSync(addsDir, { recursive: true });
      mkdirSync(join(workGone, 'output'), { recursive: true });
      writeFileSync(tracker, TRACKER_HEADER + rows);
      writeFileSync(pdfIndex, '# report\tpdf\thtml\tformat\tdate\n' + manifest);
      for (const [name, line] of Object.entries(additions)) writeFileSync(join(addsDir, name), line);
      for (const pdf of pdfs) writeFileSync(join(workGone, 'output', pdf), '%PDF-1.4\n');
      execFileSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs'), ...(dryRun ? ['--dry-run'] : [])], {
        encoding: 'utf-8',
        env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: addsDir, CALLBACK_PDF_INDEX: pdfIndex },
      });
      return {
        tracker: readFileSync(tracker, 'utf-8'),
        index: readFileSync(pdfIndex, 'utf-8'),
      };
    } finally {
      rmSync(workGone, { recursive: true, force: true });
    }
  };

  const goneRow = {
    rows: '| 7 | 2026-01-04 | Acme | Engineer | 4.2/5 | Evaluated | ❌ | [12](reports/012-acme-2026-01-04.md) | ok |\n',
    manifest: '012\toutput/cv-acme.pdf\toutput/cv-acme.html\tletter\t2026-01-04\n',
  };
  const goneRowPresent = pdfCellOf(runManifestMerge({ ...goneRow, pdfs: ['cv-acme.pdf'] }).tracker, '| 7 ');
  const goneRowAbsent = pdfCellOf(runManifestMerge(goneRow).tracker, '| 7 ');
  if (goneRowPresent.pdf === '✅' && goneRowAbsent.pdf === '❌') {
    pass('merge-tracker leaves a corrected ❌ alone when the manifest row\'s PDF is gone');
  } else {
    fail(`merge-tracker flag sync ignored the PDF on disk: with file "${goneRowPresent.row}", without "${goneRowAbsent.row}"`);
  }

  const goneAddition = {
    rows: '',
    manifest: '041\toutput/cv-umbrella.pdf\toutput/cv-umbrella.html\tletter\t2026-01-07\n',
    additions: { '001-umbrella.tsv': ADDITION_LABELS + '1\t2026-01-07\tUmbrella\tEngineer\tEvaluated\t4.1/5\t❌\t[41](reports/041-umbrella-2026-01-07.md)\tok\n' },
  };
  const goneAdditionPresent = pdfCellOf(runManifestMerge({ ...goneAddition, pdfs: ['cv-umbrella.pdf'] }).tracker, '| 1 ');
  const goneAdditionAbsent = pdfCellOf(runManifestMerge(goneAddition).tracker, '| 1 ');
  if (goneAdditionPresent.pdf === '✅' && goneAdditionAbsent.pdf === '❌') {
    pass('a newly merged row stays ❌ when its manifest row\'s PDF is gone');
  } else {
    fail(`new-row merge ignored the PDF on disk: with file "${goneAdditionPresent.row}", without "${goneAdditionAbsent.row}"`);
  }

  const INDEX_HEADER = '# report\tpdf\thtml\tformat\tdate\n';
  const goneReeval = {
    rows: '| 3 | 2026-01-04 | Acme | Backend Engineer, Payments | 4.5/5 | Evaluated | ✅ | [1](reports/001-acme-2026-01-04.md) | first |\n',
    manifest: '1\toutput/acme-1.pdf\t\t\t2026-01-04\n2\toutput/acme-2.pdf\t\t\t2026-02-01\n',
    additions: { '002-acme.tsv': ADDITION_LABELS + '2\t2026-02-01\tAcme\tBackend Engineer, Payments\tEvaluated\t3.9/5\t❌\t[2](reports/002-acme-2026-02-01.md)\tre-eval\n' },
  };
  const reportCell = (row) => (row.split('|')[8] || '').trim();
  const priorOnly = runManifestMerge({ ...goneReeval, pdfs: ['acme-1.pdf'] });
  const priorOnlyCell = pdfCellOf(priorOnly.tracker, '| 3 ');
  const priorOnlyIndex = INDEX_HEADER + '2\toutput/acme-1.pdf\t\t\t2026-01-04\tcv\n';
  if (/^\[2\]/.test(reportCell(priorOnlyCell.row)) && priorOnlyCell.pdf === '✅' && priorOnly.index === priorOnlyIndex) {
    pass('a re-eval with only the prior PDF on disk links report 2, checks the cell, and keys that PDF under report 2');
  } else {
    fail(`prior-only re-eval did not re-key the live PDF: row "${priorOnlyCell.row}", index ${JSON.stringify(priorOnly.index)}`);
  }

  const neither = runManifestMerge({ ...goneReeval, pdfs: [] });
  const neitherCell = pdfCellOf(neither.tracker, '| 3 ');
  if (/^\[2\]/.test(reportCell(neitherCell.row)) && neitherCell.pdf === '❌' && neither.index === INDEX_HEADER + goneReeval.manifest) {
    pass('a re-eval with neither PDF on disk sets a cross and leaves the index unchanged');
  } else {
    fail(`neither-PDF re-eval inherited a stale check: row "${neitherCell.row}", index ${JSON.stringify(neither.index)}`);
  }

  const both = runManifestMerge({ ...goneReeval, pdfs: ['acme-1.pdf', 'acme-2.pdf'] });
  const bothCell = pdfCellOf(both.tracker, '| 3 ');
  if (/^\[2\]/.test(reportCell(bothCell.row)) && bothCell.pdf === '✅' && both.index === INDEX_HEADER + goneReeval.manifest) {
    pass('a re-eval with the new report PDF on disk checks the cell from that report');
  } else {
    fail(`new-report PDF re-eval did not keep report 2's own file: row "${bothCell.row}", index ${JSON.stringify(both.index)}`);
  }

  const dry = runManifestMerge({ ...goneReeval, pdfs: ['acme-1.pdf'], dryRun: true });
  const dryCell = pdfCellOf(dry.tracker, '| 3 ');
  if (/^\[1\]/.test(reportCell(dryCell.row)) && dry.index === INDEX_HEADER + goneReeval.manifest) {
    pass('a dry-run re-eval does not rewrite pdf-index.tsv');
  } else {
    fail(`dry-run re-eval wrote the PDF index: row "${dryCell.row}", index ${JSON.stringify(dry.index)}`);
  }
} catch (e) {
  fail(`merge-tracker PDF-flag sync tests crashed: ${e.message}`);
}

// Only one title states a level: the two are different roles.
console.log('\nmerge-tracker.mjs — one-sided level keeps distinct roles apart');
try {
  const ROLE_A = 'Front Desk Assistant (Summer Housing)';
  const ROLE_B = 'Administrative Assistant II (Housing Front Desk)';
  const SEED_4058 = `| 1 | 2026-09-01 | Acme Health | ${ROLE_A} | 4.0/5 | Evaluated | ❌ | [1](reports/1-acme.md) | |\n`;

  const split = runMergeDetailed({
    '2-acme.tsv': ADDITION_LABELS + `2\t2026-09-09\tAcme Health\t${ROLE_B}\tEvaluated\t4.1/5\t❌\t[2](reports/2-acme.md)\t\n`,
  }, { rows: SEED_4058 });
  const splitRows = dataRows(split.tracker);
  if (splitRows.length === 2) {
    pass('merge-tracker keeps a one-sided-level, two-vocabulary role pair as two rows');
  } else {
    fail(`merge-tracker collapsed the pair: ${splitRows.join(' // ')}`);
  }

  const repost = runMergeDetailed({
    '2-acme.tsv': ADDITION_LABELS + `2\t2026-09-09\tAcme Health\t${ROLE_A}\tEvaluated\t4.1/5\t❌\t[2](reports/2-acme.md)\t\n`,
  }, { rows: SEED_4058 });
  const repostRows = dataRows(repost.tracker);
  if (repost.exitCode === 0 && repost.killedBy === null && repostRows.length === 1) {
    pass('merge-tracker still merges a true same-role repost to one row');
  } else {
    fail(`merge-tracker same-role repost control failed: exit=${repost.exitCode} killedBy=${repost.killedBy ?? 'none'} rows=${repostRows.length}: ${repostRows.join(' // ')} | ${repost.output.trim()}`);
  }
} catch (e) {
  fail(`merge-tracker tests crashed: ${e.message}`);
}
