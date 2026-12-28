/**
 * What happens around a change of status: the note for other sessions, the line in status-log.tsv, the first follow-up
 * and the copy of the job post. For a writer that saves the status itself; all others start set-status.mjs.
 *
 * Nothing here stops a change that is saved: a failure is a warning and a result, never an error.
 */

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { extractTrackerReportNumbers, firstLinkTarget } from '../tracker-parse.mjs';
import { normalizeCompany, resolveWorkspaceRoot, appendLedgerRows, statusLogPath } from '../tracker-utils.mjs';
import { claimActivity, releaseActivity, describeActiveOwner } from '../session-activity.mjs';
import { hasEmbeddedJdArchive } from '../check-jd-archive.mjs';
import { captureSlug, findCaptureForReport } from '../jd-capture.mjs';

const CODE_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const JD_ARCHIVE_TIMEOUT_MS = Math.min(
  300_000,
  Math.max(100, Number(process.env.CALLBACK_JD_ARCHIVE_TIMEOUT_MS) || 120_000),
);

export { statusLogPath } from '../tracker-utils.mjs';

/**
 * Tell other sessions that this row is being changed. By report number when it has one, because another session
 * most likely has that at hand; else by company and role.
 *
 * Bound to this process, so a claim left behind by a crash can be taken once the process is gone.
 *
 * @param {{company: string, role: string, report?: string, notes?: string}} row
 * @param {string} label - Shown to another session that finds the claim.
 * @returns {() => void} Releases the claim.
 */
export function claimStatusActivity(row, label) {
  const activityReportNums = extractTrackerReportNumbers(row.report, row.notes);
  const key = activityReportNums.length
    ? `report:${activityReportNums[0]}`
    : `tracker-row:${normalizeCompany(row.company)}|${row.role}`;
  let token = null;
  try {
    const claim = claimActivity(key, { label, processBound: true });
    if (claim.claimed) {
      token = claim.token;
    } else if (claim.owner) {
      console.warn(`⚠ ${describeActiveOwner(claim.owner)}`);
    }
  } catch (err) {
    console.warn(`⚠ session-activity claim failed (status change proceeding anyway): ${err.message}`);
  }
  return () => {
    if (token === null) return;
    // A claim that stays behind ends with this process.
    try {
      releaseActivity(key, { token });
    } catch (err) {
      console.warn(`⚠ session-activity release failed (status change already committed): ${err.message}`);
    } finally {
      token = null;
    }
  };
}

/**
 * Add one line to status-log.tsv. Call it under the tracker lock, so lines never mix.
 * The source must be in VALID_SOURCES of funnel-velocity.mjs, and an unknown state must be "-".
 *
 * @param {string} trackerPath
 * @param {{num: number, date: string, from: string, to: string, source: string, note?: string}} entry
 * @returns {boolean} Whether the line was written.
 */
export function appendStatusTransition(trackerPath, { num, date, from, to, source, note = '' }) {
  try {
    appendLedgerRows(statusLogPath(trackerPath), `${num}\t${date}\t${from}\t${to}\t${source}\t${note}\n`);
    return true;
  } catch (err) {
    console.error(`⚠ status-log append failed (status change itself succeeded): ${err.message}`);
    return false;
  }
}

/**
 * The follow-ups next to the tracker, or the file that CALLBACK_FOLLOWUPS names. The default of followup-seed.mjs would be
 * the wrong file when CALLBACK_TRACKER points elsewhere.
 *
 * @param {string} trackerPath
 * @returns {string}
 */
function followupsPathFor(trackerPath) {
  return process.env.CALLBACK_FOLLOWUPS || join(dirname(trackerPath), 'follow-ups.md');
}

/**
 * Plan the first follow-up for a row that just became Applied. Run it after the tracker lock is released: it reads the
 * row that was just written. A second run adds nothing.
 *
 * @param {number} num - Tracker row number.
 * @param {object} options
 * @param {string} options.trackerPath
 * @param {string} [options.date] - The day the person says it was sent.
 * @param {string} [options.authoredNotes] - The notes without text that moved out of the old status cell: a date there is no apply date.
 * @param {string} [options.statusChangeDate] - The day the row became Applied.
 * @param {boolean} [options.quiet] - No line on stdout.
 * @returns {Promise<{seeded: boolean, nextDate?: string|null, reason?: string, error?: string}>}
 */
