/**
 * followup-seed.mjs — Seed data/follow-ups.md when a row is marked Applied
 *
 * WHY: the follow-up system was "born dead". Marking a tracker row Applied only
 * updated applications.md — data/follow-ups.md stayed empty until the user ran
 * the `followup` mode by hand and it happened to notice the row. In practice
 * that meant most applications never got a scheduled next-follow-up date at
 * all, silently defeating the entire cadence feature. This script closes that
 * gap: given an appNum, it computes the
 * cadence-default next-follow-up date and writes it as a PIN DIRECTIVE line —
 * never a table row, because a table row in follow-ups.md means "a follow-up
 * was SENT", which seeding must not claim.
 *
 * Pin format (parsed by `parseNextOverrides` in followup-cadence.mjs):
 *   - next #<appNum> <YYYY-MM-DD> (set <YYYY-MM-DD>)
 * First date = seeded next-follow-up date. `(set …)` = the day the pin was
 * written. The LAST pin per application wins.
 *
 * Apply-date resolution order (see resolveAppliedDate): an explicit date, then
 * "Applied YYYY-MM-DD" in the row's notes, then the tracker's `date` column,
 * then today. Every result carries an `appDateSource` saying which of those it
 * came from, so a measured date is never mistaken for a guessed one.
 *
 * The `date` column used to be excluded here as "the evaluation date, not the
 * submission date". It is — but the fallback it was being excluded in favour of
 * was `today`, which is worse: an early date makes a follow-up fire early
 * (visible), while today makes an old application look new and silently resets
 * its follow-up clock (not visible). Preferring the labelled proxy over the
 * unlabelled guess is the trade that replaced it.
 *
 * Idempotency: seeding a given appNum is a NO-OP FOREVER once either a pin or a
 * logged follow-up exists for it (seeded:false).
 *
 * Env overrides (mirroring merge-tracker.mjs / followup-cadence.mjs):
 *   CALLBACK_TRACKER                     tracker path
 *   CALLBACK_FOLLOWUPS                   follow-ups path
 *   CALLBACK_PROFILE                     profile.yml path (cadence overrides)
 *   CALLBACK_FOLLOWUPS_LOCK              lock directory override
 *   CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS   lock acquire timeout
 *   CALLBACK_FOLLOWUPS_LOCK_RETRY_MS     lock retry interval
 *   CALLBACK_FOLLOWUPS_LOCK_STALE_MS     stale-lock recovery threshold
 *   CALLBACK_OWNERLESS_GRACE_MS          ownerless-lock floor (engine/lib/dir-lock.mjs; shared, not per-script)
 */

import { readFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'fs';
import { join, dirname, basename, resolve, isAbsolute, relative, sep } from 'path';
import { createHash } from 'crypto';
// The lock protocol is engine/lib/dir-lock.mjs, shared with every other core lock;
// this module only picks the follow-ups lock directory, timing and error.
import { acquireDirLock, releaseOrWarn } from './lib/dir-lock.mjs';
// The canonical atomic write: one durability contract (fsync before rename,
// mode preserved) shared by every user-layer writer. A local mirror here
// drifted — no flush, no mode — so the copy is gone and this imports the one
// implementation (tests/followup-seed-atomic-write.test.mjs pins that).
import { writeFileAtomic } from './tracker-utils.mjs';
import { tmpdir } from 'os';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { localToday } from './lib/local-today.mjs';
import {
  resolveCadenceConfig,
  loadFollowupsEnabled,
  normalizeStatus,
  parseAppliedDate,
  parseFollowups,
  parseNextOverrides,
  parseDate,
  addDays,
  isRealCalendarDate,
  parseRedirects,
  resolveRedirect,
} from './followup-cadence.mjs';
import { getCallbackRoot, canonicalizeTrackerPath, resolveTrackerPath as sharedResolveTrackerPath } from './path-resolver.mjs';

const CALLBACK = getCallbackRoot();

/** Canonical header written when data/follow-ups.md does not exist yet. */
export const FOLLOWUPS_HEADER = [
  '# Follow-ups',
  '',
  '| num | appNum | date | company | role | channel | contact | notes |',
  '|---|---|---|---|---|---|---|---|',
].join('\n');

const FOLLOWUPS_LOCK_PREFIX = 'callback-followups-';

/** An error with a `code` that a caller can act on. */
export class SeedError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SeedError';
    this.code = code;
  }
}

