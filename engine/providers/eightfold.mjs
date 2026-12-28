// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Eightfold AI: the public JSON API of each tenant, no sign-in.
// Board: https://<tenant>.eightfold.ai/careers[?domain=<domain>]. Many employers show the same board on a host of
// their own, which is read only when the entry names it, as a bare hostname: `eightfold_host: careers.acme.com`.
//
// v2:   GET https://<host>/api/apply/v2/jobs?domain=<domain>&start=<n>&num=<n>
//       { positions: [...], count, domain }. `domain` is optional; a tenant with several brands splits its board by it.
// PCSX: GET https://<host>/api/pcsx/search?domain=<domain>&start=<n>
//       { data: { count, positions: [...] } }, with other field names. A tenant that moved to it answers v2 with
//       403 {"message": "Not authorized for PCSX"}. Any other 403 is a refusal.
// The robots.txt of *.eightfold.ai allows both. A page holds 10 rows, whatever `num` says.
//
// A long walk of a large tenant ends in a 429, so an entry can list search terms. Each is its own walk:
//   eightfold:
//     queries: ["data engineer", "product designer"]
//     location: "United States"   # optional, for every query
//
// Known limit: some tenants answer 403 to the addresses of data centres. The same request works from a home.

import { abortableSleep, fetchJsonWithRetry, isRetryableError, parseRetryAfterMs } from './_http.mjs';
import { isRefusal } from '../lib/refusal.mjs';
import { currentAbortSignal } from './_connection-scope.mjs';
import { coerceId } from './_ids.mjs';
import { markKeywordScope, markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';
import { maxPagesOf } from './_config-utils.mjs';

const EIGHTFOLD_HOST_RE = /^[a-z0-9-]+\.eightfold\.ai$/i;
// At least two labels and a last one of letters, so no scheme, port, path, wildcard or IPv4 address fits.
const BRANDED_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const PAGE_SIZE = 10;
// 2,000 postings. An entry can raise it with `max_pages`.
const DEFAULT_MAX_PAGES = 200;
// The most an entry can ask for.
const MAX_PAGES_CAP = 1000;
// Eightfold limits bursts, and a board of 600 jobs is 60 requests.
const INTER_PAGE_DELAY_MS = 250;

const RETRY_POLICY = { retries: 3, baseDelayMs: 500, maxDelayMs: 8_000 };
// PCSX tenants are the large ones, and answer 429 to a long walk at the v2 pace.
const PCSX_INTER_PAGE_DELAY_MS = 400;
// The longest one board may wait in all after a 5xx or a dropped connection.
const RATE_LIMIT_BUDGET_MS = 5 * 60 * 1000;
const TRANSIENT_BACKOFF_BASE_MS = 1000;
const TRANSIENT_BACKOFF_CAP_MS = 60 * 1000;
// The pause between pages grows to at most 8 times its length.
const MAX_RATE_FACTOR = 8;
const PCSX_RETRY_POLICY = { retries: 5, baseDelayMs: 2_000, maxDelayMs: 32_000 };
const SEARCH_KEYS = ['queries', 'location'];

/**
 * The entry's own API host (`eightfold_host`), lowercased, or null when it is absent or not a bare hostname.
 *
 * @param {any} entry
 * @returns {string|null}
 */
export function brandedHost(entry) {
  const raw = entry?.eightfold_host;
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase();
  return host.length <= 253 && BRANDED_HOST_RE.test(host) ? host : null;
}

/**
 * No block, or an empty list, is the full walk. A malformed block throws: a typo must not start a full walk.
 *
 * @param {any} entry
 * @returns {{queries: string[], location: (string|null)}}
 */
export function resolveSearch(entry) {
  const cfg = entry?.eightfold;
  if (cfg === undefined || cfg === null) return { queries: [], location: null };
  if (typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error(`eightfold: the eightfold: block on ${entry?.name} must be a mapping, e.g. eightfold: { queries: ["data engineer"] }`);
  }
  const unknown = Object.keys(cfg).filter((k) => !SEARCH_KEYS.includes(k));
  if (unknown.length > 0) {
    throw new Error(`eightfold: the eightfold: block on ${entry?.name} has unknown key(s) ${unknown.join(', ')} — only eightfold.queries and eightfold.location are read`);
  }
  // Only an omitted key takes the default: a key left blank in YAML is null, and must not start the full walk.
  const raw = cfg.queries === undefined ? [] : cfg.queries;
  if (!Array.isArray(raw) || raw.some((q) => typeof q !== 'string')) {
    throw new Error(`eightfold: eightfold.queries on ${entry?.name} must be a list of search strings`);
  }
  // The server's search ignores case, so the same term in another case would walk the same postings twice.
  /** @type {Map<string, string>} */
  const byKey = new Map();
  for (const q of raw.map((s) => s.trim()).filter(Boolean)) {
    if (!byKey.has(q.toLowerCase())) byKey.set(q.toLowerCase(), q);
  }
  const queries = [...byKey.values()];
  if (raw.length > 0 && queries.length === 0) {
    // A blank query is the whole board.
    throw new Error(`eightfold: eightfold.queries on ${entry?.name} holds only blank strings — list search terms, or remove it to walk the full board`);
  }
  const loc = cfg.location === undefined ? null : cfg.location;
  if (cfg.location !== undefined && typeof loc !== 'string') {
    throw new Error(`eightfold: eightfold.location on ${entry?.name} must be one string, e.g. "United States"`);
  }
  return { queries, location: loc && loc.trim() ? loc.trim() : null };
}

/**
 * @param {URLSearchParams} params
 * @param {{query?: (string|null), location?: (string|null)}} search
 */
function setSearch(params, search) {
  if (search.query) params.set('query', search.query);
  if (search.location) params.set('location', search.location);
}

function isTrustedHost(hostname, branded) {
  return EIGHTFOLD_HOST_RE.test(hostname) || (branded !== null && hostname.toLowerCase() === branded);
}

// Every request passes here before it is sent.
const assertEightfoldUrl = (/** @type {string} */ url, /** @type {string | null} */ branded) => assertTrustedUrl(url, 'eightfold', (host) => isTrustedHost(host, branded), "*.eightfold.ai or the entry's eightfold_host");

/**
 * `api` wins over `careers_url`, so a branded careers page can stay next to a pinned tenant host.
 * `domain` on the entry wins over ?domain= in the address.
 *
 * @param {import('./_types.js').PortalEntry & {domain?: string, eightfold_host?: string}} entry
 * @returns {{host: string, domain: (string|null)}|null}
 */
export function resolveTenant(entry) {
  const branded = brandedHost(entry);
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (!isTrustedHost(parsed.hostname, branded)) continue;

    const override = typeof entry.domain === 'string' && entry.domain.trim()
      ? entry.domain.trim()
      : null;
    const fromUrl = parsed.searchParams.get('domain');
    const domain = override || (fromUrl && fromUrl.trim() ? fromUrl.trim() : null);

    return { host: parsed.hostname.toLowerCase(), domain };
  }
  return null;
}

