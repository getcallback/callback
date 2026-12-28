// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// UKG Pro (UltiPro) Recruiting: the public search behind a company's job board, one company per entry.
//
//   List:   POST {origin}/{tenant}/JobBoard/{boardId}/JobBoardView/LoadSearchResults
//   Detail: GET  {origin}/{tenant}/JobBoard/{boardId}/OpportunityDetail?opportunityId={Id}
//
// A board is on one of several hosts (`recruiting.ultipro.ca`, `recruiting2.ultipro.com` and so on) and is read there,
// never on another one. `totalCount` can be too low, so reading stops on an empty, short or repeated page and not on it.
//
// The list has only a short description. The full text is in a script of the detail page and is read on request:
//
//   ultipro:
//     fetchDetails: true
//     detailLimit: 25      # the most detail pages per scan

import { fetchJsonWithRetry, fetchTextWithRetry, sleep } from './_http.mjs';
import { intInRange, maxPagesOf } from './_config-utils.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

// Any number, because recruiting2 and recruiting3 are not the only ones.
export const HOST_RE = /^recruiting\d*\.ultipro\.(?:com|ca)$/i;

// `tenant` and `boardId` keep the percent-encoding of the entry's URL.
const PATH_RE = /^\/([^/]+)\/JobBoard\/([^/]+)(?:\/|$)/;

const PAGE_SIZE = 50; // `Top` in the request

// A broken answer must not turn into endless requests. `max_pages` on the entry raises the limit.
const DEFAULT_MAX_PAGES = 100; // 100 * 50 = 5000 postings
const MAX_PAGES_CAP = 1500; // hard ceiling even for an explicit override

// The same as the defaults of withRetry.
const RETRY_POLICY = { retries: 2, baseDelayMs: 500, maxDelayMs: 8_000 };

// A burst of requests to one host could set off a rate limit.
const INTER_PAGE_DELAY_MS = 250;

/**
 * The board of an entry, from `api:` before `careers_url`.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {{ origin: string, tenant: string, boardId: string } | null}
 */
function resolveTenant(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (!HOST_RE.test(parsed.hostname)) continue;
    const m = parsed.pathname.match(PATH_RE);
    if (!m) continue;
    const [, tenant, boardId] = m;
    if (!tenant || !boardId) continue;
    return { origin: `https://${parsed.hostname}`, tenant, boardId };
  }
  return null;
}

const assertUltiproUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'ultipro', (host) => HOST_RE.test(host), 'recruiting[N].ultipro.com/.ca');

/** @param {string} origin @param {string} tenant @param {string} boardId */
function buildListUrl(origin, tenant, boardId) {
  return `${origin}/${tenant}/JobBoard/${boardId}/JobBoardView/LoadSearchResults`;
}

/** @param {string} origin @param {string} tenant @param {string} boardId @param {string} opportunityId */
function buildDetailUrl(origin, tenant, boardId, opportunityId) {
  const seg = safeEncodeURIComponent(opportunityId);
  if (seg === null) return null;
  return `${origin}/${tenant}/JobBoard/${boardId}/OpportunityDetail?opportunityId=${seg}`;
}

/** @param {number} skip @param {number} top */
function buildListBody(skip, top) {
  return {
    opportunitySearch: {
      Top: top,
      Skip: skip,
      QueryString: '',
      OrderBy: [{ Value: 'postedDateDesc', PropertyName: 'PostedDate', Ascending: false }],
      Filters: [],
    },
    matchCriteria: {
      PreferredJobs: [],
      Educations: [],
      LicenseAndCertifications: [],
      Skills: [],
      hasNoLicenses: false,
      SkippedSkills: [],
    },
  };
}

/**
 * `Locations` is a list of `{ LocalizedName, Address: { City, State: { Code }, Country: { Code } } }`. LocalizedName is the
 * name of a branch and not a city, so it is only used when there is no address.
 * @param {any} locations
 */
