// HTTP helpers shared by the providers. scan.mjs never loads a file whose name starts with _ as a provider.

import './_dns-cache.mjs'; // memoize dns.lookup process-wide (see that file)
import { AsyncResource } from 'node:async_hooks';
import { isIP } from 'node:net';
import { DEFAULT_USER_AGENT } from '../user-agent.mjs';
import { isCloudflareChallenge } from '../lib/refusal.mjs';
import { providerFetchContext, isBlockedAddress, blockedAddressError } from './_ip-guard.mjs';
import { currentAbortSignal } from './_connection-scope.mjs';
import { cachedText } from './_http-cache.mjs';
import { isFamilyRateLimitStatus, paceHost } from './_host-pacing.mjs';

/** @typedef {import('./_types.js').Context} Context */
/** @typedef {import('./_types.js').FetchOptions} FetchOptions */
/**
 * An `Error` with what a non-2xx response carried. `location` is only set under `redirect: 'manual'`.
 * `attempts` is the number of requests really made.
 *
 * @typedef {Error & { status?: number, body?: string, retryAfter?: (string | null), location?: (string | null), attempts?: number }} HttpError
 */

const MAX_TIMER_MS = 2_147_483_647; // setTimeout rewrites anything above this to 1ms

/**
 * The time limit for one request. A board that sends its whole list in one answer can need more than 10 s.
 * setTimeout turns a delay outside 1..MAX_TIMER_MS into 1 ms, which would abort every request, so such a value is unusable.
 *
 * @param {unknown} raw - The value of CALLBACK_HTTP_TIMEOUT_MS.
 * @param {number} [fallback=10_000] - Used when `raw` is unusable.
 * @returns {number} Milliseconds.
 */
export function resolveDefaultTimeoutMs(raw, fallback = 10_000) {
  if (raw === undefined || raw === null || typeof raw === 'boolean' || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_TIMER_MS) return fallback;
  return parsed;
}

let proxyAgent;
let proxySignature;

async function proxyFor(url) {
  if (process.env.CALLBACK_TRUST_PROXY_EGRESS !== '1') return { dispatcher: undefined, proxyHost: undefined };
  const target = new URL(url);
  const httpProxy = process.env.http_proxy || process.env.HTTP_PROXY || '';
  const httpsProxy = process.env.https_proxy || process.env.HTTPS_PROXY || httpProxy;
  const noProxy = process.env.no_proxy || process.env.NO_PROXY || '';
  const proxyUrl = target.protocol === 'https:' ? httpsProxy : httpProxy;
  if (!proxyUrl) return { dispatcher: undefined, proxyHost: undefined };
  for (const configuredProxy of [httpProxy, httpsProxy]) {
    if (!configuredProxy) continue;
    const parsed = new URL(configuredProxy);
    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const isLoopback = host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
    if ((parsed.username || parsed.password) && parsed.protocol !== 'https:' && !isLoopback) {
      throw new Error('Proxy URLs containing credentials must use HTTPS to protect proxy authentication.');
    }
  }
  const proxyHost = new URL(proxyUrl).hostname.replace(/^\[|\]$/g, '');
  // The agent honours NO_PROXY. A direct NO_PROXY request still goes through the DNS guard.
  const signature = [process.env.http_proxy, process.env.HTTP_PROXY, process.env.https_proxy,
    process.env.HTTPS_PROXY, process.env.no_proxy, process.env.NO_PROXY].join('\0');
  // Loaded only when a proxy is set and trusted, so an installation without undici still works.
  const { EnvHttpProxyAgent, fetch: undiciFetch } = await import('undici').catch((cause) => {
    throw new Error('Trusted proxy egress requires undici; run npm install in the Callback directory, then retry.', { cause });
  });
  if (signature !== proxySignature) {
    // Every request goes through a CONNECT tunnel. undici 8 no longer does that by itself for http:// addresses.
    proxyAgent = new EnvHttpProxyAgent({ httpProxy, httpsProxy, noProxy, proxyTunnel: true });
    proxySignature = signature;
  }
  return { dispatcher: proxyAgent, proxyHost, fetchImpl: undiciFetch };
}

