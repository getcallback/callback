#!/usr/bin/env node

/**
 * Sets the PDF column of the tracker to ✅ for every row whose report has a PDF in data/pdf-index.tsv.
 *
 * Usage: node engine/sync-pdf-flags.mjs [--dry-run] [--json]
 */

import { readFileSync, existsSync } from 'fs';
import { extractTrackerReportLinks, resolveColumns, parseTrackerRow, trackerRowCells } from './tracker-parse.mjs';
import { rebuildRow, resolveTrackerPath, resolvePdfIndexPath, resolveWorkspaceRoot, resolveWorkspaceRootFor, openTrackerTransaction, backupFileAtomically } from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { parsePdfIndex, livePdfIndex } from './find.mjs';

const USAGE = 'Usage: node engine/sync-pdf-flags.mjs [--dry-run] [--json]';

/**
 * Works on the paths it is given, because merge-tracker.mjs calls it too. Only the command below reads the environment.
 *
 * @param {object} options
 * @param {string} options.appsFile - Tracker to reconcile (canonical path).
 * @param {string} options.pdfManifest - PDF manifest (data/pdf-index.tsv).
 * @param {string} [options.dataRoot] - The folder the PDF paths in the manifest start from: the workspace of the given
 *   tracker, not of CALLBACK_TRACKER.
 * @param {{dryRun?: boolean, json?: boolean}} [options.flags]
 * @param {string} [options.lockDir] - Tracker lock; defaults to the one derived from appsFile.
 * @param {{timeoutMs?: number, retryMs?: number, staleMs?: number}} [options.lock] - Lock timing.
 * @param {boolean} [options.keepExistingBackup] - The caller saved the tracker before its own write: keep that backup.
 * @param {string} [options.expectedText] - What the caller wrote. The backup is kept only while the file still says this.
 * @param {{log: Function, error: Function}} [options.logger=console]
 * @returns {Promise<number>} The exit code the CLI exits with.
 */
export async function syncTrackerPdfFlags(options = {}) {
  const { appsFile, pdfManifest, logger = globalThis.console } = options;
  if (!appsFile || !pdfManifest) throw new TypeError('syncTrackerPdfFlags: options.appsFile and options.pdfManifest are required');
  // Hides the global one, so every message goes to the logger of the caller.
  const console = logger;
  const APPS_FILE = appsFile;
  const PDF_MANIFEST = pdfManifest;
  const DATA_ROOT = options.dataRoot ?? resolveWorkspaceRoot(APPS_FILE);
  const flags = { dryRun: false, json: false, ...options.flags };
  // An explicit `undefined` would override the defaults of openTrackerTransaction.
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
    // Only when the PDF is still on the disk, as merge-tracker.mjs asks it.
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
  // A transaction left open would hold the lock of the tracker inside the process of merge-tracker. Closing twice is fine.
  try {
    const lines = content.split('\n');
    const colmap = resolveColumns(lines);

    for (let i = 0; i < lines.length; i++) {
      const row = parseTrackerRow(lines[i], colmap);
      if (!row) continue;

      // The target of the link counts, not its label: `[8](../reports/009-x.md)` is report 9. A label that disagrees is a
      // mistake in the tracker, and other readers use the label, so the person is told.
      const links = extractTrackerReportLinks(row.report);
      for (const link of links) {
        if (link.label != null && link.label !== link.target) {
          console.warn(`⚠️  #${row.num} ${row.company} — ${row.role}: Report cell labels report ${link.label} but links report ${link.target}; the PDF flag follows the link target`);
        }
      }
      const hasPdf = links.some(link => manifestReports.has(link.target));

      if (hasPdf) {
        if (row.pdf !== '✅') {
          const parts = trackerRowCells(lines[i], colmap).map(s => s.trim());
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
        // Another writer can have changed the tracker since the caller let go of the lock: then the caller's backup would
        // lose those rows, and a new one is saved.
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
    // Not exit(): the output of --json must reach a pipe.
    process.exitCode = await syncTrackerPdfFlags({
      appsFile,
      // From the tracker, so a CALLBACK_TRACKER somewhere else moves the whole workspace.
      pdfManifest: resolvePdfIndexPath(appsFile),
      // A changed CALLBACK_PDF_INDEX does not move this.
      dataRoot: resolveWorkspaceRootFor(DATA_ROOT),
      flags,
    });
  }
}
