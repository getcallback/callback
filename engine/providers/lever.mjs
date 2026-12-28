// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { coerceId } from './_ids.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { departmentTeamFields } from './_department-team.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { workplaceField } from './_workplace-type.mjs';
import { isWorkModelOnly } from './greenhouse.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

// Lever: the public postings list, from an `api:` URL or a careers_url `jobs.(eu.)?lever.co/<slug>`.

const ALLOWED_LEVER_HOSTS = new Set(['api.lever.co', 'api.eu.lever.co']);

// One answer holds the whole board with every description, up to 43 MB, so 10 s are not enough.
// verify-portals.mjs probes Lever boards with it too, so both read the same board.
export const LEVER_TIMEOUT_MS = 30_000;

const assertLeverUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'lever', (host) => ALLOWED_LEVER_HOSTS.has(host), [...ALLOWED_LEVER_HOSTS].join(', '));

/** @param {import('./_types.js').PortalEntry} entry */
function resolveApiUrl(entry) {
  // `api:` wins, so an entry can keep the company's own careers page as careers_url.
  const api = typeof entry?.api === 'string' ? entry.api.trim() : '';
  if (api) {
    assertLeverUrl(api);
    return api;
  }
  let url;
  try {
    url = new URL(typeof entry?.careers_url === 'string' ? entry.careers_url.trim() : '');
  } catch {
    return null;
  }
  const host = url.hostname.match(/^jobs\.((?:eu\.)?lever\.co)$/);
  if (!host) return null;
  const slug = url.pathname.split('/').filter(Boolean)[0];
  if (!slug) return null;
  return `https://api.${host[1]}/v0/postings/${slug}`;
}

// The same word edges as compileLocationKeyword in scan.mjs: "Remotely in Europe" does not say Remote.
const REMOTE_WORD_RE = /(?<![\p{L}\p{M}\p{N}])remote(?![\p{L}\p{M}\p{N}])/iu;

function resolveRawPlaces(categories) {
  const primary = typeof categories?.location === 'string' ? categories.location.trim() : '';
  const all = Array.isArray(categories?.allLocations)
    ? categories.allLocations.filter(l => typeof l === 'string' && l.trim()).map(l => l.trim())
    : [];
  const merged = [];
  for (const l of [primary, ...all]) {
    if (l && !merged.some(m => m.toLowerCase() === l.toLowerCase())) merged.push(l);
  }
  return merged;
}

/**
 * The places of a posting, each once, without "Remote".
 * @param {any} categories
 * @returns {string[]}
 */
function resolvePlaces(categories) {
  return resolveRawPlaces(categories).filter(l => !isWorkModelOnly(l));
}

/**
 * One text for the location filter. `location` has only the first city, `allLocations` has all of them. `workplaceType` is
 * a flag of its own, so a remote role in "London" gets "Remote" added. A hybrid one does not: the office is the place.
 * @param {any} categories
 * @param {unknown} workplaceType
 */
function resolveLocation(categories, workplaceType) {
  const merged = resolveRawPlaces(categories);
  const remote = typeof workplaceType === 'string' && workplaceType.trim().toLowerCase() === 'remote';
  if (remote && !merged.some(m => REMOTE_WORD_RE.test(m))) merged.push('Remote');
  return merged.join('; ');
}

/**
 * The full text of a posting, in the order of its page. `descriptionPlain` is only the start: the requirements are in
 * `lists`, and some boards put them in the pay section. A plain field can be empty while its HTML twin is not.
 *
 * @param {any} j - one posting from the v0 postings list
 * @returns {string}
 */
export function leverDescription(j) {
  const str = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.trim() : '');
  const intro = str(j?.descriptionPlain) || htmlToText(j?.description);
  const lists = Array.isArray(j?.lists)
    ? j.lists.map((/** @type {any} */ l) => [str(l?.text), htmlToText(l?.content)].filter(Boolean).join('\n'))
    : [];
  const pay = str(j?.salaryDescriptionPlain) || htmlToText(j?.salaryDescription);
  const closing = str(j?.additionalPlain) || htmlToText(j?.additional);
  return [intro, ...lists, pay, closing].filter(Boolean).join('\n\n');
}

// How often an interval of `salaryRange` fits in a year. Boards also use 'per-week-salary', 'bi-week-salary',
// 'semi-month-salary', 'bi-month-salary' and 'one-time'. They are left out on purpose, because many of their figures are
// in another unit (290000 under 'bi-week-salary').
const LEVER_INTERVAL_MULTIPLIERS = {
  'per-hour-wage': 2080,
  'per-day-wage': 260,
  'per-week-wage': 52,
  'per-month-salary': 12,
  'per-year-salary': 1,
};

