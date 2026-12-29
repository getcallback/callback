#!/usr/bin/env node

/**
 * Changes the status or the note of one row in the tracker, so that nobody edits the table by hand.
 *
 * Usage:
 *   node engine/set-status.mjs <tracker#|company> <state> [--note "..."] [--role "..."] [--force] [--json]
 *
 * --row N and --report N say which number is meant. Rows and reports are counted apart, so "97" can be two
 * applications, and a bare number is refused when the report of its row has another one. Use them before --force.
 *
 * It works under the tracker lock and replaces the file in one step. Only the Status and Notes cells of the row change.
 * Running the same command twice is safe.
 *
 * Exit codes: 0 done, also when nothing had to change · 1 usage error, unknown state, unreadable states.yml, or a
 * write that failed · 2 no such row or no readable tracker · 3 more than one row fits · 4 the lock is busy, try later.
 *
 * --undo puts back the status before the last logged change and logs a retraction (to-state "-"), so every reader of
 * the log drops that change. An undo that stopped halfway is finished by running it again.
 *
 * Each change of status adds a line to status-log.tsv next to the tracker:
 *   {tracker#}\t{date}\t{from}\t{to}\t{source}\t{note}
 * An unknown state is "-", never empty: funnel-velocity.mjs drops a line with an empty one. A source that is not in its
 * VALID_SOURCES does not count for the days between two stages.
 *
 * A move to Applied plans the first follow-up. A move to Interview saves the job post when no copy is there yet.
 * With --detach-jd-archive nobody waits for that copy: the web app stops this script after 30 seconds.
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { extractTrackerReportNumbers, resolveColumns, parseTrackerRow, normalizeTextKey, trackerRowCells, trackerRowSeparator, trackerRowIdentity } from './tracker-parse.mjs';
import { roleFuzzyMatch } from './role-matcher.mjs';
import { localToday } from './lib/local-today.mjs';
import {
  resolveTrackerPath, writeFileAtomic, loadCanonicalStates, readStatus, unclearRow, resolveCanonicalState, stripStatusDecoration, statusTextAfterDate, statusDateInCell,
  prependNote, hasNoteEntry, withoutNoteEntry, normalizeCompany, cell, CLI_EXIT, makeCliFailWith, makeCliFailUsage, acquireTrackerLockForCli,
  companiesMatchIgnoringCorporateForm,
} from './tracker-utils.mjs';
import { getCallbackRoot, resolveTrackerPathForWrite } from './path-resolver.mjs';
import {
  appendStatusTransition, statusLogPath, isFollowupMissing, seedFollowupOnApplied, restoreFollowupPins, retractFollowupOnUndo, archiveJdOnInterview,
} from './lib/status-hooks.mjs';
import { parseStatusLog, replayObservations } from './funnel-velocity.mjs';

// The states ship with the code; the tracker is in the person's own data folder, which can be elsewhere.
const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_ROOT = getCallbackRoot();
const STATES_FILE = join(CODE_ROOT, 'templates/states.yml');

// acquireTrackerLockForCli() itself exits with LOCK_TIMEOUT.
const { OK: EXIT_OK, USAGE: EXIT_USAGE, NOT_FOUND: EXIT_NOT_FOUND, AMBIGUOUS: EXIT_AMBIGUOUS } = CLI_EXIT;

const USAGE = `Usage: node engine/set-status.mjs <tracker#|company> <state> [--note "..."] [--role "..."] [--on YYYY-MM-DD] [--force] [--json]
       node engine/set-status.mjs --row N <state> [...]        (explicit tracker row ID)
       node engine/set-status.mjs --report N <state> [...]     (explicit report ID)
       node engine/set-status.mjs <tracker#|company> --undo [--json]

  <tracker#|company> Row selector: tracker # (exact) or company name (normalized match)
                     A list such as 14,78 is not a company. Run one command per row.
  <state>            Canonical state from templates/states.yml (aliases accepted)
  --row N            Select by tracker # explicitly (unambiguous; skips the mismatch guard)
  --report N         Select the row whose Report cell links report #N
  --note "..."       Append to the Notes cell ("; "-separated, idempotent)
  --note=VALUE       Pass a literal note, including text beginning with --
  --drop-note "..."  Take that entry out of the Notes cell again. Also with --undo,
                     for a note that came with the change
  --role "..."       Disambiguate when several rows share the company (fuzzy match)
  --on YYYY-MM-DD    Real event date for the status-log entry (defaults to today —
                     pass it when the transition happened earlier than it is recorded)
  --source NAME      Attribution for the transition ledger: set-status (default)
                     or web (a caller delegating to this script)
  --expect-row HASH  Require the selected row, every cell but Status, to match this
                     hash (trackerRowIdentity in tracker-parse.mjs); checked under
                     the writer lock
  --expect-status STATE  Require the row's current status to be STATE, unless it
                     is already <state>; checked under the writer lock
  --undo             Take back the row's last logged status change: restore the
                     prior status and retract the change from status-log.tsv.
                     Undoing a move into Applied also removes the follow-up
                     pin it seeded. Replaces <state>
  --force            Allow a numeric selector despite a report-link mismatch, or despite a
                     report-less row whose number another row claims as its report link
  --detach-jd-archive  On a transition into Interview, start the JD archive in the
                     background instead of waiting for it (used by the web UI
                     and the dashboard, whose status calls time out at 30s)
  --json             Machine-readable output on stdout (errors included)

  Tracker row IDs and report IDs are separate counters that diverge permanently
  once any row exists without a report. Prefer --row/--report (or the company
  name) over a bare number, and prefer any of them over --force.

Examples:
  node engine/set-status.mjs --report 12 Applied
  node engine/set-status.mjs --report 12 Interview --note "recruiter screen booked"
  node engine/set-status.mjs "Acme Corp" Rejected --on 2026-08-01
  node engine/set-status.mjs "Acme Corp" Applied --role "Platform Engineer"
  node engine/set-status.mjs --row 7 --undo`;

/**
 * The states for `--help`. An unreadable states.yml gives a pointer to the file and no error: only a change needs it.
 *
 * @returns {string}
 */
