// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchJsonWithRetry, sleep } from './_http.mjs';
// Titles arrive HTML-escaped, and "R&amp;D Engineer" would not match the title filter "r&d".
import { decodeEntities } from './_html-entities.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

// Phenom People: the career sites of many large companies, on their own domain. The search calls a public widget there:
//
//   POST {origin}/widgets
//   Content-Type: application/json
//   {"lang":"en_global","country":"global","ddoKey":"refineSearch",
//    "pageName":"search-results","siteType":"external","jobs":true,"counts":true,
//    "from":0,"size":100,"keywords":"","selected_fields":{…facet filters…},
//    "all_fields":["category","country","city"], …}
//   → {"refineSearch":{"status":200,"totalHits":N,
//        "data":{"jobs":[{"jobId":"98098","title":…,"city":…,"state":…,
//          "country":…,"location":…,"postedDate":"…ISO…","applyUrl":…}]}}}
//
// `from` counts from 0. A job page is {origin}/{urlPrefix}/job/{jobId}/{slug}. Only the jobId matters, the slug can be
// anything. applyUrl leads to the hiring system behind it and is not the public posting.
//
// `urlPrefix` is {country}/{lang}, and each job names its own in `locale`: en_GLOBAL is global/en, en_US is us/en.
// A wrong one answers 303 to the careers home.
//
//   phenom:
//     lang: en_global        # widget locale (default en_global)
//     country: global        # widget country scope (default global)
//     urlPrefix: global/en   # path of a job page (default: each job's own locale)
//     selectedFields: { country: ["Germany"] }   # optional filter
//
// An entry needs `provider: phenom` and the company's own careers_url. The old <tenant>.phenompeople.com hosts redirect
// there, and no redirect is followed.

const PAGE_SIZE = 100; // the most the widget serves per page

// A broken API must not cause endless requests. `max_pages` on the entry raises the limit.
const DEFAULT_MAX_PAGES = 20; // 20*100 = 2,000 postings
// The limit for `max_pages`. No company that big is known.
const MAX_PAGES_CAP = 300;

const PAGE_DELAY_MS = 150; // polite pacing between page requests

/** @param {import('./_types.js').PortalEntry} entry */
export function resolveConfig(entry) {
  const raw = [entry?.api, entry?.careers_url].find((v) => typeof v === 'string' && v.trim());
  if (!raw) return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  const block = entry?.phenom && typeof entry.phenom === 'object' ? entry.phenom : {};
  const urlPrefix = String(block.urlPrefix ?? '').trim().replace(/^\/+|\/+$/g, '');
  const lang = typeof block.lang === 'string' && block.lang.trim() ? block.lang.trim() : 'en_global';
  const country = typeof block.country === 'string' && block.country.trim() ? block.country.trim() : 'global';
  return {
    origin: u.origin,
    widgetsApi: `${u.origin}/widgets`,
    lang,
    country,
    urlPrefix,
    selectedFields: block.selectedFields && typeof block.selectedFields === 'object' ? block.selectedFields : {},
  };
}

