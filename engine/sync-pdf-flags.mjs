#!/usr/bin/env node

/**
 * sync-pdf-flags.mjs — Reconciles the tracker PDF column against data/pdf-index.tsv.
 *
 * When a PDF is generated AFTER the initial evaluation, the tracker's PDF column
 * might still show ❌ (or '—'). This script reads the canonical pdf manifest and
 * upgrades matching tracker rows to ✅ using reportNum as the join key.
 *
 * It runs under the shared tracker lock and replaces the file atomically.
 *
 * Usage:
 *   node engine/sync-pdf-flags.mjs [--dry-run] [--json]
 */

import { readFileSync, existsSync } from 'fs';
import { extractTrackerReportLinks, resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { rebuildRow, resolveTrackerPath, resolvePdfIndexPath, resolveWorkspaceRoot, resolveWorkspaceRootFor, openTrackerTransaction, backupFileAtomically } from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { parsePdfIndex, livePdfIndex } from './find.mjs';

const USAGE = 'Usage: node engine/sync-pdf-flags.mjs [--dry-run] [--json]';

/**
 * Reconcile one tracker's PDF column against one PDF manifest, against the
 * paths given.
 *
 * The paths used to be module-scope constants resolved from the environment,
 * so the only way to run a sync was a fresh node process. merge-tracker.mjs
 * did exactly that after every real merge — one more cold start per merge,
 * and in an importer (a test merging a sandbox) a child that resolved its
 * tracker from the ambient env rather than the one just merged. The
 * CLI branch at the bottom is now the only place that reads the environment.
 *
 * @param {object} options
 * @param {string} options.appsFile - Tracker to reconcile (canonical path).
 * @param {string} options.pdfManifest - PDF manifest (data/pdf-index.tsv).
 * @param {string} [options.dataRoot] - The workspace the manifest's PDF paths
 *   are relative to: the one generate-pdf.mjs wrote them from, which is the
 *   workspace its TRACKER lives in. Defaults to the given tracker's
 *   workspace, never to CALLBACK_TRACKER's, the same default
 *   merge-tracker.mjs uses.
 * @param {{dryRun?: boolean, json?: boolean}} [options.flags]
 * @param {string} [options.lockDir] - Tracker lock; defaults to the one derived from appsFile.
 * @param {{timeoutMs?: number, retryMs?: number, staleMs?: number}} [options.lock] - Lock timing.
 * @param {boolean} [options.keepExistingBackup] - The caller already saved the
 *   pre-write tracker. A flag update must not replace that backup.
 * @param {string} [options.expectedText] - Tracker text the caller just wrote.
 *   The saved backup is kept only when the locked file still matches it.
 * @param {{log: Function, error: Function}} [options.logger=console]
 * @returns {Promise<number>} The exit code the CLI exits with.
 */
export async function syncTrackerPdfFlags(options = {}) {
  const { appsFile, pdfManifest, logger = globalThis.console } = options;
  if (!appsFile || !pdfManifest) throw new TypeError('syncTrackerPdfFlags: options.appsFile and options.pdfManifest are required');
  // Shadows the global for the rest of this function, so every message reaches
  // the caller's logger unchanged.
  const console = logger;
  const APPS_FILE = appsFile;
  const PDF_MANIFEST = pdfManifest;
  const DATA_ROOT = options.dataRoot ?? resolveWorkspaceRoot(APPS_FILE);
  const flags = { dryRun: false, json: false, ...options.flags };
  // Only the lock settings the caller actually gave: an explicit `undefined`
  // would override openTrackerTransaction's own env-derived defaults.
  const transactionOptions = Object.fromEntries(
    Object.entries({ lockDir: options.lockDir, ...options.lock }).filter(([, v]) => v !== undefined),
  );

  if (!existsSync(APPS_FILE)) {
    if (flags.json) console.log(JSON.stringify({ error: `No tracker found at ${APPS_FILE}`, code: 'no-tracker' }));
    else console.error(`❌ No tracker found at ${APPS_FILE}`);
    return 2;
  }

  const manifestReports = new Set();
  if (existsSync(PDF_MANIFEST)) {
    let content;
    try {
      content = readFileSync(PDF_MANIFEST, 'utf-8');
    } catch (err) {
      if (flags.json) {
        console.log(JSON.stringify({ error: `Cannot read PDF manifest: ${err.message}`, code: 'manifest-read-error' }));
      } else {
        console.error(`❌ Cannot read PDF manifest: ${err.message}`);
      }
      return 2;
    }
    // A manifest row only means PDF-ready when a CV PDF it names is still on
    // disk. merge-tracker.mjs asks the same question the same way.
    const live = livePdfIndex(parsePdfIndex(content), DATA_ROOT, (message) => console.warn(`⚠️  ${message}`));
    for (const report of live.keys()) {
      if (/^\d+$/.test(report) && Number(report) > 0) manifestReports.add(Number(report));
    }
  }

  let transaction;
  try {
    transaction = await openTrackerTransaction(APPS_FILE, transactionOptions);
  } catch (err) {
    if (err?.code === 'LOCK_TIMEOUT') {
      if (flags.json) console.log(JSON.stringify({ error: err.message, code: 'lock-timeout' }));
      else console.error(`❌ ${err.message}`);
      return 4;
    }
    if (flags.json) console.log(JSON.stringify({ error: `Cannot acquire tracker lock: ${err.message}`, code: 'lock-error' }));
    else console.error(`❌ Cannot acquire tracker lock: ${err.message}`);
    return 1;
  }

  let content;
  try {
    content = transaction.read();
  } catch (err) {
    transaction.close();
    if (flags.json) console.log(JSON.stringify({ error: `Cannot read tracker: ${err.message}`, code: 'read-failure' }));
    else console.error(`❌ Cannot read tracker: ${err.message}`);
    return 2;
  }

  let updated = 0;
  let unchanged = 0;
  // Closed on every way out, a throw included: run inside merge-tracker's
  // process, a transaction left open holds the tracker lock until it goes stale.
  // close() is idempotent, so the early close on a write failure stays.
  try {
    const lines = content.split('\n');
    const colmap = resolveColumns(lines);

    for (let i = 0; i < lines.length; i++) {
      const row = parseTrackerRow(lines[i], colmap);
      if (!row) continue;

      // The flag answers "does this row's report have a rendered CV?", so it
      // follows the Report cell's link TARGET: that is the report file the row
      // is joined against. Reading the cell as membership (label OR
      // target) let a row inherit another report's PDF: `[8](../reports/009-x.md)`
      // was flagged ✅ when report 8 had a CV and report 9 had none.
      //
      // A label that disagrees with its target is a tracker typo, so say so
      // instead of resolving it silently — the other callers still read the
      // label, and a reviewer or the user needs to see the disagreement.
      const links = extractTrackerReportLinks(row.report);
      for (const link of links) {
        if (link.label != null && link.label !== link.target) {
          console.warn(`⚠️  #${row.num} ${row.company} — ${row.role}: Report cell labels report ${link.label} but links report ${link.target}; the PDF flag follows the link target`);
        }
      }
      const hasPdf = links.some(link => manifestReports.has(link.target));

      if (hasPdf) {
        if (row.pdf !== '✅') {
          const parts = lines[i].split('|').map(s => s.trim());
          // parts includes leading empty string, so its length is at least colmap max + 1
          while (parts.length <= colmap.pdf) parts.push('');
          parts[colmap.pdf] = '✅';
          lines[i] = rebuildRow(parts) + (lines[i].endsWith('\r') ? '\r' : '');
          updated++;
          if (!flags.json && !flags.dryRun) {
            console.log(`✅ #${row.num} ${row.company} — ${row.role}: PDF flag updated to ✅`);
          } else if (!flags.json && flags.dryRun) {
            console.log(`🔎 #${row.num} ${row.company} — ${row.role}: would update PDF flag to ✅`);
          }
        } else {
          unchanged++;
        }
      }
    }

    if (updated > 0 && !flags.dryRun) {
      try {
        const next = lines.join('\n');
        // The caller may already have saved the bytes from before its own
        // write. Trust that backup only while the locked tracker is still the
        // text the caller wrote. Another writer can replace both after the
        // caller released the lock, and skipping the backup then would drop
        // that writer's rows on restore. When this sync is the change, save first.
        const ownsBackup = options.keepExistingBackup
          && typeof options.expectedText === 'string'
          && content === options.expectedText;
        if (next !== content && !ownsBackup) backupFileAtomically(APPS_FILE);
        transaction.replace(next);
      } catch (err) {
        transaction.close();
        if (flags.json) console.log(JSON.stringify({ error: `Cannot write tracker: ${err.message}`, code: 'write-failure' }));
        else console.error(`❌ Cannot write tracker: ${err.message}`);
        return 1;
      }
    }
  } finally {
    transaction.close();
  }

  const result = { updated, unchanged, dryRun: flags.dryRun };
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`\n📊 Summary: ${updated} PDF flags synced, ${unchanged} unchanged`);
    if (flags.dryRun) console.log('(dry-run — no changes written)');
  }

  return 0;
}

