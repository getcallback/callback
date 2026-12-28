#!/usr/bin/env node
/**
 * When the next follow-up of each active application is due, from applications.md and follow-ups.md.
 * Run: node engine/followup-cadence.mjs             (JSON to stdout)
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname, relative, sep } from 'path';
import { fileURLToPath } from 'url';
import { loadYaml } from './lib/yaml-document.mjs';
import { loadCanonicalStates, foldStatusInput, stripStatusDecoration } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow, firstLinkTarget } from './tracker-parse.mjs';
import { getCallbackRoot, getProfilePath, resolveTrackerPath } from './path-resolver.mjs';
import { localToday } from './lib/local-today.mjs';
import { validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { parseStatusLog, foldObservations } from './funnel-velocity.mjs';
import { parseDate } from './lib/parse-date.mjs';

// templates/states.yml comes with the code, not with the person's files.
const CODEBASE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CALLBACK = getCallbackRoot();
const APPS_FILE = resolveTrackerPath(CALLBACK);

const FOLLOWUPS_FILE = process.env.CALLBACK_FOLLOWUPS || join(CALLBACK, 'data/follow-ups.md');
const STATUS_LOG_FILE = join(dirname(APPS_FILE), 'status-log.tsv');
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
// Read once, because each run is short. A server must not keep it like this.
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

function today() {
  // The local calendar day, held at UTC midnight as parseDate does. The UTC day is already tomorrow on an
  // evening west of Greenwich.
  return new Date(localToday());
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
    const applied = timeline.filter(o => o.to === 'Applied' && o.dayMath && isRealCalendarDate(o.date)).pop();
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

export function daysBetween(d1, d2) {
  return Math.floor((d2 - d1) / (1000 * 60 * 60 * 24));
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

// The same function under a second name that callers import.
export { parseFollowups as parseFollowupsContent };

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

// Notes often name a person without an email, for example on LinkedIn. Leaving that person out would
// read as "nobody was contacted yet".
// The `+` must be in the local part: job boards answer from `name+token@reply.domain`, and without it
// the address is cut to another one that looks valid.
const EMAIL_RE = /[\w.+%-]+@[\w.-]+\.\w+/g;

// A name counts only after an outreach verb or a role word, so "Acme Corp" is never a person. A hyphen
// or an apostrophe inside is fine ("Mary-Jane O'Brien").
const OUTREACH_NAME_RE = /\b(?:recruiter|hiring manager|messaged|contacted|emailed|called|reached out to|spoke with|outreach)\b[\s(]*([A-Z][a-z]*(?:[-'’][A-Z]?[a-z]+)*(?:\s+[A-Z][a-z]*(?:[-'’][A-Z]?[a-z]+)*)+)/g;

// Each statement on its own, or the first channel in a note is given to every contact in it. A sentence
// ends only at a period, whitespace and a capital, so an address is not split.
function splitStatements(notes) {
  return String(notes).split(/[;\n]+|\.\s+(?=[A-Z])/).filter(s => s.trim());
}

/**
 * The candidate's own addresses. Notes mention them ("searched both accounts"), and they are nobody to
 * follow up with. Without a readable profile the set is empty, so no real contact is dropped.
 */
export function loadSelfIdentities(profilePath = PROFILE_FILE) {
  if (!profilePath || !existsSync(profilePath)) return new Set();
  let raw;
  try {
    raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
  } catch {
    return new Set();
  }
  const out = new Set();
  const push = (v) => { if (typeof v === 'string' && v.includes('@')) out.add(v.trim().toLowerCase()); };
  push(raw.candidate?.email);
  // A hand-written profile can hold a mapping here, and `for...of` on it throws while the module loads.
  const alternates = raw.candidate?.alternate_emails;
  if (Array.isArray(alternates)) for (const alt of alternates) push(alt);
  return out;
}

const SELF_IDENTITIES = loadSelfIdentities();