/**
 * @param {{host: string, domain?: (string|null)}} tenant
 * @param {number} [start] - Row offset (0-based).
 * @param {number} [num]
 * @param {{query?: (string|null), location?: (string|null)}} [search]
 * @returns {string}
 */
export function buildApiUrl(tenant, start = 0, num = PAGE_SIZE, search = {}) {
  const params = new URLSearchParams();
  if (tenant.domain) params.set('domain', tenant.domain);
  setSearch(params, search);
  params.set('start', String(start));
  params.set('num', String(num));
  return `https://${tenant.host}/api/apply/v2/jobs?${params.toString()}`;
}

/**
 * @param {{host: string, domain?: (string|null)}} tenant
 * @param {number} [start] - Row offset (0-based).
 * @param {{query?: (string|null), location?: (string|null)}} [search]
 * @returns {string}
 */
export function buildPcsxUrl(tenant, start = 0, search = {}) {
  const params = new URLSearchParams();
  if (tenant.domain) params.set('domain', tenant.domain);
  setSearch(params, search);
  params.set('start', String(start));
  return `https://${tenant.host}/api/pcsx/search?${params.toString()}`;
}

/**
 * A PCSX page in the shape of a v2 page.
 *
 * @param {any} json
 * @returns {{positions: any[], count: (number|undefined)} | null} null when the body is not a PCSX page
 */
function normalizePcsxPage(json) {
  const data = json && typeof json === 'object' ? /** @type {any} */ (json).data : null;
  if (!data || typeof data !== 'object' || !Array.isArray(data.positions)) return null;
  // positionUrl is left alone: the ?pid= address keeps a posting seen before the tenant moved under the same key.
  const positions = data.positions.map((/** @type {any} */ p) => (p && typeof p === 'object'
    ? { ...p, t_create: p.t_create ?? p.postedTs ?? p.creationTs, ats_job_id: p.ats_job_id ?? p.atsJobId ?? p.displayJobId }
    : p));
  return { positions, count: typeof data.count === 'number' ? data.count : undefined };
}