function renderStatesSection() {
  let states;
  try {
    states = loadCanonicalStates(STATES_FILE);
  } catch {
    return `\nCanonical states: see ${STATES_FILE}`;
  }
  if (!states.length) return `\nCanonical states: see ${STATES_FILE}`;
  const width = Math.max(...states.map(st => st.label.length));
  const lines = states.map((st) => {
    const terminal = st.terminal ? '  (terminal)' : '';
    const desc = st.description ? `  ${st.description}` : '';
    return `  ${st.label.padEnd(width)}${desc}${terminal}`;
  });
  return [
    '',
    'Canonical states (aliases also accepted — see templates/states.yml):',
    ...lines,
    '',
    '  A terminal state ends the application. Discarded is YOUR decision or a',
    '  closed req; Rejected is theirs; SKIP means never applied for.',
  ].join('\n');
}

const rawArgs = process.argv.slice(2);
const positional = [];
const flags = { note: null, dropNote: null, role: null, on: null, row: null, report: null, source: null, force: false, undo: false, detachJdArchive: false, json: false, expectRow: null, expectStatus: null };
const VALUE_FLAGS = { '--note': 'note', '--drop-note': 'dropNote', '--role': 'role', '--on': 'on', '--row': 'row', '--report': 'report', '--source': 'source', '--expect-row': 'expectRow', '--expect-status': 'expectStatus' };

/**
 * Whether the person asks for help. "--help" as the value of a flag does not count. It runs before the arguments
 * are checked, so help also answers a line with a mistake in it.
 *
 * @param {string[]} args
 * @returns {boolean}
 */
function wantsHelp(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (Object.hasOwn(VALUE_FLAGS, a)) { i++; continue; } // skip this flag's value
    if (a === '--help' || a === '-h') return true;
  }
  return false;
}

if (wantsHelp(rawArgs)) {
  console.log(`${USAGE}\n${renderStatesSection()}`);
  process.exit(EXIT_OK);
}

// Who writes. A name that funnel-velocity.mjs does not know would be saved here and ignored there, so refuse it.
const WRITER_SOURCES = new Set(['set-status', 'web', 'reply-watch']);

// Before the loop, which calls it on the first bad argument.
const failUsage = makeCliFailUsage({
  argv: rawArgs,
  usage: USAGE,
  defaultMessage: 'Expected 2 arguments: <tracker#|company> <state>',
});

for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a.startsWith('--note=')) {
    flags.note = a.slice('--note='.length);
  } else if (a in VALUE_FLAGS) {
    // Never take the next flag as a value: "--note --undo" would write a note and undo nothing.
    const value = rawArgs[i + 1];
    if (value === undefined || value.startsWith('--')) {
      failUsage(`Missing value for ${a}`);
    }
    if ((a === '--row' || a === '--report') && !/^\d+$/.test(value)) {
      failUsage(`${a} expects a positive integer, got "${value}"`);
    }
    if (a === '--source' && !WRITER_SOURCES.has(value)) {
      failUsage(`--source expects one of ${[...WRITER_SOURCES].join(', ')}, got "${value}"`);
    }
    if (a === '--expect-row' && (value.length !== 64 || !/^[a-f0-9]{64}$/.test(value))) {
      failUsage(`${a} expects a lowercase SHA-256 hash (64 hex characters)`);
    }
    flags[VALUE_FLAGS[a]] = value;
    i++;
  }
  else if (a === '--force') { flags.force = true; }
  else if (a === '--undo') { flags.undo = true; }
  else if (a === '--detach-jd-archive') { flags.detachJdArchive = true; }
  else if (a === '--json') { flags.json = true; }
  else if (a === '-h' || a.startsWith('--')) { failUsage(`Unknown flag: ${a}`); }
  else { positional.push(a); }
}

