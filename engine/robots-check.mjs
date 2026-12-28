/**
 * Does the site's robots.txt let Callback read this address? Every request of a provider asks this first.
 *
 * The rules are those of RFC 9309, read with care: the group that names Callback counts when it holds a rule, else `*`.
 * The longest match wins, and with two equal ones Disallow wins (Google takes Allow).
 *
 * Allowed: the rules permit it, there is no file (404 or 410), or the file is empty. Each other answer has a `code` of its
 * own, and the caller decides what it means. Only `robots_disallowed` is a rule that the site wrote.
 *
 * Every step of a forward is checked again, by a lookup here and by the guard of fetchResponse in providers/_http.mjs.
 *
 * Ported from an open-source Python tool, under the MIT License:
 *
 *   Copyright (c) 2026 Mads Lorentzen
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit
 *   persons to whom the Software is furnished to do so, subject to the
 *   following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
 *   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 *   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 *   USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * Changed: the file is read once, as Callback, and only one group is used.
 */

import { isIP } from 'node:net';
import { DEFAULT_USER_AGENT } from './user-agent.mjs';
import { isBlockedAddress } from './providers/_ip-guard.mjs';

/** The name that Callback gives itself in DEFAULT_USER_AGENT. */
export const ROBOTS_PRODUCT_TOKEN = (/compatible;\s*([A-Za-z_-]+)\//.exec(DEFAULT_USER_AGENT)?.[1] ?? 'callback').toLowerCase();

/** RFC 9309, 2.5: at least 500 KiB must be read. A larger file is refused, not cut. */
export const ROBOTS_MAX_BYTES = 500 * 1024;
const ROBOTS_TIMEOUT_MS = 10_000;
/** RFC 9309, 2.3.1.2: follow at least five. */
const ROBOTS_MAX_REDIRECTS = 5;

const DIRECTIVES = new Set(['user-agent', 'allow', 'disallow', 'sitemap', 'crawl-delay', 'host']);
const RULE_FIELDS = new Set(['user-agent', 'allow', 'disallow']);

const stripBom = (text) => (String(text ?? '').startsWith('﻿') ? String(text).slice(1) : String(text ?? ''));
const lines = (text) => stripBom(text).split(/\r\n|\r|\n/);
const uncomment = (line) => {
  const hash = line.indexOf('#');
  return hash === -1 ? line : line.slice(0, hash);
};

/**
 * Decodes what is valid and leaves a broken escape (`%zz`) as it is. decodeURIComponent throws on one.
 *
 * @param {string} value
 * @returns {string}
 */
export function percentDecode(value) {
  return String(value).replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      let out = '';
      const bytes = run.match(/%[0-9A-Fa-f]{2}/g);
      let i = 0;
      while (i < bytes.length) {
        let decoded = null;
        // One character is at most four bytes: the longest first.
        for (let n = Math.min(4, bytes.length - i); n >= 1; n--) {
          try {
            decoded = decodeURIComponent(bytes.slice(i, i + n).join(''));
            i += n;
            break;
          } catch {
            decoded = null;
          }
        }
        if (decoded === null) {
          out += bytes[i];
          i += 1;
        } else {
          out += decoded;
        }
      }
      return out;
    }
  });
}

/**
 * Is this a robots.txt? An HTML error page with status 200 holds no rules, which would read as "everything is allowed".
 * An empty file does allow everything.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isRobotsBody(text) {
  const body = stripBom(text);
  if (!body.trim()) return true;
  for (const raw of lines(body)) {
    const line = uncomment(raw).trim().toLowerCase();
    const colon = line.indexOf(':');
    if (colon !== -1 && DIRECTIVES.has(line.slice(0, colon).trim())) return true;
  }
  return false;
}

/**
 * Does a rule hold U+FFFD, the mark of a byte that is not UTF-8? Such a rule never matches, so the path would read as
 * allowed. The name of the field is read without it, or a stray byte before "Disallow" would hide the line.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasUndecodableRule(text) {
  for (const raw of lines(text)) {
    const line = uncomment(raw);
    const colon = line.indexOf(':');
    if (!line.includes('�') || colon === -1) continue;
    const field = line.slice(0, colon).replaceAll('�', '').trim().toLowerCase();
    if (RULE_FIELDS.has(field)) return true;
  }
  return false;
}

/** `callback/1.0` names the group `callback`. A value without a name (`*`) stays whole. */
function agentKey(value) {
  const v = value.trim().toLowerCase();
  if (v === '*') return '*';
  const token = /^[a-z_-]+/.exec(v)?.[0];
  return token ?? v;
}

