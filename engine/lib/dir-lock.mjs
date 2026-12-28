// @ts-check
// The one lock between processes. Every core lock is this protocol with another path, owner stamp and timeout error.
// tests/lock-rm-contention.test.mjs fails when an acquire loop stands anywhere else.
//
//   Take:      mkdir "<path>.lock" is atomic. owner.json (pid, token) is then written with "wx", so our token never
//              lands in a lock that replaced ours in between.
//   Read back: another process can delete our lock just after the stamp, and no error tells us. So the stamp and the
//              identity of the directory are checked before the caller gets the lock.
//   Reclaim:   a lock is stale when its owner is dead, when its number belongs to a program that began later, or when it
//              is older than the computer's last start. Age decides only when there is no stamp, and never under
//              OWNERLESS_GRACE_MS: a new lock has no stamp yet.
//   Guard:     a reclaim stands behind a second directory, "<path>.lock.recover", and checks the identity again before
//              it deletes. Otherwise two callers judge one lock stale, and the second deletes the first one's new lock.
//   Release:   deletes only a directory that is still ours: the work can outlive the lock.
//
// "Could not look" is never "not there". On Windows a live lock is unreadable for a moment while others touch it
// (EPERM, EACCES, EBUSY), so it counts as held.

import { spawnSync } from 'child_process';
import { accessSync, constants, mkdirSync, rmSync, statSync, existsSync, writeFileSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { randomUUID } from 'crypto';
import os from 'os';

/** @typedef {import('fs').Stats} Stats */
/** @typedef {{dev?: number, ino?: number, birthtimeMs?: number}} DirIdentity */
/**
 * What one caller carries from one pass to the next.
 * @typedef {{token: string, attempts: number, staleRecovered: boolean,
 *   lastContentionError: NodeJS.ErrnoException | null,
 *   created: Stats | typeof GONE | null, onContention: () => void}} AttemptState
 */
/**
 * @typedef {{staleMs: number, owner?: object, onRecoverGuard?: () => void,
 *   removeLock?: (lockDir: string) => void}} AttemptOptions
 */
/**
 * @typedef {{lockDir: string, token: string, attempts: number, waitMs: number,
 *   staleRecovered: boolean, release: () => void}} DirLockHandle
 */

/**
 * @param {unknown} err
 * @returns {string | undefined}
 */
function errnoCode(err) {
  return /** @type {NodeJS.ErrnoException | null | undefined} */ (err)?.code;
}

// A test can widen this, so that the slow start of a child process does not age a lock out. Only a finite number above
// zero counts: a negative one would lower the floor, and Infinity would keep an abandoned lock for ever.
const configuredOwnerlessGraceMs = Number(process.env.CALLBACK_OWNERLESS_GRACE_MS);
export const OWNERLESS_GRACE_MS = Number.isFinite(configuredOwnerlessGraceMs) && configuredOwnerlessGraceMs > 0
  ? configuredOwnerlessGraceMs
  : 1_000;

// The absolute limit on waiting, as a multiple of timeoutMs, so a caller that tunes one tunes both.
const DEFAULT_MAX_WAIT_FACTOR = 10;

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** @param {number} ms */
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Our own stamp can be unreadable for a moment on Windows (a sharing violation), so it is read a few times.
const READBACK_RETRIES = 5;
const READBACK_RETRY_MS = 10;

/**
 * The stamp of a lock. `inspected` says whether a missing stamp is a fact.
 *
 * ENOENT is one: a new lock and the recover guard have no stamp. ENOTDIR is one too: a plain file at this path is a
 * leftover of an older kind of lock, and must age out. Any other error means that we could not look.
 *
 * @param {string} lockDir
 * @returns {{inspected: boolean, owner: any}} `owner` is the parsed stamp, unvalidated.
 */
function readLockOwner(lockDir) {
  let raw;
  try {
    raw = readFileSync(join(lockDir, 'owner.json'), 'utf-8');
  } catch (err) {
    const code = errnoCode(err);
    return { inspected: code === 'ENOENT' || code === 'ENOTDIR', owner: null };
  }
  try {
    return { inspected: true, owner: JSON.parse(raw) };
  } catch {
    // A torn stamp says nothing, so the age decides. Otherwise the lock would stay for ever.
    return { inspected: true, owner: null };
  }
}

/** @param {string} dir */
function statOrNull(dir) {
  try {
    return statSync(dir);
  } catch {
    return null;
  }
}

// The answer of a stat that found nothing. null means that it could not look, which proves nothing.
const GONE = Symbol('gone');
/** @param {string} dir */
function statForIdentity(dir) {
  try {
    return statSync(dir);
  } catch (err) {
    return errnoCode(err) === 'ENOENT' ? GONE : null;
  }
}

/**
 * Is `now` the directory that `created` was taken from? null when either look failed.
 * @param {Stats | typeof GONE | null} created
 * @param {Stats | typeof GONE | null} now
 * @returns {boolean | null}
 */
function sameAsCreated(created, now) {
  if (now === GONE) return false;
  if (created === GONE || created === null || now === null) return null;
  return sameLockDirectory(created, now);
}

/**
 * Some Windows volumes give 0 for every ino, so there the time of birth decides.
 * @param {DirIdentity} left
 * @param {DirIdentity} right
 * @returns {boolean}
 */
function sameLockDirectory(left, right) {
  return left.dev === right.dev && left.ino === right.ino
    && (left.ino !== 0 || left.birthtimeMs === right.birthtimeMs);
}

/**
 * Windows answers EPERM or EACCES, not only EEXIST, while another process creates or removes the directory. As a
 * failure it would kill a waiting writer and lose its line. A lack of permission that acquireDirLock() cannot see
 * before it waits ends as a timeout that names this error.
 * @param {unknown} err
 * @returns {err is NodeJS.ErrnoException}
 */
export function isMkdirContention(err) {
  const code = errnoCode(err);
  return code === 'EEXIST' || code === 'EPERM' || code === 'EACCES';
}

/**
 * Windows refuses to remove a directory while another process is inside it (mkdir, rm, a virus scanner).
 * @param {unknown} err
 * @returns {err is NodeJS.ErrnoException}
 */
export function isRmContention(err) {
  const code = errnoCode(err);
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'ENOTEMPTY';
}

/**
 * Removes a lock or a guard. What a contended rm leaves behind ages out later, so that is no error here.
 * @param {string} dir
 * @returns {boolean} false when the rm met contention and left it in place.
 */
export function rmLockArtifactSync(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (err) {
    if (isRmContention(err)) return false;
    throw err;
  }
}

/** @param {number} pid */
function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return errnoCode(err) === 'EPERM'; // exists, just not signalable by this user
  }
}