// Two selectors would give two answers to "which row?".
if (flags.row !== null && flags.report !== null) {
  failUsage('--row and --report are mutually exclusive selectors');
}
const explicitSelector = flags.row !== null || flags.report !== null;

if (flags.undo) {
  const conflicting = [
    [flags.note !== null, '--note'], [flags.on !== null, '--on'],
  ].filter(([set]) => set).map(([, name]) => name);
  if (conflicting.length) failUsage(`--undo cannot be combined with ${conflicting.join(', ')}`);
  if (positional.length !== (explicitSelector ? 0 : 1)) {
    failUsage('--undo takes the row selector only, not a state');
  }
} else if (explicitSelector) {
  if (positional.length !== 1) {
    failUsage(positional.length === 0
      ? `Expected the state after ${flags.row !== null ? '--row' : '--report'}`
      : `With ${flags.row !== null ? '--row' : '--report'} the only positional argument is the state, got ${positional.length}`);
  }
} else if (positional.length !== 2) {
  failUsage(positional.length === 0 ? null : `Expected 2 arguments (selector, state), got ${positional.length}`);
}

if (flags.on !== null) {
  const m = /^\d{4}-\d{2}-\d{2}$/.test(flags.on);
  const d = m ? new Date(`${flags.on}T00:00:00Z`) : null;
  const roundTrips = d && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === flags.on;
  if (!roundTrips) failUsage(`--on expects a real date as YYYY-MM-DD, got "${flags.on}"`);
  // Today where the person is: at a positive UTC offset the UTC day is still yesterday in the morning.
  if (flags.on > localToday()) failUsage(`--on date is in the future: "${flags.on}"`);
}

const selector = explicitSelector ? null : positional[0];
const stateInput = explicitSelector ? positional[0] : positional[1];

const isBareNumericSelector = selector !== null && /^\d+$/.test(selector);

const failWith = makeCliFailWith(flags.json);

let states;
try {
  states = loadCanonicalStates(STATES_FILE);
} catch (err) {
  failWith(EXIT_USAGE, 'states-error', `Cannot load canonical states from ${STATES_FILE}: ${err.message}`);
}
const requestedStatus = flags.undo ? null : resolveCanonicalState(stateInput, states);
if (!flags.undo && !requestedStatus) {
  const valid = states.map(s => s.label).join(' · ');
  failWith(EXIT_USAGE, 'invalid-state', `"${stateInput}" is not a canonical state. Valid states: ${valid}`);
}

// "14,78" is a list of rows, and this command changes one. "Acme, Inc." is a company.
function trackerIdList(value) {
  if (typeof value !== 'string' || !value.includes(',')) return null;
  const parts = value.split(',').map((part) => part.trim());
  if (parts.length < 2) return null;
  if (!parts.every((part) => part === '' || /^\d+$/.test(part))) return null;
  if (!parts.some((part) => /^\d+$/.test(part))) return null;
  return parts;
}

if (selector !== null) {
  const idList = trackerIdList(selector);
  if (idList) {
    const nums = idList.filter((part) => /^\d+$/.test(part));
    const shown = nums.slice(0, 8);
    const action = flags.undo ? '--undo' : requestedStatus;
    // With --row, because a bare number is refused when the report of the row has another one.
    const lines = shown.map((id) => `node engine/set-status.mjs --row ${id} ${action}`);
    const extra = nums.length - shown.length;
    const more = extra > 0 ? `\n... and ${extra} more` : '';
    const empty = idList.some((part) => part === '') ? ' The list has an empty slot.' : '';
    failUsage(`set-status updates one row.${empty} Run one command per tracker number:\n${lines.join('\n')}${more}`);
  }
}

const APPS_FILE = resolveTrackerPath(DATA_ROOT);
if (!existsSync(APPS_FILE)) {
  // resolveTrackerPath() falls back to a file in the root that will never exist, so name the one that gets written.
  const writePath = resolveTrackerPathForWrite(DATA_ROOT);
  failWith(EXIT_NOT_FOUND, 'no-tracker', `No tracker found at ${writePath}. The tracker is created when you evaluate your first offer.`);
}

