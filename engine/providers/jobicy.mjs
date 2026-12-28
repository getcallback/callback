// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { hasControlChar, maxPagesOf } from './_config-utils.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

// Jobicy, a board of remote jobs only, for a `job_boards:` entry with `provider: jobicy`. No sign-in.
//   GET https://jobicy.com/api/v2/remote-jobs?count=100[&cursor=…]   (described at https://jobicy.com/jobs-rss-feed)
//   { jobs: [...], nextCursor, hasMore }: the last 7 days, newest first. `nextCursor` goes back unchanged, with the same
//   filters. `jobGeo` says where the person may live ("Worldwide" too), `jobDescription` is the full text as HTML.
//
// Filters that the entry can have:
//   geo: latam             # from ?get=locations (argentina, europe, usa, ...)
//   industry: engineering  # from ?get=industries (data-science, qa-testing, ...)
//   tag: python            # a word in the title
//   max_pages: 25          # pages of 100 for one scan (default 25, at most 100)
// An unknown value of geo or industry is an HTTP 400. Jobicy asks for one automated pass an hour at most: one scan is one pass.

const FEED_URL = 'https://jobicy.com/api/v2/remote-jobs';
const PAGE_SIZE = 100; // the most the API gives
const DEFAULT_MAX_PAGES = 25; // 2,500 postings, more than the 7 days hold
const MAX_PAGES_CAP = 100;
const PAGE_DELAY_MS = 250;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SLUG_LISTS = { geo: 'locations', industry: 'industries' };
const MAX_TAG_LENGTH = 100;
const MAX_CURSOR_LENGTH = 4096;

/**
 * A malformed value throws before any request.
 *
 * @param {any} entry - The job_boards entry.
 * @returns {{ geo?: string, industry?: string, tag?: string }}
 */
export function jobicyFilters(entry) {
  /** @type {{ geo?: string, industry?: string, tag?: string }} */
  const filters = {};
  const where = `entry "${entry?.name ?? '?'}"`;
  for (const key of /** @type {const} */ (['geo', 'industry'])) {
    const raw = entry?.[key];
    if (raw === undefined || raw === null || raw === '') continue;
    const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!SLUG_RE.test(slug)) {
      throw new Error(`jobicy: ${key} ${JSON.stringify(raw)} in ${where} is not a slug — pick one from ${FEED_URL}?get=${SLUG_LISTS[key]}`);
    }
    filters[key] = slug;
  }
  const tag = entry?.tag;
  if (tag !== undefined && tag !== null && tag !== '') {
    const text = typeof tag === 'string' ? tag.trim() : '';
    if (!text || text.length > MAX_TAG_LENGTH || hasControlChar(text)) {
      throw new Error(`jobicy: tag in ${where} must be one line of 1-${MAX_TAG_LENGTH} characters`);
    }
    filters.tag = text;
  }
  return filters;
}

/**
 * @param {{ geo?: string, industry?: string, tag?: string }} [filters] - From jobicyFilters().
 * @param {string|null} [cursor] - The previous page's nextCursor.
 * @returns {string}
 */
export function buildJobicyUrl(filters = {}, cursor = null) {
  const params = new URLSearchParams({ count: String(PAGE_SIZE) });
  for (const key of /** @type {const} */ (['geo', 'industry', 'tag'])) {
    if (filters[key]) params.set(key, filters[key]);
  }
  if (cursor) params.set('cursor', cursor);
  return `${FEED_URL}?${params}`;
}

/**
 * What the body of a 400 says: which filter was refused and where the right values are.
 *
 * @param {any} err
 * @returns {string|null}
 */
function jobicyRejection(err) {
  if (err?.status !== 400 || typeof err.body !== 'string') return null;
  let detail;
  try {
    detail = JSON.parse(err.body)?.error;
  } catch {
    return null;
  }
  if (typeof detail !== 'string') return null;
  const clean = [...detail].filter((c) => c >= ' ' && c !== '\u007f').join('').trim().slice(0, 300);
  return clean ? `Jobicy rejected the request (HTTP 400): ${clean}` : null;
}