/** The two clocks can be some seconds apart. A longer margin would keep what a quick restart left behind. */
const START_MARGIN_MS = 5_000;

/**
 * A lock from before the computer started has no owner any more: its number now belongs to another program.
 * @param {string} lockDir
 * @returns {boolean} false also when nobody can say when the computer started, or how old the lock is.
 */
function isFromBeforeStart(lockDir) {
  try {
    const running = os.uptime() * 1000;
    return running > 0 && Date.now() - statSync(lockDir).mtimeMs > running + START_MARGIN_MS;
  } catch {
    return false;
  }
}

/** @type {Map<number, {began: number, at: number}>} */
const asked = new Map();
/**
 * When the program with this number began, in ms: on Linux since the start of the computer, which no change of the clock
 * moves, and elsewhere since 1970. NaN or 0 when nobody can say.
 * @param {number} pid
 * @returns {number}
 */
function beganAt(pid) {
  if (process.platform === 'linux') {
    // Field 22, in hundredths of a second. The name before it is in brackets and can have spaces and brackets of its own.
    try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').pop()?.split(' ')[19]) * 10; } catch { return NaN; }
  }
  const known = asked.get(pid);
  if (known && Date.now() - known.at < 60_000) return known.began; // Windows needs half a second to tell
  const [program, ...args] = process.platform === 'win32'
    ? ['powershell', '-NoProfile', '-NonInteractive', '-Command', `([DateTimeOffset](Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CreationDate).ToUnixTimeMilliseconds()`]
    : ['ps', '-o', 'lstart=', '-p', String(pid)];
  const { stdout } = spawnSync(program, args, { encoding: 'utf8', timeout: 5_000, windowsHide: true, env: { ...process.env, LC_ALL: 'C', TZ: 'UTC0' } });
  const began = process.platform === 'win32' ? Number(stdout) : Date.parse(`${stdout} UTC`);
  asked.set(pid, { began, at: Date.now() });
  return began;
}

