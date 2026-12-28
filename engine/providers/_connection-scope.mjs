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