/**
 * The yearly pay of a posting, or undefined. A missing bound is filled from the other one. An unknown interval gives no pay.
 *
 * @param {any} j - one posting from the v0 postings list
 * @returns {{min: number, max: number, currency: string} | undefined}
 */
function leverSalary(j) {
  const range = j?.salaryRange;
  if (!range || typeof range !== 'object') return undefined;
  // An own property only, because an interval named 'constructor' would give NaN.
  if (typeof range.interval !== 'string' || !Object.hasOwn(LEVER_INTERVAL_MULTIPLIERS, range.interval)) return undefined;
  const multiplier = LEVER_INTERVAL_MULTIPLIERS[/** @type {keyof typeof LEVER_INTERVAL_MULTIPLIERS} */ (range.interval)];
  if (!multiplier) return undefined;
  /** @param {unknown} v */
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  const minValue = num(range.min);
  const maxValue = num(range.max);
  // { min: 0, max: 0 } is a placeholder. A 0 under a real maximum ("up to 150000") counts.
  if ((minValue ?? 0) <= 0 && (maxValue ?? 0) <= 0) return undefined;
  const annualizedMin = minValue !== undefined ? minValue * multiplier : undefined;
  const annualizedMax = maxValue !== undefined ? maxValue * multiplier : undefined;
  const resolvedMin = /** @type {number} */ (annualizedMin ?? annualizedMax);
  const resolvedMax = /** @type {number} */ (annualizedMax ?? annualizedMin);
  const currency = typeof range.currency === 'string' ? range.currency.trim().toUpperCase() : '';
  return {
    min: Math.min(resolvedMin, resolvedMax),
    max: Math.max(resolvedMin, resolvedMax),
    currency,
  };
}