// Like Phenom's own slug: letters and digits, and one hyphen for anything between them.
/** @param {string} title */
export function slugify(title) {
  return String(title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip combining marks (ü→u, é→e)
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'job';
}

/**
 * The public path of one job: its own locale, "en_US" → "us/en".
 * @param {unknown} locale
 */
function localePrefix(locale) {
  const [, lang, country] = String(locale ?? '').match(/^([a-z]{2})_([a-z]{2,10})$/i) ?? [];
  return lang ? `${country}/${lang}`.toLowerCase() : 'global/en';
}

// `location` when it is there, else city, state and country.
/** @param {any} job @returns {string} */
export function jobLocation(job) {
  const direct = decodeEntities(String(job?.location || job?.cityStateCountry || job?.cityState || '').replace(/<[^>]*(>?)/g, (tag, close) => (close ? ' ' : tag))).replace(/\s+/g, ' ').trim();
  if (direct) return direct;
  const parts = [job?.city, job?.state, job?.country].map((p) => String(p || '').trim()).filter(Boolean);
  return [...new Set(parts)].join(', ');
}

/**
 * One answer as {total, rows}. A job without a jobId or a title is dropped. `rawCount` counts the dropped ones too.
 * @param {any} json @param {{origin:string, urlPrefix?:string}} cfg
 */
export function parseRefineSearch(json, cfg) {
  const rs = json?.refineSearch;
  const total = Number.isFinite(rs?.totalHits) && rs.totalHits >= 0 ? rs.totalHits : null;
  const list = Array.isArray(rs?.data?.jobs) ? rs.data.jobs : [];
  const rows = [];
  for (const job of list) {
    if (!job || typeof job !== 'object') continue;
    const id = job.jobId != null ? String(job.jobId).trim() : '';
    const title = decodeEntities(String(job.title || '').replace(/<[^>]*(>?)/g, (tag, close) => (close ? ' ' : tag))).replace(/\s+/g, ' ').trim();
    if (!id || !title) continue;
    // A lone surrogate in the id would make encodeURIComponent throw. Drop only this job.
    const encodedId = safeEncodeURIComponent(id);
    if (encodedId === null) continue;
    rows.push({
      id,
      title,
      url: `${cfg.origin}/${cfg.urlPrefix || localePrefix(job.locale)}/job/${encodedId}/${slugify(title)}`,
      location: jobLocation(job),
      // dateCreated is the date of the draft.
      postedAt: toEpochMs(job.postedDate || job.dateCreated),
    });
  }
  return { total, rows, rawCount: list.length };
}

/** @type {Provider} */
export default {
  id: 'phenom',

  async fetch(entry, ctx) {
    const cfg = resolveConfig(entry);
    if (!cfg) throw new Error(`phenom: cannot resolve origin for ${entry?.name}`);

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // The health probe of verify-portals.mjs sets ctx.maxPages. Kept apart from maxPages, so that its cap is not taken for the
    // cap of the entry.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pagesToFetch = Math.min(maxPages, ctxCap);
    const jobs = [];
    const seen = new Set();
    let total = null;

    // Only a 'cap' stop gets the warning below.
    let stopReason = 'complete';
    let page = 0;
    let anyPageSucceeded = false;
    for (; page < pagesToFetch; page++) {
      if (page > 0) await sleep(PAGE_DELAY_MS, ctx);
      let json;
      try {
        json = await fetchJsonWithRetry(ctx, cfg.widgetsApi, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({
            lang: cfg.lang,
            deviceType: 'desktop',
            country: cfg.country,
            pageName: 'search-results',
            ddoKey: 'refineSearch',
            // Without an order the site reshuffles between pages and jobs go missing. Jobs of one day can still swap places, so a
            // large board can miss a few.
            sort: { order: 'desc', field: 'postedDate' },
            sortBy: '',
            subsearch: '',
            from: page * PAGE_SIZE,
            jobs: true,
            counts: true,
            all_fields: ['category', 'country', 'city'],
            size: PAGE_SIZE,
            clearAll: false,
            jdsource: 'facets',
            isSliderEnable: false,
            pageId: 'page10',
            siteType: 'external',
            keywords: '',
            global: cfg.country === 'global',
            selected_fields: cfg.selectedFields,
            locationData: {},
          }),
        });
        if (!Array.isArray(json?.refineSearch?.data?.jobs) && json?.refineSearch?.totalHits !== 0) throw new Error('phenom: the answer has no list of jobs');
      } catch (err) {
        // Keep the earlier pages. When no page ever worked the board is broken, and an empty list would read as "no jobs".
        if (!anyPageSucceeded) throw err;
        const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
        console.error(`⚠️  phenom: ${entry.name} truncated at page ${page + 1} of ${maxPages} (${jobsSummary}): ${err.message}`);
        stopReason = 'fetch-error';
        break;
      }
      anyPageSucceeded = true;
      const { total: pageTotal, rows, rawCount } = parseRefineSearch(json, cfg);
      if (total === null) total = pageTotal;
      // What the source returned decides the end, not what was kept: a page whose jobs were all dropped is not the end.
      if (rawCount === 0) break;
      // A short page is the end, whatever the total says.
      if (rawCount < PAGE_SIZE && rows.length === 0) break;
      if (rows.length === 0) {
        if (total !== null && (page + 1) * PAGE_SIZE < total) continue;
        break;
      }

      let fresh = 0;
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        fresh++;
        const job = { title: row.title, url: row.url, company: entry.name, location: row.location };
        if (typeof row.postedAt === 'number') job.postedAt = row.postedAt;
        jobs.push(job);
      }
      if (fresh === 0) break; // server ignored `from` (or we have looped)
      if (total !== null && (page + 1) * PAGE_SIZE >= total) break;
      if (rawCount < PAGE_SIZE) break; // short page: the board ended
    }
    // Not for a probe: with max_pages: 1 its one page is also the last one of the entry.
    if (stopReason === 'complete' && page === maxPages && maxPages < ctxCap) stopReason = 'cap';

    if (stopReason === 'cap') {
      const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
      console.error(`⚠️  phenom: ${entry?.name} truncated at max_pages=${maxPages} (${jobsSummary}) — raise max_pages on this entry for more`);
    }

    if (stopReason === 'cap' || stopReason === 'fetch-error') {
      /** @type {any} */ (jobs).phenomTruncated = true;
      markTruncated(jobs, stopReason === 'cap' ? 'page-cap' : 'fetch-error', {
        fetched: jobs.length,
        ...(total === null ? {} : { total }),
      });
    }

    return jobs;
  },
};