function todayStr() {
  return localToday();
}

/**
 * Validate a `YYYY-MM-DD` string is both well-formed AND a real calendar date.
 *
 * `parseDate` (followup-cadence.mjs) happily accepts `2026-02-31` because the
 * underlying `Date` constructor silently rolls invalid days over into the next
 * month. Round-tripping the parsed date back through `toISOString` catches
 * that: a real date always survives the round trip unchanged.
 *
 * @param {string} str
 * @returns {boolean}
 */
export function isValidCalendarDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = parseDate(str);
  if (!d || isNaN(d)) return false;
  return d.toISOString().slice(0, 10) === str;
}

/**
 * Resolve the date an application was actually submitted, AND say where that
 * date came from: the day the person says > "Applied YYYY-MM-DD" in the row's notes >
 * the tracker's `date` column > today.
 *
 * The `date` column used to be excluded on the grounds that it is the
 * evaluation date, not the submission date. True, but it was the wrong
 * conclusion, because the alternative was `todayStr()` — and today is not a
 * neutral default here, it is the single most damaging guess available:
 *
 *   - the evaluation date is early by however long the user took to apply,
 *     which makes a follow-up fire early. Visible, and harmless.
 *   - today makes the application look brand new, which silently RESETS the
 *     follow-up clock. Someone who applied three weeks ago drops out of the
 *     chase queue, and the pin looks exactly like a normal fresh entry.
 *
 * A wrong date you can see beats a wrong date you cannot, so the proxy is now
 * preferred over the guess and `appDateSource` says which one you got. That
 * matches followup-cadence.mjs's `resolveAppliedDate` (same fallback, same
 * labelling) and company-history.mjs's `dateBasis`, so all three agree.
 *
 * `today` remains the last resort for a row whose `date` column is missing or
 * unusable — but it is now labelled too, rather than being indistinguishable
 * from a measured date.
 *
 * A notes date that is not a real calendar date (e.g. "Applied 2026-02-31")
 * throws rather than falling through: `parseDate` would return null for it and
 * the pin would be written with a literal "null" next-date.
 *
 * @param {{num?: number, notes?: string, date?: string}} row - Parsed tracker row.
 * @param {string|null|undefined} explicitDate - The day the person says, already validated.
 * @param {string|null|undefined} [statusChangeDate] - The day a caller moved the row
 *   to Applied. It ranks below the notes date, which the user wrote on purpose, and
 *   above the evaluation-date column, which is only a proxy.
 * @returns {{appliedDate: string, appDateSource: 'explicit'|'notes'|'status-change'|'evaluation-date'|'today'}}
 * @throws {SeedError} INVALID_DATE when the notes carry an impossible date.
 */
export function resolveAppliedDate(row, explicitDate, statusChangeDate) {
  if (explicitDate) return { appliedDate: explicitDate, appDateSource: 'explicit' };
  const notesDate = parseAppliedDate(row?.notes);
  if (notesDate) {
    if (!isValidCalendarDate(notesDate)) {
      throw new SeedError('INVALID_DATE', `Application #${row?.num ?? '?'} notes carry an impossible "Applied ${notesDate}" date; fix the notes or pass --date`);
    }
    return { appliedDate: notesDate, appDateSource: 'notes' };
  }
  if (statusChangeDate) return { appliedDate: statusChangeDate, appDateSource: 'status-change' };
  // Only a usable calendar date qualifies: a blank or malformed `date` cell
  // must not become a pin with a "null" next-date, which is the same failure
  // the notes branch throws over.
  const columnDate = String(row?.date ?? '').trim();
  if (isValidCalendarDate(columnDate)) {
    return { appliedDate: columnDate, appDateSource: 'evaluation-date' };
  }
  return { appliedDate: todayStr(), appDateSource: 'today' };
}

/**
 * Format one pin directive line. The parser side lives in
 * followup-cadence.mjs's `OVERRIDE_RE` / `parseNextOverrides`.
 *
 * @param {number} appNum
 * @param {string} nextDate - YYYY-MM-DD
 * @param {string} setDate - YYYY-MM-DD
 * @returns {string}
 */
export function formatPinLine(appNum, nextDate, setDate) {
  return `- next #${appNum} ${nextDate} (set ${setDate})`;
}

