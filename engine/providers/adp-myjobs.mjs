// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// ADP Recruiting Management, the "myjobs" career site of one employer. Another product than adp-workforcenow.mjs reads.
//   Board:   https://myjobs.adp.com/{site}/cx/job-listing
//   Posting: https://myjobs.adp.com/{site}/cx/job-details?reqId=...
// The site calls a public API on the same host, no sign-in:
//   Site:   GET /public/staffing/v1/career-site/{site}   { orgoid, clientName, ... }
//   List:   GET /public/staffing/v1/job-requisitions?rb=CareerSite&$top=N&$skip=M   { count, jobRequisitions: [...] }
//   Detail: GET /public/staffing/v1/job-requisitions/{reqId}?rb=CareerSite&lang=en_US
//           { jobRequisitions: [{ jobDescription, postingDate, ... }] }
//
// - List and detail need the header `orgoid`. It is looked up once and kept in `ctx.idCache`; an entry can also name it.
// - Every request needs `Accept-Language: en-US`. Node sends `*`, and the API answers that with an empty board.
// - `$skip` counts rows from 0. `limit` and `offset` are ignored: they give the first page for ever.
// - The list has no date and no text of the job. Only the detail has, and reading it is a choice of the entry.
// - A row without a title is no posting but a pool of candidates (`type: "Sourcing"`).
//
//   adpMyjobs:
//     orgoid: 0F18AC8F6B800272
//     fetchDetails: true
//     detailLimit: 25      # most detail requests for one scan

import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { cachedLookup } from './_cached-lookup.mjs';
import { intInRange, maxPagesOf } from './_config-utils.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { coerceId } from './_ids.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

const HOST = 'myjobs.adp.com';
const API_BASE = `https://${HOST}/public/staffing/v1`;

const PAGE_SIZE = 200; // the API accepts this many
const DEFAULT_MAX_PAGES = 100; // 20,000 postings
const MAX_PAGES_CAP = 1500;
const INTER_PAGE_DELAY_MS = 250;
const RETRY_POLICY = { retries: 2, baseDelayMs: 500, maxDelayMs: 8_000 };

const SITE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ORGOID_RE = /^[A-Za-z0-9]{8,64}$/;
// Not sites, but paths of the API and its files.
const RESERVED_SEGMENTS = new Set(['public', 'admin', 'myadp_prefix']);

/**
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
export function resolveSite(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.hostname.toLowerCase() !== HOST) continue;
    const seg = parsed.pathname.split('/').filter(Boolean)[0];
    if (!seg || !SITE_RE.test(seg) || RESERVED_SEGMENTS.has(seg.toLowerCase())) continue;
    return seg;
  }
  return null;
}

/** @param {any} entry */
function parseConfig(entry) {
  const cfg = (entry && entry.adpMyjobs) || {};
  return {
    orgoid: typeof cfg.orgoid === 'string' && ORGOID_RE.test(cfg.orgoid.trim()) ? cfg.orgoid.trim() : null,
    fetchDetails: cfg.fetchDetails === true,
    detailLimit: intInRange(cfg.detailLimit, 25, 1, 100),
  };
}

/**
 * @param {any} ctx
 * @param {string} site
 * @param {string | null} override
 * @returns {Promise<string>}
 */
async function resolveOrgoid(ctx, site, override) {
  if (override) return override;
  return cachedLookup(ctx?.idCache, site.toLowerCase(), async () => {
    const json = await fetchJsonWithRetry(
      ctx,
      `${API_BASE}/career-site/${encodeURIComponent(site)}`,
      { redirect: 'error', headers: { accept: 'application/json', 'accept-language': 'en-US' } },
      RETRY_POLICY,
    );
    const orgoid = typeof json?.orgoid === 'string' ? json.orgoid.trim() : '';
    if (!ORGOID_RE.test(orgoid)) {
      throw new Error(`adp-myjobs: could not resolve orgoid for career site "${site}" — set adpMyjobs.orgoid on this entry`);
    }
    return orgoid;
  }, {
    isValid: v => typeof v === 'string' && ORGOID_RE.test(v),
    // An unknown site: the board is gone, so the kept number goes too.
    isGone: err => err?.status === 404 || err?.status === 400,
  });
}

