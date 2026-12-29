// What the reading of one board carries with it: the signal that stops it, and a meter of the time it waited for its turn.

import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/**
 * Runs `fn` with a signal, so that a board that ran out of time sends no more requests.
 *
 * @template T
 * @param {AbortSignal} signal
 * @param {() => T} fn
 * @param {PaceMeter} [paceMeter]
 * @returns {T}
 */
export function withAbortScope(signal, fn, paceMeter) {
  return storage.run({ signal, paceMeter }, fn);
}

/** @returns {AbortSignal | null} */
export function currentAbortSignal() {
  return storage.getStore()?.signal ?? null;
}

/**
 * @typedef {{ waitedMs: number, active: number, activeSince: number }} PaceMeter
 * The time spent waiting for a turn at a host (_host-pacing.mjs). It is added to the board's deadline, so waiting costs the
 * board nothing. `waitedMs` is what has ended, `active` counts the waits since `activeSince`. Waits at the same time count once.
 */
/** @returns {PaceMeter} */
export function createPaceMeter() {
  return { waitedMs: 0, active: 0, activeSince: 0 };
}

/**
 * Runs `wait` and adds its time to `meter`.
 *
 * @template T
 * @param {PaceMeter|null} meter
 * @param {() => Promise<T>} wait
 * @returns {Promise<T>}
 */
export async function meterWait(meter, wait) {
  if (!meter) return wait();
  if (meter.active++ === 0) meter.activeSince = Date.now();
  try {
    return await wait();
  } finally {
    if (--meter.active === 0) meter.waitedMs += Date.now() - meter.activeSince;
  }
}

/** With a wait that is still going on. @param {PaceMeter} meter */
export function paceMeterWaitedMs(meter) {
  return meter.waitedMs + (meter.active > 0 ? Date.now() - meter.activeSince : 0);
}

/** @returns {PaceMeter | null} */
export function currentPaceMeter() {
  return storage.getStore()?.paceMeter ?? null;
}

// For one board, all requests together: a hang that no single timeout catches must not hold a worker for the rest of the scan.
// A provider that needs longer says its own time (`boardTimeoutMs`).
export const BOARD_TIMEOUT_MS = 5 * 60_000;

// On a timeout the signal stops every request of the board. Without it the board would go on in the background, retry, and keep the process alive.
// Waiting for a slot of the host pacing does not count: a queued board must still get its own 429, which is what parks the source.
// Each hold ends and lets a request through, so the deadline stays finite.
export function boardScope(label, timeoutMs, fn) {
  const controller = new AbortController();
  const paceMeter = createPaceMeter();
  const run = () => withTimeout(fn(), timeoutMs, label, () => controller.abort(), () => paceMeterWaitedMs(paceMeter));
  return withAbortScope(controller.signal, run, paceMeter);
}

// How often the clock is looked at, and how late that look must be to mean that the computer slept (a closed lid).
const LOOK_MS = 10_000;
const SLEPT_MS = 10_000;

/**
 * The time that the computer slept does not count. `extraMs` is read each time the timer fires, and the deadline moves by it (boardScope: the time spent waiting for pacing).
 *
 * @param {Promise<any>} promise
 * @param {number} ms
 * @param {string} label
 * @param {(() => void)|null} [onTimeout]
 * @param {(() => number)|null} [extraMs]
 */
export function withTimeout(promise, ms, label, onTimeout = null, extraMs = null) {
  let timer;
  const startedAt = Date.now();
  let sleptMs = 0;
  const timeout = new Promise((_, reject) => {
    const wait = (remaining) => {
      const step = Math.min(remaining, LOOK_MS);
      const next = Date.now() + step;
      timer = setTimeout(() => {
        const late = Date.now() - next;
        if (late > SLEPT_MS) sleptMs += late;
        check();
      }, step);
    };
    const check = () => {
      const remaining = startedAt + ms + sleptMs + (extraMs?.() ?? 0) - Date.now();
      if (remaining > 0) return wait(remaining);
      onTimeout?.();
      reject(new Error(`${label}: timed out after ${Math.round(ms / 1000)}s`));
    };
    wait(ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
