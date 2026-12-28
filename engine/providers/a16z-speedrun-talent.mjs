// @ts-check
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { coerceId } from './_ids.mjs';
import { workplaceField } from './_workplace-type.mjs';
import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

/** @typedef {import('./_types.js').Provider} Provider */

// a16z speedrun talent network: one public feed with the jobs of about 200 startups, no sign-in.
//   GET https://speedrun-talent-network.com/api/v1/jobs?page=N   (described in /api/v1/openapi.json and /developers)
//   { jobs: [{ id, title, company, url, location, remote, published_at, … }], total, page, page_size, total_pages }
// 50 jobs a page, and `page` starts at 0. An entry can raise `max_pages`, or narrow the feed with `q:`.
//
// The list has neither the employer's link nor the text of the job. A detail read of /api/v1/jobs/<id> adds both.
//
//   a16z_speedrun_talent:
//     filters: { scope: everywhere, fn: engineering, wp: remote, sen: [senior, staff, _], posted: 7d }
//     fetchDetails: true   # one request for each job
//     detailLimit: 25      # most detail requests for one scan (at most 200)
//
// `source=callback` is the feed's own field for who is asking, and changes no results.
// A `job_boards:` entry with `provider: a16z-speedrun-talent`, or a careers_url on that host, reads it.

const FEED_BASE = 'https://speedrun-talent-network.com/api/v1/jobs';
const TRUSTED_HOST = 'speedrun-talent-network.com';
const PER_PAGE = 50;
const DEFAULT_MAX_PAGES = 6; // the 300 newest jobs
// Far more pages than the board has. It only stops a feed that never ends.
const MAX_PAGES_CAP = 1000;
const DETAIL_BATCH = 5;
const INTER_BATCH_DELAY_MS = 250;
const DEFAULT_DETAIL_LIMIT = 25;
const MAX_DETAIL_LIMIT = 200;

// The filters of the feed's searchJobs operation, but for the ones set here (`q`, `page`, `source`). An unknown name
// throws, so that a typo does not read the whole board.
const LIST_FILTERS = new Set([
  'fn', 'spec', 'sen', 'lvl', 'yoe', 'eng', 'emp', 'loc', 'wp', 'metro', 'stage', 'size', 'industry', 'portfolio',
  'cohort',
]);
const FLAG_FILTERS = new Set(['founding', 'ai', 'remote', 'comp_any', 'lab', 'bigtech']);
const INT_FILTERS = new Set(['comp', 'comp_max']);
const ENUM_FILTERS = /** @type {Record<string, string[]>} */ ({
  posted: ['24h', '7d', '30d'],
  scope: ['speedrun', 'portfolio', 'everywhere'],
  sort: ['rel', 'new', 'comp'],
  stealth: ['only', 'hide'],
});
// The most the feed takes.
const MAX_METROS = 5;
const SETTINGS = new Set(['filters', 'fetchDetails', 'detailLimit']);

const assertFeedUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'a16z-speedrun-talent', (host) => host === TRUSTED_HOST, TRUSTED_HOST);

/** `q:` on the entry, else its `keywords:`. */
function resolveQuery(entry) {
  if (typeof entry?.q === 'string' && entry.q.trim()) return entry.q.trim();
  if (Array.isArray(entry?.keywords) && entry.keywords.length > 0) {
    const joined = entry.keywords.filter((k) => typeof k === 'string' && k.trim()).join(' ').trim();
    if (joined) return joined;
  }
  return null;
}

/**
 * @param {any} entry
 * @returns {Record<string, any>}
 */
function resolveSettings(entry) {
  const cfg = entry?.a16z_speedrun_talent;
  if (cfg == null) return {};
  const name = entry?.name || 'a16z speedrun talent network';
  if (typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Error(`a16z-speedrun-talent: ${name} — a16z_speedrun_talent must be a map of settings`);
  }
  const unknown = Object.keys(cfg).find((key) => !SETTINGS.has(key));
  if (unknown) throw new Error(`a16z-speedrun-talent: ${name} — unknown setting "${unknown}" (use filters, fetchDetails or detailLimit)`);
  return cfg;
}

