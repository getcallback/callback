// tests/scan-runs-header-drift.test.mjs
//
// SCAN_RUNS_HEADER is written by appendScanRunSummary only when the file does not yet exist, so a
// release that appends a counter leaves existing scan-runs.tsv files with a header that no longer
// describes the rows beneath it. The writer says so.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';

console.log('\nscan-runs.tsv header drift');
try {
  {
    // A file left by an older release: its header is a prefix of today's. The warning is what the
    // user acts on, so it says what to do, and the file keeps every row.
    const { appendScanRunSummary, SCAN_RUNS_HEADER } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
    const older = `${SCAN_RUNS_HEADER.trim().split('\t').slice(0, -2).join('\t')}\n`;
    const dir = mkdtempSync(join(tmpdir(), 'callback-runs-drift-'));
    const file = join(dir, 'scan-runs.tsv');
    writeFileSync(file, older);
    const errors = [];
    const realError = console.error;
    console.error = (...args) => { errors.push(args.join(' ')); };
    try {
      appendScanRunSummary({ timestamp: '2026-12-18T00:00:00Z', companies: 1, boards: 0, found: 1 }, file);
    } finally {
      console.error = realError;
    }
    const kept = readFileSync(file, 'utf-8');
    if (errors.join('\n').includes(`Move ${file} aside`) && kept.startsWith(older) && kept.trim().split('\n').length === 2) {
      pass('an older header is named, with what to do, and the file keeps every row');
    } else {
      fail(`older header: said ${JSON.stringify(errors)}, left ${JSON.stringify(kept)}`);
    }
    rmSync(dir, { recursive: true, force: true });
  }
} catch (err) {
  fail(`header-drift suite threw: ${err.message}`);
}
