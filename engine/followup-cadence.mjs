#!/usr/bin/env node
/**
 * When the next follow-up of each active application is due, from applications.md and follow-ups.md.
 * Run: node engine/followup-cadence.mjs             (JSON to stdout)
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadYaml } from './lib/yaml-document.mjs';
import { loadCanonicalStates, foldStatusInput, stripStatusDecoration } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { getCallbackRoot, getProfilePath, hasProfileOverride, resolveTrackerPath } from './path-resolver.mjs';
import { validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { parseStatusLog, foldObservations } from './funnel-velocity.mjs';
import { parseDate } from './lib/parse-date.mjs';

// templates/states.yml comes with the code, not with the person's files.
const CODEBASE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PROFILE_FILE = getProfilePath();

export const DEFAULT_CADENCE = {
  applied_first: 7,
  applied_subsequent: 7,
  applied_max_followups: 2,
  responded_initial: 1,
  responded_subsequent: 3,
  interview_thankyou: 1,
  interview_followups: true,
};

const PROFILE_CADENCE_KEYS = {
  applied_first_days: 'applied_first',
  applied_subsequent_days: 'applied_subsequent',
  applied_max_followups: 'applied_max_followups',
  responded_initial_days: 'responded_initial',
  responded_subsequent_days: 'responded_subsequent',
  interview_thankyou_days: 'interview_thankyou',
};

function positiveInteger(value) {
  if (typeof value === 'string') {
    value = value.trim();
    if (!/^\+?\d+$/.test(value)) return null;
    value = Number(value);
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function loadProfileCadence(profilePath = PROFILE_FILE) {
  if (!profilePath || !existsSync(profilePath)) return {};
  let raw;
  try {
    raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
  } catch {
    return {};
  }
  const source = raw.followup_cadence || {};
  const cadence = {};
  for (const [profileKey, cadenceKey] of Object.entries(PROFILE_CADENCE_KEYS)) {
    const parsed = positiveInteger(source[profileKey]);
    if (parsed !== null) cadence[cadenceKey] = parsed;
  }
  if (typeof source.interview_followups === 'boolean') {
    cadence.interview_followups = source.interview_followups;
  }
  return cadence;
}

// Only `follow_ups.enabled: false` turns follow-ups off. A missing or unreadable profile keeps them on.
export function loadFollowupsEnabled(profilePath = PROFILE_FILE) {
  if (!profilePath || !existsSync(profilePath)) return true;
  try {
    return loadYaml(readFileSync(profilePath, 'utf-8'))?.follow_ups?.enabled !== false;
  } catch {
    return true;
  }
}

export function resolveCadenceConfig({ profilePath = PROFILE_FILE } = {}) {
  return { ...DEFAULT_CADENCE, ...loadProfileCadence(profilePath) };
}

const CADENCE = resolveCadenceConfig();

// From templates/states.yml, never a copy of it: a copy misses the spellings that are added there later.
// Read once for each run of analyze(), so a server that asks for years sees a change too.
let aliasMapCache = null;

/** Each alias, id and label in lowercase, with its canonical id. */
function statusAliasMap() {
  if (aliasMapCache) return aliasMapCache;
  const map = new Map();
  try {
    for (const st of loadCanonicalStates(join(CODEBASE_ROOT, 'templates', 'states.yml'))) {
      const id = st.id.toLowerCase();
      map.set(foldStatusInput(id), id);
      if (st.label) map.set(foldStatusInput(st.label), id);
      for (const a of st.aliases) map.set(foldStatusInput(a), id);
    }
  } catch (err) {
    // states.yml comes with every install, so say that it is missing: without it a translated status
    // matches nothing. A copy of the table here would hide that.
    console.error(`[followup-cadence] cannot read canonical states from templates/states.yml: ${err.message}`);
    return (aliasMapCache = new Map());
  }
  return (aliasMapCache = map);
}

const ACTIONABLE_STATUSES = ['applied', 'responded', 'assessment', 'interview'];

