// @ts-check
/**
 * A cache and a pace for DNS lookups. `fetch()` looks a name up again for every connection, so a scan with many requests
 * at once asks thousands of times, and a resolver with a limit (a Pi-hole allows 1000 a minute) then stops answering
 * the whole computer. Lookups of one name that run at the same time therefore share one answer.
 *
 * It replaces `dns.lookup`, which `net.connect` reads at the moment of the call, so importing this file once covers every
 * request. `dns/promises` has its own lookup and is not covered: checks that must ask the resolver again use that one.
 * The patch also carries the address guard of _ip-guard.mjs.
 *
 * Read when the file is imported:
 *   - `CALLBACK_NO_DNS_CACHE=1` turns all of it off: the cache, the pace and the address guard.
 *   - `CALLBACK_DNS_LOOKUPS_PER_MIN` is the most lookups a minute (400; `0` keeps only the cache).
 */

import dns from 'node:dns';
import { inProviderFetch, isTrustedProxyLookup, isBlockedAddress, blockedAddressError } from './_ip-guard.mjs';

/**
 * The resolver itself refused or failed. ENOTFOUND is not here: "no such host" is an answer, and must not be kept, so
 * that a new tenant is found. ETIMEOUT is not here either, because a slow resolver gives it too.
 */
export const RESOLVER_FAILURE_CODES = new Set([
  'ENOTIMP', // dns.NOTIMP, what a Pi-hole answers over its limit
  'EREFUSED', // dns.REFUSED
  'ESERVFAIL', // dns.SERVFAIL
  'EAI_AGAIN', // temporary failure of getaddrinfo
]);

/**
 * `fetch()` hides the real error in `.cause`, so the chain is followed, five steps at most: a cause can point to itself.
 *
 * @param {unknown} err
 * @returns {boolean}
 */
export function isResolverFailure(err) {
  for (let e = err, depth = 0; e && typeof e === 'object' && depth < 5; e = e.cause, depth++) {
    if (RESOLVER_FAILURE_CODES.has(/** @type {any} */ (e).code)) return true;
  }
  return false;
}

const DEFAULT_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_ENTRIES = 512;
// Long enough to stop every worker from asking a refusing resolver again, short enough to notice that it is back.
const DEFAULT_NEGATIVE_TTL_MS = 30_000;
// Node asks for an A and an AAAA record each time, so this is about 800 questions a minute, under a Pi-hole's 1000.
const DEFAULT_LOOKUPS_PER_MIN = 400;
// As many as scan-ats-full.mjs has workers, so a start is not slowed down.
const DEFAULT_BURST = 20;
// setTimeout turns anything longer into 1 ms, and the wait would become a busy loop.
const MAX_TIMER_MS = 2_147_483_647;

/**
 * A token bucket: `capacity` calls at once, then `ratePerMin`. The cache does nothing for boards where every tenant has
 * a host of its own (workday), so there only the pace helps.
 *
 * @param {object} [options]
 * @param {number} [options.ratePerMin] - Must be > 0.
 * @param {number} [options.capacity] - Burst size, in tokens.
 * @param {() => number} [options.now] - For tests.
 * @param {(fn: Function, ms: number) => void} [options.setTimer] - For tests.
 * @returns {{ take: (fn: Function) => void, pending: number, stats: () => { delayed: number, waitedMs: number } }}
 */
export function createTokenBucket(options = {}) {
  const ratePerMin = options.ratePerMin ?? DEFAULT_LOOKUPS_PER_MIN;
  const capacity = options.capacity ?? DEFAULT_BURST;
  const now = options.now ?? Date.now;
  const setTimer = options.setTimer ?? setTimeout;

  // A rate of zero would make every lookup wait for ever.
  if (!Number.isFinite(ratePerMin) || ratePerMin <= 0) {
    throw new RangeError(`ratePerMin must be a finite number > 0, got ${ratePerMin}`);
  }
  if (!Number.isFinite(capacity) || capacity < 1) {
    throw new RangeError(`capacity must be a finite number >= 1, got ${capacity}`);
  }

  const tokensPerMs = ratePerMin / 60_000;
  let tokens = capacity;
  let lastRefill = now();
  /** @type {{ fn: Function, queuedAt: number }[]} */
  const queue = [];
  let timerPending = false;
  let delayed = 0;
  let waitedMs = 0;

  function refill() {
    const t = now();
    tokens = Math.min(capacity, tokens + (t - lastRefill) * tokensPerMs);
    lastRefill = t;
  }

  function schedule() {
    if (timerPending || queue.length === 0) return;
    timerPending = true;
    // At least 1 ms, or a part of a token left over makes a busy loop.
    setTimer(pump, Math.min(MAX_TIMER_MS, Math.max(1, Math.ceil((1 - tokens) / tokensPerMs))));
  }

  function pump() {
    timerPending = false;
    refill();
    try {
      while (queue.length > 0 && tokens >= 1) {
        tokens -= 1;
        const { fn, queuedAt } = /** @type {{ fn: Function, queuedAt: number }} */ (queue.shift());
        delayed++;
        waitedMs += now() - queuedAt;
        fn();
      }
    } finally {
      schedule();
    }
  }

  return {
    /**
     * First come, first served. The queue has no limit of its own: it holds one entry for each open connection at most.
     *
     * @param {Function} fn
     * @returns {void}
     */
    take(fn) {
      refill();
      if (queue.length === 0 && tokens >= 1) {
        tokens -= 1;
        fn();
        return;
      }
      queue.push({ fn, queuedAt: now() });
      schedule();
    },
    /** @returns {number} */
    get pending() { return queue.length; },
    /** @returns {{ delayed: number, waitedMs: number }} */
    stats() { return { delayed, waitedMs }; },
  };
}