export async function seedFollowupOnApplied(num, { trackerPath, date, authoredNotes, statusChangeDate, quiet = false }) {
  try {
    const { seedFollowup } = await import('../followup-seed.mjs');
    const seed = await seedFollowup(num, {
      trackerPath,
      followupsPath: followupsPathFor(trackerPath),
      date,
      authoredNotes,
      statusChangeDate,
    });
    if (!quiet && seed.seeded) {
      console.log(`📅 Follow-up seeded for #${num}: next ${seed.nextDate}`);
    }
    return { seeded: seed.seeded, nextDate: seed.nextDate ?? null, ...(seed.reason ? { reason: seed.reason } : {}) };
  } catch (err) {
    console.error(`⚠ follow-up seeding failed (status change itself succeeded): ${err.message}`);
    return { seeded: false, reason: 'error', error: err.message };
  }
}

/**
 * Whether an Applied row has no follow-up although they are switched on. false when it cannot be known.
 *
 * @param {number} num - Tracker row number.
 * @param {object} options
 * @param {string} options.trackerPath
 * @returns {Promise<boolean>}
 */
export async function isFollowupMissing(num, { trackerPath }) {
  try {
    const { seedFollowup } = await import('../followup-seed.mjs');
    // Empty notes, because a date in them that cannot be read would be an error.
    const preview = await seedFollowup(num, {
      trackerPath,
      followupsPath: followupsPathFor(trackerPath),
      authoredNotes: '',
      dryRun: true,
    });
    return preview.seeded;
  } catch {
    return false;
  }
}

/**
 * Take back the follow-up that a move to Applied planned, when that move is undone. Run it before the row is written, with
 * the tracker lock and `beforeWrite`, or after the lock is released.
 *
 * @param {number} num - Tracker row number.
 * @param {object} options
 * @param {string} options.trackerPath
 * @param {string} options.since - The day the move to Applied was logged.
 * @param {string} [options.authoredNotes] - The notes of the row, read for an Applied date.
 * @param {boolean} [options.beforeWrite] - The row still says Applied, and the caller holds the tracker lock.
 * @param {boolean} [options.quiet] - No line on stdout.
 * @returns {Promise<{retracted: boolean, pins?: string[], before?: string[], reason?: string, error?: string}>}
 */
export async function retractFollowupOnUndo(num, { trackerPath, since, authoredNotes, beforeWrite = false, quiet = false }) {
  try {
    const { retractSeededPin } = await import('../followup-seed.mjs');
    const result = await retractSeededPin(num, { trackerPath, followupsPath: followupsPathFor(trackerPath), since, authoredNotes, beforeWrite });
    if (!quiet && result.retracted) {
      console.log(`📅 Follow-up pin removed for #${num}`);
    }
    return result;
  } catch (err) {
    console.error(`⚠ follow-up pin removal failed (it does not stop the undo): ${err.message}`);
    return { retracted: false, reason: 'error', error: err.message };
  }
}

/**
 * Put back what retractFollowupOnUndo() removed, when the undo failed after it. Call it with the tracker lock.
 *
 * @param {number} num - Tracker row number.
 * @param {{pins: string[], before: string[]}} retracted - What retractFollowupOnUndo returned.
 * @param {object} options
 * @param {string} options.trackerPath
 */
export async function restoreFollowupPins(num, retracted, { trackerPath }) {
  try {
    const { restorePins } = await import('../followup-seed.mjs');
    await restorePins(num, retracted, { followupsPath: followupsPathFor(trackerPath) });
  } catch (err) {
    console.error(`⚠ could not put the follow-up pin back (${err.message}): ${retracted.pins.join(' · ')}`);
  }
}

/**
 * Save the job post of a row that just became Interview, unless a copy is there. The post is probably still online now,
 * and the person needs it to prepare. A row that was added by hand never got a copy.
 *
 * Only for a real change, never for a dry run.
 *
 * @param {{num: number, company: string, report?: string, notes?: string, url?: string}} row
 * @param {object} options
 * @param {string} options.trackerPath
 * @param {boolean} [options.detach] - Start it and do not wait.
 * @param {boolean} [options.json] - Keep the output of the child off stdout.
 * @returns {{attempted: boolean, detached?: boolean, pid?: number, reason?: string, error?: string}}
 */
