// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// IBM's own careers search, the address that ibm.com/careers/search calls. `lang: "zz"` means every language.
//
//   - name: IBM Germany — SWE & Data
//     provider: ibm
//     ibm:
//       country: Germany                                   # field_keyword_05
//       categories: ["Software Engineering", "Data & Analytics"]  # field_keyword_08
//     enabled: true
//
// Without `country` or `categories` the search is wider.

import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { hasWholeWord as containsWholeWord } from './_country.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

const API_URL = 'https://www-api.ibm.com/search/api/v2';
const PAGE_SIZE = 30;
// `total` in the answer is often just the page size, so only these end the reading.
const DEFAULT_MAX_PAGES = 20;
const MAX_PAGES_CAP = 300;
const PAGE_DELAY_MS = 200;

/** @param {{ country?: string, categories?: string[] }} cfg */
export function buildPostFilter(cfg) {
  const must = [];
  // Written by hand in portals.yml, so empty and wrong values are dropped.
  const categories = Array.isArray(cfg.categories)
    ? cfg.categories.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim())
    : [];
  if (categories.length) {
    must.push({ bool: { should: categories.map(c => ({ term: { field_keyword_08: c } })) } });
  }
  const country = typeof cfg.country === 'string' ? cfg.country.trim() : '';
  if (country) must.push({ term: { field_keyword_05: country } });
  return { bool: { must } };
}

/**
 * One page of the answer. A missing `hits.hits[]` throws, so that a changed API does not look like an empty board.
 * @param {any} json
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number}>}
 */
export function parseIbmResponse(json) {
  const hits = json && json.hits && Array.isArray(json.hits.hits) ? json.hits.hits : null;
  if (!hits) {
    throw new Error(`ibm: unexpected API response — expected hits.hits[], got keys: [${json ? Object.keys(json).join(', ') : 'null'}]`);
  }

  const out = [];
  for (const h of hits) {
    const s = (h && h._source) || {};
    if (typeof s.title !== 'string' || s.title.trim() === '') continue;
    if (typeof s.url !== 'string' || !/^https?:\/\//i.test(s.url.trim())) continue;
    const city = typeof s.field_keyword_19 === 'string' ? s.field_keyword_19.trim() : '';
    const mode = typeof s.field_keyword_17 === 'string' ? s.field_keyword_17.trim() : '';
    const country = typeof s.field_keyword_05 === 'string' ? s.field_keyword_05.trim() : '';
    // "Multiple Cities" names no country, and a location filter by country would drop it. Add the country, unless the city has
    // one ("London, GB", "Berlin, Germany").
    const namesCountry = /,\s*[A-Z]{2}$/.test(city) || containsWholeWord(city, country);
    const loc = country && !namesCountry ? [city, country].filter(Boolean).join(', ') : city;
    /** @type {{title: string, url: string, company: string, location: string, postedAt?: number}} */
    const job = {
      title: s.title.trim(),
      url: s.url.trim(),
      company: 'IBM',
      location: [loc, mode].filter(Boolean).join(' · '),
    };
    // The only date the API gives. Newer ids have later ones, so it is read as the posting date.
    const postedAt = toEpochMs(s.dcdate);
    if (postedAt !== undefined) job.postedAt = postedAt;
    out.push(job);
  }
  return out;
}

/** @type {Provider} */
export default {
  id: 'ibm',

  /**
   * @param {{ name?: string, max_pages?: number, ibm?: { country?: string, categories?: string[] } }} entry
   * @param {{ fetchJson: (url: string, opts?: object) => Promise<any>, maxPages?: number, sleep?: (ms: number) => Promise<void> }} ctx
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string}>>}
   */
  async fetch(entry, ctx) {
    const postFilter = buildPostFilter(entry.ibm || {});
    /** @type {Array<{title: string, url: string, company: string, location: string}>} */
    const out = [];

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // The health probe of verify-portals.mjs sets ctx.maxPages. Its limit must not be reported as a cut board.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pagesToFetch = Math.min(maxPages, ctxCap);

    // 'complete', 'cap' (max_pages ended on a full page) or 'fetch-error'.
    let stopReason = 'complete';
    let page = 0;
    let lastPageFull = false;
    for (; page < pagesToFetch; page++) {
      if (page > 0) await sleep(PAGE_DELAY_MS, ctx);
      const from = page * PAGE_SIZE;
      const body = {
        appId: 'careers',
        scopes: ['careers2'],
        query: { bool: { must: [] } },
        post_filter: postFilter,
        size: PAGE_SIZE,
        from,
        // Newest first, so the limit keeps the new jobs. Without the id, pages overlap and jobs go missing.
        sort: [{ dcdate: 'desc' }, { _id: 'desc' }],
        lang: 'zz',
        localeSelector: {},
        sm: { query: '', lang: 'zz' },
        _source: ['_id', 'title', 'url', 'description', 'language', 'dcdate',
          'field_keyword_05', 'field_keyword_08', 'field_keyword_17',
          'field_keyword_18', 'field_keyword_19'],
      };

      let json;
      try {
        json = await fetchJsonWithRetry(ctx, API_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
        });
        out.push(...parseIbmResponse(json));
      } catch (err) {
        // The first page failing is a broken board, not an empty one. A probe needs the error as it is.
        if (page === 0 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  ibm: ${entry.name} truncated at page ${page + 1} of ${maxPages} (${out.length} jobs): ${err.message}`);
        stopReason = 'fetch-error';
        break;
      }

      lastPageFull = json.hits.hits.length >= PAGE_SIZE;
      if (!lastPageFull) break;
    }
    // Never for a probe: with max_pages: 1 its one page is also the entry's last.
    if (stopReason === 'complete' && lastPageFull && page === maxPages && ctxCap === Infinity) stopReason = 'cap';
    if (stopReason === 'cap') {
      console.error(`⚠️  ibm: ${entry.name} truncated at max_pages=${maxPages} (${out.length} jobs) — raise max_pages on this entry for more`);
    }
    if (stopReason !== 'complete') markTruncated(out, stopReason === 'cap' ? 'page-cap' : stopReason, { fetched: out.length });

    return out;
  },
};