if (isMainModule(import.meta.url)) {
  const flags = { dryRun: false, json: false, help: false };
  const unknownOptions = [];
  for (const arg of process.argv.slice(2)) {
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--json') flags.json = true;
    else if (arg === '--help' || arg === '-h') flags.help = true;
    else unknownOptions.push(arg);
  }

  // Before the unknown-option branch: --help landed in unknownOptions, so
  // asking what the flags are exited 1 with an error about the flag you asked
  // about.
  if (flags.help) {
    console.log(USAGE);
  } else if (unknownOptions.length > 0) {
    const error = `unknown option(s): ${unknownOptions.join(', ')}`;
    if (flags.json) console.error(JSON.stringify({ error, code: 'unknown-option' }));
    else console.error(`Error: ${error}\n${USAGE}`);
    process.exitCode = 1;
  } else {
    const DATA_ROOT = getCallbackRoot();
    const appsFile = resolveTrackerPath(DATA_ROOT);
    // exitCode, not exit(): the transaction is closed on every path inside, and
    // a natural exit lets piped output (--json) flush.
    process.exitCode = await syncTrackerPdfFlags({
      appsFile,
      // Derived from the TRACKER, not from this script's location, so a redirected
      // CALLBACK_TRACKER moves the whole workspace together.
      pdfManifest: resolvePdfIndexPath(appsFile),
      // The writer's base: the workspace the tracker lives in, which an
      // overridden CALLBACK_PDF_INDEX does not move.
      dataRoot: resolveWorkspaceRootFor(DATA_ROOT),
      flags,
    });
  }
}