/**
 * Fetch with a time limit, inside the provider context, so that the patched DNS lookup checks the addresses it resolves.
 * `consume` reads the body while the timer still runs.
 *
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @param {(res: Response) => Promise<any>} consume
 * @param {boolean} [allowManualRedirectResponse]
 * @returns {Promise<any>}
 */
async function fetchWithTimeout(url, opts = {}, consume, allowManualRedirectResponse = false) {
  const targetHost = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const { dispatcher, proxyHost, fetchImpl } = await proxyFor(url);
  // A literal IP address never reaches dns.lookup, so the guard in _ip-guard.mjs does not see it.
  // `new URL()` has already turned the integer, octal and hex spellings into a dotted quad.
  if (isIP(targetHost) && isBlockedAddress(targetHost)) throw blockedAddressError(targetHost, targetHost);
  // A host of a paced family (_host-pacing.mjs) waits for its slot before the timer starts, so waiting is never a timeout.
  // The context wraps the whole fetch: the DNS lookup happens after the synchronous part of fetch() has returned.
  const pacer = await paceHost(targetHost);
  try {
    const result = await providerFetchContext.run({ url: String(url), targetHost, proxyHost },
      () => fetchInContext(url, opts, consume, dispatcher, allowManualRedirectResponse, fetchImpl));
    pacer?.onSuccess();
    return result;
  } catch (err) {
    if (pacer && (err?.status === 429 || isCloudflareChallenge(err) || isFamilyRateLimitStatus(targetHost, err?.status))) {
      pacer.onRateLimited(parseRetryAfterMs(err?.retryAfter));
    }
    throw err;
  }
}

/**
 * `redirect` is 'error' unless the caller says otherwise: a 3xx could lead to a private address after the guard passed the first host.
 * The default timeout is read on each request, because this module loads before scan.mjs has read the .env of the data folder.
 *
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @param {(res: Response) => Promise<any>} consume
 * @param {import('undici').Dispatcher} [dispatcher]
 * @param {boolean} [allowManualRedirectResponse]
 * @param {typeof fetch} [fetchImpl] undici's fetch when a proxy dispatcher is used.
 * @returns {Promise<any>}
 */
