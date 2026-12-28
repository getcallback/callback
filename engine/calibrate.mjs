// @ts-check
/**
 * Do applications with a higher score reach more interviews? Reads the tracker and data/outcomes/, and changes nothing.
 *
 * Usage: node engine/calibrate.mjs --json [--min-band-n 5]
 *
 *   - An application still in flight is in no rate: as a failure it would punish recent ones, as a success flatter all.
 *   - A band below the sample floor gets no percentage: "2 of 3" is not a rate.
 *   - The outcome journal wins, then data/status-log.tsv, then the status in the tracker. The log knows the stages a
 *     row passed, so a declined offer that is now Discarded still counts as an offer.
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { parseTrackerRow, resolveColumns, isSeparatorRow, isHeaderRow, parseScore } from './tracker-parse.mjs';
import { resolveTrackerPath, resolveWorkspaceRoot, loadCanonicalStates, readStatus } from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { canonicalOutcome } from './lib/outcome-types.mjs';
import { outcomeDirsFor } from './lib/outcome-dir.mjs';
import { statusLogPath } from './lib/status-hooks.mjs';
import { parseStatusLog, replayObservations } from './funnel-velocity.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATES_FILE = join(CODE_ROOT, 'templates/states.yml');

// A process that ended after interviews still reached one, and a declined offer still was an offer.
// Only canonical names stand here: a journal holds whatever was typed, so every read goes through canonicalOutcome().
export const JOURNAL_OUTCOMES = {
  hired: { reachedInterview: true, reachedOffer: true, terminal: true },
  offer_received: { reachedInterview: true, reachedOffer: true, terminal: true },
  offer_declined: { reachedInterview: true, reachedOffer: true, terminal: true },
  interview_progress: { reachedInterview: true, reachedOffer: false, terminal: false },
  interview_only: { reachedInterview: true, reachedOffer: false, terminal: true },
  rejected: { reachedInterview: false, reachedOffer: false, terminal: true },
  no_response: { reachedInterview: false, reachedOffer: false, terminal: true },
};

// The statuses that settle an application with no journal. Every other one is in flight or came before the application.
const TRACKER_TERMINAL = {
  hired: { reachedInterview: true, reachedOffer: true },
  offer: { reachedInterview: true, reachedOffer: true },
  interview: { reachedInterview: true, reachedOffer: false },
  rejected: { reachedInterview: false, reachedOffer: false },
};

const BANDS = [
  { key: '<3.5', min: -Infinity, max: 3.5 },
  { key: '3.5-3.9', min: 3.5, max: 4.0 },
  { key: '4.0-4.4', min: 4.0, max: 4.5 },
  { key: '>=4.5', min: 4.5, max: Infinity },
];

/**
 * The last `## Entry:` is the truth: an interview and a later rejection is a rejection.
 *
 * @param {string} text
 * @returns {{ latestType: string|null, feedback: string[] }}
 */
export function parseOutcomeJournal(text) {
  // `.` stops at the CR of a file saved on Windows.
  const entries = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/^## Entry: /m).slice(1);
  let latestType = null;
  const feedback = [];
  for (const entry of entries) {
    const typeMatch = entry.match(/^- \*\*Outcome Type\*\*: *(\S+)/m);
    // Also when it is null: an outcome that cannot be read must not leave the entry before it as the latest.
    // The status in the tracker decides then.
    if (typeMatch) latestType = canonicalOutcome(typeMatch[1]);
    // outcome.mjs writes "None recorded" when there is no feedback.
    const fbMatch = entry.match(/- \*\*Verbatim Feedback\*\*:[ \t]*\n((?:> .*\n?)+)/);
    if (fbMatch) {
      const fb = fbMatch[1].split('\n').map((l) => l.replace(/^> ?/, '').trim()).filter(Boolean).join(' ');
      if (fb && fb !== 'None recorded') feedback.push(fb);
    }
  }
  return { latestType, feedback };
}

/**
 * @param {Array<{num:number, company:string, score:number|null, status:string}>} rows
 * @param {Map<number, {latestType:string|null, feedback:string[]}>} journals
 * @param {{minBandN?: number, reached?: Map<number, {reachedInterview:boolean, reachedOffer:boolean}>, closedNoResponse?: Map<number, string>}} [opts]
 */