/**
 * The rules of each agent. Empty lines end nothing, and groups with the same name are joined, as RFC 9309 asks.
 *
 * @param {string} text
 * @returns {Map<string, {allow: boolean, pattern: string}[]>}
 */
function parseRobotsGroups(text) {
  const groups = new Map();
  let agents = [];
  let expectingAgents = true;
  for (const raw of lines(text)) {
    const line = uncomment(raw).trim();
    const colon = line.indexOf(':');
    if (!line || colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!expectingAgents) {
        agents = [];
        expectingAgents = true;
      }
      const key = agentKey(value);
      agents.push(key);
      if (!groups.has(key)) groups.set(key, []);
    } else if ((field === 'allow' || field === 'disallow') && agents.length > 0) {
      expectingAgents = false;
      for (const agent of agents) groups.get(agent).push({ allow: field === 'allow', pattern: value });
    } else if (field === 'crawl-delay' && agents.length > 0) {
      expectingAgents = false;
    }
  }
  return groups;
}

/**
 * The length of the pattern when it matches, else -1.
 *
 * Never a RegExp: the site writes the file, and a pattern with many `*` would keep a RegExp busy without end.
 *
 * @param {string} rawPattern - The rule value as written.
 * @param {string} path - The percent-decoded request path (plus `?query`).
 * @returns {number}
 */
export function matchLength(rawPattern, path) {
  if (rawPattern === '') return -1;
  const pattern = percentDecode(rawPattern);
  const endAnchor = pattern.endsWith('$');
  const pat = Array.from((endAnchor ? pattern.slice(0, -1) : pattern).replace(/\*{2,}/g, '*'));
  const chars = Array.from(path);
  // reach[j]: the first j pattern characters match the path consumed so far.
  let reach = new Array(pat.length + 1).fill(false);
  reach[0] = true;
  for (let j = 1; j <= pat.length && pat[j - 1] === '*'; j++) reach[j] = true;
  if (reach[pat.length] && !endAnchor) return pattern.length;
  for (const ch of chars) {
    const step = new Array(pat.length + 1).fill(false);
    for (let j = 1; j <= pat.length; j++) {
      const c = pat[j - 1];
      if (c === '*') step[j] = step[j - 1] || reach[j];
      else if (c === ch) step[j] = reach[j - 1];
    }
    reach = step;
    // Without `$` the start of the path is enough.
    if (reach[pat.length] && !endAnchor) return pattern.length;
  }
  return reach[pat.length] ? pattern.length : -1;
}

/**
 * Is `path` allowed for `agent`? A group that names the agent but holds no rule does not allow everything: `*` counts.
 *
 * @param {string} text - The robots.txt body.
 * @param {string} agent - Product token, e.g. ROBOTS_PRODUCT_TOKEN.
 * @param {string} path - Percent-decoded path (plus `?query`).
 * @returns {boolean}
 */
export function isPathAllowed(text, agent, path) {
  const groups = parseRobotsGroups(text);
  const own = groups.get(agentKey(agent));
  const rules = own?.length ? own : (groups.get('*') ?? []);
  let bestLength = -1;
  let bestAllow = true;
  for (const { allow, pattern } of rules) {
    const n = matchLength(pattern, path);
    if (n > bestLength || (n === bestLength && n >= 0 && !allow)) {
      bestLength = n;
      bestAllow = allow;
    }
  }
  return bestLength < 0 ? true : bestAllow;
}

/**
 * The Crawl-delay in seconds for `agent`, else that of `*`, else null. It is not part of RFC 9309, but a site that gives
 * one asks readers to keep to it.
 *
 * @param {string} text - The robots.txt body.
 * @param {string} agent - Product token, e.g. ROBOTS_PRODUCT_TOKEN.
 * @returns {number|null}
 */
export function crawlDelaySeconds(text, agent) {
  const delays = new Map();
  let agents = [];
  let expectingAgents = true;
  for (const raw of lines(text)) {
    const line = uncomment(raw).trim();
    const colon = line.indexOf(':');
    if (!line || colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      if (!expectingAgents) {
        agents = [];
        expectingAgents = true;
      }
      agents.push(agentKey(value));
    } else if ((field === 'allow' || field === 'disallow') && agents.length > 0) {
      expectingAgents = false;
    } else if (field === 'crawl-delay' && agents.length > 0) {
      expectingAgents = false;
      if (/^\d+(?:\.\d+)?$/.test(value)) {
        for (const a of agents) if (!delays.has(a)) delays.set(a, Number(value));
      }
    }
  }
  const own = delays.get(agentKey(agent));
  return own !== undefined ? own : (delays.get('*') ?? null);
}