/** @param {string} orgoid */
function apiHeaders(orgoid) {
  return { accept: 'application/json', 'accept-language': 'en-US', orgoid };
}

/** @param {number} skip */
function buildListUrl(skip) {
  const u = new URL(`${API_BASE}/job-requisitions`);
  u.searchParams.set('rb', 'CareerSite');
  u.searchParams.set('$top', String(PAGE_SIZE));
  u.searchParams.set('$skip', String(skip));
  return u.href;
}

/** @param {string} reqId */
function buildDetailUrl(reqId) {
  const seg = safeEncodeURIComponent(reqId);
  if (seg === null) return null;
  const u = new URL(`${API_BASE}/job-requisitions/${seg}`);
  u.searchParams.set('rb', 'CareerSite');
  u.searchParams.set('lang', 'en_US');
  return u.href;
}

/** @param {string} site @param {string} reqId */
export function buildPostingUrl(site, reqId) {
  if (safeEncodeURIComponent(reqId) === null) return null;
  const u = new URL(`https://${HOST}/${encodeURIComponent(site)}/cx/job-details`);
  u.searchParams.set('rb', 'CareerSite');
  u.searchParams.set('reqId', reqId);
  return u.href;
}

/**
 * From the address ("City, ST, USA"). The label ("Stamford CT (1266 East Main St. - 17011)") is a name used inside the
 * company, so it is the last resort.
 * @param {any} row
 */
export function extractLocation(row) {
  const list = Array.isArray(row?.requisitionLocations) ? row.requisitionLocations : [];
  const out = [];
  for (const loc of list) {
    const addr = loc?.address;
    const str = (/** @type {any} */ v) => (typeof v === 'string' ? v.trim() : '');
    const city = str(addr?.cityName);
    const sub = addr?.countrySubdivisionLevel1;
    const subCode = str(sub?.codeValue);
    const region = /^[A-Za-z]{2,3}$/.test(subCode) ? subCode : str(sub?.longName) || subCode;
    const country = str(addr?.country?.codeValue) || str(addr?.country?.longName);
    let label = [city, region, country].filter(Boolean).join(', ');
    if (!label) label = str(loc?.nameCode?.longName) || str(loc?.nameCode?.shortName);
    if (label && !out.includes(label)) out.push(label);
  }
  return out.join(' / ');
}

/**
 * @param {any} json
 * @param {{ site: string, companyName: string }} cfg
 * @returns {{ jobs: Array<Record<string, any>>, total: number | null, rawCount: number }}
 */
export function parseListPage(json, cfg) {
  const rows = json && typeof json === 'object' && Array.isArray(json.jobRequisitions) ? json.jobRequisitions : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`adp-myjobs: unexpected response — expected jobRequisitions[], got: [${got}]`);
  }
  const total = Number.isInteger(json.count) && json.count >= 0 ? json.count : null;
  const jobs = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const reqId = coerceId(row.reqId);
    const title = [row.jobTitle, row.publishedJobTitle, row.requisitionTitle]
      .find(t => typeof t === 'string' && t.trim());
    if (!reqId || !title) continue;
    const url = buildPostingUrl(cfg.site, reqId);
    if (!url) continue;
    /** @type {Record<string, any>} */
    const job = { title: title.trim(), url, company: cfg.companyName, location: extractLocation(row) };
    const requisitionId = coerceId(row.clientRequisitionID);
    if (requisitionId !== undefined) job.requisitionId = requisitionId;
    jobs.push(Object.assign(job, { _reqId: reqId }));
  }
  return { jobs, total, rawCount: rows.length };
}