export function normalizeStatus(raw) {
  // foldStatusInput, not toLowerCase: that leaves a mark on the Turkish `İ`, and then no alias matches.
  // stripStatusDecoration also takes off a date in brackets, as in `Applied (2026-01-02)`.
  const clean = foldStatusInput(stripStatusDecoration(raw));
  return statusAliasMap().get(clean) || clean;
}

// The date in "Applied 2026-06-09", "applied ~2026-06-09" (an estimate) or "Applied via Ashby 2026-08-31".
// The gap before the date is at most 40 characters and crosses no sentence end and no line break, so the
// date of a neighbouring sentence is not taken. That is why the separator is not a plain \s. The last
// guard refuses "2026-06-091" instead of cutting it to a date that looks real.
const APPLIED_DATE_SOURCE = String.raw`\bapplied\b[^.;?!|\r\n\u2028\u2029]{0,39}?[^\S\r\n\u2028\u2029]~?(\d{4}-\d{2}-\d{2})(?![\w-])`;
const APPLIED_DATE_RE = new RegExp(APPLIED_DATE_SOURCE, 'gi');

/**
 * The day this application went out according to its notes, or null. The tracker's own date column is
 * often the day of the evaluation. An impossible day such as 2026-06-31 is returned unless
 * `requireValidCalendarDate` is set: followup-seed.mjs refuses it aloud, the cadence report skips it,
 * because parseDate would turn it into 2026-07-01.
 * @param {string} notes
 * @param {{requireValidCalendarDate?: boolean, requireExactDate?: boolean, requireUnambiguousDate?: boolean}} [options]
 */
export function parseAppliedDate(notes, options = {}) {
  if (!notes) return null;
  const validateCalendar = options.requireValidCalendarDate === true;
  const text = String(notes);

  // Impossible days stay in here: a mistyped date in a citation still belongs to the row it cites.
  // `validateCalendar` decides only about what is returned.
  const matches = [];
  for (const m of text.matchAll(APPLIED_DATE_RE)) {
    matches.push({ date: m[1], index: m.index, end: m.index + m[0].length, approximate: m[0].endsWith(`~${m[1]}`) });
  }
  if (matches.length === 0) return null;

  // Notes often cite another row's date for context ("#154 is live too (applied 2026-08-04)").
  const cited = citedDateOffsets(text, matches, options.requireUnambiguousDate === true);
  const own = matches.filter(m => !cited.has(m.index)
    && (!validateCalendar || isRealCalendarDate(m.date)));

  // The first own date wins: a later one is a status date. When the first is an estimate, a later exact
  // date does not stand in for it.
  if (own.length > 0) return options.requireExactDate && own[0].approximate ? null : own[0].date;

  // Every date belongs to another row. Null lets the caller fall back to a date it labels as inferred.
  return null;
}

// Which "applied YYYY-MM-DD" in a note is this row's, and which belongs to a row that the note cites:
//
//   1. The note is split into clauses at a sentence end, `;`, `|` or a line break.
//   2. In a clause, each "applied ... date" owns the text up to the next "applied".
//   3. Each row pointer belongs to one date (pointerOwner), and that date is the cited row's.
//   4. A pointer without a date carries into the next clause, across `;` or `|` only.
//
// In doubt a date counts as cited: then the report shows a date labelled as inferred, while the other
// mistake shows another row's date as measured.

// A pointer to another row: `#51`, "row 51", "entry 51". A bare number after another word is none:
// "job 88214" is this row's own number at the job board. A tracker number has at most 4 digits, and the
// last guard refuses the year in "Data entry 2026-08-05".
const ROW_WORD_REF = String.raw`\b(?:rows?|entr(?:y|ies))[\s:]*#?\s*\d{1,4}\b(?!-\d{2}-\d{2})`;
const CROSS_REF_TOKEN_RE = new RegExp(String.raw`(?<![\w-])#\d+\b|${ROW_WORD_REF}`, 'gi');

// "Req #1311" is this row's own number at the job board, not a pointer. The same words as REQ_NUMBER_RE
// in tracker-parse.mjs, which reads the same column.
const REQ_LABELLED_HASH_RE = /\b(?:(?:requisition|req|job|posting|ref(?:erence)?)(?:\s*(?:id|number|no\.?))?|jr|r_)[\s:_-]*$/i;