/** The same for this program, from what it wrote down when it began. */
const ownStart = () => (process.platform === 'linux' ? beganAt(process.pid) : performance.timeOrigin);

/**
 * After a crash or a restart the number of the owner can go to another program, and that one always began later. Asked
 * only of a lock that stands for longer than a moment, and never guessed: without an answer it is held.
 * @param {string} lockDir
 * @param {{pid: number, began?: Record<string, number>}} owner
 * @returns {boolean}
 */
function isNumberOfAnother(lockDir, { pid, began }) {
  const start = began?.[process.platform];
  const made = statOrNull(lockDir)?.mtimeMs ?? Infinity;
  return Number.isFinite(start) && Date.now() - made > OWNERLESS_GRACE_MS && beganAt(pid) > Number(start) + START_MARGIN_MS;
}

// Only STALE allows a delete. VANISHED means that nothing was there when we looked, and somebody can have taken the lock
// since. LIVE means that somebody holds it, or that we could not tell.
export const RECOVER_STALE = 'stale';
export const RECOVER_VANISHED = 'vanished';
export const RECOVER_LIVE = 'live';

// The tokens of the handles this module gave out and did not get back. Our own pid proves nothing: a web server can
// leave a lock behind that no handle owns, and by its pid that lock would be held until the server restarts. Such a
// lock goes to the age rule. It is not deleted at once, because a second copy of this module in the same process has
// tokens that this set does not know.
/** @type {Set<string>} */
const activeTokens = new Set();

/**
 * @param {string} lockDir
 * @param {number} staleMs
 * @returns {typeof RECOVER_STALE | typeof RECOVER_VANISHED | typeof RECOVER_LIVE}
 */
export function lockRecoveryVerdict(lockDir, staleMs) {
  const { inspected, owner } = readLockOwner(lockDir);
  if (!inspected) return RECOVER_LIVE;
  if (owner?.pid) {
    if (!processIsAlive(owner.pid)) return RECOVER_STALE;
    if (activeTokens.has(owner.token)) return RECOVER_LIVE;
    if (owner.pid !== process.pid) return isFromBeforeStart(lockDir) || isNumberOfAnother(lockDir, owner) ? RECOVER_STALE : RECOVER_LIVE;
    // Our pid, but no handle of ours: fall through to the age rule.
  }
  try {
    return Date.now() - statSync(lockDir).mtimeMs > Math.max(staleMs, OWNERLESS_GRACE_MS)
      ? RECOVER_STALE
      : RECOVER_LIVE;
  } catch (err) {
    return errnoCode(err) === 'ENOENT' ? RECOVER_VANISHED : RECOVER_LIVE;
  }
}

/**
 * How a caller waits: with a jittered pause, and with a time limit for each holder. When the limit runs out but the
 * lock changed hands meanwhile, the caller goes on waiting, up to the absolute ceiling. The lock is no fair queue: a
 * waiter can still run out of luck.
 *
 * @param {string} lockDir - The lock directory this caller is waiting on.
 * @param {{timeoutMs: number, retryMs: number, deadline: number, hardDeadline?: number}} timing
 *   Without `hardDeadline` the ceiling is DEFAULT_MAX_WAIT_FACTOR x timeoutMs from now.
 * @returns {{backoffMs: () => number, holderStillWedged: () => boolean, noteWaiting: () => void, ceilingReached: () => boolean}}
 */