// --- Path resolution (env override → option override → default) -----------

function resolveTrackerPath(override) {
  if (override) return override;
  return sharedResolveTrackerPath(CALLBACK);
}

function resolveFollowupsPath(override) {
  if (override) return override;
  if (process.env.CALLBACK_FOLLOWUPS) return process.env.CALLBACK_FOLLOWUPS;
  return join(CALLBACK, 'data/follow-ups.md');
}

function envInt(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

// --- Tracker reading ---------------------------------------------------

function readTrackerRows(trackerPath) {
  const content = readFileSync(trackerPath, 'utf-8');
  const lines = content.split('\n');
  const parseOptions = { allowTabs: true, allowIndentation: true };
  const colmap = resolveColumns(lines, parseOptions);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap, parseOptions);
    if (row) rows.push(row);
  }
  return rows;
}

// --- Idempotency: pin OR an existing follow-up for appNum -----------------

function isAlreadySeeded(content, appNum, liveNums) {
  if (!content) return false;
  // Entries filed under a removed duplicate count for the row that kept its place.
  const redirects = parseRedirects(content);
  const isMine = (n) => n === appNum || resolveRedirect(n, redirects, liveNums) === appNum;
  if ([...parseNextOverrides(content).keys()].some(isMine)) return true;
  return parseFollowups(content).some(entry => isMine(entry.appNum));
}

// --- Locking (mirrors merge-tracker.mjs's tracker lock, scoped to follow-ups) --

function pathIsInside(childPath, parentDir) {
  const relativePath = relative(parentDir, childPath);
  return relativePath === '' || (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath));
}

function resolveFollowupsLockDir(envValue, lockKey) {
  const tmpRoot = realpathSync(tmpdir());
  const fallback = join(tmpRoot, `${FOLLOWUPS_LOCK_PREFIX}${lockKey}.lock`);
  if (!envValue || !isAbsolute(envValue)) return fallback;

  const candidate = resolve(envValue);
  const parentDir = dirname(candidate);
  const canonicalParent = existsSync(parentDir) ? realpathSync(parentDir) : resolve(parentDir);
  if (!pathIsInside(canonicalParent, tmpRoot)) return fallback;
  if (!basename(candidate).startsWith(FOLLOWUPS_LOCK_PREFIX)) return fallback;
  return candidate;
}

function resolveLockDir(explicitLockDir, followupsPath) {
  if (explicitLockDir) return explicitLockDir;
  // Canonicalize the parent so the key stays stable when the file is first created.
  const lockPath = join(canonicalizeTrackerPath(dirname(followupsPath)), basename(followupsPath));
  const lockKey = createHash('sha256').update(lockPath).digest('hex').slice(0, 16);
  return resolveFollowupsLockDir(process.env.CALLBACK_FOLLOWUPS_LOCK, lockKey);
}

/**
 * Acquire an exclusive filesystem lock covering the read-check-append
 * critical section for data/follow-ups.md, through the protocol every core
 * lock shares (engine/lib/dir-lock.mjs).
 *
 * @param {string} lockDir
 * @param {string} followupsPath - Recorded in owner.json for diagnostics.
 * @param {{timeoutMs?: number, retryMs?: number, staleMs?: number}} [options] - `staleMs` is floored at OWNERLESS_GRACE_MS.
 * @returns {Promise<{release: Function}>}
 */
function acquireFollowupsLock(lockDir, followupsPath, options = {}) {
  return acquireDirLock(lockDir, {
    timeoutMs: options.timeoutMs ?? 60_000,
    retryMs: options.retryMs ?? 75,
    staleMs: options.staleMs ?? 10 * 60_000,
    owner: { followups: followupsPath },
    timeoutError: () => new SeedError('LOCK_TIMEOUT', `Timed out waiting for follow-ups lock at ${lockDir}`),
  });
}

/**
 * The mode an existing follow-ups file carries, or undefined when it does not
 * exist yet.
 *
 * writeFileAtomic applies a mode only when one is passed, and creates the
 * temp file with the umask default otherwise. Without this, replacing a
 * user's 0600 follow-ups.md with a fresh write would relax it to 0644 under
 * umask 022 and expose the follow-up history to other local users. A file
 * that does not exist yet keeps the umask default, which is right for a new
 * user file.
 *
 * @param {string} filePath
 * @returns {number|undefined}
 */