export function extractContacts(notes, selfIdentities = SELF_IDENTITIES) {
  if (!notes) return [];
  const byEmail = new Map();  // by lowercase email
  const byName = new Map();   // by lowercase name
  const contacts = [];

  const add = ({ name, email, channel }) => {
    const emailKey = email ? email.toLowerCase() : null;
    const nameKey = name ? name.toLowerCase() : null;

    // The same address or name twice is one contact.
    const byEmailHit = emailKey ? byEmail.get(emailKey) : null;
    const byNameHit = nameKey ? byName.get(nameKey) : null;

    // A name and an address recorded apart are one person once a later statement names both.
    if (byEmailHit && byNameHit && byEmailHit !== byNameHit) {
      byEmailHit.name = byEmailHit.name || byNameHit.name;
      byEmailHit.email = byEmailHit.email || byNameHit.email;
      byEmailHit.channel = byEmailHit.channel || byNameHit.channel;
      const idx = contacts.indexOf(byNameHit);
      if (idx !== -1) contacts.splice(idx, 1);
      for (const [k, v] of byEmail) if (v === byNameHit) byEmail.set(k, byEmailHit);
      for (const [k, v] of byName) if (v === byNameHit) byName.set(k, byEmailHit);
    }

    const existing = byEmailHit || byNameHit || null;
    if (existing) {
      if (!existing.name && name) existing.name = name;
      if (!existing.email && email) existing.email = email;
      if (!existing.channel && channel) existing.channel = channel;
      if (existing.email) byEmail.set(existing.email.toLowerCase(), existing);
      if (existing.name) byName.set(existing.name.toLowerCase(), existing);
      return;
    }

    const contact = { name: name ?? null, email: email ?? null, channel: channel ?? null };
    contacts.push(contact);
    if (emailKey) byEmail.set(emailKey, contact);
    if (nameKey) byName.set(nameKey, contact);
  };

  for (const span of splitStatements(notes)) {
    const emails = span.match(EMAIL_RE) || [];
    const names = [...span.matchAll(OUTREACH_NAME_RE)].map(m => m[1].trim());
    if (!emails.length && !names.length) continue;
    const channel = detectChannel(span, emails.length > 0);

    // One person and one address in the same statement are one contact.
    if (names.length === 1 && emails.length === 1) {
      add({ name: names[0], email: emails[0], channel });
      continue;
    }

    for (const email of emails) {
      // "Emailed Name at <address>": a name next to the address without one of the listed verbs.
      let name = null;
      const beforeEmail = span.substring(0, span.indexOf(email));
      const nameMatch = beforeEmail.match(/(?:emailed|contact[:\s]+|to\s+)([A-Z][a-z]+ ?[A-Z]?[a-z]*)\s*(?:at|@|$)/i);
      if (nameMatch) name = nameMatch[1].trim();
      add({ name, email, channel });
    }
    for (const name of names) add({ name, email: null, channel });
  }

  return contacts.filter((c) => !(c.email && selfIdentities.has(c.email.toLowerCase())));
}

// The channel a statement names, or null, never a guess. An address means email only when no channel
// word says otherwise.
function detectChannel(span, hasEmail = false) {
  if (/\blinkedin\b/i.test(span)) return 'linkedin';
  if (/\bphone\b|\bcalled\b/i.test(span)) return 'phone';
  if (/\bemail(ed)?\b/i.test(span) || hasEmail) return 'email';
  return null;
}

export function resolveReportPath(reportField, appsFile = APPS_FILE, repoRoot = CALLBACK) {
  const target = firstLinkTarget(reportField);
  if (target == null) return null;
  // Two links name the same file: `(reports/file.md)` from the project's folder, and `(../reports/file.md)`
  // from the tracker's folder. One with `..` is not tried from the project's folder, so it cannot leave
  // reports/.
  const candidates = [join(dirname(appsFile), target)];
  if (!target.startsWith('/') && !target.split(/[\\/]/).includes('..')) {
    const fromRoot = join(repoRoot, target);
    if (fromRoot !== candidates[0]) candidates.push(fromRoot);
  }
  for (const fullPath of candidates) {
    const repoRelative = relative(repoRoot, fullPath).split(sep).join('/');
    if (repoRelative.startsWith('../') || repoRelative === '..' || !repoRelative.startsWith('reports/')) continue;
    if (existsSync(fullPath)) return repoRelative;
  }
  return null;
}