export function createLockWaitPolicy(lockDir, { timeoutMs, retryMs, deadline, hardDeadline }) {
  let perHolderDeadline = deadline;
  /** @type {string | null | undefined} */
  let lastFingerprint;

  const ceiling = hardDeadline ?? Date.now() + timeoutMs * DEFAULT_MAX_WAIT_FACTOR;
  // setTimeout(NaN) fires at once, so a wrong ceiling would spin without an error. Infinity is allowed: no ceiling.
  if (typeof ceiling !== 'number' || Number.isNaN(ceiling)) {
    throw new TypeError(
      `createLockWaitPolicy: hardDeadline must be a number or omitted, got ${String(hardDeadline)}`,
    );
  }

  // The jitter keeps the waiters from waking all at once. The pause ends at the nearer deadline: a longer one would take
  // the lock after the ceiling, or notice timeoutMs too late. Clamp it only here, because perHolderDeadline moves.
  const backoffMs = () => Math.max(0, Math.min(
    retryMs * (0.5 + Math.random()),
    ceiling - Date.now(),
    perHolderDeadline - Date.now(),
  ));

  // Every path that can time a caller out asks this, so a lock that is handed round never kills a waiter.
  const holderStillWedged = () => {
    if (Date.now() <= perHolderDeadline) return false;
    const fingerprint = lockFingerprint(lockDir);
    // Only a lock that we see, unchanged for a whole window, is stuck. null means that it was free or unreadable.
    if (fingerprint !== null && fingerprint === lastFingerprint) return true;
    lastFingerprint = fingerprint;
    perHolderDeadline = Date.now() + timeoutMs;
    return false;
  };

  // Taken at the first failed try. Otherwise the first window has nothing to compare with and is always extended.
  const noteWaiting = () => {
    if (lastFingerprint === undefined) lastFingerprint = lockFingerprint(lockDir);
  };

  // holderStillWedged() starts a new window at each change of hands, so without this the wait has no end.
  const ceilingReached = () => Date.now() > ceiling;

  return { backoffMs, holderStillWedged, noteWaiting, ceilingReached };
}

/**
 * Which holder has the lock now, or null when it is free or unreadable.
 * @param {string} lockDir
 * @returns {string | null}
 */
function lockFingerprint(lockDir) {
  try {
    const st = statSync(lockDir);
    const { owner } = readLockOwner(lockDir);
    return `${owner?.token ?? ''}|${st.ino}|${st.birthtimeMs}`;
  } catch {
    return null;
  }
}

/**
 * Thrown when a lock stays busy and the caller gave no `timeoutError`.
 */
export class DirLockTimeoutError extends Error {
  /**
   * @param {string} lockDir
   * @param {number} expiredMs
   */
  constructor(lockDir, expiredMs) {
    super(`lock timeout: ${lockDir} held > ${expiredMs}ms`);
    this.name = 'DirLockTimeoutError';
    this.code = 'LOCK_TIMEOUT';
    this.lockDir = lockDir;
  }
}

// How one pass can end. LOST_RACE: the lock we made was taken from us before we could hand it out.
const PASS_STAMPED = 'stamped';
const PASS_RECLAIMED = 'reclaimed';
const PASS_LOST_RACE = 'lost-race';
const PASS_BUSY = 'busy';

// A reclaim and a lost race each earn one more pass. After that somebody holds the lock.
const SYNC_MAX_PASSES = 3;

/**
 * One try: mkdir, then the stamp, or a guarded reclaim when the lock is there. Never sleeps.
 * After PASS_STAMPED the caller runs confirmStamp() before it hands out the lock.
 *
 * @param {string} lockDir
 * @param {AttemptState} state
 * @param {AttemptOptions} options
 * @returns {string} One of the PASS_* outcomes.
 */
