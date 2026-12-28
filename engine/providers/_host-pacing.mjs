/**
 * One request rate for each family of hosts that share a limit. Every Workday company has its own host name, but one
 * Cloudflare edge limits the client for all of them, so the cap per host name in scan.mjs is not enough.
 *
 * All requests to a family take turns. A rate-limit answer anywhere in the family doubles the pause and holds every
 * request until the Retry-After, or a default time, has passed. A run of successes halves the pause again.
 *
 * Nothing is paced until a scan calls configureHostPacing() with `host_pacing` from portals.yml. Workday has no default
 * rate, because 60 a minute met as many challenges as no pacing at all.
 */

import { currentAbortSignal, currentPaceMeter, meterWait } from './_connection-scope.mjs';

/**
 * `defaultRequestsPerMinute` is the rate when portals.yml sets none. `extraRateLimitStatuses` are the answers that mean a
 * rate limit here, besides 429 and a Cloudflare challenge.
 *
 * Workday: myworkdaysite.com is its other public host for the same API.
 * Greenhouse: 429 without a Retry-After, and under load also 403. 7 requests a second were fine, 10 were not.
 * Stapply: 12 a second were fine. Hundreds at once got the address blocked (403, no Retry-After).
 */
const HOST_FAMILIES = Object.freeze([
  Object.freeze({
    id: 'workday',
    test: (host) => /(^|\.)myworkdayjobs\.com$/i.test(host) || /(^|\.)myworkdaysite\.com$/i.test(host),
  }),
  Object.freeze({
    id: 'greenhouse',
    test: (host) => host === 'boards-api.greenhouse.io',
    defaultRequestsPerMinute: 360,
    extraRateLimitStatuses: Object.freeze([403]),
  }),
  Object.freeze({
    id: 'stapply',
    test: (host) => host === 'storage.stapply.ai',
    defaultRequestsPerMinute: 720,
  }),
]);

// The hold after a 429 or a challenge without a usable Retry-After.
const DEFAULT_COOLDOWN_MS = 30_000;
// A hostile or misconfigured Retry-After must not stall a scan for an hour.
const MAX_COOLDOWN_MS = 5 * 60_000;
// The adaptive interval never grows past base x this.
const MAX_BACKOFF_FACTOR = 8;
// Consecutive successes before the interval halves back toward base.
const RECOVER_AFTER = 20;

// The longest delay of setTimeout. A longer one fires after 1 ms, so defaultSleep waits in steps.
export const MAX_TIMER_MS = 2_147_483_647;

export function defaultSleep(ms, signal, setTimer = setTimeout) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    let left = ms;
    let timer;
    const step = () => {
      if (left <= 0) return done();
      const chunk = Math.min(left, MAX_TIMER_MS);
      left -= chunk;
      timer = setTimer(step, chunk);
    };
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    }
    signal?.addEventListener?.('abort', done, { once: true });
    step();
  });
}

/**
 * A scheduler with a shortest time between two requests, which grows after a rate limit.
 *
 * @param {{
 *   requestsPerMinute: number,
 *   now?: () => number,
 *   sleep?: (ms: number, signal?: AbortSignal|null) => Promise<void>,
 *   cooldownMs?: number,
 *   maxCooldownMs?: number,
 *   maxBackoffFactor?: number,
 *   recoverAfter?: number,
 * }} options
 */
export function createPacer({
  requestsPerMinute,
  now = () => Date.now(),
  sleep = defaultSleep,
  cooldownMs = DEFAULT_COOLDOWN_MS,
  maxCooldownMs = MAX_COOLDOWN_MS,
  maxBackoffFactor = MAX_BACKOFF_FACTOR,
  recoverAfter = RECOVER_AFTER,
}) {
  if (!(requestsPerMinute > 0)) throw new RangeError(`requestsPerMinute must be > 0, got ${requestsPerMinute}`);
  const baseIntervalMs = 60_000 / requestsPerMinute;
  let intervalMs = baseIntervalMs;
  let nextAt = -Infinity;
  let successStreak = 0;
  let holdUntil = -Infinity;
  // Goes up with every new hold, so that a waiting caller notices one.
  let holdSeq = 0;
  const stats = { requests: 0, delayed: 0, waitedMs: 0, rateLimited: 0, maxIntervalMs: baseIntervalMs };

  return {
    baseIntervalMs,
    get intervalMs() { return intervalMs; },
    /**
     * Take the next slot and wait for it. The slot is taken at once, so callers go in the order they came.
     *
     * @param {AbortSignal|null} [signal] - Ends the wait early (board watchdog).
     * @returns {Promise<number>} Milliseconds waited.
     */
    async acquire(signal = null) {
      if (signal?.aborted) return 0;
      stats.requests++;
      let waited = 0;
      for (;;) {
        const seq = holdSeq;
        const t = now();
        const slot = Math.max(t, nextAt);
        nextAt = slot + intervalMs;
        const wait = slot - t;
        if (wait > 0) {
          if (waited === 0) stats.delayed++;
          stats.waitedMs += wait;
          waited += wait;
          await sleep(wait, signal);
        }
        // A hold began while this caller slept: take a new slot after it.
        if (signal?.aborted || seq === holdSeq || now() >= holdUntil) return waited;
      }
    },
    onSuccess() {
      successStreak++;
      if (successStreak >= recoverAfter && intervalMs > baseIntervalMs) {
        intervalMs = Math.max(baseIntervalMs, intervalMs / 2);
        successStreak = 0;
      }
    },
    /**
     * Slow the family down and hold it for a while.
     *
     * @param {number|null} [retryAfterMs]
     */
    onRateLimited(retryAfterMs = null) {
      stats.rateLimited++;
      // The answer to a request from before the hold must not slow the family twice. A later Retry-After still moves the
      // end of the hold.
      if (now() < holdUntil) {
        if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
          const until = now() + Math.min(retryAfterMs, maxCooldownMs);
          if (until > holdUntil) {
            holdUntil = until;
            holdSeq++;
            nextAt = Math.max(nextAt, holdUntil);
          }
        }
        return;
      }
      successStreak = 0;
      intervalMs = Math.min(intervalMs * 2, baseIntervalMs * maxBackoffFactor);
      stats.maxIntervalMs = Math.max(stats.maxIntervalMs, intervalMs);
      const hold = Number.isFinite(retryAfterMs) && retryAfterMs >= 0
        ? Math.min(Math.max(retryAfterMs, intervalMs), maxCooldownMs)
        : cooldownMs;
      holdUntil = now() + hold;
      holdSeq++;
      nextAt = Math.max(nextAt, holdUntil);
    },
    stats() { return { ...stats, intervalMs }; },
  };
}