export function computeCalibration(rows, journals, opts = {}) {
  const minBandN = opts.minBandN ?? 5;
  const reached = opts.reached ?? new Map();
  const closedNoResponse = opts.closedNoResponse ?? new Map();

  const resolved = [];
  const inFlight = [];
  const unscored = [];
  const allFeedback = [];

  for (const row of rows) {
    const journal = journals.get(row.num);
    if (journal?.feedback?.length) {
      for (const fb of journal.feedback) allFeedback.push({ num: row.num, company: row.company, feedback: fb });
    }
    let verdict = null;
    const led = reached.get(row.num);
    if (journal?.latestType) {
      verdict = { source: 'journal', type: journal.latestType, ...JOURNAL_OUTCOMES[journal.latestType] };
    } else if (led && (led.reachedInterview || led.reachedOffer)) {
      // The status now can hide the stage: a declined offer reads Discarded, a rejection after interviews reads Rejected.
      verdict = { source: 'ledger', type: led.reachedOffer ? 'offer' : 'interview', reachedInterview: true, reachedOffer: !!led.reachedOffer };
    } else {
      const s = String(row.status || '').toLowerCase();
      if (closedNoResponse.get(row.num) === s) verdict = { source: 'ledger', type: 'no_response', ...JOURNAL_OUTCOMES.no_response };
      else if (TRACKER_TERMINAL[s]) verdict = { source: 'tracker', type: s, ...TRACKER_TERMINAL[s] };
      else if (['applied', 'responded', 'assessment'].includes(s)) { inFlight.push(row.num); continue; }
      else continue; // evaluated / discarded / skip with no stage history — outside calibration's population
    }
    if (!Number.isFinite(row.score) || row.score <= 0) { unscored.push(row.num); continue; }
    resolved.push({ num: row.num, score: row.score, ...verdict });
  }

  const bands = BANDS.map((b) => {
    const members = resolved.filter((r) => r.score >= b.min && r.score < b.max);
    const interviews = members.filter((r) => r.reachedInterview).length;
    const offers = members.filter((r) => r.reachedOffer).length;
    const enough = members.length >= minBandN;
    return {
      band: b.key,
      n: members.length,
      interviews,
      offers,
      // Below the floor the counts are shown and the rates are not.
      interviewRate: enough ? Math.round((interviews / members.length) * 100) : null,
      offerRate: enough ? Math.round((offers / members.length) * 100) : null,
    };
  });

  // The highest and the lowest band above the floor are compared. One band alone is no comparison.
  const rated = bands.filter((b) => b.interviewRate !== null);
  let verdict;
  if (rated.length < 2) {
    verdict = {
      kind: 'insufficient',
      text: `Not enough resolved outcomes to compare score bands yet (${resolved.length} resolved, floor ${minBandN} per band). Keep recording with /outcome and rerun.`,
    };
  } else {
    const low = rated[0];
    const high = rated[rated.length - 1];
    const gap = high.interviewRate - low.interviewRate;
    if (gap >= 10) {
      verdict = { kind: 'separating', text: `The scoring is separating for you: your ${high.band} applications reached interviews at ${high.interviewRate}% vs ${low.interviewRate}% for ${low.band}. Trusting the score is paying off.` };
    } else if (gap <= -10) {
      verdict = { kind: 'inverted', text: `Inverted signal: your ${low.band} applications are converting BETTER (${low.interviewRate}%) than your ${high.band} ones (${high.interviewRate}%). Worth reading what the high-scored rejections had in common before trusting the next 4.5.` };
    } else {
      verdict = { kind: 'flat', text: `No meaningful separation yet: ${high.band} converts at ${high.interviewRate}% vs ${low.interviewRate}% for ${low.band}. With more resolved outcomes this usually sharpens one way or the other.` };
    }
  }

  return {
    resolved: resolved.length,
    inFlight: inFlight.length,
    unscored: unscored.length,
    bands,
    verdict,
    feedback: allFeedback.slice(-10),
  };
}

export function loadTrackerRows(appsFile) {
  const lines = readFileSync(appsFile, 'utf-8').split(/\r?\n/);
  // Give it all the lines: with only the header line it falls back to the old column order,
  // and in a tracker with a Via column every field after Company is then read one column off.
  const colmap = resolveColumns(lines);
  const states = loadCanonicalStates(STATES_FILE);
  const rows = [];
  for (const line of lines) {
    if (!line.trim().startsWith('|') || isHeaderRow(line) || isSeparatorRow(line)) continue;
    const row = parseTrackerRow(line, colmap);
    if (!row || !Number.isFinite(row.num)) continue;
    // 0 means that the cell holds no number. As a score it would put the row in the lowest band.
    const score = parseScore(row.score);
    rows.push({ num: row.num, company: row.company || '', score: score > 0 ? score : null, status: readStatus(row.status, states) });
  }
  return rows;
}

function loadJournals(workspaceRoot) {
  const journals = new Map();
  const dir = join(workspaceRoot, 'data', 'outcomes');
  if (!existsSync(dir)) return journals;

  // One number can have more than one folder: a changed role in the tracker could start a second one.
  // outcomeDirsFor() puts the journal written last first.
  const nums = new Set();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const numMatch = entry.name.match(/^(\d+)_/);
    if (numMatch) nums.add(parseInt(numMatch[1], 10));
  }
  for (const num of nums) {
    const dirs = outcomeDirsFor(dir, num);
    const logPath = dirs.length ? join(dir, dirs[0], 'outcome.md') : null;
    if (!logPath || !existsSync(logPath)) continue;
    const journal = parseOutcomeJournal(readFileSync(logPath, 'utf-8'));
    // Only reported: a repair would move the person's files, and this script changes nothing.
    if (dirs.length > 1) journal.splitAcross = dirs;
    journals.set(num, journal);
  }
  return journals;
}