// After an answer, each logged follow-up restarts the clock. An assessment runs like `responded`, an
// interview gets a thank-you first and then the same.
// `hasRepliableContact`: once the company has answered, a due follow-up is `urgent` when there is
// somebody to write to and `overdue` when there is not. `applied` never gets urgent, because nobody has
// answered yet.
export function computeUrgency(status, daysSinceApp, daysSinceLastFollowup, followupCount, hasRepliableContact = false) {
  const due = hasRepliableContact ? 'urgent' : 'overdue';
  if (status === 'applied') {
    if (followupCount >= CADENCE.applied_max_followups) return 'cold';
    if (followupCount === 0 && daysSinceApp >= CADENCE.applied_first) return 'overdue';
    if (followupCount > 0 && daysSinceLastFollowup !== null && daysSinceLastFollowup >= CADENCE.applied_subsequent) return 'overdue';
    return 'waiting';
  }
  if (status === 'responded' || status === 'assessment') {
    if (daysSinceLastFollowup !== null) {
      return daysSinceLastFollowup >= CADENCE.responded_subsequent ? due : 'waiting';
    }
    if (daysSinceApp < CADENCE.responded_initial) return 'urgent';
    if (daysSinceApp >= CADENCE.responded_subsequent) return due;
    return 'waiting';
  }
  if (status === 'interview') {
    if (CADENCE.interview_followups === false) return 'waiting';
    if (daysSinceLastFollowup !== null) {
      return daysSinceLastFollowup >= CADENCE.responded_subsequent ? due : 'waiting';
    }
    return daysSinceApp >= CADENCE.interview_thankyou ? due : 'waiting';
  }
  return 'waiting';
}

export function computeNextFollowupDate(status, appDate, lastFollowupDate, followupCount) {
  if (status === 'applied') {
    if (followupCount >= CADENCE.applied_max_followups) return null; // cold
    if (followupCount === 0) return addDays(parseDate(appDate), CADENCE.applied_first);
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), CADENCE.applied_subsequent);
    return addDays(parseDate(appDate), CADENCE.applied_first);
  }
  if (status === 'responded' || status === 'assessment') {
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), CADENCE.responded_subsequent);
    return addDays(parseDate(appDate), CADENCE.responded_initial);
  }
  if (status === 'interview') {
    if (CADENCE.interview_followups === false) return null;
    // After the thank-you, follow-ups run like `responded`.
    if (lastFollowupDate) return addDays(parseDate(lastFollowupDate), CADENCE.responded_subsequent);
    return addDays(parseDate(appDate), CADENCE.interview_thankyou);
  }
  return null;
}

