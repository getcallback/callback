// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Himalayas: remote jobs, for a `job_boards:` entry with `provider: himalayas`.
//   GET https://himalayas.app/jobs/api?limit=20   the whole feed, paged by an opaque `nextCursor`
//   GET https://himalayas.app/jobs/api/search     paged by `page` from 1, when the entry has one of the filters `q`,
//       `country`, `worldwide`, `exclude_worldwide`, `seniority`, `employment_type`, `company`, `timezone`, `sort`

import { hasControlChar, maxPagesOf } from './_config-utils.mjs';
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { normalizeEmploymentType } from './_employment-type.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl, httpsLink } from './_safe-url.mjs';

const FEED_URL = 'https://himalayas.app/jobs/api?limit=20';
const SEARCH_URL = 'https://himalayas.app/jobs/api/search';
const TRUSTED_HOST = 'himalayas.app';
const DEFAULT_MAX_PAGES = 10;
const MAX_PAGES_CAP = 50;
const INTER_PAGE_DELAY_MS = 200;
const MAX_FILTER_LENGTH = 200;
const VALID_SORTS = new Set([
  'relevant',
  'recent',
  'salaryAsc',
  'salaryDesc',
  'nameAToZ',
  'nameZToA',
  'jobs',
]);

/**
 * @param {unknown} raw
 * @param {string} key
 * @param {string} where
 * @returns {string|undefined}
 */
function parseStringFilter(raw, key, where) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > MAX_FILTER_LENGTH || hasControlChar(text)) {
    throw new Error(`himalayas: ${key} in ${where} must be one line of 1-${MAX_FILTER_LENGTH} characters`);
  }
  return text;
}

/**
 * A comma-separated text or a list of texts.
 * @param {unknown} raw
 * @param {string} key
 * @param {string} where
 * @returns {string|undefined}
 */
function parseListFilter(raw, key, where) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (Array.isArray(raw)) {
    if (raw.length === 0) return undefined;
    const parts = [];
    for (const item of raw) {
      const text = typeof item === 'string' ? item.trim() : '';
      if (!text || hasControlChar(text)) {
        throw new Error(`himalayas: ${key} in ${where} must be a non-empty string or array of strings`);
      }
      parts.push(text);
    }
    const joined = parts.join(',');
    if (joined.length > MAX_FILTER_LENGTH) {
      throw new Error(`himalayas: ${key} in ${where} exceeds ${MAX_FILTER_LENGTH} characters`);
    }
    return joined;
  }
  return parseStringFilter(raw, key, where);
}

/**
 * @param {unknown} raw
 * @param {string} key
 * @param {string} where
 * @returns {boolean|undefined}
 */
function parseBooleanFilter(raw, key, where) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'boolean') return raw;
  throw new Error(`himalayas: ${key} in ${where} must be a boolean`);
}

/**
 * The search filters of an entry. A bad one throws, before any request.
 *
 * @param {any} entry
 * @returns {{ q?: string, country?: string, worldwide?: boolean, exclude_worldwide?: boolean, seniority?: string, employment_type?: string, company?: string, timezone?: string, sort?: string }}
 */
export function himalayasFilters(entry) {
  /** @type {{ q?: string, country?: string, worldwide?: boolean, exclude_worldwide?: boolean, seniority?: string, employment_type?: string, company?: string, timezone?: string, sort?: string }} */
  const filters = {};
  const where = `entry "${entry?.name ?? '?'}"`;

  const q = parseStringFilter(entry?.q, 'q', where);
  if (q !== undefined) filters.q = q;

  const country = parseStringFilter(entry?.country, 'country', where);
  if (country !== undefined) filters.country = country;

  const worldwide = parseBooleanFilter(entry?.worldwide, 'worldwide', where);
  if (worldwide !== undefined) filters.worldwide = worldwide;

  const excludeWorldwide = parseBooleanFilter(entry?.exclude_worldwide, 'exclude_worldwide', where);
  if (excludeWorldwide !== undefined) filters.exclude_worldwide = excludeWorldwide;

  const seniority = parseListFilter(entry?.seniority, 'seniority', where);
  if (seniority !== undefined) filters.seniority = seniority;

  const employmentType = parseListFilter(entry?.employment_type, 'employment_type', where);
  if (employmentType !== undefined) filters.employment_type = employmentType;

  const company = parseListFilter(entry?.company, 'company', where);
  if (company !== undefined) filters.company = company;

  if (entry?.timezone !== undefined && entry?.timezone !== null && entry?.timezone !== '') {
    const rawTz = typeof entry.timezone === 'number' && Number.isFinite(entry.timezone)
      ? String(entry.timezone)
      : entry.timezone;
    const timezone = parseStringFilter(rawTz, 'timezone', where);
    if (timezone !== undefined) filters.timezone = timezone;
  }

  if (entry?.sort !== undefined && entry?.sort !== null && entry?.sort !== '') {
    const sort = parseStringFilter(entry.sort, 'sort', where);
    if (!sort || !VALID_SORTS.has(sort)) {
      throw new Error(`himalayas: sort ${JSON.stringify(entry.sort)} in ${where} must be one of: ${[...VALID_SORTS].join(', ')}`);
    }
    filters.sort = sort;
  }

  return filters;
}