/**
 * @param {any} entry
 * @returns {Array<[string, string]>}
 */
function resolveFilters(entry) {
  const filters = resolveSettings(entry).filters;
  if (filters == null) return [];
  const name = typeof entry?.name === 'string' && entry.name ? entry.name : 'a16z speedrun talent network';
  const bad = (key, why) => new Error(`a16z-speedrun-talent: ${name} — filters.${key} ${why}`);
  if (typeof filters !== 'object' || Array.isArray(filters)) {
    throw new Error(`a16z-speedrun-talent: ${name} — filters must be a map of feed parameters`);
  }
  /** @type {Array<[string, string]>} */
  const pairs = [];
  for (const [key, raw] of Object.entries(filters)) {
    if (raw == null || raw === '') continue;
    if (LIST_FILTERS.has(key)) {
      if (!Array.isArray(raw) && typeof raw !== 'string') throw bad(key, 'must be a string or a list of strings');
      const items = Array.isArray(raw) ? raw : raw.split(',');
      if (items.some((v) => typeof v !== 'string')) throw bad(key, 'must be a string or a list of strings');
      const values = items.map((v) => v.trim()).filter(Boolean);
      // `loc` takes names of cities ("San Francisco", "O'Fallon").
      const plain = key === 'loc' ? /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .'-]*$/u : /^[A-Za-z0-9_.-]+$/;
      if (!values.length || values.some((v) => !plain.test(v))) throw bad(key, 'must be a string or a list of plain values');
      if (key === 'metro' && values.length > MAX_METROS) throw bad(key, `takes at most ${MAX_METROS} values`);
      pairs.push([key, values.join(',')]);
    } else if (FLAG_FILTERS.has(key)) {
      if (raw === false || raw === 0 || raw === '0') continue;
      if (raw !== true && raw !== 1 && raw !== '1') throw bad(key, 'must be true');
      pairs.push([key, '1']);
    } else if (INT_FILTERS.has(key)) {
      if (!Number.isInteger(raw) || raw < 0) throw bad(key, 'must be a non-negative integer');
      pairs.push([key, String(raw)]);
    } else if (Object.hasOwn(ENUM_FILTERS, key)) {
      if (typeof raw !== 'string' || !ENUM_FILTERS[key].includes(raw.trim())) throw bad(key, `must be one of ${ENUM_FILTERS[key].join(', ')}`);
      pairs.push([key, raw.trim()]);
    } else if (key === 'company') {
      if (typeof raw !== 'string' || !raw.trim() || raw.trim().length > 120) throw bad(key, 'must be a company key string');
      pairs.push([key, raw.trim()]);
    } else {
      throw new Error(`a16z-speedrun-talent: ${name} — unknown filter "${key}" (use a parameter of the feed's searchJobs operation)`);
    }
  }
  return pairs;
}

/**
 * @param {any} entry
 * @returns {{ fetchDetails: boolean, detailLimit: number }}
 */
function resolveDetails(entry) {
  const cfg = resolveSettings(entry);
  const name = entry?.name || 'a16z speedrun talent network';
  const { fetchDetails, detailLimit } = cfg;
  if (fetchDetails != null && typeof fetchDetails !== 'boolean') {
    throw new Error(`a16z-speedrun-talent: ${name} — fetchDetails must be true or false`);
  }
  if (detailLimit != null && !(Number.isInteger(detailLimit) && detailLimit > 0)) {
    throw new Error(`a16z-speedrun-talent: ${name} — detailLimit must be a positive integer`);
  }
  return {
    fetchDetails: fetchDetails === true,
    detailLimit: detailLimit != null ? Math.min(detailLimit, MAX_DETAIL_LIMIT) : DEFAULT_DETAIL_LIMIT,
  };
}

/**
 * The employer's own posting, or null: with another kind (`onsite`) people apply on the feed's own page.
 * @param {any} detail
 * @returns {string | null}
 */