export function archiveJdOnInterview(row, { trackerPath, detach = false, json = false }) {
  try {
    const workspaceRoot = resolveWorkspaceRoot(trackerPath);
    const reportsDir = join(workspaceRoot, 'reports');
    const jdsDir = join(workspaceRoot, 'jds');

    // The person can edit the tracker, so the link must prove that it lands in reports/. It is written relative to the
    // tracker ("../reports/..."), so the "../" goes and the rest is read from the workspace.
    const reportCell = String(row.report ?? '').trim();
    const rawReportPath = (firstLinkTarget(reportCell) ?? reportCell).trim().replace(/^<|>$/g, '');
    let reportPath = null;
    if (rawReportPath && rawReportPath !== '—' && rawReportPath !== '-') {
      const normalized = rawReportPath.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '');
      const candidate = resolve(normalized.includes('/') ? workspaceRoot : reportsDir, normalized);
      if (candidate.startsWith(reportsDir + sep) && existsSync(candidate)) reportPath = candidate;
    }

    // The file name says which report it is, not the label: `[7](.../008-acme.md)` is report 8.
    const reportPathNum = reportPath
      ? Number.parseInt(/^([0-9]+)-/.exec(basename(reportPath))?.[1] ?? '', 10)
      : NaN;
    const reportNums = extractTrackerReportNumbers(row.report, row.notes);
    const reportNum = Number.isInteger(reportPathNum) && reportPathNum > 0
      ? reportPathNum
      : (reportNums[0] ?? null);

    const alreadyEmbedded = reportPath ? hasEmbeddedJdArchive(readFileSync(reportPath, 'utf-8')) : false;
    // archive-posting.mjs saves a post without a known company as `unknown`.
    const alreadyCaptured = !alreadyEmbedded && reportNum != null && existsSync(jdsDir)
      ? findCaptureForReport(jdsDir, reportNum, { companySlug: captureSlug(row.company) || 'unknown' }) !== null
      : false;

    if (alreadyEmbedded || alreadyCaptured) {
      return { attempted: false, reason: alreadyEmbedded ? 'already-embedded' : 'already-captured' };
    }
    if (reportNum == null) return { attempted: false, reason: 'no-report-number' };
    if (!row.url) return { attempted: false, reason: 'no-url' };

    const archiveArgs = [
      join(CODE_ROOT, 'engine/archive-posting.mjs'),
      `--report=${reportNum}`,
      `--company=${row.company}`,
      row.url,
    ];
    // The copy belongs next to the tracker, also when CALLBACK_TRACKER points elsewhere.
    const archiveEnv = { ...process.env, CALLBACK_ROOT: workspaceRoot };
    if (detach) {
      // The web app gives a change 30 seconds, and a page can take longer. run-bounded.mjs keeps the time limit, because no
      // parent is left. 'ignore', because an open pipe would keep the caller waiting.
      if (!json) console.log(`📄 No JD archived for #${row.num} yet — archiving report ${reportNum} in the background, before the posting can close.`);
      const child = spawn(
        process.execPath,
        [join(CODE_ROOT, 'engine', 'lib', 'run-bounded.mjs'), String(JD_ARCHIVE_TIMEOUT_MS), ...archiveArgs],
        { detached: true, stdio: 'ignore', windowsHide: true, env: archiveEnv },
      );
      // It arrives as an event later, and without a handler it would crash the caller.
      child.on('error', (err) => console.warn(`⚠ JD archive could not start (status change itself succeeded): ${err.message}`));
      child.unref();
      // The runner ends only when the archive has, so a caller can watch this number.
      return { attempted: true, detached: true, ...(child.pid ? { pid: child.pid } : {}) };
    }
    if (!json) console.log(`📄 No JD archived for #${row.num} yet — archiving report ${reportNum} now, before the posting can close:`);
    execFileSync(process.execPath, archiveArgs, {
      // With --json, stdout must be one JSON document.
      stdio: json ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      timeout: JD_ARCHIVE_TIMEOUT_MS,
      env: archiveEnv,
    });
    return { attempted: true };
  } catch (err) {
    const archiveTimedOut = err?.code === 'ETIMEDOUT'
      || err?.errno === 'ETIMEDOUT'
      || err?.signal === 'SIGTERM';
    const archiveError = archiveTimedOut
      ? `JD archive timed out after ${JD_ARCHIVE_TIMEOUT_MS}ms`
      : err.message;
    console.warn(`⚠ JD archive trigger failed (status change itself succeeded): ${archiveError}`);
    return { attempted: true, error: archiveError };
  }
}
