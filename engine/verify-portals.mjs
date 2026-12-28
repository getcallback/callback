/**
 * verify-portals.mjs: does each entry of portals.yml lead to a job board?
 *
 * The slug in `careers_url` (`jobs.lever.co/<slug>`) is easy to guess wrong, and a wrong one gives
 * a 404 at every scan without a word. An empty job list is 'live but empty', not a wrong slug.
 */

import { existsSync, readFileSync } from 'fs';
import { isIP } from 'net';
import { loadSources, refusedEntry, refusesSoftware } from '../agent/refused.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { applyEntryResponseCap } from './lib/entry-response-cap.mjs';
import { applyEntryTimeout } from './lib/entry-timeout.mjs';

import { fetchJson as defaultFetchJson, fetchText as defaultFetchFullText, fetchTextHead as defaultFetchText, makeHttpCtx } from './providers/_http.mjs';
import { ASHBY_MAX_BYTES, ASHBY_TIMEOUT_MS, buildEmbedUrl as ashbyEmbedUrl, parseEmbedAppData as parseAshbyEmbed } from './providers/ashby.mjs';
import { LEVER_TIMEOUT_MS } from './providers/lever.mjs';
import { isBlockedAddress } from './providers/_ip-guard.mjs';

// The probes follow redirects, which `_http.mjs` refuses, because a board that moved answers with a
// 3xx. Each hop is checked like the first request. A literal address is dialled without a lookup, so
// engine/providers/_ip-guard.mjs never sees it and it is checked here.
const MAX_PROBE_REDIRECTS = 5;
const BLOCKED_REDIRECT_HOSTS = new Set(['localhost', '0', '0.0.0.0']);

function isBlockedRedirectHost(hostname) {
  const host = String(hostname || '')
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .replace(/\.+$/, '')
    .toLowerCase();
  if (!host) return true;
  if (BLOCKED_REDIRECT_HOSTS.has(host)) return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  return isIP(host) ? isBlockedAddress(host) : false;
}

/** Where a refused 3xx points, or null when the probe must not go there. */
function probeRedirectTarget(err, from) {
  const status = err?.status;
  if (typeof status !== 'number' || status < 300 || status >= 400 || !err.location) return null;
  let next;
  let origin;
  try {
    origin = new URL(from);
    next = new URL(err.location, from);
  } catch {
    return null;
  }
  if (next.protocol !== 'https:' && next.protocol !== 'http:') return null;
  if (origin.protocol === 'https:' && next.protocol === 'http:') return null;
  if (next.username || next.password) return null;
  if (isBlockedRedirectHost(next.hostname) || refusesSoftware(next.href)) return null;
  return next.href;
}

const followRedirects = (fetchFn) => async (url, opts = {}) => {
  let current = url;
  for (let hop = 0; ; hop++) {
    try {
      return await fetchFn(current, { ...opts, redirect: 'manual' });
    } catch (err) {
      const next = hop < MAX_PROBE_REDIRECTS ? probeRedirectTarget(err, current) : null;
      if (next === null) throw err;
      current = next;
    }
  }
};
const probeFetchJson = followRedirects(defaultFetchJson);
const probeFetchText = followRedirects(defaultFetchText);
import { decodeEntities } from './providers/_html-entities.mjs';
import { asciiFold } from './lib/ascii-fold.mjs';
import { resolveProvider } from './providers/_registry.mjs';

