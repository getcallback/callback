/**
 * verify-portals.mjs — ATS slug validator for portals.yml.
 *
 * When an entry is added to portals.yml, its ATS slug (the path segment in
 * `careers_url`, e.g. `jobs.lever.co/<slug>`) is easy to guess wrong — and a
 * wrong slug 404s silently on every future scan, so the entry never appears in
 * results and the mistake is invisible. This module probes each entry and
 * says which resolve, in two tiers (see verifyCompanies() below):
 *   1. Greenhouse / Ashby / Lever — the URL carries a parseable slug, hit
 *      directly; when it is gone, slugs derived from the name are probed too.
 *   2. Every other host (Workday, SmartRecruiters, the aggregator feeds …) —
 *      routed through the same provider plugins the scanner uses.
 *
 * A 200 that returns an empty job list is reported as 'live but empty' — a
 * legitimate state during between-hires periods — kept distinct from an
 * unresolved (404/wrong) slug so a quiet board is not mistaken for a typo.
 *
 * Importing the module runs nothing, and all network access goes through an
 * injectable `fetchJson`, so the pure logic is testable offline.
 */

import { existsSync, readFileSync } from 'fs';
import { isIP } from 'net';
import { loadYaml } from './lib/yaml-document.mjs';
import { applyEntryResponseCap } from './lib/entry-response-cap.mjs';
import { applyEntryTimeout } from './lib/entry-timeout.mjs';

import { fetchJson as defaultFetchJson, fetchText as defaultFetchFullText, fetchTextHead as defaultFetchText, makeHttpCtx } from './providers/_http.mjs';
import { ASHBY_MAX_BYTES, ASHBY_TIMEOUT_MS, buildEmbedUrl as ashbyEmbedUrl, parseEmbedAppData as parseAshbyEmbed } from './providers/ashby.mjs';
import { LEVER_TIMEOUT_MS } from './providers/lever.mjs';
import { isBlockedAddress } from './providers/_ip-guard.mjs';

// The portal probes are the one place that keeps following redirects: they hit
// the ATS vendors' own hosts, and a moved board answers with a 3xx. `_http.mjs`
// refuses redirects by default, so the probes follow them here, one hop
// at a time under redirect:'manual', and each hop is checked like the first
// request. A hostname is checked where it resolves (engine/providers/_ip-guard.mjs),
// but a literal address is dialled without a lookup, so it is checked here.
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
  if (isBlockedRedirectHost(next.hostname)) return null;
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