function applyUrlOf(detail) {
  const apply = detail?.apply;
  if (apply?.kind !== 'external' || typeof apply.url !== 'string') return null;
  try {
    const parsed = new URL(apply.url.trim());
    const onFeedHost = parsed.hostname === TRUSTED_HOST || parsed.hostname.endsWith(`.${TRUSTED_HOST}`);
    return parsed.protocol === 'https:' && !onFeedHost ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Pay for a year, or null: `comp_period` is "year" or null, which the feed defines as yearly. Nothing else is converted.
 * One bound alone counts for both, and `posted` keeps what the feed gave.
 * @param {any} j
 */
function salaryOf(j) {
  const period = j.comp_period;
  if (period != null && period !== 'year') return null;
  const bound = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const lo = bound(j.comp_min);
  const hi = bound(j.comp_max);
  if (lo === undefined && hi === undefined) return null;
  const code = typeof j.comp_currency === 'string' ? j.comp_currency.trim().toUpperCase() : '';
  const currency = /^[A-Z]{3}$/.test(code) ? code : '';
  return {
    min: Math.min(lo ?? hi, hi ?? lo),
    max: Math.max(lo ?? hi, hi ?? lo),
    ...(currency ? { currency } : {}),
    period: 'year',
    posted: { ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) },
  };
}

/**
 * Null without a title or an https address on the feed's own host. The feed writes "Stealth" for an employer that does
 * not want to be named.
 *
 * @param {any} j
 * @param {string} [fallbackCompany]
 * @returns {{ title: string, url: string, company: string, location: string, workplaceType?: 'remote' | 'hybrid' | 'onsite', postedAt?: number, externalId?: string, salary?: object } | null}
 */
export function normalizeSpeedrunJob(j, fallbackCompany) {
  if (!j || typeof j !== 'object') return null;

  const title = typeof j.title === 'string' ? j.title.trim() : '';
  if (!title) return null;

  let url = '';
  const rawUrl = typeof j.url === 'string' ? j.url.trim() : '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' && parsed.hostname === TRUSTED_HOST) url = parsed.href;
    } catch {
      // left out below
    }
  }
  if (!url) return null;

  const company =
    typeof j.company === 'string' && j.company.trim()
      ? j.company.trim()
      : typeof fallbackCompany === 'string' && fallbackCompany.trim()
        ? fallbackCompany.trim()
        : 'a16z speedrun talent network';

  const base = typeof j.location === 'string' ? j.location.trim() : '';
  const location = [base, j.remote === true ? 'Remote' : ''].filter(Boolean).join(', ');

  /** @type {{ title: string, url: string, company: string, location: string, workplaceType?: 'remote' | 'hybrid' | 'onsite', postedAt?: number, externalId?: string, salary?: object }} */
  const job = { title, url, company, location };
  // "Remote", "Hybrid", "OnSite", "Onsite" or null.
  Object.assign(job, workplaceField(j.workplace_type));
  const postedAt = toEpochMs(j.published_at);
  if (postedAt !== undefined) job.postedAt = postedAt;
  const externalId = coerceId(j.id);
  if (externalId) job.externalId = externalId;
  const salary = salaryOf(j);
  if (salary) job.salary = salary;
  return job;
}

/**
 * Adds the text and the employer's own address. A detail that fails leaves the job as the list gave it.
 * @param {Array<any>} jobs
 * @param {number} limit
 * @param {any} ctx
 * @param {string} [name]
 */
async function enrichFromDetails(jobs, limit, ctx, name) {
  // An id with a broken character cannot go into an address.
  const due = jobs.filter((job) => job.externalId && safeEncodeURIComponent(job.externalId) !== null).slice(0, limit);
  let failed = 0;
  for (let i = 0; i < due.length; i += DETAIL_BATCH) {
    if (i > 0) await sleep(INTER_BATCH_DELAY_MS, ctx);
    await Promise.all(due.slice(i, i + DETAIL_BATCH).map(async (job) => {
      try {
        const url = `${FEED_BASE}/${safeEncodeURIComponent(job.externalId)}?${new URLSearchParams({ source: 'callback' })}`;
        const json = await fetchJsonWithRetry(ctx, assertFeedUrl(url), { redirect: 'error' });
        const detail = json?.job;
        if (!detail || typeof detail !== 'object' || detail.status === 'closed') return;
        const text = typeof detail.description_text === 'string' ? detail.description_text.trim() : '';
        if (text) job.description = text;
        const apply = applyUrlOf(detail);
        if (apply) job.url = apply;
      } catch {
        failed++;
      }
    }));
  }
  if (failed) {
    const label = typeof name === 'string' && name ? name : 'a16z speedrun talent network';
    console.error(`⚠️  a16z-speedrun-talent: ${label} — ${failed} of ${due.length} job details not read; those jobs keep the list's fields`);
  }
}