// Each job board's addresses, and where its answer has the jobs. `timeoutMs` is the provider's own, so
// that a board the scan can read is not reported as unreachable.
export const ATS = {
  greenhouse: {
    probeUrl: (slug) =>
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`,
    jobCount: (json) => (Array.isArray(json?.jobs) ? json.jobs.length : null),
    // The board root names its owner: {"name":"Stripe","content":""}.
    ownerUrl: (slug) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`,
    ownerKind: 'json',
    ownerName: (json) => (typeof json?.name === 'string' ? json.name.trim() : null),
  },
  ashby: {
    probeUrl: (slug) =>
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,
    timeoutMs: ASHBY_TIMEOUT_MS,
    // The provider's own limit, so that a board the scan can read is not reported missing.
    maxBytes: ASHBY_MAX_BYTES,
    // Above that limit the provider reads the embed page instead, so the probe does too.
    oversized: async (slug, { fetchEmbed }) => {
      const html = await fetchEmbed(ashbyEmbedUrl(slug), { timeoutMs: ASHBY_TIMEOUT_MS, redirect: 'error' });
      const board = parseAshbyEmbed(String(html));
      return board ? board.jobPostings.length : null;
    },
    jobCount: (json) => (Array.isArray(json?.jobs) ? json.jobs.length : null),
    // The posting API does not name the owner. On Ashby and Lever only the page title does ('deepset Jobs').
    ownerUrl: (slug) => `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`,
    ownerKind: 'html',
    ownerName: (html) => boardTitleOwner(html),
  },
  lever: {
    // EU boards (jobs.eu.lever.co) have their own API host.
    probeUrl: (slug, { eu = false } = {}) => `https://api.${eu ? 'eu.' : ''}lever.co/v0/postings/${encodeURIComponent(slug)}`,
    timeoutMs: LEVER_TIMEOUT_MS,
    jobCount: (json) => (Array.isArray(json) ? json.length : null),
    ownerUrl: (slug, { eu = false } = {}) => `https://jobs.${eu ? 'eu.' : ''}lever.co/${encodeURIComponent(slug)}`,
    ownerKind: 'html',
    ownerName: (html) => boardTitleOwner(html),
  },
};

const GREENHOUSE_BOARD_HOSTS = new Set([
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
]);