/** @type {Provider} */
export default {
  id: 'jobicy',

  detect(entry) {
    if (entry?.provider !== 'jobicy') return null;
    // A malformed filter is reported by fetch(), not here.
    try {
      return { url: buildJobicyUrl(jobicyFilters(entry)) };
    } catch {
      return { url: buildJobicyUrl() };
    }
  },

  /**
   * @param {{ name?: string, geo?: string, industry?: string, tag?: string, max_pages?: number }} entry - The job_boards entry being processed.
   * @param {{ fetchJson: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<any>, maxPages?: number, sleep?: (ms: number) => Promise<void> }} ctx - HTTP context.
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string, postedAt?: number}>>}
   */
  async fetch(entry, ctx) {
    const name = entry?.name || 'Jobicy';
    const filters = jobicyFilters(entry);
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // A probe of verify-portals.mjs asks for one page, and is never reported as a cut.
    const probing = Number.isInteger(ctx?.maxPages) && /** @type {number} */ (ctx.maxPages) > 0;
    const pagesToFetch = probing ? Math.min(maxPages, /** @type {number} */ (ctx.maxPages)) : maxPages;

    /** @type {ReturnType<typeof parseJobicyResponse>} */
    const jobs = [];
    const seen = new Set();
    const cursorsSeen = new Set();
    /** @type {string|null} */
    let cursor = null;
    // 'complete', 'cap' (max_pages ended it with a next page on offer), 'fetch-error' or 'unrecognised-page'.
    let stopReason = 'complete';
    for (let page = 0; page < pagesToFetch; page++) {
      if (page > 0) await sleep(PAGE_DELAY_MS, ctx);
      let json;
      try {
        json = await fetchJsonWithRetry(ctx, buildJobicyUrl(filters, cursor), { redirect: 'error' });
      } catch (err) {
        // A probe knows its own error by identity, so it is never wrapped.
        if (probing) throw err;
        const rejection = jobicyRejection(err);
        // Nothing was read, so an empty result would look like "no postings".
        if (page === 0) throw rejection ? new Error(`jobicy: ${name}: ${rejection}`, { cause: err }) : err;
        console.error(`⚠️  jobicy: ${name} truncated at page ${page + 1} (${jobs.length} jobs kept): ${rejection || /** @type {any} */ (err)?.message}`);
        stopReason = 'fetch-error';
        cursor = null;
        break;
      }

      const rows = json && Array.isArray(json.jobs) ? json.jobs : null;
      if (!rows) {
        const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
        const message = `jobicy: unexpected API response — expected { jobs: [...] }, got keys: [${got}]`;
        if (page === 0) throw new Error(message);
        console.error(`⚠️  jobicy: ${name} truncated at page ${page + 1} (${jobs.length} jobs kept): ${message}`);
        stopReason = 'unrecognised-page';
        cursor = null;
        break;
      }

      for (const job of parseJobicyResponse(json, name)) {
        if (seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }

      const next = typeof json.nextCursor === 'string' ? json.nextCursor : '';
      if (!next || json.hasMore === false || rows.length === 0) {
        cursor = null;
        break;
      }
      // A broken page, not a longer board.
      if (next.length > MAX_CURSOR_LENGTH || cursorsSeen.has(next)) {
        console.error(`⚠️  jobicy: ${name} stopped at page ${page + 1} (${jobs.length} jobs kept): the API returned ${cursorsSeen.has(next) ? 'a cursor it had already returned' : 'an oversized cursor'}`);
        stopReason = 'unrecognised-page';
        cursor = null;
        break;
      }
      cursorsSeen.add(next);
      cursor = next;
    }

    if (stopReason === 'complete' && cursor !== null && !probing) {
      stopReason = 'cap';
      console.error(`⚠️  jobicy: ${name} truncated at max_pages=${maxPages} (${jobs.length} jobs) — raise max_pages on this entry for more`);
    }
    if (stopReason !== 'complete') {
      /** @type {any} */ (jobs).jobicyTruncated = true;
      markTruncated(jobs, stopReason === 'cap' ? 'page-cap' : stopReason, { fetched: jobs.length });
    }
    return jobs;
  },
};

/**
 * @param {any} json
 * @param {string} defaultCompany
 * @returns {Array<{title: string, url: string, company: string, location: string}>}
 */
export function parseJobicyResponse(json, defaultCompany = 'Jobicy') {
  if (!json || !Array.isArray(json.jobs)) return [];

  return json.jobs
    .map(j => {
      if (!j || typeof j !== 'object') return null;

      // The texts come HTML-encoded ("Zone &#038; Co").
      const title = typeof j.jobTitle === 'string' ? decodeEntities(j.jobTitle).trim() : '';
      if (!title) return null;

      const rawUrl = typeof j.url === 'string' ? j.url.trim() : '';
      let url = null;
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' && (parsed.hostname === 'jobicy.com' || parsed.hostname === 'www.jobicy.com')) {
          url = parsed.href;
        }
      } catch {
        // left out below
      }
      if (!url) return null;

      // Decoded first: "&nbsp;" is not blank until then.
      const company = (typeof j.companyName === 'string' ? decodeEntities(j.companyName).trim() : '') || defaultCompany;
      const location = typeof j.jobGeo === 'string' ? decodeEntities(j.jobGeo).trim() : '';
      const postedAt = toEpochMs(j.pubDate);

      return {
        title,
        url,
        company,
        location,
        isRemote: true,
        ...(typeof j.jobDescription === 'string' ? { description: j.jobDescription } : {}),
        postedAt,
      };
    })
    .filter(j => j !== null);
}