// A sentence end needs whitespace after it, so "4.6/5" does not split. Only `;` and `|` are `soft`: the
// subject carries across them.
const CLAUSE_SPLIT_RE = /[.!?]\s|[;|]|[\r\n\u2028\u2029]+/g;

function splitClauses(text) {
  const clauses = [];
  let start = 0;
  let sepBefore = null;
  CLAUSE_SPLIT_RE.lastIndex = 0;
  let m = CLAUSE_SPLIT_RE.exec(text);
  while (m !== null) {
    clauses.push({ start, end: m.index, sepBefore });
    sepBefore = /^[;|]$/.test(m[0]) ? 'soft' : 'hard';
    start = m.index + m[0].length;
    m = CLAUSE_SPLIT_RE.exec(text);
  }
  clauses.push({ start, end: text.length, sepBefore });
  return clauses;
}

// Where a bracket that never closes starts within [from, to), or -1. What follows is no citation, so
// "Applied 2026-11-20 (compare with row 51" keeps its date.
function unclosedGroupStart(text, from, to) {
  const stack = [];
  for (let i = from; i < to; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[') stack.push(i);
    else if ((ch === ')' || ch === ']') && stack.length > 0) stack.pop();
  }
  return stack.length > 0 ? stack[0] : -1;
}

// Just past the end of the innermost bracket group around `at`, or -1 when there is none. The group and
// not the pointer decides the direction, so "(row 51, row 52) applied 2026-09-20" reads one way for both.
function bracketGroupEnd(text, from, to, at) {
  let depth = 0;
  let depthAt = -1;
  for (let i = from; i < to; i += 1) {
    const ch = text[i];
    if (ch === '(' || ch === '[') {
      depth += 1;
    } else if ((ch === ')' || ch === ']') && depth > 0) {
      if (depth === depthAt) return i + 1;
      depth -= 1;
    }
    if (i === at) {
      if (depth === 0) return -1;
      depthAt = depth;
    }
  }
  return -1;
}

function pointersIn(text, from, to) {
  const unclosed = unclosedGroupStart(text, from, to);
  const limit = unclosed === -1 ? to : unclosed;
  const scope = text.slice(from, limit);
  const found = [];
  for (const m of scope.matchAll(CROSS_REF_TOKEN_RE)) {
    const at = from + m.index;
    // The lookbehind cannot see past the slice: "arrow 51" must not read as "row 51".
    if (m.index === 0 && /[\w-]/.test(text[from - 1] ?? '')) continue;
    // "Req #1311 - applied 2026-08-06" is this row's own number and date.
    if (m[0].startsWith('#') && REQ_LABELLED_HASH_RE.test(text.slice(from, at))) continue;
    const groupEnd = bracketGroupEnd(text, from, limit, at);
    found.push({ index: at, text: m[0], bracketed: groupEnd !== -1, groupEnd });
  }
  return found;
}

// The date a pointer cites, or null.
//
// Without brackets the pointer is the subject of the "applied" after it: in "Applied 2026-11-20 and
// row 51 applied 2026-09-20" November is this row's. With no date after it, it cites nothing: "APPLIED
// 2026-11-13 via the form, same day as #267".
//
// In brackets it is an aside on what stands before it: "applied 2026-09-20 to their other req (row 51)".
// Only with no date before it does it reach forward.
function pointerOwner(text, pointer, dates) {
  // Inside an "applied ... date" span the pointer names what that application was for.
  const containing = dates.find(d => pointer.index >= d.index && pointer.index < d.end);
  if (containing) return containing;

  const following = dates.find(d => d.index > pointer.index) ?? null;

  // Only the word form attaches backward: "(#88214)" after a date is often this row's own number.
  if (pointer.bracketed && !pointer.text.startsWith('#')) {
    // Unless only the closing bracket stands between it and the next "applied": then it is the subject of
    // that one. These two read opposite ways:
    //   "Applied 2026-09-20 elsewhere (row 51), applied 2026-11-20 here"
    //   "Applied 2026-11-20 and (row 51) applied 2026-09-20"
    // The gap may hold the closing brackets of outer groups, and nothing else.
    const subjectOfFollowing = following !== null
      && (following.index < pointer.groupEnd
        || /^[)\]\s]*$/.test(text.slice(pointer.groupEnd, following.index)));
    if (!subjectOfFollowing) {
      const preceding = dates.filter(d => d.index < pointer.index).pop();
      if (preceding) return preceding;
    }
  }

  return following;
}