/**
 * The one row out of `matches`, or exit: with two or more the first one would be a guess about which company changes.
 *
 * --role only narrows here. Whether a single match fits --role is checked further down.
 *
 * @param {object[]} matches - Rows matching the selector, before --role narrowing.
 * @param {object} messages
 * @param {string} messages.notFound
 * @param {(count: number, listing: string) => string} messages.ambiguous
 * @returns {object}
 */
function resolveCandidates(matches, { notFound, ambiguous }) {
  if (matches.length === 0) {
    failWith(EXIT_NOT_FOUND, 'not-found', notFound);
  }
  if (matches.length > 1 && flags.role) {
    const narrowed = matches.filter(r => roleFuzzyMatch(r.role, flags.role));
    if (narrowed.length === 1) return narrowed[0];
    // Go on with the full list, so that the message shows every candidate.
  }
  if (matches.length > 1) {
    const candidates = matches.map(r => ({ num: r.num, company: r.company, role: r.role }));
    const listing = candidates.map(c => `#${c.num}\t${c.company}\t${c.role}`).join('\n');
    failWith(EXIT_AMBIGUOUS, 'ambiguous', ambiguous(matches.length, listing), { candidates });
  }
  return matches[0];
}

/**
 * The row that the selector names, or exit.
 *
 * @param {object[]} rows - Parsed data rows (parseTrackerRow output + lineIdx).
 * @returns {object}
 */
function resolveRow(rows) {
  if (flags.report !== null) {
    const num = parseInt(flags.report, 10);
    return resolveCandidates(
      rows.filter(r => extractTrackerReportNumbers(r.report, r.notes).includes(num)),
      {
        notFound: `No tracker row links report #${num}. (Report IDs and tracker row IDs differ — ` +
          'use --row N to select by tracker #.)',
        ambiguous: (count, listing) =>
          `Report #${num} is linked by ${count} tracker rows — pass --role to disambiguate:\n${listing}`,
      },
    );
  }

  if (flags.row !== null || isBareNumericSelector) {
    const num = parseInt(flags.row !== null ? flags.row : selector, 10);
    return resolveCandidates(
      rows.filter(r => r.num === num),
      {
        notFound: `No tracker row with #${num}`,
        ambiguous: (count, listing) =>
          `#${num} is a duplicate tracker number shared by ${count} rows — ` +
          `pass --role to disambiguate, or use the company name instead:\n${listing}`,
      },
    );
  }

  const key = normalizeCompany(selector);
  if (!key) failUsage(`Selector "${selector}" is empty after normalization`);
  // Without an exact match, "Acme" also finds "Acme Inc.".
  let matches = rows.filter(r => normalizeCompany(r.company) === key);
  if (matches.length === 0) {
    matches = rows.filter(r => companiesMatchIgnoringCorporateForm(selector, r.company));
  }
  return resolveCandidates(
    matches,
    {
      notFound: `No tracker row with company matching "${selector}"`,
      ambiguous: (count, listing) =>
        `Company "${selector}" matches ${count} rows — pass the # or narrow with --role:\n${listing}`,
    },
  );
}

const lock = await acquireTrackerLockForCli(APPS_FILE, { failWith });

let content;
try {
  content = readFileSync(APPS_FILE, 'utf-8');
} catch (err) {
  failWith(EXIT_NOT_FOUND, 'read-failure', `Cannot read tracker at ${APPS_FILE}: ${err.message}`);
}
const lines = content.split('\n');
const parseOptions = { allowTabs: true, allowIndentation: true };
const colmap = resolveColumns(lines, parseOptions);

const rows = [];
for (let i = 0; i < lines.length; i++) {
  const row = parseTrackerRow(lines[i], colmap, parseOptions);
  if (row) rows.push({ ...row, lineIdx: i });
}
if (rows.length === 0) {
  failWith(EXIT_NOT_FOUND, 'empty-tracker', `Tracker at ${APPS_FILE} has no data rows`);
}

const target = resolveRow(rows);

