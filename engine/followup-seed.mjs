/**
 * Gives a row that was marked Applied its next follow-up date, in data/follow-ups.md. It writes a pin
 * (`- next #<appNum> <date> (set <date>)`, read by followup-cadence.mjs) and never a table row, because a
 * table row says that a follow-up was sent. An application that has a pin or a logged follow-up is left alone.
 *
 * CALLBACK_FOLLOWUPS and CALLBACK_FOLLOWUPS_LOCK set the file and its lock; CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS,
 * _RETRY_MS and _STALE_MS set the lock's times.
 */

import { readFileSync, existsSync, mkdirSync, realpathSync, statSync } from 'fs';
import { join, dirname, basename, resolve, isAbsolute } from 'path';
import { createHash } from 'crypto';
import { acquireDirLock, releaseOrWarn } from './lib/dir-lock.mjs';
import { pathIsInside, writeFileAtomic } from './tracker-utils.mjs';
import { tmpdir } from 'os';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { localToday } from './lib/local-today.mjs';
import { parseDate } from './lib/parse-date.mjs';
import {
  resolveCadenceConfig,
  loadFollowupsEnabled,
  normalizeStatus,
  parseAppliedDate,
  parseFollowups,
  parseNextOverrides,
  addDays,
  isRealCalendarDate,
  parseRedirects,
  resolveRedirect,
} from './followup-cadence.mjs';
import { getCallbackRoot, canonicalizeTrackerPath, resolveTrackerPath as sharedResolveTrackerPath } from './path-resolver.mjs';

const CALLBACK = getCallbackRoot();

/** For a data/follow-ups.md that does not exist yet. */
export const FOLLOWUPS_HEADER = [
  '# Follow-ups',
  '',
  '| num | appNum | date | company | role | channel | contact | notes |',
  '|---|---|---|---|---|---|---|---|',
].join('\n');

const FOLLOWUPS_LOCK_PREFIX = 'callback-followups-';

/** Its `code` tells the caller what to do. */
export class SeedError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SeedError';
    this.code = code;
  }
}

/**
 * Whether the text is a real day. Date turns 2026-02-31 into a day in March, so the parsed date must read
 * the same again.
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
 * The day the application went out, and where that date comes from: the person's own word, "Applied
 * YYYY-MM-DD" in the notes, the day of the status change, the tracker's `date` column, today.
 * The `date` column is the day of the evaluation, so a follow-up can come too early, which the person
 * sees. Today is the last choice: it makes an old application look new, which nobody sees.
 *
 * @param {{num?: number, notes?: string, date?: string}} row - Parsed tracker row.
 * @param {string|null|undefined} explicitDate - The day the person says, already validated.
 * @param {string|null|undefined} [statusChangeDate] - The day a caller moved the row to Applied.
 * @returns {{appliedDate: string, appDateSource: 'explicit'|'notes'|'status-change'|'evaluation-date'|'today'}}
 * @throws {SeedError} INVALID_DATE when the notes carry an impossible date: the pin would say "null".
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
  // An empty or broken cell must not become a pin that says "null".
  const columnDate = String(row?.date ?? '').trim();
  if (isValidCalendarDate(columnDate)) {
    return { appliedDate: columnDate, appDateSource: 'evaluation-date' };
  }
  return { appliedDate: localToday(), appDateSource: 'today' };
}

/**
 * One pin line, as `parseNextOverrides` in followup-cadence.mjs reads it.
 * @param {number} appNum
 * @param {string} nextDate - YYYY-MM-DD
 * @param {string} setDate - YYYY-MM-DD
 * @returns {string}
 */
function formatPinLine(appNum, nextDate, setDate) {
  return `- next #${appNum} ${nextDate} (set ${setDate})`;
}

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

function isAlreadySeeded(content, appNum, liveNums) {
  if (!content) return false;
  // What stands under a removed duplicate counts for the row that stayed.
  const redirects = parseRedirects(content);
  const isMine = (n) => n === appNum || resolveRedirect(n, redirects, liveNums) === appNum;
  if ([...parseNextOverrides(content).keys()].some(isMine)) return true;
  return parseFollowups(content).some(entry => isMine(entry.appNum));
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
  // The folder's real path, so the key stays the same when the file is made.
  const lockPath = join(canonicalizeTrackerPath(dirname(followupsPath)), basename(followupsPath));
  const lockKey = createHash('sha256').update(lockPath).digest('hex').slice(0, 16);
  return resolveFollowupsLockDir(process.env.CALLBACK_FOLLOWUPS_LOCK, lockKey);
}

/**
 * The lock around reading, checking and writing data/follow-ups.md.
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
 * The file's permissions, or undefined when there is no file yet. writeFileAtomic makes a new file, and
 * without this a private follow-ups.md (0600) would become readable for others.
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

/**
 * Runs `fn` while holding the lock on a follow-ups file. The lock's folder comes from the file's path, so
 * other writers, like the web, must use this function: a folder worked out elsewhere locks nothing.
 * Not reentrant: starting a script that takes this lock from inside `fn` waits until the timeout.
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

/** Every line that sets the next day of a row. */
export function pinLines(content, appNum) {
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
 * Takes back the pin that seedFollowup wrote for a move into Applied that was undone. Otherwise a later
 * move into Applied finds the old pin and keeps its date.
 *
 * Only a pin that the seeder could have written goes: no note, set on or after the day of the move, and
 * due by the default cadence. The app also writes pins without a note, so the due date tells them apart.
 * Under the lock the row is read again, and a row that is Applied once more keeps its pin. `beforeWrite`
 * skips that, because the tracker still shows the old status.
 *
 * @param {number} appNum
 * @param {object} options
 * @param {string} options.since - YYYY-MM-DD the undone move into Applied was logged.
 * @param {string} [options.authoredNotes] - The row's notes, read for an Applied date.
 * @param {string} [options.trackerPath]
 * @param {string} [options.followupsPath]
 * @param {string} [options.profilePath] - profile.yml with cadence overrides.
 * @param {boolean} [options.beforeWrite] - The undo has not written the row yet, and holds the tracker lock.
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
 * Puts back the pins that retractSeededPin took out, in their order, because the last one counts. Pins that
 * changed since then are newer and stay.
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
 * Writes the pin for one application that was marked Applied. When it has a pin or a follow-up already,
 * nothing happens and the answer is `{seeded:false, reason:'already-seeded'}`.
 *
 * @param {number} appNum
 * @param {object} [options]
 * @param {string} [options.date] - Explicit apply date (YYYY-MM-DD), already validated.
 * @param {string} [options.authoredNotes] - Notes to read instead of the row's: the row also holds status text that set-status moved in.
 * @param {string} [options.statusChangeDate] - The day the row moved to Applied, see resolveAppliedDate.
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
  if (normalized !== 'applied') {
    throw new SeedError('NOT_APPLIED', `Application #${appNum} is not Applied (status: "${row.status.trim()}")`);
  }

  // Tells the caller a measured date from an inferred one.
  const datedRow = options.authoredNotes != null ? { ...row, notes: options.authoredNotes } : row;
  const { appliedDate, appDateSource } = resolveAppliedDate(datedRow, options.date, options.statusChangeDate);
  const cadence = resolveCadenceConfig({ profilePath: options.profilePath });
  const nextDate = addDays(parseDate(appliedDate), cadence.applied_first);
  const setDate = localToday();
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