// The offsets of the dates that belong to another row.
function citedDateOffsets(text, matches, requireUnambiguousDate = false) {
  const cited = new Set();
  const clauses = splitClauses(text).map(c => ({
    ...c,
    dates: matches.filter(m => m.index >= c.start && m.index < c.end),
    pointers: pointersIn(text, c.start, c.end),
  }));

  for (let i = 0; i < clauses.length; i += 1) {
    const clause = clauses[i];

    for (const pointer of clause.pointers) {
      const owner = pointerOwner(text, pointer, clause.dates);
      if (owner) cited.add(owner.index);
    }

    if (clause.dates.length === 0) continue;

    // A pointer without a date carries into the next clause: "#154 is already live; applied 2026-08-04".
    // One that has its date does not: "#154 Sr PM (applied 2026-08-04); applied 2026-06-15" gives June to
    // this row. It reaches one clause only, because an older mention says nothing about this row.
    //
    // Known limit: "Sibling #154 is live; same ATS; applied 2026-08-04 to that sibling" is read as this
    // row's date. Matching such words went wrong more often than it helped.
    //
    // With `requireUnambiguousDate` the pointer stays in force across more undated clauses, up to a date or
    // a sentence end, because ruling out a reply needs stronger proof than a report.
    let previousIndex = i - 1;
    if (requireUnambiguousDate) {
      while (previousIndex >= 0 && clauses[previousIndex + 1].sepBefore === 'soft'
        && clauses[previousIndex].dates.length === 0
        && clauses[previousIndex].pointers.length === 0) previousIndex -= 1;
    }
    const previous = clauses[previousIndex];
    if (
      clauses[previousIndex + 1].sepBefore === 'soft'
      && previous
      && previous.pointers.length > 0
      && previous.dates.length === 0
    ) {
      for (const d of clause.dates) cited.add(d.index);
    }
  }

  return cited;
}

// Whether the day exists. Comparing the parts of a UTC date also catches month lengths and leap years.
export function isRealCalendarDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso ?? ''))) return false;
  const [y, mo, d] = iso.split('-').map(Number);
  if (mo < 1 || mo > 12 || d < 1) return false;
  // Not Date.UTC: it maps the years 0 to 99 onto 1900 to 1999.
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// A row that was past Applied and is put back there was a wrong status put right. It was not sent again that day.
const ALREADY_SENT = /^(Responded|Assessment|Interview|Offer|Hired)$/;
// The same after an ending that was a mistake: it had been sent before that. Later than this they applied once more.
const ENDING_PUT_RIGHT_DAYS = 30;
function putRight(timeline, move) {
  if (ALREADY_SENT.test(move.from)) return true;
  if (!/^(Rejected|Discarded)$/.test(move.from)) return false;
  const ending = timeline.slice(0, timeline.indexOf(move)).findLast(o => o.to === move.from);
  return Boolean(ending) && (ending.from === 'Applied' || ALREADY_SENT.test(ending.from)) && addDays(parseDate(ending.date), ENDING_PUT_RIGHT_DAYS) >= move.date;
}

// The day each row moved to Applied, read by the rules of funnel-velocity.mjs, so both reports agree.
export function statusLogAppliedDates(statusLogContent) {
  const dates = new Map();
  if (!statusLogContent) return dates;
  let states;
  try {
    states = loadCanonicalStates(join(CODEBASE_ROOT, 'templates', 'states.yml'));
  } catch (err) {
    console.error(`[followup-cadence] cannot read canonical states, ignoring status-log.tsv: ${err.message}`);
    return dates;
  }
  for (const [num, timeline] of foldObservations(parseStatusLog(statusLogContent, states).observations)) {
    const moves = timeline.filter(o => o.to === 'Applied' && o.dayMath && isRealCalendarDate(o.date));
    const applied = moves.findLast(o => !putRight(timeline, o)) ?? moves.at(-1);
    if (applied) dates.set(num, applied.date);
  }
  return dates;
}