/**
 * The address of a posting that has no `canonicalPositionUrl`.
 *
 * @param {{host: string, domain?: (string|null)}} tenant
 * @param {string} pid
 * @returns {string}
 */
export function buildJobUrl(tenant, pid) {
  const params = new URLSearchParams();
  params.set('pid', pid);
  if (tenant.domain) params.set('domain', tenant.domain);
  return `https://${tenant.host}/careers?${params.toString()}`;
}

/**
 * Every place of the posting, so that location_filter in scan.mjs sees each city.
 *
 * @param {any} p
 * @returns {string}
 */
function assembleLocation(p) {
  const parts = [];
  if (typeof p.location === 'string' && p.location.trim()) parts.push(p.location.trim());
  if (Array.isArray(p.locations)) {
    for (const loc of p.locations) {
      if (typeof loc === 'string' && loc.trim()) parts.push(loc.trim());
    }
  }
  return [...new Set(parts)].join(' · ');
}

/**
 * The jobs of one v2 page, or of a PCSX page after normalizePcsxPage. A row without a title or an https address is
 * left out. `canonicalPositionUrl` is often on the employer's own host: it is only shown, never requested.
 *
 * @param {unknown} json
 * @param {{host: string, domain?: (string|null)}} tenant
 * @param {string} companyName
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number, externalId?: string, requisitionId?: string}>}
 */
export function parseEightfoldResponse(json, tenant, companyName) {
  if (!json || typeof json !== 'object') return [];
  const positions = /** @type {any} */ (json).positions;
  if (!Array.isArray(positions)) return [];

  const out = [];
  for (const p of positions) {
    if (!p || typeof p !== 'object') continue;

    const title = (typeof p.name === 'string' && p.name.trim())
      ? p.name.trim()
      : (typeof p.posting_name === 'string' ? p.posting_name.trim() : '');
    if (!title) continue;

    let url = '';
    const canonical = typeof p.canonicalPositionUrl === 'string' ? p.canonicalPositionUrl.trim() : '';
    if (canonical) {
      try {
        const parsed = new URL(canonical);
        if (parsed.protocol === 'https:') url = parsed.href;
      } catch {
        // use the tenant's address below
      }
    }
    if (!url) {
      // An id that is an object must not become "pid=[object Object]", one address for many postings.
      const pid = coerceId(p.id) ?? coerceId(p.position_id);
      if (pid) url = buildJobUrl(tenant, pid);
    }
    if (!url) continue;

    /** @type {{title: string, url: string, company: string, location: string, postedAt?: number, externalId?: string, requisitionId?: string}} */
    const job = {
      title,
      url,
      company: companyName,
      location: assembleLocation(p),
    };
    const postedAt = toEpochMs(p.t_create) ?? toEpochMs(p.t_update);
    if (postedAt !== undefined) job.postedAt = postedAt;

    // Each id is coerced on its own, so a broken `id` does not hide `position_id`. ats_job_id is the employer's
    // requisition: several postings can share it, so it never stands in for the posting id.
    const ext = coerceId(p.id) ?? coerceId(p.position_id);
    if (ext) job.externalId = ext;
    const req = coerceId(p.ats_job_id);
    if (req) job.requisitionId = req;

    out.push(job);
  }
  return out;
}

/**
 * `max_pages` of the entry, or fewer when the caller only probes (ctx.maxPages).
 *
 * @param {any} entry
 * @param {any} ctx
 * @returns {number}
 */
function resolveMaxPages(entry, ctx) {
  const fromEntry = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
  const hint = Number(ctx?.maxPages);
  return Number.isFinite(hint) && hint > 0 ? Math.min(fromEntry, Math.floor(hint)) : fromEntry;
}

