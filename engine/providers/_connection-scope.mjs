// engine/providers/_connection-scope.mjs — what one unit of work (one board in a
// sweep) carries with it: the signal that aborts it, and the meter of the time
// it waited for its turn.

import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/**
 * Run `fn` carrying a board-level abort signal, so a timed-out board stops
 * issuing requests.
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

/**
 * The board-level abort signal for the unit of work currently running, if any.
 * @returns {AbortSignal | null}
 */
export function currentAbortSignal() {
  return storage.getStore()?.signal ?? null;
}

/**
 * @typedef {{ waitedMs: number, active: number, activeSince: number }} PaceMeter
 * Wall-clock time the unit of work has spent waiting for a host-pacing slot
 * (engine/providers/_host-pacing.mjs). A sweep's board watchdog adds it to its
 * deadline, so time spent in the pacer queue never uses up the board's budget.
 * `waitedMs` holds finished waits; `active` counts waits in progress, which
 * started at `activeSince`. Overlapping waits of one board count once.
 */

/** @returns {PaceMeter} */
export function createPaceMeter() {
  return { waitedMs: 0, active: 0, activeSince: 0 };
}

/**
 * Run `wait` and record its wall-clock time on `meter`.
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

/**
 * Milliseconds waited so far, including a wait still in progress.
 * @param {PaceMeter} meter
 */
export function paceMeterWaitedMs(meter) {
  return meter.waitedMs + (meter.active > 0 ? Date.now() - meter.activeSince : 0);
}

/**
 * The pace meter of the unit of work currently running, if any.
 * @returns {PaceMeter | null}
 */
export function currentPaceMeter() {
  return storage.getStore()?.paceMeter ?? null;
}