// From strings, so tests use the same rules without a disk. Without follow-ups nothing is ever `cold`.
export function analyzeFromContent(trackerContent, followupsContent = '', { enabled = true, statusLogContent = '' } = {}) {
  if (!enabled) {
    return {
      followupsEnabled: false,
      metadata: { analysisDate: today().toISOString().split('T')[0], totalTracked: 0, actionable: 0, overdue: 0, urgent: 0, cold: 0, waiting: 0, retired: 0 },
      entries: [],
      cadenceConfig: CADENCE,
      cadenceDefaults: DEFAULT_CADENCE,
    };
  }
  const apps = parseTrackerContent(trackerContent);
  if (apps.length === 0) {
    // The full shape, all zero, so the web's follow-ups page shows an empty tracker. Its cadence form needs
    // `cadenceDefaults` most on a first run.
    return {
      error: 'No applications found in tracker.',
      noData: true,
      metadata: {
        analysisDate: today().toISOString().split('T')[0],
        totalTracked: 0, actionable: 0, overdue: 0, urgent: 0, cold: 0, waiting: 0, retired: 0,
      },
      entries: [],
      cadenceConfig: CADENCE,
      cadenceDefaults: DEFAULT_CADENCE,
    };
  }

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

  const now = today();
  const entries = [];

  for (const app of apps) {
    const normalized = normalizeStatus(app.status);
    if (!ACTIONABLE_STATUSES.includes(normalized)) continue;
    // Before the pins, so an old pin cannot revive a row that is switched off.
    if (normalized === 'interview' && CADENCE.interview_followups === false) continue;

    // Tells the reader a measured age from an inferred one.
    const { appliedDate, appDateSource } = resolveAppliedDate(app, appliedOn.get(app.num));
    const appDate = parseDate(appliedDate);
    if (!appDate) continue;

    const daysSinceApp = daysBetween(appDate, now);
    const appFollowups = followupsByApp.get(app.num) || [];
    const followupCount = appFollowups.length;

    // Newest first. The web shows this history, so it needs no parser of its own.
    let lastFollowupDate = null;
    let daysSinceLastFollowup = null;
    const sortedFollowups = [...appFollowups].sort((a, b) => (a.date > b.date ? -1 : 1));
    if (sortedFollowups.length > 0) {
      lastFollowupDate = sortedFollowups[0].date;
      const lastDate = parseDate(lastFollowupDate);
      if (lastDate) daysSinceLastFollowup = daysBetween(lastDate, now);
    }

    // Before the urgency, which depends on it.
    const contacts = extractContacts(app.notes);
    const hasRepliableContact = contacts.some((c) => (c.email ? !/no-?reply|donotreply/i.test(c.email) : !!c.name));
    let urgency = computeUrgency(normalized, daysSinceApp, daysSinceLastFollowup, followupCount, hasRepliableContact);
    let nextFollowupDate = computeNextFollowupDate(normalized, appliedDate, lastFollowupDate, followupCount);

    // A pin beats the computed date and also revives a cold application.
    const nextOverride = resolveNextOverride(overrides.get(app.num), lastFollowupDate);
    if (nextOverride) {
      nextFollowupDate = nextOverride;
      urgency = daysBetween(parseDate(nextOverride), now) >= 0 ? 'overdue' : 'waiting';
    }

    // A retirement beats a pin: no date makes a contact appear.
    const retired = isRetired(cleared.get(app.num), lastFollowupDate);
    if (retired) {
      urgency = 'retired';
      nextFollowupDate = null;
    }

    const nextDate = nextFollowupDate ? parseDate(nextFollowupDate) : null;
    const daysUntilNext = nextDate ? daysBetween(now, nextDate) : null;

    const reportPath = resolveReportPath(app.report);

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
      reportPath,
      contacts,
      daysSinceApplication: daysSinceApp,
      daysSinceLastFollowup,
      followupCount,
      followups: sortedFollowups,
      urgency,
      nextFollowupDate,
      nextOverride,
      daysUntilNext,
    });
  }

  const urgencyOrder = { urgent: 0, overdue: 1, waiting: 2, cold: 3 };
  const byPressure = (a, b) =>
    (urgencyOrder[a.urgency] ?? 9) - (urgencyOrder[b.urgency] ?? 9)
    || (a.daysUntilNext ?? Infinity) - (b.daysUntilNext ?? Infinity)
    || b.daysSinceApplication - a.daysSinceApplication
    || a.num - b.num;
  entries.sort(byPressure);

  // Retired applications are counted but not listed, so the person can still think again.
  const retiredCount = entries.filter(e => e.urgency === 'retired').length;
  const active = entries.filter(e => e.urgency !== 'retired');

  return {
    metadata: {
      analysisDate: now.toISOString().split('T')[0],
      totalTracked: apps.length,
      actionable: active.length,
      overdue: active.filter(e => e.urgency === 'overdue').length,
      urgent: active.filter(e => e.urgency === 'urgent').length,
      cold: active.filter(e => e.urgency === 'cold').length,
      waiting: active.filter(e => e.urgency === 'waiting').length,
      retired: retiredCount,
    },
    entries: active,
    cadenceConfig: CADENCE,
    // Without the person's own settings: the web's form shows what a value goes back to.
    cadenceDefaults: DEFAULT_CADENCE,
  };
}

function analyze() {
  if (!loadFollowupsEnabled()) return analyzeFromContent('', '', { enabled: false });
  const trackerContent = existsSync(APPS_FILE) ? readFileSync(APPS_FILE, 'utf-8') : '';
  const followupsContent = existsSync(FOLLOWUPS_FILE) ? readFileSync(FOLLOWUPS_FILE, 'utf-8') : '';
  const statusLogContent = existsSync(STATUS_LOG_FILE) ? readFileSync(STATUS_LOG_FILE, 'utf-8') : '';
  return analyzeFromContent(trackerContent, followupsContent, { enabled: loadFollowupsEnabled(), statusLogContent });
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