function attemptDirLock(lockDir, state, options) {
  const { staleMs } = options;
  const recoverGuardDir = `${lockDir}.recover`;
  state.attempts++;

  try {
    mkdirSync(lockDir);
  } catch (err) {
    if (!isMkdirContention(err)) throw err;
    state.lastContentionError = err;
    state.onContention();

    let hasRecoverGuard = false;
    try {
      mkdirSync(recoverGuardDir);
      hasRecoverGuard = true;
    } catch (guardErr) {
      if (!isMkdirContention(guardErr)) throw guardErr;
      state.lastContentionError = guardErr;
      // EPERM and EACCES say that the guard is being made or removed right now, so its age means nothing.
      if (guardErr.code !== 'EEXIST') return PASS_BUSY;
      // A process that died with the guard would block every reclaim, so an old guard goes. Only when STALE: one that
      // vanished may be another caller's by now.
      if (lockRecoveryVerdict(recoverGuardDir, staleMs) === RECOVER_STALE) {
        rmLockArtifactSync(recoverGuardDir);
      }
    }

    if (hasRecoverGuard) {
      try {
        options.onRecoverGuard?.();
      } catch { /* an observational hook must never change acquisition */ }
      try {
        // The path can hold a new, live lock by the time we delete, so the judged directory must still be the one there.
        const judged = statOrNull(lockDir);
        if (judged && lockRecoveryVerdict(lockDir, staleMs) === RECOVER_STALE
          && sameLockDirectory(judged, statOrNull(lockDir) ?? {})) {
          if (rmLockArtifactSync(lockDir)) {
            state.staleRecovered = true;
            return PASS_RECLAIMED;
          }
        }
      } finally {
        rmLockArtifactSync(recoverGuardDir);
      }
    }
    return PASS_BUSY;
  }

  state.created = statForIdentity(lockDir);

  // A try of its own: the catch above would read EPERM from this write as contention, and wait for our own lock.
  try {
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
      pid: process.pid,
      token: state.token,
      started_at: new Date().toISOString(),
      began: { [process.platform]: ownStart() }, // by its system: a folder can be shared between two, and they count differently
      ...options.owner,
    }, null, 2), { flag: 'wx' });
  } catch (ownerErr) {
    // ENOENT: our directory was deleted. EEXIST: it was replaced, and that stamp is another holder's. Both are a lost
    // race. Do not delete here: the path may hold a live lock.
    const ownerCode = errnoCode(ownerErr);
    if (ownerCode === 'ENOENT' || ownerCode === 'EEXIST') return PASS_LOST_RACE;
    try {
      rmLockArtifactSync(lockDir);
    } catch {
      /* the leftover ages out, and the caller must learn why the stamp could not be written */
    }
    throw ownerErr;
  }

  return PASS_STAMPED;
}

/**
 * Is the lock still ours after the stamp? A generator, so that both entry points share the retries: it yields each pause.
 *
 * A stamp that cannot be read is not a lost lock. The caller would then wait for its own lock until it times out. So it
 * is read again, and at last the identity of the directory decides. Identity alone is not enough when the stamp can be
 * read: a file system can give a new directory the same inode.
 *
 * @param {string} lockDir
 * @param {AttemptState} state
 * @returns {Generator<number, boolean, void>} Yields pauses in ms; returns whether the lock is ours.
 */
function* confirmStamp(lockDir, state) {
  let readBack = readLockOwner(lockDir);
  for (let retry = 0; !readBack.inspected && retry < READBACK_RETRIES; retry++) {
    yield READBACK_RETRY_MS;
    readBack = readLockOwner(lockDir);
  }
  const identity = sameAsCreated(state.created, statForIdentity(lockDir));
  return readBack.inspected
    ? readBack.owner?.token === state.token && identity !== false
    : identity === true;
}

/**
 * @param {Generator<number, boolean, void>} steps
 * @returns {Promise<boolean>}
 */
async function settleAsync(steps) {
  let step = steps.next();
  while (!step.done) {
    await sleep(step.value);
    step = steps.next();
  }
  return step.value;
}

/**
 * @param {Generator<number, boolean, void>} steps
 * @returns {boolean}
 */
function settleSync(steps) {
  let step = steps.next();
  while (!step.done) {
    sleepSync(step.value);
    step = steps.next();
  }
  return step.value;
}

/**
 * @param {() => void} [onContention]
 * @returns {AttemptState}
 */
function newAttemptState(onContention = () => {}) {
  return { token: randomUUID(), attempts: 0, staleRecovered: false, lastContentionError: null, created: null, onContention };
}

/**
 * @param {string} lockDir
 * @param {AttemptState} state
 * @param {number} startedAt
 * @param {AttemptOptions} options
 * @returns {DirLockHandle}
 */
function lockHandle(lockDir, state, startedAt, options) {
  activeTokens.add(state.token);
  return {
    lockDir,
    token: state.token,
    attempts: state.attempts,
    waitMs: Date.now() - startedAt,
    staleRecovered: state.staleRecovered,
    release: createRelease(lockDir, state.token, options.removeLock),
  };
}

