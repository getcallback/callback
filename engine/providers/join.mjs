// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchJsonWithRetry, fetchTextWithRetry, sleep } from './_http.mjs';
import { cachedLookup } from './_cached-lookup.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

// join.com, the jobs of one employer, claimed from https://join.com/companies/<slug>. No sign-in.
//   1. The careers page has the company's number as JSON: in <script id="island-page-data"> under `pageData`, or, on an
//      older page still in Cloudflare's cache, in __NEXT_DATA__ under `props.pageProps.pageData` or `initialState`.
//   2. POST https://join.com/candidate-api/graphql, query `publicJobs`, gives the jobs. The jobs in the page itself are
//      not used: the page can be days old, and holds 5 of them.
//
// The number does not change, so step 1 is skipped when the entry has it (`company_id`) or an earlier scan kept it
// (`ctx.idCache`). A kept number is checked again now and then (_cached-lookup.mjs): the number of a deleted company
// still answers, with an empty list.

const GRAPHQL_URL = 'https://join.com/candidate-api/graphql';

// The most the server gives.
const PAGE_SIZE = 100;

const PUBLIC_JOBS_QUERY = `query PublicJobsList($input: PublicJobsQueryInput!) {
  publicJobs(input: $input) {
    items {
      id
      title
      createdAt
      descriptionHtml
      language {
        iso6391
      }
      workplaceType
      remoteType
      remoteRegion {
        name
      }
      city {
        cityName
        countryName
      }
      country {
        name
      }
    }
    pageInfo {
      pageCount
    }
  }
}`;

// The answer cannot make the walk endless, whatever `pageCount` it reports. An entry can raise it with `max_pages`.
const DEFAULT_MAX_PAGES = 50;
// The most an entry can ask for.
const MAX_PAGES_CAP = 200;

// The limit is shared by all tenants: about 100 requests at once, then every one is refused for a few seconds. The
// refusal is an HTTP 200 with a GraphQL error TOO_MANY_REQUESTS, which `rateLimitAware` turns into a 429.
const RETRY_POLICY = { retries: 5, baseDelayMs: 2_000, maxDelayMs: 16_000 };
const INTER_PAGE_DELAY_MS = 250;
const RATE_LIMIT_CODE = 'TOO_MANY_REQUESTS';
// For a refusal without the code.
const RATE_LIMIT_RE = /too many requests/i;

// A remote job shows the area it is open to. Its city is only the company's own, so it is left out.
/**
 * @param {any} j - A publicJobs item.
 * @returns {string}
 */
export function formatLocation(j) {
  const city = typeof j?.city?.cityName === 'string' ? j.city.cityName.trim() : '';
  const country = [j?.country?.name, j?.city?.countryName].find(v => typeof v === 'string' && v.trim())?.trim() || '';
  if (j?.workplaceType === 'REMOTE') {
    const region = typeof j.remoteRegion?.name === 'string' ? j.remoteRegion.name.trim() : '';
    const area = j.remoteType === 'ANYWHERE' ? 'worldwide' : j.remoteType === 'REGION' ? region : country;
    return area ? `Remote (${area})` : 'Remote';
  }
  const place = [city, country].filter(Boolean).join(', ');
  if (j?.workplaceType === 'HYBRID') return place ? `${place} (hybrid)` : 'Hybrid';
  return place;
}

/**
 * The posting's own identity on join.com: the company's slug and the job's number, never read out of an address.
 * Without both, the row is told apart by its address.
 *
 * @param {string | null | undefined} slug
 * @param {unknown} id
 * @returns {{ats_provider: 'join', board_slug: string, posting_id: string} | undefined}
 */
export function joinListingIdentity(slug, id) {
  if (typeof slug !== 'string' || slug === '' || slug !== slug.trim() || /[\u0000-\u001f\u007f]/u.test(slug)) return undefined;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return undefined;
  return { ats_provider: 'join', board_slug: slug, posting_id: String(id) };
}