export function extractLocations(locations) {
  if (!Array.isArray(locations)) return '';
  const out = [];
  for (const loc of locations) {
    let label = '';
    if (typeof loc === 'string') {
      label = loc.trim();
    } else if (loc && typeof loc === 'object') {
      const city = String(loc.Address?.City || '').trim();
      const state = String(loc.Address?.State?.Code || '').trim();
      label = [city, state].filter(Boolean).join(', ');
      if (!label) label = String(loc.LocalizedName || '').trim();
    }
    if (label && !out.includes(label)) out.push(label);
  }
  return out.join(' / ');
}

/**
 * Parse one page, `{ opportunities: [...], totalCount }`. A row without an `Id` (string or number) or a `Title` is dropped.
 *
 * @param {any} json
 * @param {{ origin: string, tenant: string, boardId: string, companyName: string }} cfg
 * @returns {{ jobs: Array<{title: string, url: string, company: string, location: string, postedAt?: number, description?: string}>, total: number | null, raw: any[] }}
 */
export function parseListPage(json, cfg) {
  // Any other shape is a changed API, not an empty board.
  if (!json || typeof json !== 'object' || Array.isArray(json) || !Array.isArray(json.opportunities)) {
    const shape = json && typeof json === 'object' && !Array.isArray(json)
      ? `keys: ${Object.keys(json).join(', ') || '(none)'}`
      : `type: ${Array.isArray(json) ? 'array' : typeof json}`;
    throw new Error(`ultipro: unrecognized LoadSearchResults response for ${cfg.companyName} — ${shape}`);
  }
  const raw = json.opportunities;
  const total = typeof json.totalCount === 'number' ? json.totalCount : null;
  const jobs = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.Id === 'number' ? String(item.Id) : (typeof item.Id === 'string' ? item.Id.trim() : '');
    const title = typeof item.Title === 'string' ? item.Title.trim() : '';
    if (!id || !title) continue;
    const seg = safeEncodeURIComponent(id);
    if (seg === null) continue; // a lone-surrogate id — drop just this one posting
    const url = `${cfg.origin}/${cfg.tenant}/JobBoard/${cfg.boardId}/OpportunityDetail?opportunityId=${seg}`;
    /** @type {{title: string, url: string, company: string, location: string, postedAt?: number, description?: string}} */
    const row = {
      title,
      url,
      company: cfg.companyName,
      location: extractLocations(item.Locations),
    };
    const postedAt = toEpochMs(item.PostedDate);
    if (postedAt !== undefined) row.postedAt = postedAt;
    const description = htmlToText(item.BriefDescription);
    if (description) row.description = description;
    jobs.push(Object.assign(row, { _id: id }));
  }
  return { jobs, total, raw };
}

/**
 * The object in `CandidateOpportunityDetail({...})` on a detail page. It counts braces outside strings, because a job text
 * can contain braces and quotes. A closed posting answers 200 with a page without that marker: 'not-found'.
 * An error means that the page has changed.
 *
 * @param {string} html
 * @param {string | number} expectedId
 * @returns {{ status: 'not-found' } | { status: 'ok', detail: any }}
 */
export function extractCandidateOpportunityDetail(html, expectedId) {
  if (typeof html !== 'string' || !html) return { status: 'not-found' };
  const marker = 'CandidateOpportunityDetail(';
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return { status: 'not-found' };
  const start = html.indexOf('{', markerIndex + marker.length);
  if (start < 0) throw new Error('ultipro: detail marker has no JSON object');

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        let detail;
        try {
          detail = JSON.parse(html.slice(start, i + 1));
        } catch (err) {
          throw new Error(`ultipro: malformed detail JSON — ${/** @type {Error} */ (err).message}`);
        }
        if (!detail || !detail.Id || !detail.Title) {
          throw new Error('ultipro: malformed UKG detail — missing Id/Title');
        }
        if (String(detail.Id) !== String(expectedId)) {
          throw new Error(`ultipro: detail ID mismatch — expected ${expectedId}, got ${detail.Id}`);
        }
        return { status: 'ok', detail };
      }
    }
  }
  throw new Error('ultipro: unbalanced detail JSON');
}

/** @param {any} entry */
function parseUltiproConfig(entry) {
  const cfg = (entry && entry.ultipro) || {};
  return {
    fetchDetails: cfg.fetchDetails === true,
    detailLimit: intInRange(cfg.detailLimit, 25, 1, 100),
  };
}

