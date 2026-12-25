// @ts-check
/**
 * calibrate.mjs — Does your evaluation scoring predict your real outcomes? (part)
 *
 * Reads the tracker and the outcome journals under data/outcomes/ (written by
 * outcome.mjs) and answers the question the learning loop exists for: do your
 * higher-scored applications actually convert better FOR YOU?
 *
 * Strictly advisory. This script never edits scoring rules, thresholds or any
 * user file: it reads, aggregates, and reports.
 * The scoring system stays global; what is personal is the evidence about
 * how it performs on your search.
 *
 * Usage:
 *   node engine/calibrate.mjs                  (human-readable report)
 *   node engine/calibrate.mjs --json           (full JSON to stdout)
 *   node engine/calibrate.mjs --min-band-n 5   (per-band sample floor, default 5)
 *
 * Honesty rules, in order of importance:
 *   - An application still in flight (Applied/Responded/Assessment with no
 *     recorded outcome) is NOT a data point. Counting it as a failure would punish
 *     recent applications; counting it as a success would flatter everything.
 *     It is excluded from every rate and reported separately as in-flight.
 *   - No percentage is printed on a band below the sample floor. "2 of 3
 *     got interviews" is an anecdote wearing a rate's clothes.
 *   - Evidence precedence: the outcome journal (data/outcomes/) wins, then the
 *     transition ledger (data/status-log.tsv), then the tracker status. The
 *     journal records what actually happened (outcome.mjs); the ledger records
 *     the stages a row passed through (set-status.mjs), so a declined offer now
 *     sitting in Discarded still counts as an offer; the current status is only
 *     a workflow snapshot and loses that history.
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { parseTrackerRow, resolveColumns, isSeparatorRow, isHeaderRow, parseScore } from './tracker-parse.mjs';
import { resolveTrackerPath, resolveWorkspaceRoot, loadCanonicalStates } from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { canonicalOutcome } from './lib/outcome-types.mjs';
import { outcomeDirsFor } from './lib/outcome-dir.mjs';
import { statusLogPath } from './lib/status-hooks.mjs';
import { parseStatusLog, replayObservations } from './funnel-velocity.mjs';
import { LEDGER_SOURCE as CLOSE_STALE_SOURCE } from './close-stale.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATES_FILE = join(CODE_ROOT, 'templates/states.yml');

// The USER's data root, not this file's directory. It was __dirname under the
// name CALLBACK, so resolveTrackerPath() looked inside the checkout and a user
// with CALLBACK_ROOT (or a .callback-data marker) got "No tracker found ...
// nothing to calibrate yet" — which reads as "you have no outcome data",
// exactly the thing this advisory is meant to answer.
const DATA_ROOT = getCallbackRoot();

// --- Outcome semantics ---------------------------------------------------
//
// Two tiers, both cumulative: reaching an interview is success tier 1
// whatever happened afterwards (an offer you declined still proves the
// scoring picked a matchable role), and an offer is tier 2. `rejected` and
// `no_response` are terminal negatives. `interview_only` means the process
// ended after interviews with no offer — it still reached tier 1.
// Keyed by CANONICAL type only. outcome.mjs accepts fourteen spellings and
// writes whichever one was typed straight into the journal, so every read goes
// through canonicalOutcome() first — a private list of the seven canonical
// names silently ignored the other seven (see engine/lib/outcome-types.mjs).
export const JOURNAL_OUTCOMES = {
  hired: { reachedInterview: true, reachedOffer: true, terminal: true },
  offer_received: { reachedInterview: true, reachedOffer: true, terminal: true },
  offer_declined: { reachedInterview: true, reachedOffer: true, terminal: true },
  interview_progress: { reachedInterview: true, reachedOffer: false, terminal: false },
  interview_only: { reachedInterview: true, reachedOffer: false, terminal: true },
  rejected: { reachedInterview: false, reachedOffer: false, terminal: true },
  no_response: { reachedInterview: false, reachedOffer: false, terminal: true },
};

// Tracker statuses that resolve an application even without a journal.
// `interview`/`offer`/`hired` prove tier reach; `rejected` is terminal
// negative. Everything else (applied, responded, assessment, evaluated…) is
// in-flight or pre-application and carries no outcome evidence.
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
 * Parse one outcome.md journal into its latest entry + all verbatim feedback.
 *
 * The journal is append-only (outcome.mjs), so the LAST `## Entry:` block is
 * the current truth — an application that went interview_progress and later
 * rejected must read as rejected, not as its happiest historical moment.
 *
 * @param {string} text
 * @returns {{ latestType: string|null, feedback: string[] }}
 */