/** @type {Provider} */
export default {
  id: 'adp-myjobs',

  detect(entry) {
    const site = resolveSite(entry);
    return site ? { url: buildListUrl(0) } : null;
  },

  async fetch(entry, ctx) {
    const site = resolveSite(entry);
    if (!site) throw new Error(`adp-myjobs: cannot derive the career-site slug (myjobs.adp.com/{site}/...) for ${entry.name}`);
    const { orgoid: override, fetchDetails, detailLimit } = parseConfig(entry);
    const orgoid = await resolveOrgoid(ctx, site, override);
    const headers = apiHeaders(orgoid);
    const cfg = { site, companyName: entry.name };

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pageLimit = Math.min(maxPages, ctxCap);

    /** @type {Array<Record<string, any>>} */
    const jobs = [];
    const seen = new Set();
    let skip = 0;
    let total = null;
    let hitCeiling = false; // a full last page, and no pages left to ask for
    let repeatPages = 0; // one after another without a new job
    let sawRepeat = false; // jobs may be missing, even when later pages had new ones
    let stalled = false; // `$skip` was ignored before the board ended
    let failed = false;

    for (let page = 0; page < pageLimit; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      let parsed;
      try {
        parsed = parseListPage(await fetchJsonWithRetry(ctx, buildListUrl(skip), { redirect: 'error', headers }, RETRY_POLICY), cfg);
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 0 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  adp-myjobs: ${entry.name} truncated at page ${page + 1} (${jobs.length} jobs): ${err.message}`);
        failed = true;
        break;
      }
      const { jobs: pageJobs, total: pageTotal, rawCount } = parsed;
      if (pageTotal !== null) total = pageTotal;
      if (rawCount === 0) break;

      let fresh = 0;
      for (const job of pageJobs) {
        if (seen.has(job._reqId)) continue;
        seen.add(job._reqId);
        fresh++;
        jobs.push(job);
      }
      skip += rawCount;
      // Only repeats: `$skip` may be ignored. One such page can happen, two in a row mean that the API stands still. This
      // comes before the count, because repeats move `skip` too.
      if (fresh === 0 && pageJobs.length > 0 && (total !== null || rawCount >= PAGE_SIZE)) {
        sawRepeat = true;
        if (++repeatPages >= 2) { stalled = true; break; }
      } else {
        repeatPages = 0;
      }
      // The end by the source's own count, or by a short page without one. Not when the last page brought nothing new.
      if (total !== null ? skip >= total : rawCount < PAGE_SIZE) {
        if (fresh === 0 && pageJobs.length > 0) stalled = true;
        break;
      }
      if (page === pageLimit - 1) hitCeiling = true;
    }

    const truncated = hitCeiling && ctxCap === Infinity;
    if (truncated) {
      console.error(`⚠️  adp-myjobs: ${entry.name} truncated at max_pages=${maxPages} (${jobs.length}${total !== null ? ` of ${total}` : ''} jobs) — raise max_pages on this entry for more`);
    }

    // Not the page limit's doing, so max_pages is not named.
    const incomplete = stalled || sawRepeat;
    if (incomplete) {
      console.error(`⚠️  adp-myjobs: ${entry.name} incomplete — the API returned a page of only repeated rows (stopped at $skip=${skip}) (${jobs.length}${total !== null ? ` of ${total}` : ''} jobs); the board may be incomplete`);
    }

    if (fetchDetails && ctxCap === Infinity) {
      for (const job of jobs.slice(0, detailLimit)) {
        const detailUrl = buildDetailUrl(job._reqId);
        if (!detailUrl) continue;
        await sleep(INTER_PAGE_DELAY_MS, ctx);
        try {
          const detail = await fetchJsonWithRetry(ctx, detailUrl, { redirect: 'error', headers }, RETRY_POLICY);
          const d = Array.isArray(detail?.jobRequisitions) ? detail.jobRequisitions[0] : null;
          const description = htmlToText([d?.jobDescription, d?.jobQualifications].filter(Boolean).join('\n'));
          if (description) job.description = description;
          const postedAt = toEpochMs(d?.postingDate);
          if (postedAt !== undefined) job.postedAt = postedAt;
        } catch {
          // The row from the list stays as it is.
        }
      }
    }

    const result = jobs.map(({ _reqId, ...job }) => job);
    if (truncated || incomplete || failed) {
      /** @type {any} */ (result).adpMyjobsTruncated = true;
      markTruncated(result, failed ? 'fetch-error' : incomplete ? 'repeated-page' : 'page-cap', { fetched: result.length });
    }
    return /** @type {any} */ (result);
  },
};