// The date the cadence counts from, and where it came from: an inferred age must not look measured.
// Notes rank above the log, as in followup-seed.mjs: without --on the log holds the day of logging.
export function resolveAppliedDate(app, statusLogDate = null) {
  // An impossible date falls back here, so one bad row does not fail the whole report.
  const fromNotes = parseAppliedDate(app?.notes, { requireValidCalendarDate: true });
  if (fromNotes) return { appliedDate: fromNotes, appDateSource: 'notes' };
  if (statusLogDate) return { appliedDate: statusLogDate, appDateSource: 'status-log' };
  return { appliedDate: app?.date ?? null, appDateSource: 'evaluation-date-fallback' };
}

export function addDays(date, days) {
  // parseDate gives null for an impossible date, and new Date(null) would be 1970.
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().split('T')[0];
}

function parseTrackerContent(content) {
  const lines = String(content ?? '').split('\n');
  const parseOptions = { allowTabs: true, allowIndentation: true };
  const colmap = resolveColumns(lines, parseOptions);
  const entries = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap, parseOptions);
    if (row) entries.push(row);
  }
  return entries;
}

// The log holds table rows and, from old versions, bullets: `- YYYY-MM-DD · #NUM Company — note`. A
// bullet without a number belongs to no application and is skipped.
const BULLET_RE = /^-\s+(\d{4}-\d{2}-\d{2})\s+·\s+#(\d+)\s+(.+?)(?:\s+—\s+(.*))?$/;

export function parseFollowups(content) {
  const entries = [];
  // CRLF too: BULLET_RE's `.` stops at a \r, so every bullet of such a file would be lost.
  for (const line of String(content ?? '').split(/\r?\n/)) {
    if (line.startsWith('|')) {
      const parts = line.split('|').map(s => s.trim());
      if (parts.length < 8) continue;
      const num = parseInt(parts[1]);
      if (isNaN(num)) continue;
      const appNum = parseInt(parts[2]);
      if (isNaN(appNum)) continue; // belongs to no application
      entries.push({
        num,
        appNum,
        date: parts[3],
        company: parts[4],
        role: parts[5],
        channel: parts[6],
        contact: parts[7],
        notes: parts[8] || '',
      });
      continue;
    }
    const m = line.match(BULLET_RE);
    if (!m) continue;
    entries.push({
      num: null,
      appNum: parseInt(m[2]),
      date: m[1],
      company: m[3],
      role: '',
      channel: 'Other',
      contact: '',
      notes: m[4] || '',
    });
  }
  return entries;
}

// A pin sets the next follow-up date by hand, until a follow-up is logged after the day it was set. It
// also revives a cold application. In data/follow-ups.md:
//   - next #42 2026-07-10 (set 2026-07-02) — why the date was pinned
// Without `(set …)` the pinned date itself counts. The last pin of an application wins. The note must be
// allowed: a pin that does not match is lost without a word.
const OVERRIDE_RE = /^-\s+next\s+#(\d+)\s+(\d{4}-\d{2}-\d{2})(?:\s+\(set\s+(\d{4}-\d{2}-\d{2})\))?(?:\s*[—–-].*)?\s*$/i;

export function parseNextOverrides(content) {
  const byApp = new Map();
  for (const line of content.split('\n')) {
    const m = line.match(OVERRIDE_RE);
    if (!m) continue;
    const date = m[2];
    if (!parseDate(date)) continue; // an impossible day
    const appNum = parseInt(m[1]);
    byApp.set(appNum, { appNum, date, setDate: m[3] || date });
  }
  return byApp;
}

// On the same day the pin wins: people log a follow-up and then pin the next date.
export function resolveNextOverride(override, lastFollowupDate) {
  if (!override) return null;
  if (lastFollowupDate && lastFollowupDate > override.setDate) return null;
  return override.date;
}