export function parseOutcomeJournal(text) {
  // A journal saved with CRLF endings (a Windows editor) keeps its blockquote
  // lines intact only after the endings are normalized: `.` stops at the CR.
  const entries = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/^## Entry: /m).slice(1);
  let latestType = null;
  const feedback = [];
  for (const entry of entries) {
    const typeMatch = entry.match(/^- \*\*Outcome Type\*\*: *(\S+)/m);
    // Assigned UNCONDITIONALLY when the field is present, including when it
    // resolves to null. The last entry is the truth, so a final entry this
    // vocabulary cannot read must not leave the previous one standing —
    // `interview_progress` then `withdrawn_by_employer` is not an application
    // still progressing through interviews. Clearing it falls through to the
    // tracker status, which is the honest answer for an outcome we cannot read;
    // keeping the earlier one is the happiest-historical-moment behaviour this
    // function's contract forbids.
    if (typeMatch) latestType = canonicalOutcome(typeMatch[1]);
    // Feedback is a blockquote under "Verbatim Feedback"; "None recorded" is
    // the explicit empty marker outcome.mjs writes, not user content.
    const fbMatch = entry.match(/- \*\*Verbatim Feedback\*\*:[ \t]*\n((?:> .*\n?)+)/);
    if (fbMatch) {
      const fb = fbMatch[1].split('\n').map((l) => l.replace(/^> ?/, '').trim()).filter(Boolean).join(' ');
      if (fb && fb !== 'None recorded') feedback.push(fb);
    }
  }
  return { latestType, feedback };
}

/**
 * The core aggregation, pure so the tests can exercise every branch
 * without touching a filesystem.
 *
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
      // Ledger evidence: the row passed through interview/offer per its
      // transition history, so it resolves at that tier even though its current
      // status is now terminal (a declined offer reads as Discarded, an
      // interview that ended in rejection reads as Rejected). Offer implies
      // interview, so reachedInterview is always true on this branch.
      verdict = { source: 'ledger', type: led.reachedOffer ? 'offer' : 'interview', reachedInterview: true, reachedOffer: !!led.reachedOffer };
    } else {
      const s = String(row.status || '').replace(/\*\*/g, '').trim().toLowerCase().replace(/\s+\d{4}-\d{2}-\d{2}.*$/, '');
      if (closedNoResponse.get(row.num) === s) verdict = { source: 'ledger', type: 'no_response', ...JOURNAL_OUTCOMES.no_response };
      else if (TRACKER_TERMINAL[s]) verdict = { source: 'tracker', type: s, ...TRACKER_TERMINAL[s] };
      // Assessment sits between Applied and Interview, so a row there is
      // in flight like the two before it, not outside the population.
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
      // Below the floor the counts are still shown, the RATES are withheld:
      // the reader can see the raw anecdote without being handed a fake rate.
      interviewRate: enough ? Math.round((interviews / members.length) * 100) : null,
      offerRate: enough ? Math.round((offers / members.length) * 100) : null,
    };
  });

  // Verdict: compare the highest and lowest bands that clear the floor.
  // One qualifying band (or none) is not a comparison — say so instead.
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