/**
 * @param {ReturnType<typeof himalayasFilters>} filters
 * @param {number} [page]
 * @returns {string}
 */
export function buildHimalayasSearchUrl(filters, page = 1) {
  const url = new URL(SEARCH_URL);
  if (filters.q !== undefined) url.searchParams.set('q', filters.q);
  if (filters.country !== undefined) url.searchParams.set('country', filters.country);
  if (filters.worldwide !== undefined) url.searchParams.set('worldwide', String(filters.worldwide));
  if (filters.exclude_worldwide !== undefined) url.searchParams.set('exclude_worldwide', String(filters.exclude_worldwide));
  if (filters.seniority !== undefined) url.searchParams.set('seniority', filters.seniority);
  if (filters.employment_type !== undefined) url.searchParams.set('employment_type', filters.employment_type);
  if (filters.company !== undefined) url.searchParams.set('company', filters.company);
  if (filters.timezone !== undefined) url.searchParams.set('timezone', filters.timezone);
  if (filters.sort !== undefined) url.searchParams.set('sort', filters.sort);
  if (page > 1) url.searchParams.set('page', String(page));
  return assertHimalayasUrl(url.href);
}

/**
 * What Himalayas says in the `errors` of a 400, so that a bad filter in portals.yml can be found.
 * @param {any} err
 * @returns {string|null}
 */
function himalayasRejection(err) {
  if (err?.status !== 400 || typeof err.body !== 'string') return null;
  let detail;
  try {
    detail = JSON.parse(err.body)?.errors;
  } catch {
    return null;
  }
  if (typeof detail !== 'string') return null;
  const clean = [...detail].filter(c => c >= ' ' && c !== '\u007f').join('').trim().slice(0, 300);
  return clean ? `Himalayas rejected the request (HTTP 400): ${clean}` : null;
}

const assertHimalayasUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'himalayas', (host) => host === TRUSTED_HOST, TRUSTED_HOST);

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function locationText(value) {
  if (!Array.isArray(value)) return '';
  // [] means no country restriction. Time zones are a field of their own.
  if (value.length === 0) return 'Remote (worldwide)';
  return value
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => v.trim())
    .join(', ');
}

const unexpected = (json) => `himalayas: unexpected API response - expected { jobs: [...] }, got keys: [${json ? Object.keys(json).join(', ') : 'null'}]`;