function existingMode(filePath) {
  try {
    return statSync(filePath).mode & 0o7777;
  } catch {
    return undefined;
  }
}

function eolOf(content) {
  return /\r\n/.test(content ?? '') ? '\r\n' : '\n';
}

function appendPins(existingContent, pinLines) {
  const joined = pinLines.join('\n');
  if (existingContent == null) {
    return `${FOLLOWUPS_HEADER}\n${joined}\n`;
  }
  const eol = eolOf(existingContent);
  return existingContent + (!existingContent || existingContent.endsWith('\n') ? '' : eol) + pinLines.join(eol) + eol;
}

// --- Core: seed one application --------------------------------------------

/**
 * Run `fn` while holding the cross-process lock on a follow-ups file.
 *
 * EXISTS BECAUSE "TAKE A LOCK" IS NOT ENOUGH HERE. The lock directory
 * is DERIVED — sha256 of the resolved follow-ups path, under tmpdir — so two
 * writers that each take "a lock" on separately computed directories exclude
 * nothing at all. Any second implementation has to reproduce that derivation
 * exactly, and a derivation copied into another codebase is a second body of
 * the same truth: it works until the day one side changes.
 *
 * So the derivation never leaves this file. Callers outside the core (the web
 * dashboard's follow-up log and override routes) import this function and get
 * the same directory by construction.
 *
 * TWO PROPERTIES CALLERS DEPEND ON, both deliberate:
 *
 *   1. The lock is released on EVERY path, including a throw. A long-lived
 *      process that returns a 500 without releasing would block the user's own
 *      CLI until staleMs elapses, so the `finally` lives here rather than in
 *      each caller's hands.
 *
 *   2. It is NOT reentrant. Holding this lock and then invoking a core script
 *      that also takes it (`followup-seed.mjs` itself) self-deadlocks until the
 *      timeout. Callers that write the file directly are safe; callers that
 *      orchestrate core scripts must not wrap them in this.
 *
 * An in-process queue is not a substitute: it serialises one process against
 * itself and is blind to every other one. The two compose — queue inside this
 * lock — and neither replaces the other.
 *
 * @param {string} followupsPath - Path to the follow-ups file to guard.
 * @param {() => Promise<T>|T} fn - Runs while the lock is held.
 * @param {object} [options]
 * @param {string} [options.lockDir] - Explicit lock directory (tests).
 * @param {number} [options.timeoutMs=60000]
 * @param {number} [options.retryMs=75]
 * @param {number} [options.staleMs=600000]
 * @returns {Promise<T>} Whatever `fn` returned.
 * @template T
 */
export async function withFollowupsLock(followupsPath, fn, options = {}) {
  const resolvedPath = resolveFollowupsPath(followupsPath);
  const lockDir = resolveLockDir(options.lockDir, resolvedPath);
  const lock = await acquireFollowupsLock(lockDir, resolvedPath, {
    timeoutMs: options.timeoutMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS', 60_000),
    retryMs: options.retryMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_RETRY_MS', 75),
    staleMs: options.staleMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_STALE_MS', 10 * 60_000),
  });
  try {
    return await fn();
  } finally {
    releaseOrWarn(lock);
  }
}

const PIN_LINE = /^-\s+next\s+#(\d+)\s+(\d{4}-\d{2}-\d{2})(?:\s+\(set\s+(\d{4}-\d{2}-\d{2})\))?(?:\s*[—–-]\s*(.*))?\s*$/i;

function pinLinePattern(appNum) {
  return new RegExp(`^-\\s+next\\s+#0*${appNum}\\s`, 'i'); // PIN_LINE reads #007 as 7 too
}

function lastPin(content, appNum) {
  let found = null;
  for (const line of String(content ?? '').split('\n')) {
    const match = line.match(PIN_LINE);
    if (!match || Number(match[1]) !== appNum) continue;
    found = { date: match[2], setDate: match[3] || match[2], why: (match[4] || '').trim() };
  }
  return found;
}

function pinLines(content, appNum) {
  const pattern = pinLinePattern(appNum);
  return String(content ?? '').split(/\r?\n/).filter((line) => pattern.test(line));
}