// A bare number is often copied from the name of a report. When the report of the row has another number, refuse:
// it could be another application. --row and --report say which number is meant, so they need no check.
if (isBareNumericSelector && !flags.force) {
  const reportNums = extractTrackerReportNumbers(target.report, target.notes);
  const mismatched = reportNums.filter(num => num !== target.num);
  if (mismatched.length > 0) {
    failWith(
      EXIT_AMBIGUOUS,
      'report-number-mismatch',
      `Tracker #${target.num} points to report ID(s) ${reportNums.map(num => `#${num}`).join(', ')}. ` +
        `Say which you meant: --row ${target.num} (tracker row) or ` +
        `--report ${reportNums[0]} (report ID). ` +
        'The company selector also works; --force overrides the check instead of answering it.',
      { trackerNum: target.num, reportNums },
    );
  }

  // This row has no report to compare, but another row can link this number as its report. Then it names two applications.
  if (reportNums.length === 0) {
    const num = parseInt(selector, 10);
    const linkers = rows.filter(r => r !== target && extractTrackerReportNumbers(r.report, r.notes).includes(num));
    if (linkers.length > 0) {
      const listing = linkers.map(r => `#${r.num}\t${r.company}\t${r.role}`).join('\n');
      failWith(
        EXIT_AMBIGUOUS,
        'report-number-ambiguous',
        `"${num}" is ambiguous: tracker row #${num} (${target.company} — ${target.role}) has no report, ` +
          `but report #${num} is linked by:\n${listing}\n` +
          `Say which you meant: --row ${num} (the row) or --report ${num} (the report).`,
        { trackerNum: target.num, reportNum: num, linkedBy: linkers.map(r => ({ num: r.num, company: r.company, role: r.role })) },
      );
    }
  }
}