/** @type {Provider} */
export default {
  id: 'a16z-speedrun-talent',

  detect(entry) {
    for (const candidate of [entry?.careers_url, entry?.api]) {
      if (typeof candidate !== 'string' || !candidate) continue;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol === 'https:' && parsed.hostname === TRUSTED_HOST) {
          return { url: candidate };
        }
      } catch {
        // not a URL, so not ours
      }
    }
    return null;
  },

  async fetch(entry, ctx) {
    assertFeedUrl(FEED_BASE);
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // A probe reads the pages it asks for and is never reported as cut. Kept apart from maxPages, which can be 1 as well.
    const probing = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0;
    const pagesToFetch = probing ? Math.min(maxPages, ctx.maxPages) : maxPages;
    const q = resolveQuery(entry);
    const filters = resolveFilters(entry);
    // before any request, so that a wrong setting fails at once
    const { fetchDetails, detailLimit } = resolveDetails(entry);
    const fallbackCompany = entry?.name;
    const out = [];

    for (let page = 0; page < pagesToFetch; page++) {
      const params = new URLSearchParams({ page: String(page), source: 'callback' });
      if (q) params.set('q', q);
      for (const [key, value] of filters) params.set(key, value);
      const url = `${FEED_BASE}?${params}`;
      // A later page that fails after its retries keeps the pages read and marks the board partial.
      let json;
      try {
        json = await fetchJsonWithRetry(ctx, url, { redirect: 'error' });
        if (!json || !Array.isArray(json.jobs)) {
          throw new Error(
            `a16z-speedrun-talent: unexpected API response on page ${page} — expected { jobs: [...] }, got keys: [${json ? Object.keys(json).join(', ') : 'null'}]`,
          );
        }
      } catch (err) {
        if (page === 0 || probing) throw err;
        console.error(`⚠️  a16z-speedrun-talent: ${fallbackCompany} truncated at page ${page + 1} (${out.length} jobs): ${err.message}`);
        markTruncated(out, 'fetch-error', { fetched: out.length });
        break;
      }
      for (const j of json.jobs) {
        const normalized = normalizeSpeedrunJob(j, fallbackCompany);
        if (normalized) out.push(normalized);
      }
      // The feed's total_pages decides, not a short page: a job deleted during the walk makes a page of 49. Only without a
      // usable total_pages (0 next to real jobs is not one) does a short page end the walk.
      if (json.jobs.length === 0) break;
      if (Number.isInteger(json.total_pages) && json.total_pages > 0) {
        if (page + 1 >= json.total_pages) break;
      } else if (json.jobs.length < PER_PAGE) {
        break;
      }
      if (!probing && page + 1 >= maxPages && Number.isInteger(json.total_pages) && json.total_pages > maxPages) {
        const name = typeof fallbackCompany === 'string' && fallbackCompany ? fallbackCompany : 'a16z speedrun talent network';
        console.error(
          `⚠️  a16z-speedrun-talent: ${name} truncated at max_pages=${maxPages} (${out.length} of ${Number.isInteger(json.total) ? json.total : 'many'} jobs) — raise max_pages on this entry or narrow with q: for more`,
        );
        markTruncated(out, 'page-cap', { fetched: out.length });
      }
    }

    if (fetchDetails && !probing) await enrichFromDetails(out, detailLimit, ctx, fallbackCompany);
    return out;
  },
};