async function fetchInContext(url, { timeoutMs = resolveDefaultTimeoutMs(process.env.CALLBACK_HTTP_TIMEOUT_MS), headers = {}, method = 'GET', body = null, redirect = 'error', onResponse, acceptNotModified = false } = {}, consume, dispatcher, allowManualRedirectResponse = false, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Through Headers, so that a caller's 'User-Agent' replaces the default whatever its capitals. fetch would join the two.
    const requestHeaders = new Headers(headers);
    if (!requestHeaders.has('user-agent')) requestHeaders.set('user-agent', DEFAULT_USER_AGENT);
    // Without this Node also offers zstd, and the zstd answer of amazon.jobs is cut off at 1024 bytes with a 200.
    if (!requestHeaders.has('accept-encoding')) requestHeaders.set('accept-encoding', 'gzip, deflate, br');
    // The board's own watchdog (its time limit in a sweep) stops this request too.
    const boardSignal = currentAbortSignal();
    const requestSignal = boardSignal
      ? AbortSignal.any([controller.signal, boardSignal])
      : controller.signal;
    let res;
    try {
      res = await fetchImpl(url, {
        method,
        headers: requestHeaders,
        body,
        redirect,
        signal: requestSignal,
        dispatcher,
      });
    } catch (err) {
      if (!dispatcher && ['ENOTFOUND', 'EAI_AGAIN'].includes(err?.cause?.code)
        && (process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY)) {
        err.message += ' (proxy variables are set but provider requests use direct fetch; set CALLBACK_TRUST_PROXY_EGRESS=1 only if your proxy blocks private destination addresses)';
      }
      throw err;
    }
    // 304 answers If-None-Match or If-Modified-Since: the caller uses the body it saved.
    if (acceptNotModified && res.status === 304) {
      try { await res.body?.cancel(); } catch {}
      onResponse?.({ status: 200, headers: res.headers });
      return await consume(res);
    }
    onResponse?.(res);
    const isInspectableManualRedirect = allowManualRedirectResponse
      && redirect === 'manual'
      && res.status >= 300
      && res.status < 400;
    if (!res.ok && !isInspectableManualRedirect) {
      // Capped, because an error page can be endless. A failed read must not replace the HTTP error.
      const responseText = await readBodyCapped(res, MAX_ERROR_BODY_BYTES, { truncate: true }).catch(() => '');
      // The text of a block page is of no use, so the message has the status only. A Cloudflare challenge is named:
      // served as 429 it looks like a rate limit, and no retry clears it.
      const cfMitigated = res.headers.get('cf-mitigated');
      const challenge = isCloudflareChallenge({ cfMitigated })
        ? ` (Cloudflare challenge, cf-mitigated: ${cfMitigated})`
        : '';
      const err = new Error(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${challenge}`);
      err.status = res.status;
      err.body = responseText;
      err.retryAfter = res.headers.get('retry-after');
      err.cfMitigated = cfMitigated;
      // Only set under redirect: 'manual', and relative as the server wrote it. jobvite.mjs tells an empty board from a closed one by it.
      err.location = res.headers.get('location');
      throw err;
    }
    // Inside the timer: a server can send its headers and then stall the body.
    return await consume(res);
  } catch (err) {
    // Our own timer fired, and a retry would wait as long again. An abort by the board's watchdog is not marked:
    // withRetry stops on that signal by itself.
    if (controller.signal.aborted && !currentAbortSignal()?.aborted
      && err !== null && (typeof err === 'object' || typeof err === 'function')) {
      err.timedOut = true;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** The most a body may hold, so that one endless answer cannot fill the memory. A board with 500 jobs sends a few MB. */
export const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

/** The most that is kept of an error body. It is only a snippet: workday.mjs looks for a marker in it. */
export const MAX_ERROR_BODY_BYTES = 256 * 1024;

function bodyTooLarge(size, maxBytes) {
  const err = new Error(`HTTP body exceeded maxBytes of ${maxBytes}${size != null ? ` (content-length ${size})` : ''}`);
  err.code = 'response_too_large';
  err.maxBytes = maxBytes;
  return err;
}

// Bytes 0x80 to 0x9F in windows-1252. Node 22.13 and later decode them as control characters (nodejs/node#59515).
const WINDOWS_1252_C1 = '\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F'
  + '\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178';

/**
 * A decoder for `charset`. Throws a RangeError when the label names no encoding.
 *
 * @param {string} charset - An encoding label, e.g. "iso-8859-1".
 * @returns {(bytes: Buffer) => string}
 */
function charsetDecoder(charset) {
  const decoder = new TextDecoder(charset);
  if (decoder.encoding !== 'windows-1252') return (bytes) => decoder.decode(bytes);
  // latin1 gives every byte its own code point. Only 0x80 to 0x9F differ from windows-1252.
  return (bytes) => bytes.toString('latin1').replace(/[\x80-\x9f]/g, (c) => WINDOWS_1252_C1[c.charCodeAt(0) - 0x80]);
}

/**
 * NaN or a negative number would silently turn the cap off (`total > NaN` is never true), so a bad value is refused.
 *
 * @param {number|undefined|null} value
 * @returns {number} The cap in bytes.
 */
function resolveMaxBytes(value) {
  if (value === undefined || value === null) return DEFAULT_MAX_BODY_BYTES;
  if (typeof value === 'boolean' || (typeof value === 'string' && value.trim() === '')) {
    throw new TypeError(`maxBytes must be a positive finite number, got ${JSON.stringify(value)}`);
  }
  const bytes = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(bytes)) {
    throw new TypeError(`maxBytes must be a positive finite number, got ${JSON.stringify(value)}`);
  }
  // 0.5 would become a cap of zero bytes, which refuses every body.
  const floored = Math.floor(bytes);
  if (floored <= 0) {
    throw new TypeError(`maxBytes must be a positive finite number, got ${JSON.stringify(value)}`);
  }
  return floored;
}

/**
 * Read a body as text. More than `maxBytes` throws: half a JSON document must never pass as the board's answer.
 * `truncate` keeps the first part instead, for an error body. The cap counts bytes, before `charset` decodes them.
 *
 * @param {Response} res
 * @param {number} maxBytes
 * @param {{truncate?: boolean, charset?: string}} [opts]
 * @returns {Promise<string>} The body, decoded as UTF-8 unless `charset` names another encoding.
 */
async function readBodyCapped(res, maxBytes, { truncate = false, charset } = {}) {
  const decode = charset ? charsetDecoder(charset) : null;
  const declared = Number(res.headers.get('content-length'));
  if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
    // An unread body keeps its socket open. A failed cancel must not replace the size error.
    try {
      await res.body?.cancel?.();
    } catch {
      /* preserve the size error when cancellation fails */
    }
    throw bodyTooLarge(declared, maxBytes);
  }
  const reader = res.body?.getReader?.();
  if (!reader && decode) {
    // The decoder needs the bytes.
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes && !truncate) throw bodyTooLarge(bytes.length, maxBytes);
    return decode(bytes.subarray(0, maxBytes));
  }
  if (!reader) {
    // No stream to count, as in a mocked response: the whole body is in memory already.
    const text = await res.text();
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > maxBytes) {
      if (!truncate) throw bodyTooLarge(bytes, maxBytes);
      return new TextDecoder('utf-8').decode(Buffer.from(text, 'utf8').subarray(0, maxBytes), { stream: true });
    }
    return text;
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        if (!truncate) throw bodyTooLarge(null, maxBytes);
        // Keep the part that still fits: the marker that workday.mjs looks for can sit right at the limit.
        const keep = maxBytes - (total - value.length);
        if (keep > 0) chunks.push(Buffer.from(value).subarray(0, keep));
        break; // the finally cancels the body
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* body already closed */
    }
  }
  const body = Buffer.concat(chunks);
  return decode ? decode(body) : body.toString('utf8');
}

function boardText(text) {
  return String(text).replace(/^\uFEFF/, '');
}

async function readBoardText(url, opts, maxBytes, conditional) {
  const headers = new Headers(opts.headers || {});
  if (conditional?.ifNoneMatch && !headers.has('if-none-match')) {
    headers.set('if-none-match', conditional.ifNoneMatch);
  } else if (conditional?.ifModifiedSince) {
    headers.set('if-modified-since', conditional.ifModifiedSince);
  }
  const acceptNotModified = headers.has('if-none-match') || headers.has('if-modified-since');
  return fetchWithTimeout(url, { ...opts, headers, acceptNotModified }, async (res) => {
    if (acceptNotModified && res.status === 304) return { notModified: true };
    const text = await readBodyCapped(res, maxBytes, { charset: opts.charset });
    const cacheControl = res.headers.get('cache-control') || '';
    return {
      body: text,
      etag: res.headers.get('etag'),
      status: res.status,
      headers: Object.fromEntries(res.headers),
      noStore: cacheControl.toLowerCase().includes('no-store'),
    };
  });
}

function fetchCachedBody(url, opts, maxBytes, json) {
  // An unknown charset label is a mistake in the provider: say so before any request.
  if (opts.charset) charsetDecoder(opts.charset);
  return cachedText(url, opts, async (requestUrl, requestOpts, conditional) => {
    const loaded = await readBoardText(requestUrl, requestOpts, maxBytes, conditional);
    // A body that does not parse is not a board we should serve again.
    if (json && !loaded.notModified) JSON.parse(boardText(loaded.body));
    return loaded;
  });
}

/**
 * Fetch and parse JSON, which the boards always send as UTF-8.
 *
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @returns {Promise<any>} Parsed JSON.
 * @throws {HttpError} On a non-2xx response.
 * @throws {Error} `code: 'response_too_large'` when the body exceeds `opts.maxBytes`.
 */
export async function fetchJson(url, opts = {}) {
  const text = await fetchCachedBody(url, opts, resolveMaxBytes(opts.maxBytes), true);
  // JSON.parse fails on a byte order mark, which res.json() would have removed.
  return JSON.parse(boardText(text));
}

/**
 * Fetch only the first bytes of a page, for its <title>. jobs.lever.co sends about 950 KB and ignores a Range request.
 *
 * @param {string} url
 * @param {{ maxBytes?: number }} [opts]
 * @returns {Promise<string>} The first maxBytes of the body, decoded as UTF-8.
 * @throws {HttpError} On a non-2xx response.
 */
export async function fetchTextHead(url, opts = {}) {
  const maxBytes = resolveMaxBytes(opts.maxBytes ?? 8192);
  return fetchWithTimeout(url, opts, async (res) => {
    const reader = res.body?.getReader?.();
    if (!reader) {
      const bytes = Buffer.from(String(await res.text()), 'utf8');
      return new TextDecoder('utf-8').decode(bytes.subarray(0, maxBytes), { stream: true });
    }
    const chunks = [];
    let total = 0;
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        const view = value instanceof Uint8Array ? value : Buffer.from(value);
        const slice = view.subarray(0, maxBytes - total);
        if (slice.length > 0) {
          chunks.push(Buffer.from(slice));
          total += slice.length;
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        /* body already closed */
      }
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks), { stream: true });
  });
}

/**
 * Fetch text. `opts.charset` is for a page that is not UTF-8 (net-empregos.com is ISO-8859-1).
 *
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @returns {Promise<string>}
 * @throws {HttpError} On a non-2xx response.
 * @throws {Error} `code: 'response_too_large'` when the body exceeds `opts.maxBytes`.
 * @throws {RangeError} When `opts.charset` is not an encoding label, before any request.
 */
export async function fetchText(url, opts = {}) {
  return fetchCachedBody(url, opts, resolveMaxBytes(opts.maxBytes), false);
}

const NULL_BODY_STATUSES = new Set([204, 205, 304]);
/**
 * Like fetchJson and fetchText, but gives a `Response`, for a provider that needs the headers (csod.mjs reads Set-Cookie).
 * The body is read here, inside the timer, because a server can stall it. With `redirect: 'manual'` a 3xx comes back too,
 * so that the provider can check Location before it follows it.
 *
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @returns {Promise<Response>}
 * @throws {HttpError} On a non-2xx response.
 */
export async function fetchResponse(url, opts = {}) {
  const maxBytes = resolveMaxBytes(opts.maxBytes);
  return await fetchWithTimeout(url, opts, async (res) => {
    let body;
    try {
      body = NULL_BODY_STATUSES.has(res.status) ? null : await readBodyCapped(res, maxBytes);
    } catch (err) {
      // The caller came for the headers, so a body that is too big must not take them away.
      if (err?.code === 'response_too_large') err.headers = res.headers;
      throw err;
    }
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  }, true);
}

/** Random extra wait, so that retries that run side by side do not all come at the same moment. */
const JITTER_MS = 250;

/** For the providers that read a large board in pages. workday.mjs and oraclecloud.mjs pass their own `retries`. */
const RETRY_DEFAULTS = { retries: 2, baseDelayMs: 500, maxDelayMs: 8_000 };

/**
 * What undici puts in `err.cause.message` when `redirect: 'error'` meets a 3xx. It is documented nowhere:
 * tests/providers/_http.test.mjs fails when the words change.
 */
const REDIRECT_REFUSAL_CAUSE_MESSAGE = 'unexpected redirect';


/**
 * Wait, by the clock of `ctx` when it has one (tests do). `ctx` comes second: swapped, setTimeout gets an object and does not wait.
 *
 * @param {number} ms
 * @param {{ sleep?: (ms: number) => Promise<void> }} [ctx]
 * @returns {Promise<void>}
 */
export function sleep(ms, ctx) {
  if (typeof ctx?.sleep === 'function') return ctx.sleep(ms);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * sleep() that ends at once when `signal` aborts, so a board that was given up does not wait out its pause.
 *
 * @param {number} ms
 * @param {{ sleep?: (ms: number) => Promise<void> }} [ctx]
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<void>}
 */
export function abortableSleep(ms, ctx, signal) {
  if (!signal) return sleep(ms, ctx);
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => { cleanup(); resolve(); };
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    // Pass on the error of a clock that rejects, or this promise never settles.
    Promise.resolve(sleep(ms, ctx)).then(
      (value) => { cleanup(); resolve(value); },
      (err) => { cleanup(); reject(err); },
    );
  });
}

/**
 * Milliseconds from a Retry-After header (seconds or an HTTP date). Null when it is absent or unreadable.
 *
 * @param {(string | null | undefined)} value
 * @returns {(number | null)}
 */
export function parseRetryAfterMs(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return value === 0 ? 0 : value * 1000;
  }
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  // Numbers first: Date.parse() reads "-5" as a date in the past, which would mean a retry at once.
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) {
    const secs = Number(trimmed);
    if (!Number.isFinite(secs) || secs < 0) return null;
    return secs === 0 ? 0 : secs * 1000;
  }
  const dateMs = Date.parse(trimmed);
  return Number.isFinite(dateMs) ? Math.max(0, dateMs - Date.now()) : null;
}

/**
 * Whether `redirect: 'error'` met a 3xx. It comes as a bare TypeError without a status, like a network error,
 * and only the cause tells them apart. discover-ats.mjs needs the same verdict as isRetryableError().
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isRefusedRedirectError(err) {
  return err?.status === undefined
    && err instanceof TypeError
    && err?.cause?.message === REDIRECT_REFUSAL_CAUSE_MESSAGE;
}

/**
 * Print a note about one board that is not a failure. A context with `info` gets the line instead:
 * scan-ats-full.mjs drops it, because a full sweep makes thousands.
 *
 * @param {{ info?: (message: string) => void } | null | undefined} ctx
 * @param {string} message
 * @returns {void}
 */
export function providerInfo(ctx, message) {
  if (typeof ctx?.info === 'function') ctx.info(message);
  else console.error(message);
}

/**
 * Whether a failed request is worth another try: a 5xx, or a network error that did not use up the timer.
 * A 4xx is an answer, 401, 403 and 429 included: the site said no, so Callback stops there.
 * A Cloudflare challenge is a no too, even as a 503. A refused redirect will never succeed.
 *
 * @param {any} err - Whatever was thrown.
 * @returns {boolean}
 */
export function isRetryableError(err) {
  const status = err?.status;
  if (isCloudflareChallenge(err)) return false;
  if (typeof status === 'number' && status >= 500) return true;
  if (isRefusedRedirectError(err)) return false;
  // The same answer would be too big again.
  if (err?.code === 'response_too_large') return false;
  if (err?.code === 'robots_disallowed') return false;
  // The host resolves to the same private address next time. The code is on `cause` when the lookup of a host name was refused,
  // because fetch wraps that error in its own.
  if (err?.code === 'ECALLBACK_BLOCKED_ADDRESS' || err?.cause?.code === 'ECALLBACK_BLOCKED_ADDRESS') {
    return false;
  }
  // After 5xx, so that a status the server really sent wins.
  if (err?.timedOut === true) return false;
  return status === undefined; // network error / abort that did not spend the timer
}

/**
 * Try a request again after a passing failure, with growing pauses. Retry-After is honoured but clamped, so `86400` cannot stall a sweep.
 * When the tries are used up it rethrows and the provider decides: workday keeps the pages it has, a16z must fail.
 *
 * @param {() => Promise<any>} request - Performs one attempt.
 * @param {{ sleep?: (ms: number) => Promise<void> }} ctx - May have a test clock.
 * @param {{ retries?: number, baseDelayMs?: number, maxDelayMs?: number, maxAttempts?: number, deadlineAt?: number,
 *   isRetryable?: (err: any) => boolean }} [policy] `maxAttempts` caps all attempts together. `deadlineAt` (epoch ms) stops
 *   when a pause would end after it, and the error carries `deadlineExceeded: true`.
 * @returns {Promise<any>} Whatever `request` resolves to on its first success.
 */
async function withRetry(request, ctx, policy = {}) {
  const { isRetryable = isRetryableError } = policy;
  const budget = { ...RETRY_DEFAULTS, ...policy };
  const maxAttempts = Number.isFinite(policy.maxAttempts) ? Math.max(1, policy.maxAttempts) : Infinity;
  let attempt = 0;
  let retries = 0;
  for (;;) {
    try {
      return await request();
    } catch (err) {
      attempt++;
      // A property set on a thrown string or number would throw a TypeError in its place.
      if (err !== null && (typeof err === 'object' || typeof err === 'function')) err.attempts = attempt;
      // Once the board's watchdog has fired, nobody waits for this answer.
      if (!isRetryable(err) || attempt >= maxAttempts || currentAbortSignal()?.aborted) throw err;
      const used = retries++;
      if (used >= budget.retries) throw err;
      // The jitter comes off the ceiling, so that the sum stays under maxDelayMs and the pauses still differ there.
      // It is clamped first, or a small maxDelayMs would make the pause negative.
      const jitterMs = Math.min(JITTER_MS, Math.max(0, budget.maxDelayMs));
      const ceiling = Math.max(0, budget.maxDelayMs - jitterMs);
      const backoff = Math.min(budget.baseDelayMs * 2 ** used, ceiling);
      const retryAfterMs = parseRetryAfterMs(err?.retryAfter);
      const delayMs = retryAfterMs !== null
        ? Math.min(retryAfterMs, budget.maxDelayMs * 4)
        : backoff + Math.random() * jitterMs;
      // Give the failure back in time for the caller to keep what it already has.
      if (Number.isFinite(policy.deadlineAt) && Date.now() + delayMs >= policy.deadlineAt) {
        if (err !== null && (typeof err === 'object' || typeof err === 'function')) err.deadlineExceeded = true;
        throw err;
      }
      const retryBudget = policy.retryBudget;
      if (retryBudget) {
        if (retryBudget.spentMs + delayMs > retryBudget.maxMs) {
          if (err !== null && (typeof err === 'object' || typeof err === 'function')) err.retryBudgetExhausted = true;
          throw err;
        }
        retryBudget.spentMs += delayMs;
      }
      await abortableSleep(delayMs, ctx, currentAbortSignal());
      if (currentAbortSignal()?.aborted) throw err;
      // A sleep can overrun its delay; never start an attempt past the deadline.
      if (Number.isFinite(policy.deadlineAt) && Date.now() >= policy.deadlineAt) {
        if (err !== null && (typeof err === 'object' || typeof err === 'function')) err.deadlineExceeded = true;
        throw err;
      }
    }
  }
}

/**
 * Run at most `perKey` tasks at a time for one key and `total` overall. The others wait in order.
 * A task keeps its slot until it settles, so a request that waits for a retry holds back the next ones for its key.
 *
 * @param {{ perKey?: number, total?: number }} [limits]
 * @returns {{ run: <T>(key: string, fn: () => Promise<T>) => Promise<T>, active: (key?: string) => number }}
 */
export function createKeyedLimiter({ perKey = 1, total = Infinity } = {}) {
  const perKeyMax = Math.max(1, Math.floor(perKey) || 1);
  const totalMax = Number.isFinite(total) ? Math.max(1, Math.floor(total)) : Infinity;
  const running = new Map();
  let runningTotal = 0;
  const queue = [];

  const canStart = (key) => runningTotal < totalMax && (running.get(key) ?? 0) < perKeyMax;
  const pump = () => {
    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (!canStart(item.key)) continue;
      queue.splice(i, 1);
      i--;
      start(item);
    }
  };
  const start = ({ key, fn, resolve, reject }) => {
    running.set(key, (running.get(key) ?? 0) + 1);
    runningTotal++;
    Promise.resolve()
      .then(fn)
      .then(resolve, reject)
      .finally(() => {
        const n = running.get(key) - 1;
        if (n > 0) running.set(key, n);
        else running.delete(key);
        runningTotal--;
        pump();
      });
  };
  return {
    run(key, fn) {
      return new Promise((resolve, reject) => {
        // Bound, so that the task sees its caller's abort signal and not that of the task that freed the slot.
        const item = { key: String(key), fn: AsyncResource.bind(fn), resolve, reject };
        if (queue.length === 0 && canStart(item.key)) start(item);
        else { queue.push(item); pump(); }
      });
    },
    active(key) {
      return key === undefined ? runningTotal : (running.get(String(key)) ?? 0);
    },
  };
}

/**
 * fetchJson with withRetry().
 *
 * @param {{ fetchJson: (url: string, opts?: FetchOptions) => Promise<any>, sleep?: (ms: number) => Promise<void> }} ctx
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @param {{ retries?: number, baseDelayMs?: number, maxDelayMs?: number, isRetryable?: (err: any) => boolean }} [policy]
 * @returns {Promise<any>} Parsed JSON.
 */
export async function fetchJsonWithRetry(ctx, url, opts = {}, policy = {}) {
  return withRetry(() => ctx.fetchJson(url, opts), ctx, policy);
}

/**
 * fetchText with withRetry().
 *
 * @param {{ fetchText: (url: string, opts?: FetchOptions) => Promise<string>, sleep?: (ms: number) => Promise<void> }} ctx
 * @param {string} url
 * @param {FetchOptions} [opts]
 * @param {{ retries?: number, baseDelayMs?: number, maxDelayMs?: number, isRetryable?: (err: any) => boolean }} [policy]
 * @returns {Promise<string>} Response body.
 */
export async function fetchTextWithRetry(ctx, url, opts = {}, policy = {}) {
  return withRetry(() => ctx.fetchText(url, opts), ctx, policy);
}

/**
 * An address that robots.txt closes to everyone is not read. A robots.txt that is missing or does not answer
 * closes nothing (RFC 9309, 2.3.1.3).
 *
 * @param {string} url
 */
export async function keepOutOfClosed(url) {
  const { robotsAllows } = await import('../robots-check.mjs');
  const { code, reason } = await robotsAllows(url);
  if (code === 'robots_disallowed') throw Object.assign(new Error(`robots.txt ${reason}`), { code });
}

/**
 * The HTTP context that `provider.fetch()` gets when no test stub is given.
 *
 * @param {{ onRequest?: () => void, onResponse?: (status: number) => void }} [observer]
 * @returns {Context}
 */
export function makeHttpCtx(observer) {
  const ctx = {
    transport: 'http',
    fetchJson: async (url, opts) => { await keepOutOfClosed(url); return fetchJson(url, opts); },
    fetchText: async (url, opts) => { await keepOutOfClosed(url); return fetchText(url, opts); },
    fetchResponse: async (url, opts) => { await keepOutOfClosed(url); return fetchResponse(url, opts); },
  };
  if (!observer) return ctx;
  for (const method of ['fetchJson', 'fetchText', 'fetchResponse']) {
    const original = ctx[method];
    ctx[method] = (url, opts = {}) => {
      observer.onRequest?.();
      return original(url, {
        ...opts,
        onResponse: response => {
          opts.onResponse?.(response);
          observer.onResponse?.(response.status);
        },
      });
    };
  }
  return ctx;
}