/** @type {Provider} */
export default {
  id: 'ultipro',

  detect(entry) {
    const tenant = resolveTenant(entry);
    return tenant ? { url: buildListUrl(tenant.origin, tenant.tenant, tenant.boardId) } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) throw new Error(`ultipro: cannot derive tenant/boardId for ${entry.name}`);
    const { origin, tenant: tenantId, boardId } = tenant;
    const cfg = { origin, tenant: tenantId, boardId, companyName: entry.name };
    const listUrl = assertUltiproUrl(buildListUrl(origin, tenantId, boardId));

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // The health probe of verify-portals.mjs sets ctx.maxPages.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pageLimit = Math.min(maxPages, ctxCap);

    const jobs = [];
    const seen = new Set();
    let skip = 0;
    let total = null;
    // Reading stopped although there are probably more postings. The page limit of a probe does not count.
    let cappedIncomplete = false;
    // Why the board was not read to its end, when it was not our own page cap.
    let failure = null;

    for (let page = 0; page < pageLimit; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      const body = JSON.stringify(buildListBody(skip, PAGE_SIZE));
      let parsed;
      try {
        parsed = parseListPage(await fetchJsonWithRetry(ctx, listUrl, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body,
        }, RETRY_POLICY), cfg);
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 0 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  ultipro: ${entry.name} truncated at page ${page + 1} (${jobs.length} jobs): ${err.message}`);
        failure = 'fetch-error';
        break;
      }
      const { jobs: pageJobs, total: pageTotal, raw } = parsed;
      if (pageTotal !== null) total = pageTotal;

      if (raw.length === 0) break;

      let fresh = 0;
      for (const job of pageJobs) {
        const { _id, ...clean } = /** @type {any} */ (job);
        if (seen.has(_id)) continue;
        seen.add(_id);
        fresh++;
        jobs.push(Object.assign(clean, { _id }));
      }

      const shortPage = raw.length < PAGE_SIZE;
      if (fresh === 0) {
        if (!shortPage && ctxCap === Infinity) {
          cappedIncomplete = true;
          failure = 'repeated-page';
          console.error(`⚠️  ultipro: ${entry.name} pagination made no progress on a full page; results may be incomplete`);
        }
        break;
      }
      if (shortPage) break;

      skip += raw.length;

      // The last page we may read was full.
      if (page === pageLimit - 1) cappedIncomplete = true;
    }

    const truncated = cappedIncomplete && ctxCap === Infinity;
    if (truncated) {
      const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
      console.error(`⚠️  ultipro: ${entry.name} truncated at max_pages=${maxPages} (${jobsSummary}) — raise max_pages on this entry for more`);
    }

    // A health probe needs no texts.
    const { fetchDetails, detailLimit } = parseUltiproConfig(entry);
    const probing = ctxCap !== Infinity;
    if (fetchDetails && !probing) {
      const targets = jobs.slice(0, detailLimit);
      // One after another, because the rate limit of this API is not known.
      for (const job of /** @type {any[]} */ (targets)) {
        await sleep(INTER_PAGE_DELAY_MS, ctx);
        try {
          const detailUrl = buildDetailUrl(origin, tenantId, boardId, job._id);
          if (!detailUrl) continue; // lone-surrogate id — skip this one detail fetch
          assertUltiproUrl(detailUrl);
          const html = await fetchTextWithRetry(ctx, detailUrl, { redirect: 'error' }, RETRY_POLICY);
          const result = extractCandidateOpportunityDetail(html, job._id);
          // The posting was closed in the meantime. Keep the row from the list.
          if (result.status !== 'ok') continue;
          const description = htmlToText(result.detail.Description);
          if (description) job.description = description;
        } catch {
          // Keep the row from the list.
        }
      }
    }

    // _id is not a field of a Job.
    const result = jobs.map(({ _id, ...job }) => job);
    // On the final array, because .map() makes a new one.
    if (truncated || failure) {
      /** @type {any} */ (result).ultiproTruncated = true;
      markTruncated(result, failure ?? 'page-cap', { fetched: result.length });
    }
    return result;
  },
};