// Takes one application out of the cadence, for example when there is nobody to write to:
//   - cleared #42 2026-08-04 — no contact on file
// The application itself stays open. A follow-up logged later brings it back. The last line of an
// application wins, and it outranks a pin.
const CLEARED_RE = /^-\s+cleared\s+#(\d+)\s+(\d{4}-\d{2}-\d{2})(?:\s*[—–-].*)?\s*$/i;

export function parseClearedDirectives(content) {
  const byApp = new Map();
  for (const line of String(content ?? '').split('\n')) {
    const m = line.match(CLEARED_RE);
    if (!m) continue;
    const setDate = m[2];
    if (!parseDate(setDate)) continue; // an impossible day
    const appNum = parseInt(m[1]);
    byApp.set(appNum, { appNum, setDate });
  }
  return byApp;
}

// On the same day the retirement stays: people log a last follow-up and then retire.
export function isRetired(cleared, lastFollowupDate) {
  if (!cleared) return false;
  if (lastFollowupDate && lastFollowupDate > cleared.setDate) return false;
  return true;
}

// Where the follow-ups of a removed duplicate row belong now. The log is never rewritten:
//   - moved #9 → #7 (2026-12-02)
// A number that a live application uses again is not redirected.
const MOVED_RE = /^-\s+moved\s+#(\d+)\s*(?:→|->)\s*#(\d+)(?:\s+\(\d{4}-\d{2}-\d{2}\))?(?:\s*[—–-].*)?\s*$/i;

export function parseRedirects(content) {
  const byApp = new Map();
  for (const line of String(content ?? '').split('\n')) {
    const m = line.match(MOVED_RE);
    if (!m) continue;
    const from = parseInt(m[1]);
    const to = parseInt(m[2]);
    if (from !== to) byApp.set(from, to);
  }
  return byApp;
}

// Follows a chain (#9 → #7 → #3) to the row that holds the history. Stops at a live application or a loop.
export function resolveRedirect(num, redirects, live) {
  let current = num;
  const seen = new Set([current]);
  while (redirects.has(current) && !(live && live.has(current))) {
    const next = redirects.get(current);
    if (seen.has(next)) break;
    seen.add(next);
    current = next;
  }
  return current;
}

// After an answer, each logged follow-up restarts the clock. An assessment runs like `responded`, an
// interview gets a thank-you first and then the same. Null: nothing more is due.
export function computeNextFollowupDate(status, appDate, lastFollowupDate, followupCount, cadence = CADENCE) {
  if (status === 'applied') {
    if (followupCount >= cadence.applied_max_followups) return null; // cold
    if (followupCount === 0) return addDays(parseDate(appDate), cadence.applied_first);
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), cadence.applied_subsequent);
    return addDays(parseDate(appDate), cadence.applied_first);
  }
  if (status === 'responded' || status === 'assessment') {
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), cadence.responded_subsequent);
    return addDays(parseDate(appDate), cadence.responded_initial);
  }
  if (status === 'interview') {
    if (cadence.interview_followups === false) return null;
    // After the thank-you, follow-ups run like `responded`.
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), cadence.responded_subsequent);
    return addDays(parseDate(appDate), cadence.interview_thankyou);
  }
  return null;
}