export function extractSlug(url) {
  let parsed;
  try { parsed = new URL(url || ''); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'join.com') return null;
  const match = parsed.pathname.match(/^\/companies\/([^/?#]+)/);
  return match?.[1] || null;
}

export function extractNextData(html) {
  if (typeof html !== 'string') return null;
  const match = html.match(/<script[^>]+__NEXT_DATA__[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch { return null; }
}

/** @param {unknown} html */
export function extractIslandData(html) {
  if (typeof html !== 'string') return null;
  const match = html.match(/<script[^>]+\bid=["']island-page-data["'][^>]*>([\s\S]*?)<\/script>/);
  if (!match) return null;
  try { return JSON.parse(match[1]); } catch { return null; }
}

/**
 * @param {any} data - What extractIslandData or extractNextData returned.
 * @returns {{ id: number, domain?: string } | null}
 */
export function extractCompany(data) {
  const pageProps = data?.props?.pageProps ?? data;
  const company = (pageProps?.pageData ?? pageProps?.initialState)?.company;
  return Number.isInteger(company?.id) ? company : null;
}

/**
 * @param {any} entry
 * @param {string} slug
 * @param {any} ctx
 * @returns {Promise<number>}
 */
async function resolveCompanyId(entry, slug, ctx) {
  if (Number.isInteger(entry?.company_id) && entry.company_id > 0) return entry.company_id;

  return cachedLookup(ctx?.idCache, slug, async () => {
    const html = await fetchTextWithRetry(ctx, `https://join.com/companies/${slug}`, { redirect: 'error' });
    const company = extractCompany(extractIslandData(html)) ?? extractCompany(extractNextData(html));
    if (!company) throw new Error('join: careers page has no embedded company id (island-page-data or __NEXT_DATA__)');
    return company.id;
  }, {
    isValid: (v) => Number.isInteger(v) && v > 0,
    // The only sign that a company is gone: its number still answers, with an empty list.
    isGone: (err) => err?.status === 404 || err?.status === 410,
  });
}

/**
 * Makes a 429 of the rate limit that comes as an HTTP 200.
 * @param {any} ctx
 */
function rateLimitAware(ctx) {
  return {
    ...ctx,
    fetchJson: async (url, opts) => {
      const json = await ctx.fetchJson(url, opts);
      const error = json?.errors?.[0];
      const message = typeof error?.message === 'string' ? error.message : '';
      if (error?.extensions?.code === RATE_LIMIT_CODE || RATE_LIMIT_RE.test(message)) {
        throw Object.assign(new Error(`join: ${message || RATE_LIMIT_CODE}`), { status: 429 });
      }
      return json;
    },
  };
}

/** @type {Provider} */
export default {
  id: 'join',

  detect(entry) {
    return extractSlug(entry.careers_url) ? { url: entry.careers_url } : null;
  },

  async fetch(entry, ctx) {
    const slug = extractSlug(entry.careers_url);
    if (!slug) throw new Error('join: cannot extract slug from careers_url');

    const companyId = await resolveCompanyId(entry, slug, ctx);

    // A probe of verify-portals.mjs asks for one page. Kept apart from `maxPages`, so that it is never reported as a cut.
    const ctxMaxPages = Number(ctx?.maxPages);
    const ctxCap = ctxMaxPages > 0 ? ctxMaxPages : Infinity;
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    const gqlCtx = rateLimitAware(ctx);

    // A later page that fails after its retries keeps the pages read and marks the board partial.
    const allItems = [];
    let failed = false;
    let reportedPageCount = 1;
    let page = 1;
    for (; page <= Math.min(reportedPageCount, maxPages, ctxCap); page++) {
      if (page > 1) await sleep(INTER_PAGE_DELAY_MS, ctx);
      try {
        const json = /** @type {any} */ (await fetchJsonWithRetry(gqlCtx, GRAPHQL_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            operationName: 'PublicJobsList',
            query: PUBLIC_JOBS_QUERY,
            variables: { input: { companyId, paginationPage: { page, pageSize: PAGE_SIZE }, filters: {} } },
          }),
          redirect: 'error',
        }, RETRY_POLICY));
        if (Array.isArray(json?.errors) && json.errors.length > 0) {
          throw new Error(`join: publicJobs failed: ${json.errors[0]?.message || 'unknown GraphQL error'}`);
        }
        const items = json?.data?.publicJobs?.items;
        if (!Array.isArray(items)) throw new Error('join: publicJobs response has no items array');
        // Without a good page count the walk would end here and look complete. 0 is good: an empty board says so.
        const pageCount = json.data.publicJobs.pageInfo?.pageCount;
        if (!Number.isInteger(pageCount) || pageCount < 0) {
          throw new Error(`join: publicJobs response has no valid pageInfo.pageCount (got ${JSON.stringify(pageCount)})`);
        }
        if (items.length > 0 && pageCount < page) {
          throw new Error(`join: publicJobs page ${page} has ${items.length} jobs but pageInfo.pageCount is ${pageCount}`);
        }
        allItems.push(...items);
        reportedPageCount = pageCount;
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 1 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  join: ${entry.name} truncated at page ${page} (${allItems.length} jobs): ${err.message}`);
        failed = true;
        break;
      }
    }
    const fetchedPages = page - 1;
    const truncated = fetchedPages === maxPages && reportedPageCount > maxPages && ctxCap === Infinity;
    if (truncated) {
      console.error(`⚠️  join: ${entry.name} truncated at max_pages=${maxPages} of ${reportedPageCount} reported pages — raise max_pages on this entry for more`);
    }

    // The address uses `id`, which stays. The one the site links to (`<number>-<title>`) changes when a job is published
    // again, and join.com sends ours on to it. `createdAt` is the very first day, so a role open for a year reads as a year
    // old. `language` is an ISO 639-1 code.
    const jobs = allItems
      .filter(j => Number.isInteger(j?.id) && typeof j.title === 'string' && j.title.trim())
      .map(j => {
        const postedAt = toEpochMs(j.createdAt);
        const description = htmlToText(j.descriptionHtml);
        const language = typeof j.language?.iso6391 === 'string' ? j.language.iso6391.trim() : '';
        const listingIdentity = joinListingIdentity(slug, j.id);
        return {
          title: j.title.trim(),
          url: `https://join.com/companies/${slug}/${j.id}`,
          company: entry.name,
          ...(listingIdentity ? { listingIdentity } : {}),
          location: formatLocation(j),
          ...(postedAt ? { postedAt } : {}),
          ...(description ? { description } : {}),
          ...(language ? { language } : {}),
        };
      });
    if (truncated || failed) {
      /** @type {any} */ (jobs).joinTruncated = true;
      markTruncated(jobs, failed ? 'fetch-error' : 'page-cap', { fetched: jobs.length });
    }
    return jobs;
  },
};