/** @type {Provider} */
export default {
  id: 'lever',

  detect(entry) {
    try {
      const apiUrl = resolveApiUrl(entry);
      return apiUrl ? { url: apiUrl } : null;
    } catch {
      return null;
    }
  },

  async fetch(entry, ctx) {
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) throw new Error(`lever: cannot derive API URL for ${entry.name}`);
    assertLeverUrl(apiUrl);
    // For a board over the body cap: the API pages with limit and skip. A probe reads one page and never the whole board.
    const readPaged = async () => {
      /** @type {any[]} */
      const all = [];
      const PAGE = 100;
      const MIN_PAGE = 10;
      // For one page. A smaller page may still use all of it, so large postings fit in the end.
      const PAGE_BYTES = 4 * 1024 * 1024;
      const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
      let totalBytes = 0;
      const probing = ctx.maxPages === 1;
      // A page over PAGE_BYTES is asked again with a smaller limit, and maxRequests counts those too.
      const maxPages = Math.min(30, ctx.maxPages ?? 30);
      const maxPostings = maxPages * PAGE;
      const maxRequests = maxPages * 4;
      let pageSize = PAGE;
      let requests = 0;
      let lastPageFull = false;
      /** @type {'cap' | 'fetch-error' | null} */
      let truncated = null;
      // The board ended by itself, with an empty or a short page.
      let ended = false;
      /** @type {unknown} */
      let lastTooLarge = null;
      while (all.length < maxPostings && requests < maxRequests) {
        if (requests > 0) await sleep(250, ctx);
        requests++;
        const skip = all.length;
        const limit = Math.min(pageSize, maxPostings - skip);
        const pageUrl = new URL(apiUrl);
        pageUrl.searchParams.set('limit', String(limit));
        pageUrl.searchParams.set('skip', String(skip));
        let page;
        try {
          page = await fetchJsonWithRetry(ctx, assertLeverUrl(pageUrl.href), { redirect: 'error', timeoutMs: LEVER_TIMEOUT_MS, maxBytes: PAGE_BYTES });
          if (!Array.isArray(page)) throw new Error(`lever: ${entry.name} returned a non-array page (${typeof page}) for skip=${skip}`);
          // The server ignored `limit`.
          if (page.length > limit) throw new Error(`lever: ${entry.name} returned ${page.length} postings for limit=${limit}`);
        } catch (err) {
          // Too big: the same place again with a smaller limit.
          if (/** @type {any} */ (err)?.code === 'response_too_large' && pageSize > MIN_PAGE && requests < maxRequests) {
            lastTooLarge = err;
            pageSize = Math.max(MIN_PAGE, Math.floor(pageSize / 2));
            continue;
          }
          // A board whose first page fails is broken. After that, keep the postings already read.
          if (skip === 0 || probing) throw err;
          console.warn(`[lever] ${entry.name}: page at skip=${skip} failed (${/** @type {any} */ (err)?.message || err}); keeping the ${all.length} posting(s) already read.`);
          truncated = 'fetch-error';
          lastPageFull = false;
          break;
        }
        lastTooLarge = null;
        if (page.length === 0) { lastPageFull = false; ended = true; break; }
        // Counted before the page is kept, so that the total never goes over the limit.
        const pageBytes = Buffer.byteLength(JSON.stringify(page), 'utf8');
        if (totalBytes + pageBytes > MAX_TOTAL_BYTES) {
          console.warn(`[lever] ${entry.name}: stopped at the ${MAX_TOTAL_BYTES / (1024 * 1024)} MiB aggregate size bound (${all.length} postings); the board may have more.`);
          truncated = 'cap';
          lastPageFull = false;
          break;
        }
        for (const posting of page) all.push(posting);
        totalBytes += pageBytes;
        lastPageFull = page.length === limit;
        if (!lastPageFull) { ended = true; break; }
        if (probing) break;
        if (totalBytes >= MAX_TOTAL_BYTES) {
          console.warn(`[lever] ${entry.name}: stopped at the ${MAX_TOTAL_BYTES / (1024 * 1024)} MiB aggregate size bound (${all.length} postings); the board may have more.`);
          truncated = 'cap';
          lastPageFull = false;
          break;
        }
      }
      // Nothing was accepted: the board is unreadable, not empty.
      if (all.length === 0 && lastTooLarge) throw lastTooLarge;
      // Out of requests before the board ended.
      if (!ended && !truncated && !probing && all.length < maxPostings && requests >= maxRequests) {
        console.warn(`[lever] ${entry.name}: stopped at the ${maxRequests}-request budget (${all.length} postings); the board may have more.`);
        truncated = 'cap';
      }
      // The last page was full, so there may be more.
      if (lastPageFull && !probing && all.length >= maxPostings) {
        console.warn(`[lever] ${entry.name}: stopped at the ${maxPages}-page ceiling (${all.length} postings); the board may have more.`);
        truncated = 'cap';
      }
      // 'cap' is a healthy board that was cut short, 'fetch-error' one where a later page failed.
      if (truncated) /** @type {any} */ (all).leverTruncated = truncated;
      return all;
    };
    let json;
    if (ctx.maxPages === 1) {
      json = await readPaged();
    } else {
      try {
        json = await ctx.fetchJson(apiUrl, { redirect: 'error', timeoutMs: LEVER_TIMEOUT_MS });
      } catch (err) {
        if (/** @type {any} */ (err)?.code !== 'response_too_large') throw err;
        json = await readPaged();
      }
    }
    // [] is an empty board. Anything else is a changed or failing API, not "no open roles".
    if (!Array.isArray(json)) {
      const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
      throw new Error(`lever: unexpected response for ${entry.name} — expected an array of postings, got: [${got}]`);
    }
    const boardSlug = new URL(apiUrl).pathname.match(/^\/v0\/postings\/([^/]+)\/?$/)?.[1] || '';
    const mapped = json.filter(Boolean).map(j => {
      const places = resolvePlaces(j.categories);
      const country = typeof j.country === 'string' && j.country.trim() ? j.country.trim() : undefined;
      return {
        title: j.text || '',
        url: j.hostedUrl || '',
        company: entry.name,
        listingIdentity: boardSlug && typeof j.id === 'string' && j.id.trim()
          ? { ats_provider: 'lever', board_slug: boardSlug, posting_id: j.id }
          : undefined,
        location: resolveLocation(j.categories, j.workplaceType),
        ...(places.length > 0 ? { locations: places } : {}),
        ...(country ? { country } : {}),
        description: leverDescription(j),
        postedAt: typeof j.createdAt === 'number' ? j.createdAt : undefined,
        salary: leverSalary(j),
        // Lever gives no requisition id of the employer, so requisitionId stays unset.
        externalId: coerceId(j.id),
        ...workplaceField(j.workplaceType),
        // Free text of the employer ("Full-time", "Fixed-Term"). "Permanent" names no type and is left off.
        ...employmentTypeField(j.categories?.commitment),
        ...departmentTeamFields(j.categories?.department, j.categories?.team),
      };
    });
    if (/** @type {any} */ (json).leverTruncated) /** @type {any} */ (mapped).leverTruncated = /** @type {any} */ (json).leverTruncated;
    return mapped;
  },
};