// From strings, so tests use the same rules without a disk.
export function analyzeFromContent(trackerContent, followupsContent = '', { enabled = true, statusLogContent = '', cadence = CADENCE } = {}) {
  if (!enabled) return { followupsEnabled: false, entries: [], cadenceConfig: cadence };
  const apps = parseTrackerContent(trackerContent);
  if (apps.length === 0) return { error: 'No applications found in tracker.', noData: true, entries: [], cadenceConfig: cadence };

  const followups = parseFollowups(followupsContent);
  const overridesRaw = parseNextOverrides(String(followupsContent ?? ''));
  const clearedRaw = parseClearedDirectives(followupsContent);
  const appliedOn = statusLogAppliedDates(statusLogContent);

  // What was logged under a removed duplicate belongs to the row that stayed.
  const redirects = parseRedirects(followupsContent);
  const liveNums = new Set(apps.map(a => a.num));
  const homeOf = (n) => resolveRedirect(n, redirects, liveNums);
  // The row's own pin or retirement wins over one from a removed row.
  const carry = (map) => {
    const out = new Map();
    for (const [n, v] of map) if (homeOf(n) === n) out.set(n, v);
    for (const [n, v] of map) {
      const home = homeOf(n);
      if (home !== n && !out.has(home)) out.set(home, v);
    }
    return out;
  };
  const overrides = carry(overridesRaw);
  const cleared = carry(clearedRaw);

  const followupsByApp = new Map();
  for (const fu of followups) {
    const home = homeOf(fu.appNum);
    if (!followupsByApp.has(home)) followupsByApp.set(home, []);
    followupsByApp.get(home).push(fu);
  }

  const entries = [];

  for (const app of apps) {
    const normalized = normalizeStatus(app.status);
    if (!ACTIONABLE_STATUSES.includes(normalized)) continue;
    // Before the pins, so an old pin cannot revive a row that is switched off.
    if (normalized === 'interview' && cadence.interview_followups === false) continue;

    // Tells the reader a measured age from an inferred one.
    const { appliedDate, appDateSource } = resolveAppliedDate(app, appliedOn.get(app.num));
    if (!parseDate(appliedDate)) continue;

    const appFollowups = followupsByApp.get(app.num) || [];
    const followupCount = appFollowups.length;

    // Newest first.
    const sortedFollowups = [...appFollowups].sort((a, b) => (a.date > b.date ? -1 : 1));
    const lastFollowupDate = sortedFollowups[0]?.date ?? null;

    // A retirement beats a pin: no date makes a contact appear.
    if (isRetired(cleared.get(app.num), lastFollowupDate)) continue;

    // A pin beats the computed date and also revives a cold application.
    const nextOverride = resolveNextOverride(overrides.get(app.num), lastFollowupDate);

    entries.push({
      num: app.num,
      date: app.date,
      appliedDate,
      appDateSource,
      company: app.company,
      // The agency when the application went through one, else null, never the tracker's `—`. Follow-ups
      // then go to the agency.
      via: app.via && app.via !== '—' ? app.via : null,
      role: app.role,
      status: normalized,
      score: app.score,
      notes: app.notes,
      followupCount,
      followups: sortedFollowups,
      nextFollowupDate: nextOverride ?? computeNextFollowupDate(normalized, appliedDate, lastFollowupDate, followupCount, cadence),
      nextOverride,
    });
  }

  return { entries, cadenceConfig: cadence };
}

/** What is due, from the files of `root` as they are now. */
export function analyze(root = getCallbackRoot()) {
  aliasMapCache = null;
  const profilePath = hasProfileOverride() ? getProfilePath() : getProfilePath(root);
  const cadence = resolveCadenceConfig({ profilePath });
  if (!loadFollowupsEnabled(profilePath)) return analyzeFromContent('', '', { enabled: false, cadence });
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf-8') : '');
  const tracker = resolveTrackerPath(root);
  return analyzeFromContent(read(tracker), read(process.env.CALLBACK_FOLLOWUPS || join(root, 'data/follow-ups.md')), { statusLogContent: read(join(dirname(tracker), 'status-log.tsv')), cadence });
}

// JSON is what the script prints anyway. The flag is listed because callers pass it.
const KNOWN_FLAGS = ['--json', '--help', '-h'];

const USAGE = `Usage:
  node engine/followup-cadence.mjs                    # full JSON analysis to stdout
  node engine/followup-cadence.mjs --json             # same as above, JSON is the default
  node engine/followup-cadence.mjs --help|-h          # print this usage block and exit`;

if (isMainModule(import.meta.url)) {
  // Only here: tests import this module, and at the top it would check the test runner's flags.
  validateFlags(process.argv.slice(2), KNOWN_FLAGS, USAGE);

  const result = analyze();
  console.log(JSON.stringify(result, null, 2));

  // An empty tracker is a new user, not a failure: with exit 1 the web says "cadence unavailable".
  if (result.error && !result.noData) process.exit(1);
}