// --- Filesystem assembly --------------------------------------------------

export function loadTrackerRows(appsFile) {
  const lines = readFileSync(appsFile, 'utf-8').split(/\r?\n/);
  // resolveColumns() takes the LINE ARRAY and locates the header itself.
  // Passing it a single header string made detectColumns() iterate that
  // string character by character, find no header, and fall back to
  // LEGACY_COLMAP — the 9-column order with no Via column. On a tracker that
  // HAS Via, where the column sits between Company and Role, every
  // field from `role` onward then reads one column to the left: `status`
  // reads the score cell ("4.5/5"), no status matches, and every row silently
  // drops out of the population. The report renders 0 resolved / 0 in-flight
  // and a false "insufficient data" verdict on a tracker full of outcomes.
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    if (!line.trim().startsWith('|') || isHeaderRow(line) || isSeparatorRow(line)) continue;
    const row = parseTrackerRow(line, colmap);
    if (!row || !Number.isFinite(row.num)) continue;
    // The shared reader: `4,4/5`, `４.４/5` and `**4.4/5**` are all 4.4.
    // Its 0 means the cell holds no number; that becomes null, not 0 — a zero
    // would silently land the row in the lowest band.
    const score = parseScore(row.score);
    rows.push({ num: row.num, company: row.company || '', score: score > 0 ? score : null, status: row.status || '' });
  }
  return rows;
}

function loadJournals(workspaceRoot) {
  const journals = new Map();
  const dir = join(workspaceRoot, 'data', 'outcomes');
  if (!existsSync(dir)) return journals;

  // Collect the tracker numbers present, then resolve each ONE directory.
  // Directory shape is {num}_{company_slug}_{role_slug} (outcome.mjs), and a
  // row can have more than one: before the slug was pinned, editing the
  // tracker's Role cell between two recordings started a second directory and
  // split the append-only journal in half. Iterating entries and calling
  // journals.set() per directory meant whichever sorted last won — so which
  // half of the history calibration saw came down to alphabetical order.
  // outcomeDirsFor() puts the most recently written journal first.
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
    // A split is reported rather than silently resolved: repairing it means
    // moving a user's recorded artifacts, which a read-only report must not do.
    if (dirs.length > 1) journal.splitAcross = dirs;
    journals.set(num, journal);
  }
  return journals;
}

/**
 * Per-row stage-reached evidence from the transition ledger, the status-log.tsv
 * beside the tracker that set-status writes through statusLogPath()
 * ({num}\t{date}\t{from}\t{to}\t{source}\t{note}). A row reached interview if any
 * surviving transition entered OR left Interview/Offer/Hired; reached offer if
 * it entered OR left Offer/Hired. Offer implies interview. With no ledger,
 * calibration falls back to journals and current tracker status.
 * @returns {Map<number, {reachedInterview:boolean, reachedOffer:boolean}>}
 */
export function loadLedgerReached(appsFile, states = loadCanonicalStates(STATES_FILE)) {
  const reached = new Map();
  // Beside the tracker, where every writer puts it and loadClosedNoResponse()
  // below reads it. <workspace>/data/ is that place only for the default
  // tracker, so a CALLBACK_TRACKER elsewhere or a root-level applications.md
  // lost every interview the ledger recorded.
  const logPath = statusLogPath(appsFile);
  if (!existsSync(logPath)) return reached;
  // Replay undo retractions before using a transition as outcome evidence.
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
 * Maps each tracker number to the status set by close-stale, when close-stale
 * made the latest transition for that number. Duplicate tracker numbers are
 * skipped, missing file will return an empty Map.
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
    if (last?.source === CLOSE_STALE_SOURCE && rowCount.get(num) === 1) closed.set(num, last.to.toLowerCase());
  }
  return closed;
}