// Slug patterns for a careers_url or an `api:` URL. The host must match exactly, as in the providers.
const ATS_URL_PATTERNS = [
  { ats: 'greenhouse', host: 'boards-api.greenhouse.io', re: /^\/v1\/boards\/([^/?#]+)/ },
  { ats: 'ashby', host: 'api.ashbyhq.com', re: /^\/posting-api\/job-board\/([^/?#]+)/ },
  { ats: 'ashby', host: 'jobs.ashbyhq.com', re: /^\/([^/?#]+)/ },
  { ats: 'lever', host: 'api.eu.lever.co', re: /^\/v0\/postings\/([^/?#]+)/, eu: true },
  { ats: 'lever', host: 'jobs.eu.lever.co', re: /^\/([^/?#]+)/, eu: true },
  { ats: 'lever', host: 'api.lever.co', re: /^\/v0\/postings\/([^/?#]+)/ },
  { ats: 'lever', host: 'jobs.lever.co', re: /^\/([^/?#]+)/ },
];

function normalizeSafeSlug(rawSlug, { rejectEmbed = false, decode = true } = {}) {
  const slug = String(rawSlug ?? '');
  if (!slug || slug === '.' || slug === '..') return null;
  if (rejectEmbed && slug === 'embed') return null;
  if (/[/?#\\;\s@]/.test(slug) || slug.includes('..')) return null;
  let value = slug;
  if (decode) {
    try {
      value = decodeURIComponent(slug);
    } catch {
      return null;
    }
    if (!value || value === '.' || value === '..') return null;
    if (rejectEmbed && value === 'embed') return null;
    if (/[/?#\\;\s@]/.test(value) || value.includes('..')) return null;
  }
  return value;
}

/**
 * The job board and slug in a careers_url or api URL.
 *
 * @param {string} url - A `careers_url` or `api` value from portals.yml.
 * @returns {{ats: string, slug: string, eu?: boolean}|null} Null for any other URL. `eu` is set for Lever's EU instance.
 */
export function parseAtsSlug(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  const defaultPort = parsed.protocol === 'https:' ? '443' : '80';
  if (parsed.port && parsed.port !== defaultPort) return null;
  const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
  const { pathname, searchParams } = parsed;
  if (GREENHOUSE_BOARD_HOSTS.has(hostname)) {
    const pathSlug = pathname.match(/^\/([^/?#]+)/)?.[1] ?? '';
    let slug;
    if (pathSlug && pathSlug !== 'embed') {
      slug = normalizeSafeSlug(pathSlug, { rejectEmbed: true, decode: true });
    } else {
      const querySlug = searchParams.get('for') || '';
      slug = normalizeSafeSlug(querySlug, { rejectEmbed: true, decode: false });
    }
    if (!slug) return null;
    return { ats: 'greenhouse', slug };
  }
  for (const { ats, re, eu, host } of ATS_URL_PATTERNS) {
    if (hostname !== host) continue;
    const m = pathname.match(re);
    const slug = m && m[1] ? normalizeSafeSlug(m[1]) : null;
    if (slug) return eu ? { ats, slug, eu: true } : { ats, slug };
  }
  return null;
}

const SLUG_SUFFIXES = ['ai', 'tech', 'io', 'hq', 'labs'];

/**
 * Slugs to try for a company name: its words joined, dashed, with a usual suffix, and the first word
 * alone ('Acme Corp' → 'acme'). The first word gets no suffix: 'Nimbus Data' would give 'nimbusai',
 * which is another company, and fix-slugs.mjs writes the winner into portals.yml.
 *
 * @param {string} name - Company display name.
 * @returns {string[]} Distinct candidate slugs, most-specific first.
 */
export function deriveSlugCandidates(name) {
  if (!String(name ?? '').trim()) return [];
  // Accents are folded before the split, or "Telefónica" becomes the two words "telef nica".
  const words = asciiFold(name).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const candidates = [
    words.join(''), // acmecorp
    words.join('-'), // acme-corp
    words.join('_'), // acme_corp
    words[0], // acme
  ];
  const base = words.join('');
  for (const suf of SLUG_SUFFIXES) candidates.push(`${base}${suf}`);
  candidates.push(`${base}.tech`, `${base}.io`);
  return [...new Set(candidates)].filter(Boolean);
}

/**
 * What kind of failure a probe met, for scan summaries and slug checks.
 *
 * @param {Error|{status?: number, name?: string, message?: string}|null|undefined} err
 * @returns {'slug_gone'|'auth'|'network'|'server'|'rate_limit'|'unknown'}
 */
export function classifyFetchError(err) {
  if (!err) return 'unknown';
  if (err.name === 'AbortError') return 'network';
  if (err.code === 'robots_disallowed') return 'auth';
  const msg = String(err.message || err);
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network/i.test(msg)) {
    return 'network';
  }
  const status = err.status;
  if (status === 404 || status === 410) return 'slug_gone';
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (typeof status === 'number' && status >= 500) return 'server';
  if (/HTTP 404|HTTP 410/.test(msg)) return 'slug_gone';
  if (/HTTP 401|HTTP 403/.test(msg)) return 'auth';
  if (/HTTP 429\b/.test(msg)) return 'rate_limit';
  if (/HTTP 5\d\d/.test(msg)) return 'server';
  return 'unknown';
}

/**
 * Probe one job board for one slug.
 *
 * @param {string} ats - Key into ATS (greenhouse | ashby | lever).
 * @param {string} slug - Candidate slug to probe.
 * @param {{fetchJson?: Function, fetchEmbed?: Function, eu?: boolean}} [deps] - `eu` selects Lever's EU instance; `fetchEmbed` reads a whole page.
 * @returns {Promise<{ats,slug,url,status,jobCount?,httpStatus?,errorKind?,reason?}>} status is 'live' (jobs), 'empty' (200, no jobs) or 'missing'.
 */
export async function probeSlug(
  ats,
  slug,
  { fetchJson = probeFetchJson, fetchEmbed = defaultFetchFullText, eu = false, decoded = false } = {},
) {
  const spec = ATS[ats];
  if (!spec)
    return {
      ats,
      slug,
      url: '',
      status: 'missing',
      errorKind: 'unknown',
      reason: `unknown ATS: ${ats}`,
    };
  const safeSlug = normalizeSafeSlug(slug, { decode: !decoded });
  if (!safeSlug)
    return {
      ats,
      slug,
      url: '',
      status: 'missing',
      errorKind: 'unknown',
      reason: `invalid slug: ${String(slug || '')}`,
    };
  const url = spec.probeUrl(safeSlug, { eu });
  try {
    const probeOpts = {
      ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}),
      ...(spec.maxBytes ? { maxBytes: spec.maxBytes } : {}),
    };
    const json = await fetchJson(url, Object.keys(probeOpts).length ? probeOpts : undefined);
    const count = spec.jobCount(json);
    if (count == null)
      return {
        ats,
        slug: safeSlug,
        url,
        status: 'missing',
        errorKind: 'unknown',
        reason: 'unexpected response shape',
      };
    return {
      ats,
      slug: safeSlug,
      url,
      status: count > 0 ? 'live' : 'empty',
      jobCount: count,
    };
  } catch (err) {
    if (/** @type {any} */ (err)?.code === 'response_too_large' && spec.oversized) {
      try {
        const count = await spec.oversized(safeSlug, { fetchEmbed });
        if (count != null) return { ats, slug: safeSlug, url, status: count > 0 ? 'live' : 'empty', jobCount: count };
      } catch {
        // The first error, about the size, is the one to report.
      }
    }
    return {
      ats,
      slug: safeSlug,
      url,
      status: 'missing',
      errorKind: classifyFetchError(err),
      httpStatus: err?.status,
      reason: err?.message || String(err),
    };
  }
}

/**
 * The owner's name in the <title> of a board page: 'deepset Jobs' on Ashby, 'Diabolocom' on Lever.
 *
 * @param {string} html - The head of the board page.
 * @returns {string|null} The owner name, or null when no title is present.
 */
export function boardTitleOwner(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
  if (!m) return null;
  // Decoded first: `&nbsp;` is a space only then.
  const title = decodeEntities(m[1]).replace(/\s+/g, ' ').trim();
  if (!title) return null;
  return title.replace(/\s+jobs$/i, '').trim() || null;
}

// Words that say nothing about who it is. A company and its board can differ in them. Nothing else is
// dropped: 'Systems' is all that tells Mercury Systems from Mercury.
const NAME_ARTICLES = new Set(['the']);
const NAME_DESIGNATORS = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'plc', 'corp',
  'corporation', 'co', 'company', 'gmbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'srl',
  'spa', 'bv', 'nv', 'ab', 'as', 'oy', 'aps', 'pty', 'pte', 'kk', 'kft',
]);

/**
 * A company or board name as the words that identify it: accents folded, no article in front, no legal
 * form behind.
 *
 * A spaced ampersand is a word ('Hims & Hers' -> hims and hers), one inside a word is not
 * ('AT&T' -> att). Only the raw text shows which, so it is replaced before the fold.
 * 'delete' keeps a word whole over an apostrophe or hyphen ("L'Oréal" -> loreal). It also deletes
 * tabs, so whitespace becomes single spaces first.
 *
 * @param {string} name
 * @returns {string[]} Canonical identifying tokens.
 */
function canonicalNameTokens(name) {
  const spaced = String(name || '').replace(/\s+/g, ' ');
  const words = asciiFold(spaced.replace(/\s+&\s+/g, ' and '), { punctuation: 'delete' })
    .split(' ')
    .filter(Boolean);
  let start = 0;
  if (words.length > 1 && NAME_ARTICLES.has(words[0])) start = 1;
  let end = words.length;
  while (end - start > 1 && NAME_DESIGNATORS.has(words[end - 1])) end -= 1;
  return words.slice(start, end);
}

/**
 * Whether a board's owner is the company we look for. All words must be equal: Mercury and Mercury
 * Systems, or Scale and Scale AI, are different companies, and nobody reviews what goes into portals.yml.
 *
 * @param {string} companyName - The tracked company being repaired.
 * @param {string} boardName - The name the ATS reports for the probed board.
 * @returns {boolean} True only when both canonicalize to the same tokens.
 */
export function boardIdentityMatches(companyName, boardName) {
  const a = canonicalNameTokens(companyName);
  const b = canonicalNameTokens(boardName);
  if (!a.length || !b.length) return false;
  return a.length === b.length && a.every((tok, i) => tok === b[i]);
}

/**
 * Confirm that a board belongs to this company before it is suggested. "Someone else's" and "could not
 * ask" both mean no: a missed suggestion costs a look, a wrong one shows another employer's jobs under
 * this name. The reason is kept, so an outage does not read as a mismatch.
 *
 * A job board without an `ownerUrl` passes with 'no-owner-endpoint'. All three here have one.
 */
async function ownerConfirmed(ats, slug, companyName, { fetchJson, fetchText, eu = false, cache }) {
  const spec = ATS[ats];
  if (!spec?.ownerUrl) return { ok: true, reason: 'no-owner-endpoint' };
  const key = `${ats}|${eu ? 'eu' : 'base'}|${slug}`;
  if (cache?.has(key)) return cache.get(key);
  let out;
  try {
    const url = spec.ownerUrl(slug, { eu });
    const raw = spec.ownerKind === 'html' ? await fetchText(url) : await fetchJson(url);
    const boardName = spec.ownerName(raw);
    if (!boardName) out = { ok: false, reason: 'owner-unnamed' };
    else if (boardIdentityMatches(companyName, boardName)) out = { ok: true, reason: 'owner-match', boardName };
    else out = { ok: false, reason: 'owner-mismatch', boardName };
  } catch (err) {
    // A 404 says the board is gone. Anything else (429, 5xx, network) says we could not ask.
    out = { ok: false, reason: classifyFetchError(err) === 'slug_gone' ? 'owner-absent' : 'owner-unreachable' };
  }
  cache?.set(key, out);
  return out;
}

/** Try every slug on every job board. A live board wins over an empty one. */
async function discoverAlternates(name, { fetchJson, fetchText }) {
  let bestEmpty = null;
  // A live board of an unconfirmed owner is never suggested, but it is reported: it is another fact than
  // "nothing answers".
  let bestRejected = null;
  // One owner lookup for each board and slug.
  const cache = new Map();
  for (const slug of deriveSlugCandidates(name)) {
    for (const ats of Object.keys(ATS)) {
      // Lever has two instances under one key. Without the second probe, EU boards are never found.
      const euVariants = ats === 'lever' ? [false, true] : [false];
      for (const eu of euVariants) {
        const r = await probeSlug(ats, slug, { fetchJson, eu });
        if (r.status !== 'live' && r.status !== 'empty') continue;
        const owner = await ownerConfirmed(ats, slug, name, { fetchJson, fetchText, eu, cache });
        if (!owner.ok) {
          // The first live one is reported: it comes from the most complete form of the name.
          if (r.status === 'live' && !bestRejected) {
            bestRejected = { ...r, ownerReason: owner.reason, ownerBoardName: owner.boardName || '' };
          }
          continue;
        }
        if (r.status === 'live') return r;
        if (!bestEmpty) bestEmpty = r;
      }
    }
  }
  if (bestEmpty) return { ...bestEmpty, rejectedAlternate: bestRejected };
  if (bestRejected) return { rejectedAlternate: bestRejected };
}

/** Thrown when a probe has made its share of requests: those pages came back, so the board is live. */
class ProbePageBudgetReached extends Error {}

/**
 * A few requests, not one: SuccessFactors first asks for its languages, then once for each of them,
 * before a job arrives. With a single request such a board would look empty.
 */
const PROBE_REQUEST_BUDGET = 4;

/**
 * Limit how many requests a provider can make, because a check must not page through a whole board.
 * `maxPages: 1` asks the provider to stop by itself, and the error above stops those that do not.
 * `wasTripped()` tells of a stop even when the provider caught that error.
 *
 * @param {import('./providers/_types.js').Context} base
 * @returns {{ctx: import('./providers/_types.js').Context, wasTripped: () => boolean}}
 */
function boundedProbeCtx(base) {
  let used = 0;
  let tripped = false;
  const guard = (fn) => async (url, opts) => {
    if (used >= PROBE_REQUEST_BUDGET) {
      tripped = true;
      throw new ProbePageBudgetReached();
    }
    used += 1;
    return fn(url, opts);
  };
  return {
    ctx: { ...base, maxPages: 1, fetchJson: guard(base.fetchJson), fetchText: guard(base.fetchText) },
    wasTripped: () => tripped,
  };
}

/**
 * Probe one entry through the provider the scan would use.
 *
 * @param {object} entry - portals.yml entry (tracked_companies or job_boards).
 * @param {import('./providers/_types.js').Provider} provider
 * @param {import('./providers/_types.js').Context} baseCtx
 * @returns {Promise<{provider,status,jobCount?,partial?,httpStatus?,errorKind?,reason?}>} status as in probeSlug(). `partial`: live, but not all counted.
 */
async function probeProvider(entry, provider, baseCtx) {
  const { ctx, wasTripped } = boundedProbeCtx(baseCtx);
  try {
    const jobs = await provider.fetch(entry, ctx);
    const count = Array.isArray(jobs) ? jobs.length : 0;
    if (count > 0) {
      const result = { provider: provider.id, status: 'live', jobCount: count };
      if (wasTripped()) result.partial = true;
      return result;
    }
    // The provider caught the stop itself: its pages came back fine, only without a job so far.
    if (wasTripped()) return { provider: provider.id, status: 'live', partial: true };
    return { provider: provider.id, status: 'empty', jobCount: 0 };
  } catch (err) {
    if (err instanceof ProbePageBudgetReached) {
      return { provider: provider.id, status: 'live', partial: true };
    }
    return {
      provider: provider.id,
      status: 'missing',
      errorKind: classifyFetchError(err),
      httpStatus: err?.status,
      reason: err?.message || String(err),
    };
  }
}

/**
 * Check every enabled entry of portals.yml. Greenhouse, Ashby and Lever are asked directly, with other
 * slugs tried after a 404; the rest goes through the scan's own providers. An entry is `skipped` only
 * when no provider takes it, or when its site keeps software out (`refused` in agent/sources.yml). A few
 * run at a time: one by one, a long list outlasts the time the app waits. Rows keep the order of the entries.
 *
 * @param {Array<object>} companies - portals.yml entries (tracked_companies and/or job_boards).
 * @param {{fetchJson?: Function, providers?: Map, httpCtx?: object, concurrency?: number}} [deps] - Without `providers`, only the direct checks run.
 * @returns {Promise<Array<object>>} One result row per entry.
 */
export async function verifyCompanies(
  companies,
  { fetchJson = probeFetchJson, fetchText = probeFetchText, providers = null, httpCtx = null, concurrency = 6 } = {},
) {
  const list = (Array.isArray(companies) ? companies : []).filter(
    (c) => c && typeof c === 'object' && c.enabled !== false,
  );
  if (list.length === 0) return [];
  const sources = loadSources();
  const rows = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      rows[i] = await verifyOne(list[i], { fetchJson, fetchText, providers, httpCtx, sources });
    }
  };
  const safeConcurrency = Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 6;
  await Promise.all(Array.from({ length: Math.min(safeConcurrency, list.length) }, worker));
  return rows;
}

/**
 * The entry's `timeout_ms` and `max_response_mb`, as in scan.mjs, so both read a board with the same
 * limits. It changes the ctx it gets: pass a copy when that is shared.
 *
 * @param {object} ctx
 * @param {object} entry
 * @returns {any}
 */
function withEntryLimits(ctx, entry) {
  return applyEntryTimeout(applyEntryResponseCap(ctx, entry), entry);
}

/**
 * One row for one enabled entry.
 *
 * @param {object} company
 * @param {{fetchJson: Function, fetchText: Function, providers: Map|null, httpCtx: object|null, sources: object}} deps
 * @returns {Promise<object>}
 */
async function verifyOne(company, { fetchJson, fetchText, providers, httpCtx, sources }) {
  const name = typeof company.name === 'string' ? company.name : '(unnamed)';
  if (refusedEntry(company, sources)) return { name, status: 'skipped', reason: 'its rules keep software out, so I did not open it.' };
  // An unknown provider comes first, as in scan.mjs: a good URL would hide the mistyped name.
  let resolved = null;
  if (providers && providers.size > 0) {
    resolved = resolveProvider(company, providers, { skipIds: ['local-parser'] });
    if (resolved?.error) {
      return {
        name,
        status: 'missing',
        errorKind: 'unknown',
        provider: typeof company.provider === 'string' ? company.provider : 'unknown',
        reason: resolved.error,
      };
    }
  }
  const match =
    parseAtsSlug(company.api) || parseAtsSlug(company.careers_url);
  // `ashby: { embed: true }` means that the posting API is off. Asking it would report a live board as a
  // wrong slug, so the provider reads the embed page below.
  const embedOnly = match?.ats === 'ashby' && /** @type {any} */ (company).ashby?.embed === true;
  if (match && !embedOnly) {
    // The entry's own limits hold for its own board. The boards tried below are others.
    const entryFetchJson = withEntryLimits({ fetchJson }, company).fetchJson;
    const probe = await probeSlug(match.ats, match.slug, { fetchJson: entryFetchJson, eu: match.eu, decoded: true });
    if (probe.status === 'live' || probe.status === 'empty') return { name, ...probe };
    // A wrong slug, or the company moved to another job board.
    if (probe.errorKind === 'slug_gone' || probe.errorKind === 'unknown') {
      const suggested = await discoverAlternates(name, { fetchJson, fetchText });
      if (suggested) return { name, ...probe, suggested };
    }
    return { name, ...probe };
  }

  // The scan's providers, without local-parser: a check must never run a command from the settings.
  if (providers && providers.size > 0) {
    if (resolved && resolved.provider) {
      const probe = await probeProvider(company, resolved.provider, withEntryLimits({ ...(httpCtx || makeHttpCtx()) }, company));
      return { name, ...probe };
    }
    const full = resolveProvider(company, providers);
    if (full?.provider?.id === 'local-parser') {
      return {
        name,
        status: 'skipped',
        provider: 'local-parser',
        reason: 'local parser; verify-portals does not run it. Use scan.mjs to read this board.',
      };
    }
  }

  return {
    name,
    status: 'skipped',
    reason: 'no provider matched. Name a provider this scanner loads, or set a careers_url a provider detects. verify-portals does not verify that board.',
  };
}

/**
 * Check the tracked_companies and job_boards of a portals file.
 *
 * @param {string} filePath - Path to a portals.yml.
 * @param {{fetchJson?: Function}} [deps]
 * @returns {Promise<{found: boolean, results: Array<object>}>} found=false when the file is absent. Each row says in `list` which of the two it is from.
 */
export async function verifyPortalsFile(
  filePath,
  { fetchJson = probeFetchJson, providers = null, httpCtx = null } = {},
) {
  if (!existsSync(filePath)) return { found: false, results: [] };
  const config = loadYaml(readFileSync(filePath, 'utf-8'));
  const results = [];
  for (const list of ['tracked_companies', 'job_boards']) {
    const rows = await verifyCompanies(config?.[list], { fetchJson, providers, httpCtx });
    results.push(...rows.map((row) => ({ ...row, list })));
  }
  return { found: true, results };
}