/**
 * The stages each row passed, from status-log.tsv. Entering or leaving a stage both prove it, and an offer proves an interview.
 * @returns {Map<number, {reachedInterview:boolean, reachedOffer:boolean}>}
 */
function loadLedgerReached(appsFile, states = loadCanonicalStates(STATES_FILE)) {
  const reached = new Map();
  // Beside the tracker, where every writer puts it. The tracker can be outside data/.
  const logPath = statusLogPath(appsFile);
  if (!existsSync(logPath)) return reached;
  // A change that was undone proves nothing.
  const timelines = replayObservations(parseStatusLog(readFileSync(logPath, 'utf-8'), states).observations);
  const OFFER_PLUS = new Set(['Offer', 'Hired']);
  for (const [num, timeline] of timelines) {
    const reachedOffer = timeline.some(({ from, to }) => OFFER_PLUS.has(from) || OFFER_PLUS.has(to));
    const reachedInterview = reachedOffer || timeline.some(({ from, to }) => from === 'Interview' || to === 'Interview');
    reached.set(num, { reachedInterview, reachedOffer });
  }
  return reached;
}

/**
 * The rows whose last change is `close-stale`: a script of older versions closed them after a long silence.
 * A number that stands in the tracker twice is left out.
 *
 * @param {string} appsFile
 * @param {Array<{num:number}>} rows
 * @param {object[]} states - loadCanonicalStates() output
 * @returns {Map<number, string>}
 */
export function loadClosedNoResponse(appsFile, rows, states) {
  const closed = new Map();
  const logPath = statusLogPath(appsFile);
  if (!existsSync(logPath)) return closed;
  const timelines = replayObservations(parseStatusLog(readFileSync(logPath, 'utf-8'), states).observations);
  const rowCount = new Map();
  for (const row of rows) rowCount.set(row.num, (rowCount.get(row.num) ?? 0) + 1);
  for (const [num, timeline] of timelines) {
    const last = timeline[timeline.length - 1];
    if (last?.source === 'close-stale' && rowCount.get(num) === 1) closed.set(num, last.to.toLowerCase());
  }
  return closed;
}

/** The calibration of `root`, from its files as they are now. There has to be a tracker. */
export function calibrate(root, options = {}) {
  const appsFile = resolveTrackerPath(root);
  const rows = loadTrackerRows(appsFile);
  const states = loadCanonicalStates(STATES_FILE);
  return computeCalibration(rows, loadJournals(resolveWorkspaceRoot(appsFile)), { ...options, reached: loadLedgerReached(appsFile, states), closedNoResponse: loadClosedNoResponse(appsFile, rows, states) });
}

import { isMainModule } from './lib/is-main-module.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';

const KNOWN_FLAGS = ['--json', '--min-band-n', '--help', '-h'];
const USAGE = `Usage:
  node engine/calibrate.mjs [--json] [--min-band-n <n>]

  --json           full JSON to stdout (the only format)
  --min-band-n <n> per-band sample floor (default 5)
  --help, -h   print this and exit`;

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  // Before validateFlags, so `--min-band-n "" --help` ends with 1 like `--min-band-n= --help`.
  const minBandRaw = hasFlag(argv, '--min-band-n') ? (flagValue(argv, '--min-band-n') ?? '') : undefined;
  const minBandText = minBandRaw === undefined ? '' : minBandRaw.trim();
  if (minBandRaw !== undefined && minBandText === '') {
    console.error('Error: --min-band-n requires a value');
    process.exit(1);
  }
  validateFlags(argv, KNOWN_FLAGS, USAGE, { valueFlags: ['--min-band-n'], requireOperand: true });

  // parseInt would read `2.5` as 2 and `3abc` as 3.
  const minBandN = minBandRaw === undefined ? 5 : (/^[1-9]\d*$/.test(minBandText) ? Number(minBandText) : NaN);
  if (!Number.isSafeInteger(minBandN) || minBandN < 1) {
    console.error('--min-band-n must be a positive integer');
    process.exit(2);
  }
  const root = getCallbackRoot();
  const appsFile = resolveTrackerPath(root);
  if (!existsSync(appsFile)) {
    console.error(`No tracker found at ${appsFile} — nothing to calibrate yet.`);
    process.exit(1);
  }
  console.log(JSON.stringify(calibrate(root, { minBandN }), null, 2));
}