function requestPath(parsed) {
  const path = percentDecode(parsed.pathname) || '/';
  return parsed.search ? `${path}?${percentDecode(parsed.search.slice(1))}` : path;
}

const verdict = (allowed, code, reason) => ({ allowed, code, reason });
const deny = (code, reason) => verdict(false, code, reason);

const RESOLVE_FAILURE_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NODATA', 'EAI_NONAME', 'ENODATA', 'ESERVFAIL', 'ENONAME']);

async function resolveViaDns(hostname) {
  const { lookup } = await import('node:dns/promises');
  const answers = await lookup(hostname, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
}

// Loaded only when it is needed, because it changes dns.lookup for the whole process. It throws on an error status, which
// becomes an answer again here.
async function providerTransport(url, { headers, timeoutMs, maxBytes }) {
  const { fetchResponse } = await import('./providers/_http.mjs');
  try {
    return await fetchResponse(url, { headers, redirect: 'manual', timeoutMs, maxBytes });
  } catch (err) {
    if (Number.isInteger(err?.status)) {
      return new Response(err.body ?? '', { status: err.status, headers: err.location ? { location: err.location } : {} });
    }
    throw err;
  }
}

/** null when the host is safe to read, else the refusal. */
async function guardHost(hostname, resolver) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    return isBlockedAddress(host) ? deny('robots_blocked_address', `host ${host} is not a public address`) : null;
  }
  let addresses;
  try {
    addresses = await resolver(host);
  } catch (err) {
    const code = err?.code ?? err?.cause?.code;
    if (RESOLVE_FAILURE_CODES.has(code)) return deny('robots_unresolvable', `host ${host} did not resolve (${code})`);
    return deny('robots_unresolvable', `host ${host} could not be resolved (${String(err?.message ?? err).split('\n')[0]})`);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return deny('robots_unresolvable', `host ${host} resolved to no addresses`);
  }
  const blocked = addresses.find((address) => isBlockedAddress(address));
  if (blocked) return deny('robots_blocked_address', `host ${host} resolves to non-public address ${blocked}`);
  return null;
}

function classifyFetchError(err, timeoutMs) {
  const code = err?.code ?? err?.cause?.code;
  if (err?.timedOut || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return deny('robots_timeout', `fetch timed out after ${timeoutMs}ms`);
  }
  if (code === 'ECALLBACK_BLOCKED_ADDRESS') return deny('robots_blocked_address', String(err.message ?? err).split('\n')[0]);
  if (code === 'response_too_large') return deny('robots_too_large', `body is larger than ${ROBOTS_MAX_BYTES} bytes`);
  if (RESOLVE_FAILURE_CODES.has(code)) return deny('robots_unresolvable', `host did not resolve (${code})`);
  return deny('robots_fetch_error', `fetch failed (${String(err?.message ?? err).split('\n')[0]})`);
}

/** Ends also when the transport ignores its signal. */
function withTimeout(run, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`timed out after ${timeoutMs}ms`);
      err.timedOut = true;
      reject(err);
    }, timeoutMs);
  });
  return Promise.race([run(controller.signal), expired]).finally(() => clearTimeout(timer));
}