/**
 * Waits until the lock is held, and returns a handle with release().
 *
 * @param {string} lockDir - The lock directory itself (not the file it guards).
 * @param {object} options
 * @param {number} options.timeoutMs - How long ONE holder may block this caller. Longer while the lock changes hands
 *   (createLockWaitPolicy).
 * @param {number} options.retryMs - Mean delay between acquisition attempts (jittered).
 * @param {number} options.staleMs - Age threshold for a lock with no readable owner, floored at OWNERLESS_GRACE_MS.
 * @param {number} [options.maxWaitMs] - The end of all waiting, whatever happens. By default DEFAULT_MAX_WAIT_FACTOR x
 *   timeoutMs.
 * @param {object} [options.owner] - Extra owner.json fields, recorded for diagnostics.
 * @param {boolean} [options.createParent=false] - mkdir -p the lock's parent first.
 * @param {(info: {lockDir: string, expiredMs: number, owner: object|null, lastMkdirError: string|null, diagnosis: string}) => Error} [options.timeoutError]
 *   Builds the error thrown when the wait gives up. `expiredMs` is the bound that
 *   actually ran out; `diagnosis` is a ready-made " — owner=…" suffix.
 * @param {() => void} [options.onRecoverGuard] - Called each time this caller takes the recover guard (test ordering hook).
 * @param {(lockDir: string) => void} [options.removeLock] - Release's rm, injectable for fault tests.
 * @returns {Promise<{lockDir: string, token: string, attempts: number, waitMs: number, staleRecovered: boolean, release: () => void}>}
 */
export async function acquireDirLock(lockDir, options) {
  const { timeoutMs, retryMs, maxWaitMs } = options;
  const startedAt = Date.now();
  // Not raised to timeoutMs: a caller that asks for a lower ceiling means it.
  const hardDeadline = maxWaitMs === undefined ? undefined : startedAt + maxWaitMs;
  const ceilingMs = maxWaitMs ?? timeoutMs * DEFAULT_MAX_WAIT_FACTOR;

  const { backoffMs, holderStillWedged, noteWaiting, ceilingReached } = createLockWaitPolicy(lockDir, {
    timeoutMs, retryMs, deadline: startedAt + timeoutMs, hardDeadline,
  });
  const state = newAttemptState(noteWaiting);

  // The owner in the message tells a crowded lock (no owner, or a dead one) from a leftover that a failed release left
  // under a living process. `expiredMs` is the limit that ran out.
  const buildTimeoutError = (expiredMs = timeoutMs) => {
    /** @type {{lockDir: string, expiredMs: number, owner: object | null, lastMkdirError: string | null, diagnosis: string}} */
    const info = { lockDir, expiredMs, owner: null, lastMkdirError: null, diagnosis: '' };
    try {
      const { inspected, owner } = readLockOwner(lockDir);
      info.owner = owner
        ? { pid: owner.pid, alive: processIsAlive(owner.pid), started_at: owner.started_at, heldMs: Date.parse(owner.started_at) ? Date.now() - Date.parse(owner.started_at) : null }
        : {
          pid: null,
          alive: null,
          note: !inspected ? 'owner.json exists but could not be read'
            : existsSync(lockDir) ? 'lock exists with no owner.json'
              : 'lock vanished before it could be read',
        };
      info.diagnosis = ` — owner=${JSON.stringify(info.owner)}`;
      const lastContentionError = state.lastContentionError;
      if (lastContentionError && lastContentionError.code !== 'EEXIST') {
        info.lastMkdirError = lastContentionError.code ?? null;
        info.diagnosis += `, last mkdir error=${lastContentionError.code} on ${lastContentionError.path ?? '?'}`;
      }
    } catch { /* diagnosis must never mask the timeout it describes */ }
    return options.timeoutError ? options.timeoutError(info) : new DirLockTimeoutError(lockDir, expiredMs);
  };

  // A new install may have no data/ yet.
  if (options.createParent) mkdirSync(dirname(lockDir), { recursive: true });
  // Nobody holds a lock in a folder that is closed to us, and waiting for it would take minutes and end as "busy".
  accessSync(dirname(lockDir), constants.W_OK);

  for (;;) {
    // First and on every pass: the checks below do not run after each outcome.
    if (ceilingReached()) throw buildTimeoutError(ceilingMs);

    const outcome = attemptDirLock(lockDir, state, options);
    if (outcome === PASS_STAMPED) {
      if (await settleAsync(confirmStamp(lockDir, state))) return lockHandle(lockDir, state, startedAt, options);
      // Not ours any more: a lost race.
    } else if (outcome === PASS_RECLAIMED) {
      continue;
    }
    if (holderStillWedged()) throw buildTimeoutError();
    if (outcome !== PASS_BUSY) continue;
    await sleep(backoffMs());
  }
}

