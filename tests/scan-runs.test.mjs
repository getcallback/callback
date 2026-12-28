// What each scan writes down about itself, and which boards failed again and again.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, rmSync, ROOT } from './helpers.mjs';

console.log('scan.mjs — the record of each scan');
try {
  // Scan-run persistence: the appender writes header once, one row per run.
  const { appendScanRunSummary, SCAN_RUNS_HEADER, computeConsecutiveFailures } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const runsTmp = mkdtempSync(join(tmpdir(), 'scanruns-'));
  const runsFile = join(runsTmp, 'scan-runs.tsv');
  const counters = {
    timestamp: '2026-07-03T14:02:11Z', status: 'completed', companies: 45, boards: 3, found: 120,
    filteredTitle: 40, filteredTier: 5, filteredLocation: 20, filteredPostingAge: 3, filteredSalary: 2,
    filteredContent: 6, filteredCooldown: 1, dupes: 38, newAdded: 8, errors: 0,
    filteredBlacklist: 4, filteredVisa: 7, filteredPostedDate: 2,
    boardsFailed: 5, boardsRecovered: 6,
  };
  appendScanRunSummary(counters, runsFile);
  appendScanRunSummary({ ...counters, timestamp: '2026-07-04T09:00:00Z' }, runsFile);
  const runRows = readFileSync(runsFile, 'utf-8').trim().split('\n');
  if (runRows[0] === SCAN_RUNS_HEADER.trim() && runRows.length === 3
      && runRows[1].startsWith('2026-07-03T14:02:11Z\tcompleted\t45\t3\t120\t')
      // filtered_blacklist + filtered_visa + filtered_posted_date + filtered_country_eligibility
      // + boards_failed + boards_recovered land in the six trailing columns
      // (filtered_country_eligibility defaults to 0 — not supplied above).
      && runRows[1].endsWith('\t4\t7\t2\t0\t5\t6')
      && runRows[2].startsWith('2026-07-04T09:00:00Z\t')) {
    pass('appendScanRunSummary writes the header once, appends one row per run');
  } else {
    fail(`appendScanRunSummary wrong file contents: ${JSON.stringify(runRows)}`);
  }
  rmSync(runsTmp, { recursive: true, force: true });

  // Scan-run persistence, missing parent directory: filePath nested inside a
  // directory that does not exist yet, proving appendScanRunSummary creates its
  // own parent rather than relying on a folder some earlier step happened to make.
  {
    const nestedTmp = mkdtempSync(join(tmpdir(), 'scanruns-nested-'));
    const nestedFile = join(nestedTmp, 'nested', 'deep', 'scan-runs.tsv');
    appendScanRunSummary(counters, nestedFile);
    const nestedRows = readFileSync(nestedFile, 'utf-8').trim().split('\n');
    if (nestedRows[0] === SCAN_RUNS_HEADER.trim() && nestedRows.length === 2
      && nestedRows[1].startsWith('2026-07-03T14:02:11Z\tcompleted\t45\t3\t120\t')) {
      pass('appendScanRunSummary creates a missing nested parent directory and writes header + row');
    } else {
      fail(`appendScanRunSummary with missing nested parent: wrong file contents: ${JSON.stringify(nestedRows)}`);
    }
    rmSync(nestedTmp, { recursive: true, force: true });
  }

  // scan.mjs computeConsecutiveFailures — same inverted rule at the source:
  // any non-healthy status increments, reachable/empty reset, and a legacy
  // 4-status TSV computes identical streaks to before the change.
  const streaks = computeConsecutiveFailures([
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'B', status: 'server' },
    { company: 'B', status: 'empty' },     // empty is healthy → resets
    { company: 'C', status: 'slug_gone' }, // legacy status still counts
    { company: 'C', status: 'network' },
    { company: 'D', status: 'reachable' },
  ]);
  if (streaks.get('A') === 3 && streaks.get('B') === 0 && streaks.get('C') === 2 && streaks.get('D') === 0) {
    pass('computeConsecutiveFailures: auth/server/unknown count, reachable/empty reset, legacy statuses unchanged');
  } else {
    fail(`computeConsecutiveFailures wrong streaks: ${JSON.stringify([...streaks])}`);
  }
} catch (e) {
  fail(`scan record tests crashed: ${e.message}`);
}