function withoutPins(content, appNum) {
  const pattern = pinLinePattern(appNum);
  return String(content ?? '').split('\n').filter((line) => !pattern.test(line)).join('\n');
}

function appendPinLine(content, appNum, line) {
  const base = content == null ? `${FOLLOWUPS_HEADER}\n` : withoutPins(content, appNum);
  const eol = eolOf(content);
  return `${base.endsWith('\n') ? base : `${base}${eol}`}${line}${eol}`;
}

function pinText(appNum, date, setDate, why) {
  const line = formatPinLine(appNum, date, setDate);
  return why ? `${line} — ${why}` : line;
}

export async function replaceNextPin(appNum, options = {}) {
  if (!Number.isInteger(appNum) || appNum <= 0) {
    throw new SeedError('USAGE', `Invalid appNum: ${appNum}`);
  }
  if (!isRealCalendarDate(options.date)) {
    throw new SeedError('INVALID_DATE', `next date must be a real calendar date in YYYY-MM-DD form: ${options.date}`);
  }
  const why = String(options.why ?? '').trim();
  if (/[\t\r\n]/.test(why)) {
    throw new SeedError('USAGE', 'pin note cannot contain a tab or newline');
  }
  const followupsPath = resolveFollowupsPath(options.followupsPath);
  const setDate = localToday(options.now instanceof Date ? options.now : new Date());
  return withFollowupsLock(followupsPath, () => {
    const existing = existsSync(followupsPath) ? readFileSync(followupsPath, 'utf8') : null;
    const current = existing == null ? null : lastPin(existing, appNum);
    if (current && current.date === options.date && current.why === why) {
      return { changed: false, date: options.date, setDate: current.setDate };
    }
    mkdirSync(dirname(followupsPath), { recursive: true });
    writeFileAtomic(followupsPath, appendPinLine(existing, appNum, pinText(appNum, options.date, setDate, why)), { mode: existingMode(followupsPath) });
    return { changed: true, date: options.date, setDate };
  }, { timeoutMs: options.lockTimeoutMs, lockDir: options.lockDir });
}

export async function clearNextPin(appNum, options = {}) {
  if (!Number.isInteger(appNum) || appNum <= 0) {
    throw new SeedError('USAGE', `Invalid appNum: ${appNum}`);
  }
  const followupsPath = resolveFollowupsPath(options.followupsPath);
  return withFollowupsLock(followupsPath, () => {
    if (!existsSync(followupsPath)) return { cleared: false };
    const existing = readFileSync(followupsPath, 'utf8');
    const next = withoutPins(existing, appNum);
    if (next === existing) return { cleared: false };
    writeFileAtomic(followupsPath, next, { mode: existingMode(followupsPath) });
    return { cleared: true };
  }, { timeoutMs: options.lockTimeoutMs, lockDir: options.lockDir });
}

/**
 * Take back the pin seedFollowup wrote for a move into Applied that was undone.
 *
 * Removes only a pin that matches what the seeder writes for that move: no
 * note, a recorded set date on or after the day of the move, and a due date
 * that is the cadence default from an apply date the seeder could have used
 * (the day of the move, or an "Applied YYYY-MM-DD" in the notes). The app
 * also writes pins without a note, so the due date is
 * what tells a seeded pin from a chosen one. Logged follow-ups are never
 * touched. Without this, a later move into Applied finds the old pin, reports
 * `already-seeded`, and keeps its date.
 *
 * Under the followups lock it re-reads the row and keeps the pin when the row
 * is Applied again: a concurrent move back into Applied may already have
 * counted on it. A dry run and `beforeWrite` skip that check, since the tracker
 * still shows the status the undo has not written.
 *
 * @param {number} appNum
 * @param {object} options
 * @param {string} options.since - YYYY-MM-DD the undone move into Applied was logged.
 * @param {string} [options.authoredNotes] - The row's notes, read for an Applied date.
 * @param {string} [options.trackerPath]
 * @param {string} [options.followupsPath]
 * @param {string} [options.profilePath] - profile.yml with cadence overrides.
 * @param {boolean} [options.beforeWrite] - The undo has not written the row yet, and holds the tracker lock.
 * @param {boolean} [options.dryRun] - Report what would be removed, write nothing.
 * @param {number} [options.lockTimeoutMs]
 * @param {string} [options.lockDir]
 * @returns {Promise<{retracted: boolean, pins: string[], before?: string[], reason?: string}>} `before`: all pins of the row before a removal, for restorePins.
 */