function renderHuman(result) {
  const out = [];
  out.push('📐 Calibration — your scores vs your real outcomes');
  out.push('');
  out.push(`Resolved outcomes: ${result.resolved} · in flight (not counted): ${result.inFlight} · unscored: ${result.unscored}`);
  out.push('');
  out.push('| Score band | n | Interviews | Offers | Interview rate | Offer rate |');
  out.push('|---|---|---|---|---|---|');
  for (const b of result.bands) {
    const ir = b.interviewRate === null ? '(n too small)' : `${b.interviewRate}%`;
    const or_ = b.offerRate === null ? '' : `${b.offerRate}%`;
    out.push(`| ${b.band} | ${b.n} | ${b.interviews} | ${b.offers} | ${ir} | ${or_} |`);
  }
  out.push('');
  out.push(`Verdict: ${result.verdict.text}`);
  if (result.feedback.length) {
    out.push('');
    out.push('Signals from recorded feedback (latest 10):');
    for (const f of result.feedback) out.push(`- #${f.num} ${f.company}: "${f.feedback}"`);
  }
  out.push('');
  out.push('This report is advisory. It never changes scoring rules — that conversation belongs to you.');
  return out.join('\n');
}

// --- CLI ------------------------------------------------------------------

// Entry guard (repo convention): without
// it, importing this module to unit-test its exports would run the whole CLI
// against the real tracker inside the test process.
import { isMainModule } from './lib/is-main-module.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';

// Derived from the flags this file actually accepts, so `--help` cannot
// describe an option that does not exist.
const KNOWN_FLAGS = ['--json', '--min-band-n', '--help', '-h'];
const USAGE = `Usage:
  node engine/calibrate.mjs [--json] [--min-band-n <n>]

  --json           full JSON to stdout
  --min-band-n <n> per-band sample floor (default 5)
  --help, -h   print this and exit`;

if (isMainModule(import.meta.url)) {
  const argv = process.argv.slice(2);
  // An empty or blank operand is a MISSING value whichever way it was spelled:
  // check before validateFlags so `--min-band-n "" --help` exits 1 just like `--min-band-n= --help`.
  const minBandRaw = hasFlag(argv, '--min-band-n') ? (flagValue(argv, '--min-band-n') ?? '') : undefined;
  const minBandText = minBandRaw === undefined ? '' : minBandRaw.trim();
  if (minBandRaw !== undefined && minBandText === '') {
    console.error('Error: --min-band-n requires a value');
    process.exit(1);
  }
  // BEFORE any work: validateFlags handles missing operand (`--min-band-n`)
  // and `--help`/`-h`.
  validateFlags(argv, KNOWN_FLAGS, USAGE, { valueFlags: ['--min-band-n'], requireOperand: true });

  // indexOf() cannot see `--min-band-n=3`, which ran on the default floor of 5,
  // and parseInt read `2.5` as 2 and `3abc` as 3, each at exit 0. The value has
  // to be a whole number of at least 1, in either flag spelling.
  const minBandN = minBandRaw === undefined ? 5 : (/^[1-9]\d*$/.test(minBandText) ? Number(minBandText) : NaN);
  if (!Number.isSafeInteger(minBandN) || minBandN < 1) {
    console.error('--min-band-n must be a positive integer');
    process.exit(2);
  }
  const appsFile = resolveTrackerPath(DATA_ROOT);
  if (!existsSync(appsFile)) {
    console.error(`No tracker found at ${appsFile} — nothing to calibrate yet.`);
    process.exit(1);
  }
  const workspaceRoot = resolveWorkspaceRoot(appsFile);
  const rows = loadTrackerRows(appsFile);
  const journals = loadJournals(workspaceRoot);
  const states = loadCanonicalStates(STATES_FILE);
  const reached = loadLedgerReached(appsFile, states);
  const closedNoResponse = loadClosedNoResponse(appsFile, rows, states);
  const result = computeCalibration(rows, journals, { minBandN, reached, closedNoResponse });
  if (argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else console.log(renderHuman(result));
}