/** The robots.txt of one site: its text, or an answer that holds for every path. */
async function loadPolicy(origin, { fetchImpl, resolver, timeoutMs, userAgent, maxRedirects }) {
  let target = `${origin}/robots.txt`;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsed = new URL(target);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return deny('robots_redirect_refused', `redirected to unsupported protocol ${parsed.protocol}`);
    }
    const guarded = await guardHost(parsed.hostname, resolver);
    if (guarded) return guarded;

    let status;
    let location;
    let body;
    try {
      ({ status, location, body } = await withTimeout(async (signal) => {
        const res = await fetchImpl(target, {
          headers: { 'user-agent': userAgent, accept: 'text/plain,*/*' },
          redirect: 'manual',
          signal,
          timeoutMs,
          maxBytes: ROBOTS_MAX_BYTES,
        });
        const s = Number(res?.status ?? 0);
        const loc = typeof res?.headers?.get === 'function' ? res.headers.get('location') : null;
        const text = s >= 200 && s < 300 && typeof res?.text === 'function' ? await res.text() : '';
        return { status: s, location: loc, body: text };
      }, timeoutMs));
    } catch (err) {
      return classifyFetchError(err, timeoutMs);
    }

    if (status >= 300 && status < 400) {
      if (!location) return deny('robots_http_error', `answered HTTP ${status} with no Location`);
      try {
        target = new URL(location, target).href;
      } catch {
        return deny('robots_redirect_refused', `redirected to an invalid URL`);
      }
      continue;
    }
    if (status === 404 || status === 410) return verdict(true, 'robots_absent', `is not published (HTTP ${status})`);
    if (status === 401 || status === 403) return deny('robots_forbidden', `refused with HTTP ${status}`);
    if (status >= 500) return deny('robots_server_error', `answered HTTP ${status}`);
    if (status < 200 || status >= 300) return deny('robots_http_error', `answered HTTP ${status}`);

    if (Buffer.byteLength(body, 'utf8') > ROBOTS_MAX_BYTES) {
      return deny('robots_too_large', `body is larger than ${ROBOTS_MAX_BYTES} bytes`);
    }
    if (!stripBom(body).trim()) return verdict(true, 'robots_empty', 'is empty');
    if (!isRobotsBody(body)) return deny('robots_not_robots_txt', `answered HTTP ${status} with a page that is not a robots.txt`);
    if (hasUndecodableRule(body)) return deny('robots_undecodable', 'has a User-agent/Allow/Disallow line that is not valid UTF-8');
    return { body };
  }
  return deny('robots_too_many_redirects', `redirected more than ${maxRedirects} times`);
}

const defaultCache = new Map();

export function clearRobotsCache() {
  defaultCache.clear();
}

/**
 * Does the site's robots.txt let Callback read `url`?
 *
 * @param {string} url - The address to be read.
 * @param {object} [opts]
 * @param {(url: string, init: object) => Promise<{status: number, headers?: {get(name: string): string|null}, text?: () => Promise<string>}>} [opts.fetchImpl]
 *   fetch-like transport; defaults to engine/providers/_http.mjs fetchResponse.
 *   Called with `redirect: 'manual'` and must hand a 3xx back, not follow it.
 * @param {(hostname: string) => Promise<string[]>} [opts.resolver] - Host to
 *   addresses; defaults to dns.lookup. Every address is checked.
 * @param {Map<string, Promise<object>>} [opts.cache] - Per-origin policy
 *   cache; defaults to one shared by the whole process.
 * @param {number} [opts.timeoutMs]
 * @param {string} [opts.userAgent] - Sent on the robots.txt request.
 * @param {string} [opts.productToken] - The robots.txt group to obey.
 * @param {number} [opts.maxRedirects]
 * @returns {Promise<{allowed: boolean, code: string, reason: string, crawlDelay?: number|null}>}
 *   `reason` reads after "robots.txt ", e.g. "answered HTTP 503". When a
 *   published robots.txt permits the path, `crawlDelay` is the Crawl-delay it
 *   states for the product token (crawlDelaySeconds), or null.
 */
export async function robotsAllows(url, opts = {}) {
  const {
    fetchImpl = providerTransport,
    resolver = resolveViaDns,
    cache = defaultCache,
    timeoutMs = ROBOTS_TIMEOUT_MS,
    userAgent = DEFAULT_USER_AGENT,
    productToken = ROBOTS_PRODUCT_TOKEN,
    maxRedirects = ROBOTS_MAX_REDIRECTS,
  } = opts;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return deny('robots_invalid_url', 'was not checked: invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return deny('robots_invalid_url', `was not checked: unsupported protocol ${parsed.protocol}`);
  }
  if (!parsed.hostname) return deny('robots_invalid_url', 'was not checked: no host in the URL');

  // One request for each site in a run. The promise is kept, so callers at the same time share it.
  const origin = parsed.origin;
  let pending = cache.get(origin);
  if (!pending) {
    pending = loadPolicy(origin, { fetchImpl, resolver, timeoutMs, userAgent, maxRedirects })
      .catch((err) => deny('robots_fetch_error', `check failed (${String(err?.message ?? err).split('\n')[0]})`));
    cache.set(origin, pending);
  }
  const policy = await pending;
  if (!('body' in policy)) return policy;

  const path = requestPath(parsed);
  return isPathAllowed(policy.body, productToken, path)
    ? { ...verdict(true, 'robots_allowed', `permits ${path} for ${productToken}`), crawlDelay: crawlDelaySeconds(policy.body, productToken) }
    : deny('robots_disallowed', `disallows ${path} for ${productToken}`);
}