// A single match was never compared with --role, and the job that was meant can be missing from the tracker, so refuse.
// The exact title is compared too: roleFuzzyMatch() says no to two equal titles of common words ("Platform Engineer").
// normalizeTextKey() keeps the letters of every script. With [a-z0-9], any two Japanese titles would be equal.
const normalizeRoleText = s => normalizeTextKey(
  String(s ?? '')
    // NFKC first, so that a full-width ＃ or ＋＋ is seen by the two lines below.
    .normalize('NFKC')
    // Else "C# Engineer" and "C++ Engineer" would be the same title.
    .replace(/\+\+/g, ' plusplus ')
    .replace(/#/g, ' sharp '),
  ' ',
);
const roleMatchesTarget = normalizeRoleText(target.role) === normalizeRoleText(flags.role)
  || roleFuzzyMatch(target.role, flags.role);

if (flags.role && !flags.force && !roleMatchesTarget) {
  failWith(
    EXIT_AMBIGUOUS,
    'role-mismatch',
    `Tracker #${target.num} (${target.company}) is "${target.role}", which does not match --role "${flags.role}". ` +
      'The row you meant may not be in the tracker. Re-run with --force to update this row anyway.',
    { trackerNum: target.num, rowRole: target.role, requestedRole: flags.role },
  );
}
const oldStatus = target.status;
const unclear = unclearRow(target, states, APPS_FILE);
if (unclear) failWith(EXIT_USAGE, 'row-unclear', `Nothing was changed. ${unclear}`);
// Compares states, not spellings: `Interview 2026-09-05` is Interview. A status outside states.yml is compared as written.
const statusKey = value => readStatus(value, states);
// The log takes a known state or "-". A dated cell (`Applied 2026-01-02`) is known once its date is off.
const ledgerState = value => resolveCanonicalState(stripStatusDecoration(value), states) ?? '-';

// The states the log has for one row, oldest first. No log is an empty history; any other read error is thrown.
function readLedgerTimeline(num) {
  let ledger = '';
  try {
    ledger = readFileSync(statusLogPath(APPS_FILE), 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return replayObservations(parseStatusLog(ledger, states).observations).get(num) ?? [];
}

function dropLeadingNote(notes, entry) {
  const kept = String(notes ?? '').trim();
  const target = String(entry ?? '').trim();
  if (!kept || !target) return kept;
  if (kept === target) return '';
  const prefix = `${target}; `;
  return kept.startsWith(prefix) ? kept.slice(prefix.length) : kept;
}

// The log and the follow-ups know a row by its number only, so for two rows with one number they prove nothing.
const numberShared = rows.filter(row => row.num === target.num).length > 1;

// Read under the lock, so nobody can add a line between this read and the retraction below.
let undone = null;
let undoneAlready = false;
if (flags.undo) {
  let ledger = '';
  try {
    ledger = readFileSync(statusLogPath(APPS_FILE), 'utf-8');
  } catch (err) {
    if (err.code !== 'ENOENT') failWith(EXIT_USAGE, 'read-failure', `Cannot read status log: ${err.message}`);
  }
  undone = replayObservations(parseStatusLog(ledger, states).observations).get(target.num)?.at(-1) ?? null;
  if (!undone) {
    failWith(EXIT_NOT_FOUND, 'nothing-to-undo', `#${target.num} has no logged status change to undo`);
  }
  // The row can already be back at the earlier status, after an undo that stopped halfway. Not when two rows share the
  // number: the change can be the other one's.
  undoneAlready = statusKey(oldStatus) === undone.from && undone.from !== undone.to;
  if (statusKey(oldStatus) !== undone.to && (!undoneAlready || numberShared)) {
    failWith(EXIT_AMBIGUOUS, 'undo-stale',
      `#${target.num} is ${oldStatus}, but its last logged change was to ${undone.to}. Set the status you want instead.`,
      { currentStatus: oldStatus, lastLogged: undone.to });
  }
  if (!undone.from) {
    failWith(EXIT_USAGE, 'undo-unknown-prior',
      `#${target.num}'s last logged change (to ${undone.to}) has no recorded prior status. Set the status you want instead.`);
  }
}
const newStatus = undone ? undone.from : requestedStatus;
// The person said yes to the row on the screen, and it can change while they decide.
// The row comes first: the yes was never about an edited row, also when that one has the new status already.
if (flags.expectRow !== null && trackerRowIdentity(target) !== flags.expectRow) {
  failWith(EXIT_AMBIGUOUS, 'row-changed', `Tracker #${target.num} changed since review; review it again before retrying`);
}
// An undo that is run again writes although the status is back, so it is checked too. The screen can still show the old one.
const reviewedStatuses = [statusKey(oldStatus), ...(undone && statusKey(oldStatus) === undone.from ? [undone.to] : [])];
if (flags.expectStatus !== null
    && (undone || statusKey(oldStatus) !== newStatus)
    && !reviewedStatuses.includes(statusKey(flags.expectStatus))) {
  failWith(EXIT_AMBIGUOUS, 'status-changed',
    `Tracker #${target.num} is now ${oldStatus}, not ${flags.expectStatus}; review it again before retrying`,
    { currentStatus: oldStatus });
}
const rawLine = lines[target.lineIdx];
const separator = trackerRowSeparator(rawLine);
// A tab separates the cells of an old TSV row, so it cannot stay in the note there.
const note = flags.note != null
  ? cell(separator === '\t' ? flags.note.replace(/\t/g, ' ') : flags.note)
  : null;

let statusChanged = false;
let noteChanged = false;
let cellAppliedDate = '';
// Status text this run moved into Notes, and the Notes without it: an apply date in the moved text does not count.
let movedStatus = '';
let authoredNotes = '';
let statusLogged = false;
let followupRetracted = null;
let retriedApplied = false;
let statusLogMissing = false;
try {
  const parts = trackerRowCells(rawLine, colmap, parseOptions);

  const replaceCellValue = (index, value) => {
    const original = parts[index] ?? '';
    const trimmed = original.trim();
    if (trimmed) {
      const start = original.indexOf(trimmed);
      parts[index] = original.slice(0, start) + value + original.slice(start + trimmed.length);
    } else if (original.length >= 2) {
      const half = Math.floor(original.length / 2);
      parts[index] = original.slice(0, half) + value + original.slice(half);
    } else {
      parts[index] = ` ${value} `;
    }
  };

  // A cell that is already back at the earlier status keeps what else it holds, like a date.
  statusChanged = !undoneAlready && parts[colmap.status].trim() !== newStatus;
  if (statusChanged) replaceCellValue(colmap.status, newStatus);

  // Text after the date in the old cell would be lost, so it moves to Notes.
  if (statusChanged && colmap.notes != null && statusTextAfterDate(oldStatus)) {
    const kept = (parts[colmap.notes] ?? '').trim();
    const moved = oldStatus.trim();
    if (!hasNoteEntry(kept, moved)) {
      replaceCellValue(colmap.notes, prependNote(kept, moved));
      movedStatus = moved;
    }
  }

  if (note) {
    if (colmap.notes == null) {
      failWith(EXIT_USAGE, 'no-notes-column', 'Tracker has no Notes column — cannot apply --note');
    }
    const existing = (parts[colmap.notes] ?? '').trim();
    // Present only as a whole entry: "sent" inside "sent CV" is another note.
    if (!hasNoteEntry(existing, note)) {
      replaceCellValue(colmap.notes, existing && existing !== '—' && existing !== '-' ? `${existing}; ${note}` : note);
      noteChanged = true;
    }
  }

  const without = flags.dropNote && colmap.notes != null ? cell(flags.dropNote) : null;
  if (without && hasNoteEntry(parts[colmap.notes], without)) {
    replaceCellValue(colmap.notes, withoutNoteEntry(parts[colmap.notes], without));
    noteChanged = true;
  }

  authoredNotes = dropLeadingNote(colmap.notes == null ? '' : parts[colmap.notes], movedStatus);

  // The date on an Applied cell is the day it was sent, unless --on says another.
  if (newStatus === 'Applied' && !flags.on) {
    const alreadyApplied = resolveCanonicalState(stripStatusDecoration(oldStatus), states) === 'Applied';
    if (alreadyApplied) {
      const { isValidCalendarDate } = await import('./followup-seed.mjs');
      const found = statusDateInCell(oldStatus);
      if (isValidCalendarDate(found)) cellAppliedDate = found;
    }
  }

  // An undo of Applied takes back the follow-up date it planned, or the next move to Applied keeps the old one.
  // That goes first and the retraction last: a run that stops halfway still has the change in the log, and running it
  // again finishes the rest.
  const takesPin = undone?.to === 'Applied' && statusKey(oldStatus) === 'Applied' && newStatus !== 'Applied';
  const retractPin = (options) => retractFollowupOnUndo(target.num, {
    trackerPath: APPS_FILE, since: undone.date, authoredNotes, quiet: flags.json, ...options,
  });
  if (takesPin) followupRetracted = await retractPin({ beforeWrite: true });
  // For an undo that fails after that and leaves the row Applied.
  const putPinBack = async () => {
    if (followupRetracted?.retracted) await restoreFollowupPins(target.num, followupRetracted, { trackerPath: APPS_FILE });
  };

  if (statusChanged || noteChanged) {
    if (separator === '\t') {
      const closing = rawLine.trimEnd().endsWith('|');
      lines[target.lineIdx] = parts[0] + '|' + parts.slice(1, closing ? -1 : undefined).join('\t')
        + (closing ? '|' + parts.at(-1) : '');
    } else {
      lines[target.lineIdx] = parts.join('|');
    }
    try {
      writeFileAtomic(APPS_FILE, lines.join('\n'));
    } catch (err) {
      await putPinBack();
      failWith(EXIT_USAGE, 'write-failure', `Cannot write tracker at ${APPS_FILE}: ${err.message}`);
    }
  }

  // A move to Applied that was still running can have planned one until the write above.
  if (takesPin && !followupRetracted.reason) {
    const late = await retractPin({});
    if (late.retracted) {
      const { pins, before } = followupRetracted;
      // What the row had before either removal. When other dates changed in between, only the second read is current.
      const left = (all, gone) => all.filter((line) => !gone.includes(line)).join('\n');
      const same = before && left(before, pins) === left(late.before, late.pins);
      followupRetracted = { ...late, pins: [...pins, ...late.pins], before: same ? [...before, ...late.pins] : late.before };
    }
    else if (late.reason) followupRetracted = { ...late, ...followupRetracted };
  }

  // Without its line in the log a change cannot be undone, so a failed line puts the old row back. Under the lock,
  // so lines never mix. An undo is logged also when the status stays the same, or the next undo would take the same change.
  if (undone) {
    statusLogged = appendStatusTransition(APPS_FILE, {
      num: target.num,
      date: localToday(),
      from: '-',
      to: '-',
      source: flags.source ?? 'set-status',
      note: `undo ${undone.from} → ${undone.to}`,
    });
    if (!statusLogged) {
      let restored = !statusChanged;
      if (statusChanged) {
        lines[target.lineIdx] = rawLine;
        try {
          writeFileAtomic(APPS_FILE, lines.join('\n'));
          restored = true;
        } catch { /* reported below */ }
      }
      if (restored && statusChanged) await putPinBack();
      failWith(EXIT_USAGE, 'undo-not-logged', restored
        ? `Could not log the undo for #${target.num}, so it stays ${oldStatus}`
        : `Could not log the undo for #${target.num}, and could not put it back to ${oldStatus}; it now reads ${newStatus}`);
    }
  } else if (statusChanged) {
    // An Applied date in the person's own notes leads the follow-ups, and the log then has the day of this edit.
    // Without one, the log keeps the day that was in the cell.
    let ledgerDate = flags.on ?? localToday();
    if (!flags.on && cellAppliedDate) {
      const { parseAppliedDate } = await import('./followup-cadence.mjs');
      if (!parseAppliedDate(authoredNotes)) ledgerDate = cellAppliedDate;
    }
    statusLogged = appendStatusTransition(APPS_FILE, {
      num: target.num,
      date: ledgerDate,
      from: ledgerState(oldStatus),
      to: newStatus,
      source: flags.source ?? 'set-status',
    });
    if (!statusLogged) {
      let restored = false;
      lines[target.lineIdx] = rawLine;
      try {
        writeFileAtomic(APPS_FILE, lines.join('\n'));
        restored = true;
        statusChanged = false;
      } catch { /* reported below */ }
      failWith(EXIT_USAGE, 'status-not-logged', restored
        ? `Could not write the status log for #${target.num}, so it stays ${oldStatus}`
        : `Could not write the status log for #${target.num}, and could not put it back to ${oldStatus}; it now reads ${newStatus}`);
    }
  }
  // Applied on a row that is Applied is also what a second try looks like after a run died before the log.
  // With a new note it is an ordinary edit.
  retriedApplied = !undone && newStatus === 'Applied' && !statusChanged && !noteChanged;
  if (retriedApplied && !numberShared) {
    try {
      statusLogMissing = readLedgerTimeline(target.num).at(-1)?.to !== 'Applied';
    } catch { /* an unreadable ledger is not proof that the move is missing */ }
  }
} finally {
  lock.release();
}

const changed = statusChanged || noteChanged;

// After the lock, because the follow-up reads the row that was just written. It never fails a change that is saved.
let followupSeeded = null;
if (!undone && statusChanged && newStatus === 'Applied') {
  followupSeeded = await seedFollowupOnApplied(target.num, {
    trackerPath: APPS_FILE,
    // An Applied date in the person's own notes wins over the day in the cell.
    date: flags.on || undefined,
    authoredNotes,
    statusChangeDate: cellAppliedDate || localToday(),
    quiet: flags.json,
  });
}

// Back to not sent, by hand and not with --undo: that follow-up goes too, or the next move to Applied keeps its day.
if (!undone && statusChanged && newStatus === 'Evaluated' && statusKey(oldStatus) === 'Applied' && !numberShared) {
  const since = readLedgerTimeline(target.num).findLast(({ to }) => to === 'Applied')?.date;
  if (since) followupRetracted = await retractFollowupOnUndo(target.num, { trackerPath: APPS_FILE, since, authoredNotes, quiet: flags.json });
}

// Reported and not planned: the person can have removed the follow-up on purpose.
const followupMissing = retriedApplied && !numberShared
  && await isFollowupMissing(target.num, { trackerPath: APPS_FILE });

// The post is probably still online now. A failure never fails the change.
let jdArchiveTriggered = null;
if (!undone && statusChanged && newStatus === 'Interview') {
  jdArchiveTriggered = archiveJdOnInterview(target, {
    trackerPath: APPS_FILE,
    detach: flags.detachJdArchive,
    json: flags.json,
  });
}

const result = {
  changed,
  num: target.num,
  company: target.company,
  role: target.role,
  oldStatus,
  newStatus,
  ...(note != null ? { note } : {}),
  ...(undone ? { undone: { from: undone.from, to: undone.to, date: undone.date } } : {}),
  ...(!undone && statusChanged && newStatus === 'Applied' ? { followupSeedCandidate: true } : {}),
  ...(followupSeeded ? { followupSeeded } : {}),
  ...(followupRetracted ? { followupRetracted: { ...followupRetracted, before: undefined } } : {}),
  ...(jdArchiveTriggered ? { jdArchiveTriggered } : {}),
  ...(statusChanged || undone ? { statusLogged } : {}),
  ...(statusLogMissing ? { statusLogMissing } : {}),
  ...(followupMissing ? { followupMissing } : {}),
  tracker: APPS_FILE,
};

const oldLabel = resolveCanonicalState(stripStatusDecoration(oldStatus), states);
// Only a new state reopens: `Rejected 2026-09-01` set to Rejected again stays where it was.
if (!undone && statusChanged && oldLabel !== newStatus && states.find(s => s.label === oldLabel)?.terminal) {
  console.warn(`⚠ #${target.num} was ${oldLabel}, a terminal state. Reopened as ${newStatus}.`);
}

if (retriedApplied && numberShared) {
  console.warn(`⚠ Several rows are #${target.num}, so its status log and follow-up were not checked. Give each row its own number in the tracker.`);
}

const missing = [statusLogMissing && 'the status log does not show that move', followupMissing && 'it has no follow-up'].filter(Boolean);
if (missing.length) {
  console.warn(`⚠ #${target.num} is Applied, but ${missing.join(' and ')}. To write it again, set the row to Evaluated and then to Applied, both with --on and the day you applied.`);
}

if (flags.json) {
  // The last thing on stdout: callers read stdout as one JSON document.
  console.log(JSON.stringify(result, null, 2));
} else {
  const verb = undone ? 'undid' : changed ? 'set' : 'already';
  const move = undone && !statusChanged && undone.from !== undone.to
    ? `${undone.from} → ${undone.to} (status was already ${newStatus})` : `${oldStatus} → ${newStatus}`;
  console.log(`✅ #${target.num} ${target.company} — ${target.role}: ${verb} ${move}${note ? ` (note: ${note})` : ''}`);
  if (!undone && statusChanged && newStatus === 'Applied' && !followupSeeded?.seeded && followupSeeded?.reason !== 'disabled') {
    console.error('ℹ️  Status is Applied — consider seeding follow-ups in data/follow-ups.md (node engine/followup-cadence.mjs)');
  }
}
process.exit(EXIT_OK);