export async function retractSeededPin(appNum, options = {}) {
  if (!Number.isInteger(appNum) || appNum <= 0) {
    throw new SeedError('USAGE', `Invalid appNum: ${appNum}`);
  }
  if (!isRealCalendarDate(options.since)) {
    throw new SeedError('INVALID_DATE', `since must be a real calendar date in YYYY-MM-DD form: ${options.since}`);
  }
  const trackerPath = resolveTrackerPath(options.trackerPath);
  const followupsPath = resolveFollowupsPath(options.followupsPath);
  const { applied_first: appliedFirst } = resolveCadenceConfig({ profilePath: options.profilePath });
  const appliedDates = [options.since, parseAppliedDate(options.authoredNotes)].filter(isRealCalendarDate);
  const seededDue = new Set(appliedDates.map((date) => addDays(parseDate(date), appliedFirst)));
  const plan = (content) => {
    const pins = [];
    const kept = content.split('\n').filter((line) => {
      const text = line.replace(/\r$/, '');
      const match = text.match(PIN_LINE);
      const seeded = match && Number(match[1]) === appNum && !match[4]
        && match[3] && match[3] >= options.since && seededDue.has(match[2]);
      if (seeded) pins.push(text);
      return !seeded;
    });
    return { pins, next: kept.join('\n') };
  };
  if (options.dryRun) {
    if (!existsSync(followupsPath)) return { retracted: false, pins: [] };
    const { pins } = plan(readFileSync(followupsPath, 'utf8'));
    return { retracted: pins.length > 0, pins };
  }
  return withFollowupsLock(followupsPath, () => {
    if (!existsSync(followupsPath)) return { retracted: false, pins: [] };
    const row = readTrackerRows(trackerPath).find((r) => r.num === appNum);
    if (!options.beforeWrite && row && normalizeStatus(row.status) === 'applied') return { retracted: false, pins: [], reason: 'applied-again' };
    const content = readFileSync(followupsPath, 'utf8');
    const { pins, next } = plan(content);
    if (!pins.length) return { retracted: false, pins };
    writeFileAtomic(followupsPath, next, { mode: existingMode(followupsPath) });
    return { retracted: true, pins, before: pinLines(content, appNum) };
  }, { timeoutMs: options.lockTimeoutMs, lockDir: options.lockDir });
}

/**
 * Put a row's pins back as they were before retractSeededPin removed some. The
 * last pin counts, so they keep their order, and pins that changed since the
 * removal are newer and stay.
 *
 * @param {number} appNum
 * @param {{pins: string[], before: string[]}} retracted - What retractSeededPin returned.
 * @param {object} [options] - followupsPath, lockTimeoutMs, lockDir.
 */
export async function restorePins(appNum, { pins, before }, options = {}) {
  const followupsPath = resolveFollowupsPath(options.followupsPath);
  await withFollowupsLock(followupsPath, () => {
    const content = existsSync(followupsPath) ? readFileSync(followupsPath, 'utf8') : null;
    const left = before.filter((line) => !pins.includes(line));
    if (pinLines(content, appNum).join('\n') !== left.join('\n')) return;
    writeFileAtomic(followupsPath, appendPins(content && withoutPins(content, appNum), before), { mode: existingMode(followupsPath) });
  }, { timeoutMs: options.lockTimeoutMs, lockDir: options.lockDir });
}

/**
 * Seed data/follow-ups.md with a pin directive for one Applied application.
 *
 * Silent-no-op-forever: once a pin or a follow-up table row exists
 * for `appNum`, subsequent calls return `{seeded:false, reason:'already-seeded'}`
 * without touching the file.
 *
 * @param {number} appNum
 * @param {object} [options]
 * @param {string} [options.date] - Explicit apply date (YYYY-MM-DD), already validated.
 * @param {string} [options.authoredNotes] - Notes to read for an apply date instead of the row. Set-status passes the text the user wrote, plus --note, because the row also holds status text it moved in.
 * @param {string} [options.statusChangeDate] - The day the row moved to Applied, see resolveAppliedDate.
 * @param {boolean} [options.assumeApplied] - Relax the Applied-status guard, for a caller that is
 *   about to make the row Applied and wants a truthful preview of what will happen.
 * @param {boolean} [options.dryRun] - Compute and report, but write nothing (no lock taken).
 * @param {string} [options.trackerPath]
 * @param {string} [options.followupsPath]
 * @param {string} [options.profilePath]
 * @param {string} [options.lockDir]
 * @param {number} [options.lockTimeoutMs]
 * @param {number} [options.lockRetryMs]
 * @param {number} [options.lockStaleMs]
 * @returns {Promise<object>}
 */