/** @type {Map<string, ReturnType<typeof createPacer>>} */
let pacers = new Map();

/**
 * One `requests_per_minute` from portals.yml. A missing or bad value gives `fallback` (null: no pacing).
 *
 * @param {unknown} raw
 * @param {(msg: string) => void} [warn]
 * @param {string} [family]
 * @param {number|null} [fallback]
 */
export function resolveRequestsPerMinute(raw, warn = () => {}, family = '', fallback = null) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  if (typeof raw !== 'boolean') {
    const n = Number(raw);
    // A tiny positive rate can still give an infinite interval (60_000 / 1e-305).
    if (Number.isFinite(n) && n > 0 && Number.isFinite(60_000 / n)) return n;
  }
  const outcome = fallback === null ? `${family} is NOT paced this run` : `${family} uses its default of ${fallback}/min this run`;
  warn(`host_pacing.${family}.requests_per_minute must be a positive number, got ${JSON.stringify(raw)}; ${outcome}`);
  return fallback;
}

/**
 * Turn pacing on for every family that has a rate. Replaces what was set before.
 *
 * @param {Record<string, { requests_per_minute?: number }>|null|undefined} config - portals.yml `host_pacing`.
 * @param {{ now?: () => number, sleep?: Function, warn?: (msg: string) => void, only?: string[] }} [deps]
 *   `only` names the families to pace.
 */
export function configureHostPacing(config = {}, deps = {}) {
  const { warn = () => {}, only = null, ...clock } = deps;
  pacers = new Map();
  for (const family of HOST_FAMILIES) {
    if (only && !only.includes(family.id)) continue;
    const fallback = 'defaultRequestsPerMinute' in family ? family.defaultRequestsPerMinute : null;
    const rpm = resolveRequestsPerMinute(config?.[family.id]?.requests_per_minute, warn, family.id, fallback);
    if (rpm !== null) pacers.set(family.id, createPacer({ requestsPerMinute: rpm, ...clock }));
  }
  return Object.fromEntries([...pacers].map(([id, p]) => [id, 60_000 / p.baseIntervalMs]));
}

/** Turn pacing off (tests). */
export function resetHostPacing() {
  pacers = new Map();
}

/** @returns {string|null} The family id a hostname belongs to. */
export function hostFamily(host) {
  const h = String(host || '').toLowerCase();
  for (const family of HOST_FAMILIES) if (family.test(h)) return family.id;
  return null;
}

/** @returns {ReturnType<typeof createPacer>|null} The active pacer for a hostname, if pacing is on. */
export function pacerForHost(host) {
  const id = hostFamily(host);
  return id ? pacers.get(id) ?? null : null;
}

/**
 * Whether this family counts the status as a rate limit. The caller checks 429 and a Cloudflare challenge itself.
 *
 * @param {string} host
 * @param {unknown} status
 */
export function isFamilyRateLimitStatus(host, status) {
  const h = String(host || '').toLowerCase();
  const family = HOST_FAMILIES.find((f) => f.test(h));
  return Boolean(family && 'extraRateLimitStatuses' in family && family.extraRateLimitStatuses.includes(/** @type {number} */ (status)));
}

/** Waits for a slot when `host` is in a paced family. The pace meter counts the wait while it runs. */
export async function paceHost(host) {
  const pacer = pacerForHost(host);
  if (pacer) await meterWait(currentPaceMeter(), () => pacer.acquire(currentAbortSignal()));
  return pacer;
}

/** @returns {Record<string, object>} Per-family pacing counters for the run summary. */
export function hostPacingStats() {
  return Object.fromEntries([...pacers].map(([id, p]) => [id, p.stats()]));
}