/** @type {Provider} */
export default {
  id: 'eightfold',
  // Tenant subdomains and branded hosts share one rate limit.
  fetchConcurrencyGroup: { limit: 1 },

  detect(entry) {
    try {
      const tenant = resolveTenant(entry);
      return tenant ? { url: buildApiUrl(tenant, 0, PAGE_SIZE) } : null;
    } catch {
      return null;
    }
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) {
      // resolveTenant ignores a malformed eightfold_host, so say which half is wrong.
      let hint = '';
      if (entry?.eightfold_host !== undefined) {
        hint = brandedHost(entry) === null
          ? ` (eightfold_host ${JSON.stringify(entry.eightfold_host)} must be one bare hostname, e.g. careers.example.com)`
          : ` (eightfold_host is ${brandedHost(entry)}, so careers_url or api must be an https:// URL on that host)`;
      }
      throw new Error(`eightfold: cannot derive API URL for ${entry.name}${hint}`);
    }
    const branded = brandedHost(entry);

    const maxPages = resolveMaxPages(entry, ctx);
    // A probe never reports a max_pages cut. Comparing the limits cannot tell: with max_pages: 1 both are 1.
    const probing = Number(ctx?.maxPages) > 0;

    // null is the full walk. A probe runs the first query only.
    const { queries, location } = resolveSearch(entry);
    if (queries.length === 0 && location) {
      console.error(`⚠️  eightfold: ${entry.name} sets eightfold.location without eightfold.queries — location applies to query walks only, so the full board is read`);
    }
    /** @type {Array<string|null>} */
    const walks = queries.length > 0 ? (probing ? queries.slice(0, 1) : queries) : [null];

    // A query run keeps a posting that two queries return once. The full walk keeps every row it reads.
    /** @type {any[]} */
    const all = [];
    /** @type {Set<string>} */
    const seen = new Set();
    // Decided once: 'v2', or 'pcsx' when the 403 of the very first page names PCSX. A switch later on would mix the
    // order of two APIs, and postings would be lost or doubled.
    let api = 'v2';
    // Over all walks. The first paces every request but one, the second tells whether a failure leaves a board to return.
    let requestsMade = 0;
    let pagesReadTotal = 0;
    // Why the board is partial. The end of this function picks the one that helps most.
    /** @type {Set<'rate-limited'|'fetch-error'|'page-cap'>} */
    const partialReasons = new Set();
    // Doubles after a 5xx or a dropped connection, and slows every later page of the board.
    let rateFactor = 1;
    const slowDown = () => { rateFactor = Math.min(MAX_RATE_FACTOR, rateFactor * 2); };
    // The waits of this walk and those inside fetchJsonWithRetry count against one budget.
    const retryBudget = { spentMs: 0, maxMs: RATE_LIMIT_BUDGET_MS };
    let transientAttempt = 0;
    // Errors of a request are worth asking again, errors in what it answered are not.
    const requestErrors = new WeakSet();
    // A body that is not JSON is an answer too, and must not spend the budget.
    const isTransientError = (/** @type {any} */ e) => !(e instanceof SyntaxError) && isRetryableError(e);
    const pacingMs = () => (api === 'pcsx' ? PCSX_INTER_PAGE_DELAY_MS : INTER_PAGE_DELAY_MS) * rateFactor;
    // What ended a walk that had pages already.
    /** @type {number | string} */
    let stoppedOn = 429;
    /** @type {number|null} */
    let fullWalkTotal = null;
    // Query runs only: the board throws when every query it started failed on its first page.
    /** @type {string[]} */
    const attempted = [];
    let firstPageFailures = 0;
    /** @type {unknown} */
    let firstPageError = null;

    for (const query of walks) {
      if (query !== null) attempted.push(query);
      const search = { query, location: query === null ? null : location };
      const label = query === null ? entry.name : `${entry.name} ${JSON.stringify(query)}`;
      /** @type {number|null} */
      let total = null;
      let rateLimited = false;
      /** @type {unknown} */
      let failed = null;
      // Rows count before duplicates go. A full last page can mean that more postings follow.
      let read = 0;
      let pagesRead = 0;
      let lastPageFull = false;

      let replaying = false;
      for (let page = 0; page < maxPages; page++) {
        const start = page * PAGE_SIZE;
        // A page asked for again has waited in the catch below.
        if (requestsMade > 0 && !replaying) await abortableSleep(pacingMs(), ctx, currentAbortSignal());
        replaying = false;
        requestsMade += 1;

        const request = async (/** @type {string} */ which) => {
          const url = which === 'pcsx' ? buildPcsxUrl(tenant, start, search) : buildApiUrl(tenant, start, PAGE_SIZE, search);
          assertEightfoldUrl(url, branded);
          const policy = which === 'pcsx' ? PCSX_RETRY_POLICY : RETRY_POLICY;
          try {
            return /** @type {any} */ (await fetchJsonWithRetry(
              /** @type {any} */ (ctx),
              url,
              {
                // A redirect could leave the host that was checked above.
                redirect: 'error',
                headers: { Accept: 'application/json' },
              },
              {
                ...policy,
                retryBudget,
                isRetryable: (/** @type {any} */ e) => {
                  if (!isTransientError(e)) return false;
                  // fetchJsonWithRetry cuts a Retry-After to maxDelayMs * 4. The walk waits a longer one in full.
                  const retryAfterMs = parseRetryAfterMs(e?.retryAfter);
                  return retryAfterMs === null || retryAfterMs <= policy.maxDelayMs * 4;
                },
              },
            ));
          } catch (err) {
            if (err !== null && typeof err === 'object') requestErrors.add(err);
            throw err;
          }
        };

        /** Every way a page can fail throws from here, so one failed query does not cost the postings of the others. */
        const readPage = async () => {
          let json;
          try {
            json = await request(api);
          } catch (err) {
            // This 403 is how a tenant says that it moved. Any other 403 is a refusal.
            const e = /** @type {any} */ (err);
            if (!(api === 'v2' && pagesReadTotal === 0 && e?.status === 403 && /\bPCSX\b/.test(e.body ?? ''))) throw err;
            let pcsxJson = null;
            try {
              pcsxJson = await request('pcsx');
            } catch (probeErr) {
              // PCSX refuses or is not there: the first 403 is the reason to report, because a 404 would read as a board
              // that is gone (dead-boards.mjs). A 429, a 5xx or a network error is its own problem.
              if ([403, 404, 410].includes(/** @type {any} */ (probeErr)?.status)) throw err;
              throw probeErr;
            }
            const page0 = normalizePcsxPage(pcsxJson);
            if (!page0) {
              // A 200 that is not a PCSX page: the API moved again.
              throw new Error(
                `eightfold: ${entry.name} answered 403 on /api/apply/v2/jobs and an unrecognized body on /api/pcsx/search — neither API is readable`,
                { cause: err },
              );
            }
            api = 'pcsx';
            return { positions: page0.positions, ...(page0.count === undefined ? {} : { count: page0.count }) };
          }
          // `in` throws on null, so the shape is checked first.
          if (api === 'pcsx' && !(json && typeof json === 'object' && 'positions' in json)) {
            const normalized = normalizePcsxPage(json);
            if (!normalized) {
              throw new Error(`eightfold: ${entry.name} returned an unrecognized /api/pcsx/search body at start=${start}`);
            }
            return { positions: normalized.positions, ...(normalized.count === undefined ? {} : { count: normalized.count }) };
          }
          // In a query walk a body without `positions` is a failed page. Read as empty, it would end the query as complete.
          if (query !== null && !Array.isArray(json?.positions)) {
            throw new Error(`eightfold: ${entry.name} returned a ${api === 'pcsx' ? '/api/pcsx/search' : '/api/apply/v2/jobs'} body with no positions list at start=${start}`);
          }
          return json;
        };

        let json;
        try {
          json = await readPage();
        } catch (err) {
          const status = /** @type {any} */ (err)?.status;
          // Not the end of the board: wait, slow down and ask for the same page until the budget is spent. A probe needs
          // the error at once, and a board that never answered is asked again at the end of the scan.
          if (pagesReadTotal > 0 && !probing && !currentAbortSignal()?.aborted && requestErrors.has(err) && isTransientError(err)) {
            slowDown(); // before the wait is sized against the page delay
            const retryAfterMs = parseRetryAfterMs(/** @type {any} */ (err)?.retryAfter);
            const backoffMs = Math.floor(Math.min(TRANSIENT_BACKOFF_CAP_MS, TRANSIENT_BACKOFF_BASE_MS * 2 ** transientAttempt) * Math.random());
            const waitMs = Math.max(retryAfterMs ?? 0, backoffMs, pacingMs());
            if (retryBudget.spentMs + waitMs <= retryBudget.maxMs) {
              retryBudget.spentMs += waitMs;
              transientAttempt += 1;
              await abortableSleep(waitMs, ctx, currentAbortSignal());
              if (currentAbortSignal()?.aborted) throw err;
              page -= 1; // retry the same page
              replaying = true;
              continue;
            }
          }
          // A full walk whose budget is spent keeps its pages and is partial. A probe gets the error as it is
          // (ADDING_A_PROVIDER.md).
          const transientExhausted = query === null && !probing && !currentAbortSignal()?.aborted && requestErrors.has(err) && isTransientError(err);
          if ((isRefusal(err) || transientExhausted) && (query === null ? all.length > 0 : pagesReadTotal > 0 && !probing)) {
            // Pages count and not postings: a query that matched nothing still read a page.
            rateLimited = true;
            stoppedOn = status ?? 'error';
            break;
          } else if ((query !== null || all.length > 0) && !probing && !isRefusal(err)) {
            // One failed query, or a full walk that fails later on, keeps what was read.
            failed = err;
            if (pagesRead === 0) {
              if (firstPageFailures === 0) firstPageError = err;
              firstPageFailures += 1;
            }
            break;
          } else {
            throw err;
          }
        }

        const jobs = parseEightfoldResponse(json, tenant, entry.name);
        read += jobs.length;
        for (const job of jobs) {
          if (query !== null) {
            const key = job.externalId ? `id:${job.externalId}` : `url:${job.url}`;
            if (seen.has(key)) continue;
            seen.add(key);
          }
          all.push(job);
        }

        const positions = Array.isArray(json?.positions) ? json.positions : [];
        if (total === null && typeof json?.count === 'number' && Number.isFinite(json.count)) {
          total = json.count;
        }
        pagesRead += 1;
        pagesReadTotal += 1;
        lastPageFull = positions.length >= PAGE_SIZE;

        // A short page wins over `count`, which on some tenants is the total before filters. Both are the source's own
        // numbers: a first page that an earlier query already returned can still have new postings behind it.
        if (positions.length === 0 || positions.length < PAGE_SIZE) break;
        if (total !== null && start + PAGE_SIZE >= total) break;
      }

      if (query === null) fullWalkTotal = total;
      if (rateLimited) {
        console.error(`⚠️  eightfold: ${label} stopped early on ${typeof stoppedOn === 'number' ? `HTTP ${stoppedOn}` : 'a transient error'} (${read}${total === null ? '' : ` of ${total}`} jobs) — the board is partial, not empty`);
        partialReasons.add(isRefusal({ status: stoppedOn }) ? 'rate-limited' : 'fetch-error');
      } else if (failed) {
        const cause = failed instanceof Error ? failed.message : String(failed);
        console.error(`⚠️  eightfold: ${label} failed after ${read} jobs (${cause}) — the board is partial`);
        partialReasons.add('fetch-error');
      } else if (!probing && total !== null && read < total && maxPages * PAGE_SIZE < total
        && pagesRead === maxPages && lastPageFull) {
        // `count` can be the total before filters, so a board that ends on a short page is complete.
        console.error(`⚠️  eightfold: ${label} truncated at max_pages=${maxPages} (${read} of ${total} jobs) — raise max_pages on this entry for more`);
        partialReasons.add('page-cap');
      } else if (!probing && total === null && pagesRead === maxPages && lastPageFull) {
        // No `count`, but the last page that max_pages allows was full: the board may go on.
        console.error(`⚠️  eightfold: ${label} truncated at max_pages=${maxPages} (${read} jobs; the response gave no count) — raise max_pages on this entry for more`);
        partialReasons.add('page-cap');
      }

      if (rateLimited && query !== null) {
        const skipped = walks.slice(attempted.length);
        if (skipped.length > 0) {
          console.error(`⚠️  eightfold: ${entry.name} skipped ${skipped.length} remaining quer${skipped.length === 1 ? 'y' : 'ies'} after ${typeof stoppedOn === 'number' ? `HTTP ${stoppedOn}` : 'a transient error'} (${skipped.map((q) => JSON.stringify(q)).join(', ')}) — scan again later for them`);
        }
        break;
      }
    }

    if (attempted.length > 0 && firstPageFailures === attempted.length) {
      // An outage, not a partial board.
      throw firstPageError;
    }

    if (partialReasons.size > 0) {
      // The reason tells a caller whether to raise max_pages or to scan again later.
      const reason = ['rate-limited', 'fetch-error', 'page-cap'].find((r) => partialReasons.has(/** @type {any} */ (r)));
      markTruncated(all, /** @type {string} */ (reason), {
        fetched: all.length,
        ...(fullWalkTotal === null ? {} : { total: fullWalkTotal }),
      });
      /** @type {any} */ (all).eightfoldTruncated = true;
    }

    // Even when every query was read to its end, the board covers only what they match. Skipped queries are not named.
    return queries.length > 0 ? markKeywordScope(all, 'eightfold.queries', attempted) : all;
  },
};