export async function seedFollowup(appNum, options = {}) {
  if (!Number.isInteger(appNum) || appNum <= 0) {
    throw new SeedError('USAGE', `Invalid appNum: ${appNum}`);
  }
  if (options.date != null && !isValidCalendarDate(options.date)) {
    throw new SeedError('INVALID_DATE', `the apply date must be a real calendar date in YYYY-MM-DD form: ${options.date}`);
  }

  if (!loadFollowupsEnabled(options.profilePath)) {
    return { seeded: false, appNum, pin: null, nextDate: null, reason: 'disabled', ...(options.dryRun ? { dryRun: true } : {}) };
  }

  const trackerPath = resolveTrackerPath(options.trackerPath);
  const followupsPath = resolveFollowupsPath(options.followupsPath);

  if (!existsSync(trackerPath)) {
    throw new SeedError('ROW_NOT_FOUND', `Tracker not found at ${trackerPath}`);
  }
  const rows = readTrackerRows(trackerPath);
  const row = rows.find(r => r.num === appNum);
  if (!row) {
    throw new SeedError('ROW_NOT_FOUND', `Application #${appNum} not found in ${trackerPath}`);
  }

  const normalized = normalizeStatus(row.status);
  if (normalized !== 'applied' && !options.assumeApplied) {
    throw new SeedError('NOT_APPLIED', `Application #${appNum} is not Applied (status: "${row.status.trim()}")`);
  }

  // appDateSource travels with the result so a caller can tell a measured apply
  // date from a proxy or a guess — the same contract followup-cadence.mjs and
  // company-history.mjs already expose.
  const datedRow = options.authoredNotes != null ? { ...row, notes: options.authoredNotes } : row;
  const { appliedDate, appDateSource } = resolveAppliedDate(datedRow, options.date, options.statusChangeDate);
  const cadence = resolveCadenceConfig({ profilePath: options.profilePath });
  const nextDate = addDays(parseDate(appliedDate), cadence.applied_first);
  const setDate = todayStr();
  const pin = formatPinLine(appNum, nextDate, setDate);

  if (options.dryRun) {
    const existingContent = existsSync(followupsPath) ? readFileSync(followupsPath, 'utf-8') : '';
    if (isAlreadySeeded(existingContent, appNum, new Set(rows.map(r => r.num)))) {
      return { seeded: false, appNum, pin: null, nextDate, appliedDate, appDateSource, setDate, reason: 'already-seeded', dryRun: true };
    }
    return { seeded: true, appNum, pin, nextDate, appliedDate, appDateSource, setDate, dryRun: true };
  }

  const lockDir = resolveLockDir(options.lockDir, followupsPath);
  const lock = await acquireFollowupsLock(lockDir, followupsPath, {
    timeoutMs: options.lockTimeoutMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS', 60_000),
    retryMs: options.lockRetryMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_RETRY_MS', 75),
    staleMs: options.lockStaleMs ?? envInt('CALLBACK_FOLLOWUPS_LOCK_STALE_MS', 10 * 60_000),
  });

  try {
    const existingContent = existsSync(followupsPath) ? readFileSync(followupsPath, 'utf-8') : null;
    if (existingContent != null && isAlreadySeeded(existingContent, appNum, new Set(rows.map(r => r.num)))) {
      return { seeded: false, appNum, pin: null, nextDate, appliedDate, appDateSource, setDate, reason: 'already-seeded' };
    }

    mkdirSync(dirname(followupsPath), { recursive: true });
    writeFileAtomic(followupsPath, appendPins(existingContent, [pin]), { mode: existingMode(followupsPath) });
    return { seeded: true, appNum, pin, nextDate, appliedDate, appDateSource, setDate };
  } finally {
    releaseOrWarn(lock);
  }
}