// How to turn a slug into a probe URL, and where the job list lives in the
// response, for each supported ATS. Greenhouse/Ashby wrap jobs in `{ jobs }`;
// Lever returns a bare array. `includeCompensation` mirrors the ashby provider.
// `timeoutMs` is the one the provider fetches the same board with, so a board
// `scan` reads is not reported unreachable here (none: _http.mjs's default).
export const ATS = {
  greenhouse: {
    probeUrl: (slug) =>
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`,
    jobCount: (json) => (Array.isArray(json?.jobs) ? json.jobs.length : null),
    // The board root publishes its owner: {"name":"Stripe","content":""}. The
    // Ashby and Lever posting APIs answer no such question, so those two read
    // their owner off the board page <title> instead (see below).
    ownerUrl: (slug) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`,
    ownerKind: 'json',
    ownerName: (json) => (typeof json?.name === 'string' ? json.name.trim() : null),
  },
  ashby: {
    probeUrl: (slug) =>
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`,
    timeoutMs: ASHBY_TIMEOUT_MS,
    // The same body ceiling the provider reads this endpoint with, so a board
    // the scan can read is never reported missing here.
    maxBytes: ASHBY_MAX_BYTES,
    // Past even that ceiling the provider reads the embed listing instead
    // (engine/providers/ashby.mjs), so the probe counts the board the same way rather
    // than reporting a board the scan can read as missing.
    oversized: async (slug, { fetchEmbed }) => {
      const html = await fetchEmbed(ashbyEmbedUrl(slug), { timeoutMs: ASHBY_TIMEOUT_MS, redirect: 'error' });
      const board = parseAshbyEmbed(String(html));
      return board ? board.jobPostings.length : null;
    },
    jobCount: (json) => (Array.isArray(json?.jobs) ? json.jobs.length : null),
    // The posting API returns only {jobs, apiVersion}; the board page titles
    // itself with the owner ('deepset Jobs'), which is the only name either
    // Ashby or Lever exposes publicly.
    ownerUrl: (slug) => `https://jobs.ashbyhq.com/${encodeURIComponent(slug)}`,
    ownerKind: 'html',
    ownerName: (html) => boardTitleOwner(html),
  },
  lever: {
    // EU boards (jobs.eu.lever.co) resolve to api.eu.lever.co, mirroring the
    // provider's resolveApiUrl; the default is the base instance.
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

// Recognize an ATS + slug from a careers_url OR an `api:` URL. Every entry pins
// its exact host via new URL(), matching the providers' resolveApiUrl guards.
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
 * Identify the ATS and slug embedded in a careers_url or api URL.
 *
 * @param {string} url - A `careers_url` or `api` value from portals.yml.
 * @returns {{ats: string, slug: string, eu?: boolean}|null} Match, or null for
 *   non-ATS URLs (branded careers pages, Workday, job boards, etc.) which this
 *   tool skips. `eu` is set for Lever's EU data-residency instance.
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

/**
 * Derive candidate ATS slugs from a company name.
 *
 * Slugs are conventionally the company name lowercased with separators dropped
 * or dashed, so we generate the common shapes plus the first word alone (many
 * boards use just the brand, e.g. 'Acme Corp' → 'acme'). Order is deterministic
 * and duplicates are removed so each distinct candidate is probed once.
 *
 * No suffix is ever built on the FIRST WORD alone: 'Nimbus Data' would yield
 * 'nimbusai', which is a different company's name, not a form of this one. The
 * winner is attached as `suggested`, and `fix-slugs.mjs` writes it into
 * portals.yml with no further identity check.
 *
 * The bare first word stays deliberately: many boards really are
 * just the brand ('Acme Corp' → 'acme'), and it adds no token that the company
 * does not have.
 *
 * @param {string} name - Company display name.
 * @returns {string[]} Distinct candidate slugs, most-specific first.
 */
const SLUG_SUFFIXES = ['ai', 'tech', 'io', 'hq', 'labs'];

export function deriveSlugCandidates(name) {
  if (!String(name ?? '').trim()) return [];
  // ASCII-fold BEFORE splitting. The previous `[a-z0-9\s]` pass turned an
  // accented letter into a SEPARATOR, so "Telefónica" became the two words
  // "telef nica" and never produced "telefonica" — the slug the board actually
  // uses — while "Société Générale" shattered into four fragments and even the
  // first-word heuristic above yielded "soci".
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
 * Classify a fetch/probe failure for scan summaries and slug diagnostics.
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
 * Probe one ATS for one slug and classify the result.
 *
 * @param {string} ats - Key into ATS (greenhouse | ashby | lever).
 * @param {string} slug - Candidate slug to probe.
 * @param {{fetchJson?: Function, fetchEmbed?: Function, eu?: boolean}} [deps] - Injectable
 *   HTTP for testability; `eu` selects Lever's EU data-residency instance;
 *   `fetchEmbed` reads a full page for an ATS with an `oversized` fallback.
 * @returns {Promise<{ats,slug,url,status,jobCount?,httpStatus?,errorKind?,reason?}>}
 *   status is 'live' (jobs > 0), 'empty' (200, no jobs), or 'missing'
 *   (404/error/unexpected shape).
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
        // Fall through: report the original size error, not the fallback's.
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
 * Pull the board owner's name out of a careers page <title>.
 *
 * Both providers title the board after its owner and append a jobs suffix:
 * 'deepset Jobs' on Ashby, 'Diabolocom' or 'Lever Demo 2' on Lever. The suffix is
 * stripped when present; everything else is left for canonicalNameTokens to judge.
 *
 * @param {string} html - The head of the board page.
 * @returns {string|null} The owner name, or null when no title is present.
 */
export function boardTitleOwner(html) {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html || ''));
  if (!m) return null;
  // Decode before collapsing whitespace: `&nbsp;` is a space once decoded, and
  // collapsing first would leave it as literal text in the middle of a name.
  const title = decodeEntities(m[1]).replace(/\s+/g, ' ').trim();
  if (!title) return null;
  return title.replace(/\s+jobs$/i, '').trim() || null;
}

// Tokens that carry no identity. A leading article and a trailing legal designator
// can differ between how a company writes its name and how its ATS board is titled,
// so they are dropped before comparing. Nothing else is: 'Systems', 'AI', 'Airlines'
// and 'Grumman' are exactly what distinguishes Mercury Systems from Mercury.
const NAME_ARTICLES = new Set(['the']);
const NAME_DESIGNATORS = new Set([
  'inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'plc', 'corp',
  'corporation', 'co', 'company', 'gmbh', 'ag', 'kg', 'sa', 'sas', 'sarl', 'srl',
  'spa', 'bv', 'nv', 'ab', 'as', 'oy', 'aps', 'pty', 'pte', 'kk', 'kft',
]);

/**
 * Reduce a company or board name to the tokens that actually identify it.
 *
 * Accents fold through the shared `asciiFold` (Café -> cafe), which also carries
 * the Latin letters NFD does not decompose — Işık -> isik, Møller -> moller,
 * Großmann -> grossmann, Đại -> dai — where a bare strip-the-marks pass deletes
 * the letter outright.
 *
 * THE AMPERSAND RULE RUNS BEFORE THE FOLD, AND THE ORDER IS LOAD-BEARING.
 * A spaced ampersand is a word ('Hims & Hers' -> hims and hers); an unspaced one
 * is punctuation ('AT&T' -> att). Only the raw string still tells them apart:
 * `asciiFold` has resolved every '&' by the time it returns, whichever
 * `punctuation` mode it ran in. Fold first and 'Hims & Hers' silently loses its
 * 'and' under 'delete', or 'AT&T' splits into two tokens under 'space'.
 *
 * `punctuation: 'delete'` because these tokens are compared for EQUALITY, never
 * substring-matched, so a hyphen or apostrophe must keep joining its word
 * ("L'Oréal" -> loreal) exactly as the inline strip this replaced did.
 * Whitespace is collapsed to single spaces first, so 'delete' — which removes a
 * tab rather than collapsing it — cannot weld two words together.
 *
 * A leading article and any trailing legal designators are dropped afterwards.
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
 * Does a discovered board's owner name refer to the company we are repairing?
 *
 * Canonical equality, deliberately not a prefix. A shorter tracked name is not
 * evidence that a longer board name is the same company: Mercury and Mercury
 * Systems, Scale and Scale AI, Northrop and Northrop Grumman are all real and
 * distinct. A prefix-only match ('Nimbus Data' against a board named 'Nimbus')
 * may well be the same company, but this path writes portals.yml unreviewed, so
 * it is not adopted here.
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
 * Confirm a candidate board belongs to this company before it can be written.
 *
 * Fails CLOSED for any ATS that publishes an owner, and does not distinguish
 * "owned by someone else" from "could not ask": both mean unconfirmed, and an
 * unconfirmed board must not be written into portals.yml unreviewed. A missed
 * suggestion costs a look at the company's page; a wrong one relabels another
 * employer's postings in scan.mjs.
 * The reason is recorded so a transient outage is not read as a mismatch.
 *
 * Every ATS in the table above publishes an owner, so all three are confirmed
 * here. The `no-owner-endpoint` pass-through is a guard for a FUTURE entry that
 * defines no `ownerUrl`: it keeps this function total instead of throwing on
 * one. Such an entry would need its own identity signal before boards found on
 * it could be adopted, so the reason is returned rather than swallowed.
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
    // A 404 here means the board root is gone; anything else (429, 5xx, network)
    // means we could not ask. Neither confirms identity, but they are different
    // facts and the summary should not report an outage as somebody else's board.
    out = { ok: false, reason: classifyFetchError(err) === 'slug_gone' ? 'owner-absent' : 'owner-unreachable' };
  }
  cache?.set(key, out);
  return out;
}

/**
 * Probe slug variants across all ATSes; prefer live boards over empty ones.
 *
 * No first-word suffix variants. Nothing downstream re-checks identity:
 * the winner is attached as `suggested` and `fix-slugs.mjs` writes it into
 * portals.yml, so 'Nimbus Data' adopting the live board 'nimbusai' silently
 * relabels Nimbus AI's postings. Those candidates are never this company's name
 * to begin with, so leaving them out costs nothing.
 */
async function discoverAlternates(name, { fetchJson, fetchText }) {
  let bestEmpty = null;
  // A live board whose identity could not be confirmed is NOT a suggestion: it is
  // never adopted, and `fix-slugs` still refuses to write it. It is worth
  // reporting all the same, because "your slug 404s and there is a live board at
  // ashby/<slug> owned by someone else" and "your slug 404s and nothing answers"
  // are different facts about a company and the summary showed neither.
  let bestRejected = null;
  // One owner lookup per (ats, eu, slug) per company, so the added identity check
  // cannot multiply requests when candidates repeat across the probe order.
  const cache = new Map();
  for (const slug of deriveSlugCandidates(name)) {
    for (const ats of Object.keys(ATS)) {
      // Lever no longer has a separate 'lever-eu' registry key (unified into a
      // single 'lever' + eu flag), so both instances must be probed explicitly
      // here or EU-only tenants become undiscoverable.
      const euVariants = ats === 'lever' ? [false, true] : [false];
      for (const eu of euVariants) {
        const r = await probeSlug(ats, slug, { fetchJson, eu });
        if (r.status !== 'live' && r.status !== 'empty') continue;
        const owner = await ownerConfirmed(ats, slug, name, { fetchJson, fetchText, eu, cache });
        if (!owner.ok) {
          // Only a live board is worth reporting. An empty unconfirmed board says
          // nothing the operator can act on, and `!bestRejected` keeps the first
          // (widest-derived) candidate rather than the last one probed.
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
  // The winner still wins; the rejection rides along so the caller can report it
  // without the gate moving.
  if (bestEmpty) return { ...bestEmpty, rejectedAlternate: bestRejected };
  if (bestRejected) return { rejectedAlternate: bestRejected };
}

/**
 * A liveness probe must never paginate an entire board — that is slow and rude
 * to the careers site (many rate-limit or bot-block aggressively). We signal
 * this sentinel when a provider exhausts its request budget; the probe reads it
 * as "the budgeted pages came back fine → the endpoint is live", we just do not
 * learn the exact total. Distinct from a real HTTP error (a broken board).
 */
class ProbePageBudgetReached extends Error {}

/**
 * A handful of requests, not one: some providers must spend requests before
 * the first job can arrive — SuccessFactors CSB does a locale-discovery GET,
 * then one POST per advertised locale until it hits the job-bearing one. A
 * 1-request budget would misreport every such tenant as 'empty'.
 */
const PROBE_REQUEST_BUDGET = 4;

/**
 * Wrap an http context so a provider gets a bounded number of successful list
 * requests (PROBE_REQUEST_BUDGET).
 *
 * Cooperating providers also see `maxPages: 1` and stop on their own (we then
 * learn the first-page count). Providers that ignore the hint are cut off via
 * the sentinel above — so the probe is bounded for every provider, whether or
 * not it honors `maxPages`. `wasTripped()` reports a cut-off even when the
 * provider swallowed the sentinel internally (e.g. a per-locale try/catch).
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
 * Probe one non-ATS entry through the provider plugin the scanner would use.
 *
 * @param {object} entry - portals.yml entry (tracked_companies or job_boards).
 * @param {import('./providers/_types.js').Provider} provider
 * @param {import('./providers/_types.js').Context} baseCtx
 * @returns {Promise<{provider,status,jobCount?,partial?,httpStatus?,errorKind?,reason?}>}
 *   status is 'live' (postings found), 'empty' (endpoint OK, no postings), or
 *   'missing' (the board 404s/errors — the company would silently drop from
 *   every scan). `partial` marks a live board whose exact count the bounded
 *   probe did not measure.
 */
export async function probeProvider(entry, provider, baseCtx) {
  const { ctx, wasTripped } = boundedProbeCtx(baseCtx);
  try {
    const jobs = await provider.fetch(entry, ctx);
    const count = Array.isArray(jobs) ? jobs.length : 0;
    if (count > 0) {
      const result = { provider: provider.id, status: 'live', jobCount: count };
      if (wasTripped()) result.partial = true;
      return result;
    }
    // Zero jobs but the budget guard fired: the provider swallowed the sentinel
    // (per-locale/per-page try/catch) after its budgeted requests all came back
    // fine — the endpoint is reachable, we just never reached a job-bearing
    // page. Same verdict as the propagated-sentinel case below.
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
 * Verify each enabled portals.yml entry's board is reachable.
 *
 * Two tiers, cheapest first. An explicit provider id the scanner does not
 * load is reported before either tier, so a recognizable URL cannot hide the typo.
 *   1. Greenhouse/Ashby/Lever slugs are probed directly (one JSON request each),
 *      with cross-probe suggestions when a slug 404s.
 *   2. Everything else is routed through the SAME provider plugins the scanner
 *      uses (Workday, SuccessFactors, SmartRecruiters, Avature, …), bounded to
 *      a few requests. This catches broken non-ATS boards that used to be
 *      reported as an un-actionable "skipped".
 * An entry reaches `skipped` only when no provider claims it. Entries are
 * probed through a small bounded pool (`concurrency`, 6 by default): one entry at a time made a
 * large portals.yml outlast the web Portals page's 110 s budget, so the health
 * check timed out instead of naming the broken boards. Rows keep input order.
 *
 * @param {Array<object>} companies - portals.yml entries (tracked_companies and/or job_boards).
 * @param {{fetchJson?: Function, providers?: Map, httpCtx?: object, concurrency?: number}} [deps]
 *   `providers`/`httpCtx` enable tier 2; omit them (as the ATS unit tests do) to
 *   get tier-1-only behavior where non-ATS entries stay `skipped`.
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
  const rows = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      rows[i] = await verifyOne(list[i], { fetchJson, fetchText, providers, httpCtx });
    }
  };
  const safeConcurrency = Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 6;
  await Promise.all(Array.from({ length: Math.min(safeConcurrency, list.length) }, worker));
  return rows;
}

/**
 * Apply an entry's `timeout_ms` and `max_response_mb` to a ctx, as scan.mjs
 * does, so the check reads a board with the same limits
 * the scan does. The ctx's fetchers are replaced in place; pass a copy when
 * it is shared.
 *
 * @param {object} ctx
 * @param {object} entry
 * @returns {any}
 */
function withEntryLimits(ctx, entry) {
  return applyEntryTimeout(applyEntryResponseCap(ctx, entry), entry);
}

/**
 * One health row for one enabled entry; the body of verifyCompanies' pool.
 *
 * @param {object} company
 * @param {{fetchJson: Function, fetchText: Function, providers: Map|null, httpCtx: object|null}} deps
 * @returns {Promise<object>}
 */
async function verifyOne(company, { fetchJson, fetchText, providers, httpCtx }) {
  const name = typeof company.name === 'string' ? company.name : '(unnamed)';
  // scan.mjs rejects an unknown provider before it looks at the URL. Probing
  // a Greenhouse URL first used to return live, and nobody saw the typo.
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
  // An Ashby entry that opts into the embed source (`ashby: { embed: true }`)
  // is one whose posting API is disabled. Tier 1 probes exactly that API, so
  // it would report a live board as a wrong slug; the provider layer below
  // reads the embed page instead.
  const embedOnly = match?.ats === 'ashby' && /** @type {any} */ (company).ashby?.embed === true;
  if (match && !embedOnly) {
    // The entry's own board is read with its timeout_ms and max_response_mb,
    // as scan.mjs reads it. Alternates below are other boards and keep the
    // defaults.
    const entryFetchJson = withEntryLimits({ fetchJson }, company).fetchJson;
    const probe = await probeSlug(match.ats, match.slug, { fetchJson: entryFetchJson, eu: match.eu, decoded: true });
    if (probe.status === 'live' || probe.status === 'empty') return { name, ...probe };
    // Wrong slug or ATS migration — cross-probe only for slug/unknown failures.
    if (probe.errorKind === 'slug_gone' || probe.errorKind === 'unknown') {
      const suggested = await discoverAlternates(name, { fetchJson, fetchText });
      if (suggested) return { name, ...probe, suggested };
    }
    return { name, ...probe };
  }

  // Tier 2: hand the entry to the scanner's provider layer. Skip the
  // local-parser provider. A health check must stay network-only and never
  // execute a configured local command. The unknown-provider error was
  // already returned above, before a recognizable URL could hide it.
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
    reason: 'no provider matched. Name a provider this scanner loads, set a careers_url a provider detects, or set scan_method: websearch for the scan.mjs agent handoff. verify-portals does not verify that board.',
  };
}

/**
 * Read a portals file and verify its tracked_companies and job_boards slugs.
 *
 * @param {string} filePath - Path to a portals.yml.
 * @param {{fetchJson?: Function}} [deps]
 * @returns {Promise<{found: boolean, results: Array<object>}>} found=false when
 *   the file is absent (a graceful no-op for fresh setups / CI).
 */
export async function verifyPortalsFile(
  filePath,
  { fetchJson = probeFetchJson, providers = null, httpCtx = null } = {},
) {
  if (!existsSync(filePath)) return { found: false, results: [] };
  const config = loadYaml(readFileSync(filePath, 'utf-8'));
  // tracked_companies and job_boards carry the same entry shape and both feed the
  // scanner, so sweep both — a job board going dark is exactly as worth surfacing
  // as a company board 404ing.
  const entries = [
    ...(Array.isArray(config?.tracked_companies) ? config.tracked_companies : []),
    ...(Array.isArray(config?.job_boards) ? config.job_boards : []),
  ];
  const results = await verifyCompanies(entries, { fetchJson, providers, httpCtx });
  return { found: true, results };
}