/**
 * @param {Function} realLookup - The underlying `dns.lookup`.
 * @param {object} [options]
 * @param {number} [options.ttlMs]
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now] - For tests.
 * @param {number} [options.lookupsPerMin] - 0 turns the pace off.
 * @param {number} [options.burst]
 * @param {(fn: Function, ms: number) => void} [options.setTimer] - For tests.
 * @returns {Function} A drop-in replacement for `dns.lookup`.
 */
export function createCachedLookup(realLookup, options = {}) {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const lookupsPerMin = options.lookupsPerMin ?? DEFAULT_LOOKUPS_PER_MIN;
  const bucket = lookupsPerMin > 0
    ? createTokenBucket({
      ratePerMin: lookupsPerMin,
      capacity: options.burst ?? DEFAULT_BURST,
      now,
      setTimer: options.setTimer,
    })
    : null;

  /** @type {Map<string, { expires: number, args: any[] }>} */
  const cache = new Map();
  /** @type {Map<string, Function[]>} */
  const inflight = new Map();

  /**
   * Keeps an address that is not public from the connection. It wraps the callback and not the resolver, because the cache
   * can hold an address that was looked up outside a provider request and never checked. Only for provider requests:
   * everything else in the process must still reach this computer.
   */
  function guarded(hostname, callback) {
    if (!inProviderFetch()) return callback;
    return (err, ...rest) => {
      if (err) return callback(err, ...rest);
      // all:true gives one list of {address, family}, otherwise (address, family).
      const addresses = Array.isArray(rest[0])
        ? rest[0].map((entry) => entry && entry.address)
        : [rest[0]];
      const bad = addresses.find((address) => isBlockedAddress(address));
      if (bad !== undefined && !isTrustedProxyLookup(hostname)) return callback(blockedAddressError(hostname, bad, addresses));
      return callback(err, ...rest);
    };
  }

  function cachedLookup(hostname, options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    callback = guarded(hostname, callback);
    // dns.lookup also takes a bare family number.
    const opts = typeof options === 'number' ? { family: options } : (options ?? {});
    const key = `${hostname}|${opts.family ?? 0}|${opts.all ? 1 : 0}|${opts.hints ?? 0}|${opts.verbatim ?? ''}`;

    const hit = cache.get(key);
    if (hit && hit.expires > now()) {
      // Not at once: net.connect counts on the callback coming after lookup() returns.
      process.nextTick(callback, ...hit.args);
      return;
    }

    // The workers of a scan start together, so without this each of them would miss the cache and ask the resolver.
    const waiting = inflight.get(key);
    if (waiting) {
      waiting.push(callback);
      return;
    }
    inflight.set(key, [callback]);

    // Only the first caller for a name costs a token. The name stays in `inflight` while it waits, so later callers join it.
    const resolve = () => realLookup(hostname, opts, (err, ...rest) => {
      const callbacks = inflight.get(key) ?? [];
      inflight.delete(key);

      // A refusal is kept for a short time: without that every worker asks again, and the refusals never stop. Any other
      // error, "no such host" above all, is not kept.
      const ttl = err ? (isResolverFailure(err) ? negativeTtlMs : 0) : ttlMs;
      if (ttl > 0) {
        // The oldest goes first.
        if (cache.size >= maxEntries) cache.delete(cache.keys().next().value);
        cache.set(key, { expires: now() + ttl, args: err ? [err] : [null, ...rest] });
      }

      for (const cb of callbacks) cb(err, ...rest);
    });

    if (bucket) bucket.take(resolve); else resolve();
  }

  // util.promisify reads a hidden symbol on dns.lookup, and would lose the address family without it.
  for (const sym of Object.getOwnPropertySymbols(realLookup)) {
    cachedLookup[sym] = realLookup[sym];
  }

  /** @returns {{ delayed: number, waitedMs: number }} */
  cachedLookup.pacingStats = () => (bucket ? bucket.stats() : { delayed: 0, waitedMs: 0 });

  return cachedLookup;
}

/**
 * A value we cannot read warns and takes the default: this runs while every scanner starts, and must not stop it.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {number} Lookups per minute; 0 turns the pace off.
 */
export function lookupsPerMinFromEnv(env = process.env) {
  const raw = env.CALLBACK_DNS_LOOKUPS_PER_MIN;
  // Trimmed first: Number(' ') is 0, and that would turn the pace off.
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_LOOKUPS_PER_MIN;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(
      `⚠ CALLBACK_DNS_LOOKUPS_PER_MIN=${raw} is not a non-negative number — `
      + `using the default ${DEFAULT_LOOKUPS_PER_MIN} lookups/min`,
    );
    return DEFAULT_LOOKUPS_PER_MIN;
  }
  return n;
}

/** @type {{ pacingStats: () => { delayed: number, waitedMs: number } } | null} */
let patched = null;

/**
 * Without the patch there is no address guard either.
 *
 * @returns {boolean}
 */
export function dnsLookupPatched() {
  return Boolean(patched);
}

/** @returns {{ delayed: number, waitedMs: number }} All 0 without the patch. */
export function dnsPacingStats() {
  return patched ? patched.pacingStats() : { delayed: 0, waitedMs: 0 };
}

if (process.env.CALLBACK_NO_DNS_CACHE !== '1') {
  patched = createCachedLookup(dns.lookup, { lookupsPerMin: lookupsPerMinFromEnv() });
  dns.lookup = patched;
}