/** @type {Provider} */
export default {
  id: 'himalayas',

  detect(entry) {
    if (entry?.provider !== 'himalayas') return null;
    try {
      const filters = himalayasFilters(entry);
      if (Object.keys(filters).length > 0) {
        return { url: buildHimalayasSearchUrl(filters, 1) };
      }
    } catch {
      // fetch() reports the bad filter.
    }
    return { url: FEED_URL };
  },

  /**
   * @param {{ provider?: string, name?: string, max_pages?: number, q?: string, country?: string, worldwide?: boolean, exclude_worldwide?: boolean, seniority?: string|string[], employment_type?: string|string[], company?: string|string[], timezone?: string|number, sort?: string }} entry
   * @param {import('./_types.js').Context} ctx
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string, minAgeDays?: number}>>}
   */
  async fetch(entry, ctx) {
    const filters = himalayasFilters(entry);
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    const probeCap = Number.isInteger(ctx.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pageLimit = Math.min(maxPages, probeCap);
    const retryOpts = probeCap === Infinity ? {} : { retries: 0 };
    // A later page that fails keeps the pages already read. A probe needs the error as it is.
    const keepRead = (jobs, page, err) => {
      if (probeCap !== Infinity) throw err;
      console.error(`⚠️  himalayas: ${entry.name || 'Himalayas'} truncated at page ${page} (${jobs.length} jobs): ${err.message}`);
      return markTruncated(jobs, 'fetch-error', { fetched: jobs.length });
    };

    if (Object.keys(filters).length > 0) {
      const jobs = [];
      const seen = new Set();
      for (let page = 1; page <= pageLimit; page++) {
        if (page > 1) await sleep(INTER_PAGE_DELAY_MS, ctx);
        const searchUrl = buildHimalayasSearchUrl(filters, page);
        let json;
        try {
          json = await fetchJsonWithRetry(ctx, searchUrl, { redirect: 'error' }, retryOpts);
          if (!json || !Array.isArray(json.jobs)) throw new Error(unexpected(json));
        } catch (err) {
          if (page > 1 || probeCap !== Infinity) return keepRead(jobs, page, err);
          const rejection = himalayasRejection(err);
          if (rejection) throw new Error(`himalayas: ${entry.name || 'Himalayas'}: ${rejection}`, { cause: err });
          throw err;
        }
        if (json.jobs.length === 0) return jobs;
        for (const job of parseHimalayasResponse(json)) {
          if (seen.has(job.url)) continue;
          seen.add(job.url);
          jobs.push(job);
        }
      }
      // totalCount is an estimate and a page can hold fewer than 20 jobs, so only an empty page is the end.
      if (probeCap === Infinity) {
        console.error(`⚠️  himalayas: ${entry.name || 'Himalayas'} truncated at max_pages=${maxPages} (${jobs.length} jobs)`);
        markTruncated(jobs, 'page-cap', { fetched: jobs.length });
      }
      return jobs;
    }

    const jobs = [];
    const cursors = new Set();
    let cursor = null;
    for (let page = 0; page < pageLimit; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      const url = new URL(FEED_URL);
      // The cursor goes in as a value and is never an address to follow.
      if (cursor !== null) url.searchParams.set('cursor', cursor);
      const feedUrl = assertHimalayasUrl(url.href);
      // No retry for a probe: a request over its budget has no status and would look like a network error.
      let json;
      try {
        json = await fetchJsonWithRetry(ctx, feedUrl, { redirect: 'error' }, retryOpts);
        if (!json || !Array.isArray(json.jobs)) throw new Error(unexpected(json));
      } catch (err) {
        if (page === 0) throw err;
        return keepRead(jobs, page + 1, err);
      }
      jobs.push(...parseHimalayasResponse(json));
      cursor = json.nextCursor;
      if (cursor === undefined || cursor === null || cursor === '') return jobs;
      if (typeof cursor !== 'string') return keepRead(jobs, page + 1, new Error('himalayas: nextCursor must be a string'));
      if (cursors.has(cursor)) return keepRead(jobs, page + 1, new Error('himalayas: repeated cursor in API response'));
      cursors.add(cursor);
    }
    if (probeCap === Infinity) {
      console.error(`⚠️  himalayas: ${entry.name || 'Himalayas'} truncated at max_pages=${maxPages} (${jobs.length} jobs)`);
      markTruncated(jobs, 'page-cap', { fetched: jobs.length });
    }
    return jobs;
  },
};

/**
 * Parse `{ jobs: [...] }`. `applicationLink` goes before `guid` as the URL.
 *
 * @param {unknown} json
 * @returns {Array<{title: string, url: string, company: string, location: string, isRemote: true, minAgeDays?: number, employmentType?: string}>}
 */
export function parseHimalayasResponse(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.jobs)) return [];

  const jobs = [];
  for (const item of json.jobs) {
    if (!item || typeof item !== 'object') continue;

    const title = cleanText(item.title);
    if (!title) continue;

    const url = httpsLink(item.applicationLink, TRUSTED_HOST) || httpsLink(item.guid, TRUSTED_HOST);
    if (!url) continue;

    /** @type {{title: string, url: string, company: string, location: string, isRemote: true, minAgeDays?: number, employmentType?: import('./_employment-type.mjs').EmploymentType}} */
    const job = {
      title,
      url,
      company: cleanText(item.companyName),
      location: locationText(item.locationRestrictions),
      // Himalayas lists only remote jobs, and locationRestrictions names countries without the word Remote.
      isRemote: true,
    };
    // pubDate means "last updated" in the API docs, so it only says how old the job is at least.
    const updated = toEpochMs(item.pubDate);
    if (updated) job.minAgeDays = Math.max(0, Math.floor((Date.now() - updated) / 86_400_000));
    // "Full Time" | "Part Time" | "Contractor" | "Temporary" | "Intern" | "Volunteer" | "Other". The last two are no known type.
    const employmentType = normalizeEmploymentType(item.employmentType);
    if (employmentType) job.employmentType = employmentType;
    jobs.push(job);
  }

  return jobs;
}