/**
 * Takes the lock if it can be had now, else returns null. For a caller that answers "busy", like a request handler.
 * A stale lock is reclaimed here too. The one wait is for an unreadable stamp of our own, 50 ms at most.
 *
 * @param {string} lockDir - The lock directory itself (not the file it guards).
 * @param {object} options
 * @param {number} options.staleMs - Age threshold for a lock with no readable owner, floored at OWNERLESS_GRACE_MS.
 * @param {object} [options.owner] - Extra owner.json fields, recorded for diagnostics.
 * @param {boolean} [options.createParent=false] - mkdir -p the lock's parent first.
 * @param {() => void} [options.onRecoverGuard] - Called each time this caller takes the recover guard (test ordering hook).
 * @param {(lockDir: string) => void} [options.removeLock] - Release's rm, injectable for fault tests.
 * @returns {{lockDir: string, token: string, attempts: number, waitMs: number, staleRecovered: boolean, release: () => void} | null}
 */
export function tryAcquireDirLockSync(lockDir, options) {
  const startedAt = Date.now();
  const state = newAttemptState();
  if (options.createParent) mkdirSync(dirname(lockDir), { recursive: true });
  for (let pass = 0; pass < SYNC_MAX_PASSES; pass++) {
    const outcome = attemptDirLock(lockDir, state, options);
    if (outcome === PASS_STAMPED && settleSync(confirmStamp(lockDir, state))) {
      return lockHandle(lockDir, state, startedAt, options);
    }
    if (outcome === PASS_BUSY) return null;
  }
  return null;
}

/**
 * The release() of a handle. A second call does nothing. After a throw it can be called again.
 *
 * It throws when nobody can tell whose lock it is, or when the rm fails for a real reason. A contended rm is no error:
 * the work is done, and the leftover ages out.
 *
 * @param {string} lockDir
 * @param {string} token
 * @param {(lockDir: string) => void} [removeLock]
 * @returns {() => void}
 */
function createRelease(lockDir, token, removeLock = (path) => rmSync(path, { recursive: true, force: true })) {
  let released = false;
  /** @type {Stats | null} */
  let verifiedDir = null;
  // Also after a contended rm: the handle no longer holds the lock, so its token stops counting as live.
  const finish = () => {
    released = true;
    activeTokens.delete(token);
  };
  return function release() {
    if (released) return;
    if (verifiedDir) {
      // An earlier call failed to remove the lock, and may have deleted owner.json. So a missing stamp proves nothing.
      let currentDir;
      try {
        currentDir = statSync(lockDir);
      } catch (err) {
        if (errnoCode(err) === 'ENOENT') {
          finish();
          return;
        }
        throw err;
      }
      if (!sameLockDirectory(verifiedDir, currentDir)) {
        finish();
        return;
      }
      const { owner } = readLockOwner(lockDir);
      if (owner && owner.token !== token) {
        finish();
        return;
      }
      if (!owner && existsSync(join(lockDir, 'owner.json'))) {
        throw new Error(`Cannot verify lock ownership at ${lockDir}`);
      }
    } else {
      let beforeRead;
      try {
        beforeRead = statSync(lockDir);
      } catch (err) {
        if (errnoCode(err) === 'ENOENT') {
          finish();
          return;
        }
        throw err;
      }
      const { owner } = readLockOwner(lockDir);
      if (owner?.token !== token) {
        if (owner) {
          finish(); // reclaimed by someone else
          return;
        }
        throw new Error(`Cannot verify lock ownership at ${lockDir}`);
      }
      const afterRead = statSync(lockDir);
      if (!sameLockDirectory(beforeRead, afterRead)) {
        finish(); // swapped underneath us
        return;
      }
      verifiedDir = afterRead;
    }
    try {
      removeLock(lockDir);
    } catch (rmErr) {
      if (!isRmContention(rmErr)) throw rmErr;
    }
    finish();
  };
}

/**
 * Releases from a `finally`, where a throw would hide the caller's own result. Nobody tries this handle again, so its
 * token is dropped: otherwise a leftover would count as held until this process ends.
 *
 * @param {DirLockHandle} lock
 */
export function releaseOrWarn(lock) {
  try {
    lock.release();
  } catch (err) {
    activeTokens.delete(lock.token);
    console.error(`Warning: lock cleanup failed at ${lock.lockDir}: ${/** @type {Error} */ (err).message}`);
  }
}
