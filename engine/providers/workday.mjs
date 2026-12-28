// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Workday: the public CXS jobs endpoint, read page by page with POST.
// careers_url `https://<tenant>.<instance>.myworkdayjobs.com[/<locale>]/<site>`
//   -> `https://<tenant>.<instance>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs`
// The age of a posting is only a label ("Posted 5 Days Ago"), and "Posted 30+ Days Ago" gives no date.

import { createKeyedLimiter, fetchJsonWithRetry, sleep, providerInfo } from './_http.mjs';
import { isCloudflareChallenge, isRefusal } from '../lib/refusal.mjs';
import { markKeywordScope, markTruncated } from '../lib/board-truncation.mjs';
import { currentAbortSignal } from './_connection-scope.mjs';
import { maxPagesOf } from './_config-utils.mjs';

// Why one read of a query ended. COMPLETE also covers a stop at the offset ceiling, which `clamped` tells apart.
const STOP_REASON = {
  COMPLETE: 'complete',
  EARLY_STOP: 'early-stop',
  FETCH_ERROR: 'fetch-error',
  CAP: 'cap',
};

// jobs.workdayTruncated: why a board was read only in part. TRANSIENT is a failed request, and a later run can do better.
// STRUCTURAL is a fixed limit, which every run reaches again.
const WORKDAY_TRUNCATED_REASON = {
  TRANSIENT: 'transient',
  STRUCTURAL: 'structural',
};

const PAGE_SIZE = 20;

// A limit on pages whatever `total` says, so that a broken API cannot make the reader go on for ever.
// `max_pages` on the portal entry overrides it for a larger board.
const DEFAULT_MAX_PAGES = 100;
// The limit for `max_pages` too. 30,000 postings are more than the largest boards known have.
const MAX_PAGES_CAP = 1500;

// For a 5xx or a broken connection. A 4xx or a timeout is not tried again (isRetryableError in _http.mjs).
const RETRY_POLICY = { retries: 3 };

function envLimit(name, fallback) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// For the whole process, because several boards are read at once and some of them can be of one tenant.
// All tenants sit behind the same edge, so there is a limit for all of Workday too.
const WORKDAY_TENANT_CONCURRENCY = envLimit('CALLBACK_WORKDAY_TENANT_CONCURRENCY', 1);
const WORKDAY_CONCURRENCY = envLimit('CALLBACK_WORKDAY_CONCURRENCY', 4);
const workdayLimiter = createKeyedLimiter({ perKey: WORKDAY_TENANT_CONCURRENCY, total: WORKDAY_CONCURRENCY });

/** The host of a CXS URL: the key for the limit on requests at once. */
export function workdayTenantKey(url) {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return String(url);
  }
}

/** The key a refusal is kept under: the host, and the tenant too on myworkdaysite.com, where one host serves several. */
export function workdayRefusalKey(url) {
  const host = workdayTenantKey(url);
  if (!host.endsWith('.myworkdaysite.com')) return host;
  try {
    const m = /\/wday\/cxs\/([^/]+)\//.exec(new URL(url).pathname);
    return m ? `${host}/${m[1].toLowerCase()}` : host;
  } catch {
    return host;
  }
}

// Tenants that answered 429 or a bot check. They get no more requests in this run.
const refusedTenants = new Set();

/** Only for the tests. */
export function resetWorkdayRefusals() {
  refusedTenants.clear();
}

const refused = (url) => refusedTenants.has(workdayRefusalKey(url));

function noteRefused(url, err) {
  refusedTenants.add(workdayRefusalKey(url));
  console.error(`⚠️  workday: ${workdayTenantKey(url)} answered ${err.message}, so it is not asked again this run`);
}

function wdFetchJson(ctx, url, opts, policy = RETRY_POLICY) {
  return workdayLimiter.run(workdayTenantKey(url), async () => {
    if (refused(url)) {
      throw Object.assign(new Error('workday turned software away earlier in this run'), { status: 429, attempts: 0 });
    }
    try {
      return await fetchJsonWithRetry(ctx, url, opts, policy);
    } catch (err) {
      if (err?.status === 429 || isCloudflareChallenge(err)) noteRefused(url, err);
      throw err;
    }
  });
}

// The pause between two requests to one tenant, so that a large board is not asked for page after page at once.
const INTER_PAGE_DELAY_MS = 150;

// On some tenants the backend stops paging here: `total` says exactly 2000, and offset 2000 brings the postings of offset 0 again.
// A higher max_pages then only buys duplicates. The facet split below is the way around it.
const WORKDAY_OFFSET_CEILING = 2000;

// How often a slice may be split again. A tenant that reports a clamp at every level would go on until it has no facets left.
const MAX_SPLIT_DEPTH = 2;

// Slices for one tenant, so that a facet with hundreds of values does not become an endless crawl.
const MAX_SPLIT_SLICES = 100;

// Pages for one tenant, as a multiple of max_pages. The slices overlap, so the size of the board is no limit.
const SPLIT_PAGE_BUDGET_FACTOR = 5;

// The time for one tenant. After it the board returns what it has, and is marked structural when the list of postings is not complete.
// A minute less than COMPANY_TIMEOUT_MS in scan-ats-full.mjs, which aborts the board and loses all that was read.
export const WORKDAY_SOFT_BUDGET_MS = envLimit('CALLBACK_WORKDAY_SOFT_BUDGET_MS', 240_000);

// A facet that covers less than this share of what the facets of a board usually cover does not partition it. Workday lists only
// a few dozen values, so a facet with one value for each requisition would bring one posting a slice and miss the rest.
const MIN_SPLIT_FACET_COVERAGE = 0.5;

// Without a search text the newest postings come first, so a page whose oldest date is well before sinceMs ends the read.
// On some tenants neighbours are out of order by a day. The margin is twice that.
const EARLY_STOP_MARGIN_MS = 2 * 86_400_000;

// A gone board and a live one can answer with the same 422, so the status alone proves nothing.
// The careers page of a gone board leads to this address.
const WORKDAY_MAINTENANCE_MARKER = 'community.workday.com/maintenance-page';

/** Only for a 422 on the first page. On true the caller throws a 404, the status that dead-boards.mjs takes for a gone board. */
async function confirmDeadViaCareersPage(ep, ctx) {
  try {
    const body = await ctx.fetchText(ep.jobBase, {
      redirect: 'manual',
    });
    // Gone boards mostly send the marker with an error status, which ends in the catch. This is for one that sends a 200.
    return typeof body === 'string' && body.includes(WORKDAY_MAINTENANCE_MARKER);
  } catch (err) {
    return typeof err.body === 'string' && err.body.includes(WORKDAY_MAINTENANCE_MARKER);
  }
}

// The facet split. The counts in a facet are not clamped, so they show that a query is clamped, and one query for each value of a
// facet makes slices below the ceiling. One value can hold most of a board and stay clamped, so the split only adds to the plain
// crawl, and a board it could not finish keeps the workdayTruncated mark.

/**
 * The sum of the counts of a facet, or null when no value has one.
 * Never add the values nested in a value: a posting in several places counts in each of them, so the sum would be twice the board,
 * and every healthy board would look clamped.
 */
function facetCoverage(facet) {
  const values = Array.isArray(facet?.values) ? facet.values : [];
  let sum = 0;
  let counted = 0;
  for (const v of values) {
    if (!Number.isInteger(v?.count) || v.count < 0) continue;
    sum += v.count;
    counted++;
  }
  return counted > 0 ? sum : null;
}

/** The median of the facet coverages above zero, or null when there is none. */
function medianFacetCoverage(facets, skip = new Set()) {
  const coverages = [];
  for (const facet of Array.isArray(facets) ? facets : []) {
    if (skip.has(facet?.facetParameter)) continue;
    const coverage = facetCoverage(facet);
    if (coverage !== null && coverage > 0) coverages.push(coverage);
  }
  if (coverages.length === 0) return null;
  coverages.sort((a, b) => a - b);
  const mid = Math.floor(coverages.length / 2);
  return coverages.length % 2 ? coverages[mid] : (coverages[mid - 1] + coverages[mid]) / 2;
}

/**
 * Whether the counts of some facet add up to `total` within 1%. Then `total` is honest, even when another facet adds up to much
 * more because it counts a posting several times (once for each skill).
 */
export function facetAccountsForTotal(total, facets, { exclude = [] } = {}) {
  if (typeof total !== 'number' || total <= 0) return false;
  const skip = new Set(exclude);
  // At the ceiling no match is proof: a facet that some postings have no value for can add up to 2,000 on a larger board.
  if (total >= WORKDAY_OFFSET_CEILING) return false;
  const tolerance = Math.max(1, Math.round(total * 0.01));
  for (const facet of Array.isArray(facets) ? facets : []) {
    if (skip.has(facet?.facetParameter)) continue;
    const coverage = facetCoverage(facet);
    if (coverage !== null && Math.abs(coverage - total) <= tolerance) return true;
  }
  return false;
}

/**
 * The size of the board by its facets, or null without counts. A posting without a value is missing in the counts of that facet,
 * so the largest sum is the nearest. Well above the `total` of the answer, it means that `total` is clamped.
 */
export function trueTotalFromFacets(facets, { exclude = [] } = {}) {
  const skip = new Set(exclude);
  let best = null;
  for (const facet of Array.isArray(facets) ? facets : []) {
    // Workday counts the values of a facet as if that facet were not applied. The counts of an applied one describe the board
    // without it, and a complete slice would look clamped.
    if (skip.has(facet?.facetParameter)) continue;
    const coverage = facetCoverage(facet);
    if (coverage === null) continue;
    if (best === null || coverage > best) best = coverage;
  }
  return best;
}

function normalizedHintValues(values) {
  return (Array.isArray(values) ? values : [])
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim().toLowerCase());
}

function facetLooksLikeLocation(facet) {
  const identity = `${facet?.facetParameter || ''} ${facet?.descriptor || ''}`.toLowerCase();
  return /location|country|region|state|province|city|remote|geography|geo/.test(identity);
}

function locationValueScore(value, hints) {
  const text = String(value?.descriptor || '').trim().toLowerCase();
  if (!text) return -1;
  const alwaysAllow = normalizedHintValues(hints?.always_allow);
  const allow = normalizedHintValues([...(hints?.allow || []), ...(hints?.positive || [])]);
  const block = normalizedHintValues([...(hints?.block || []), ...(hints?.block_hard || [])]);
  if (block.some((term) => text.includes(term)) && !alwaysAllow.some((term) => text.includes(term))) return -1;
  if (alwaysAllow.some((term) => text.includes(term))) return 3;
  if (allow.some((term) => text.includes(term))) return 2;
  return 0;
}

/**
 * The facet to split a clamped board on, or null. It is the one whose largest slice is smallest, because that slice can be clamped
 * again. It needs two values with an id: one value is the same board once more, and the headers of groups have no id.
 * Values that match `locationHints` go first, and there a single match is enough.
 * `exclude` holds the facets applied further up. Without it a slice would be split on the same facet again and again.
 */
export function chooseSplitFacet(facets, { exclude = [], locationHints } = {}) {
  const skip = new Set(exclude);
  const candidates = [];
  let best = null;
  const median = medianFacetCoverage(facets, skip);
  for (const facet of Array.isArray(facets) ? facets : []) {
    const facetParameter = facet?.facetParameter;
    if (typeof facetParameter !== 'string' || !facetParameter || skip.has(facetParameter)) continue;
    const values = (Array.isArray(facet.values) ? facet.values : []).filter(
      (v) => typeof v?.id === 'string' && v.id && Number.isInteger(v?.count) && v.count >= 0,
    );
    if (values.length < 2) continue;
    candidates.push({ facet, values });
    // Only this choice needs a real partition, the one by location below does not. The ceiling limits the median, because a facet
    // that counts a posting several times would raise it above a facet that does partition the board.
    const coverage = values.reduce((sum, v) => sum + v.count, 0);
    if (median !== null && coverage < Math.min(median, WORKDAY_OFFSET_CEILING) * MIN_SPLIT_FACET_COVERAGE) continue;
    const largest = Math.max(...values.map((v) => v.count));
    // More values leave less to split again.
    if (best === null || largest < best.largest || (largest === best.largest && values.length > best.values.length)) {
      best = { facetParameter, values, largest };
    }
  }

  if (locationHints && typeof locationHints === 'object') {
    const locationCandidates = candidates
      .filter(({ facet }) => facetLooksLikeLocation(facet))
      .map(({ facet, values }) => ({
        facetParameter: facet.facetParameter,
        values: values
          .map((value) => ({ value, score: locationValueScore(value, locationHints) }))
          .filter(({ score }) => score > 0)
          .sort((a, b) => b.score - a.score || b.value.count - a.value.count)
          .map(({ value }) => value),
      }))
      .filter(({ values }) => values.length > 0);
    if (locationCandidates.length > 0) {
      locationCandidates.sort((a, b) => b.values.length - a.values.length);
      // The other places are left out on purpose, so the split must not count their postings as missing.
      return { ...locationCandidates[0], locationScoped: true };
    }
  }

  return best ? { facetParameter: best.facetParameter, values: best.values } : null;
}

/**
 * Whether the oldest date on the page is well before the window. Postings without a date do not count: a page of only those never
 * ends the read, but one old date on a mixed page does, and later postings without a date are then never seen.
 */
export function pageIsPastWindow(pageJobs, sinceMs) {
  if (typeof sinceMs !== 'number') return false;
  const dated = pageJobs.map((j) => j.postedAt).filter((v) => typeof v === 'number');
  if (dated.length === 0) return false;
  return Math.min(...dated) < sinceMs - EARLY_STOP_MARGIN_MS;
}

/** Whether the days only go down, give or take the margin. */
function newestFirst(jobs) {
  let oldest = Infinity;
  for (const { postedAt } of jobs) {
    if (postedAt > oldest + EARLY_STOP_MARGIN_MS) return false;
    if (postedAt < oldest) oldest = postedAt;
  }
  return true;
}

/** The filter for the place with exactly this name. A filter can hold groups of filters. */
function placeFilter(facets, name) {
  for (const facet of facets) {
    if (!Array.isArray(facet?.values)) continue;
    const place = facetLooksLikeLocation(facet) && facet.values.find((value) => value?.id && String(value.descriptor).trim().toLowerCase() === name.toLowerCase());
    const found = place ? { [facet.facetParameter]: [place.id] } : placeFilter(facet.values, name);
    if (found) return found;
  }
  return null;
}

// A careers page: `https://{tenant}.{instance}.myworkdayjobs.com[/{locale}]/{site}`.
const CAREERS_RE = /^https:\/\/([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)/;
// The CXS endpoint itself: `https://{host}.{instance}.myworkdayjobs.com/wday/cxs/{tenant}/{site}[/jobs|/job/...]`.
// Tried before CAREERS_RE, which matches it too and would take `wday` for the site.
const CXS_RE = /^https:\/\/([\w-]+)\.(wd[\w-]*)\.myworkdayjobs\.com\/wday\/cxs\/([\w-]+)\/([^/?#]+)(?:\/jobs)?(?:[/?#]|$)/;
// A myworkdaysite tenant, with the tenant in the path: `https://{instance}.myworkdaysite.com[/{xx-XX}]/recruiting/{tenant}/{site}`.
const SITE_RE = /^https:\/\/([\w-]+)\.myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([\w-]+)\/([^/?#]+)/;

// A hostname cannot hold an underscore, so Workday serves the tenant osv_chegg on osv-chegg.wd5... The CXS path wants the real id
// and answers 422 to the hyphen. No tenant id has a hyphen of its own.
export function cxsTenantFromHost(hostTenant) {
  return String(hostTenant).replace(/-/g, '_');
}

function makeEndpoint(origin, tenant, site, instance, cxsTenant = tenant) {
  return {
    // What the listingIdentity of a posting names as its board.
    boardSlug: `${tenant}/${instance}/${site}`,
    api: `${origin}/wday/cxs/${cxsTenant}/${site}/jobs`,
    // externalPath starts below the site. Without the site the URL is a 404.
    jobBase: `${origin}/${site}`,
    // With externalPath behind it: the detail document of a posting, the only place that names all of its locations.
    cxsBase: `${origin}/wday/cxs/${cxsTenant}/${site}`,
    origin,
  };
}

// On myworkdaysite the public page of a posting is below /recruiting/{tenant}/{site}. The CXS side is the same.
function makeSiteEndpoint(host, tenant, site, instance) {
  const origin = `https://${host}`;
  return {
    boardSlug: `${tenant}/${instance}/${site}`,
    api: `${origin}/wday/cxs/${tenant}/${site}/jobs`,
    jobBase: `${origin}/recruiting/${tenant}/${site}`,
    cxsBase: `${origin}/wday/cxs/${tenant}/${site}`,
    origin,
  };
}

function resolveEndpoint(entry) {
  // `api:` first, so that careers_url can stay the company's own page. An `api:` of another site does not hide a valid careers_url.
  for (const url of [entry.api, entry.careers_url]) {
    if (typeof url !== 'string' || !url) continue;
    const cxs = url.match(CXS_RE);
    if (cxs) {
      const [, host, instance, tenant, site] = cxs;
      return makeEndpoint(`https://${host}.${instance}.myworkdayjobs.com`, tenant, site, instance);
    }
    const siteMatch = url.match(SITE_RE);
    if (siteMatch) {
      const [, instance, tenant, siteName] = siteMatch;
      return makeSiteEndpoint(`${instance}.myworkdaysite.com`, tenant, siteName, instance);
    }
    const m = url.match(CAREERS_RE);
    if (!m) continue;
    const [, tenant, instance, site] = m;
    return makeEndpoint(`https://${tenant}.${instance}.myworkdayjobs.com`, tenant, site, instance, cxsTenantFromHost(tenant));
  }
  return null;
}

// externalPath is `/job/{Location}/{Title-slug}_{REQ}[-{n}]`. The id is all that follows the FIRST underscore of the last segment:
// a title slug has hyphens and never an underscore, while an id can have both ("JR_2024_00123", "R-2593225").
// Only that segment is read, because the place in the path could pass for an id.
const REQ_TOKEN_CHARS_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function reqTokenFromSegment(segment) {
  const underscoreIdx = segment.indexOf('_');
  if (underscoreIdx === -1) return '';
  return stripRepostSuffixKeepCase(segment.slice(underscoreIdx + 1));
}

// A requisition id always has a digit. Without this check `/job/Remote/Data_Scientist` gives the id "Scientist", and two unrelated
// postings that end in the same word become one.
const REQ_SHAPE_RE = /\d/;

/** @param {string} segment @returns {string} the validated token, or '' */
function validReqToken(segment) {
  const token = reqTokenFromSegment(segment);
  if (token.length < 3 || !REQ_TOKEN_CHARS_RE.test(token)) return '';
  return REQ_SHAPE_RE.test(token) ? token : '';
}

function reqTokenFromPath(externalPath) {
  if (typeof externalPath !== 'string') return undefined;
  return validReqToken(externalPath.split('/').filter(Boolean).pop() || '') || undefined;
}

// The id of a posting within its site, `<token>:<place>`, with the "-N" of the token kept and the place as the path writes it.
// One requisition in two places is two postings for a candidate. Without a place or a valid token there is no id.
export function workdayPostingId(externalPath) {
  if (typeof externalPath !== 'string') return undefined;
  const parts = externalPath.split('/').filter(Boolean);
  if (parts.length !== 3 || parts[0] !== 'job' || !parts[1]) return undefined;
  const segment = parts[2];
  const underscoreIdx = segment.indexOf('_');
  if (underscoreIdx === -1) return undefined;
  const token = segment.slice(underscoreIdx + 1);
  if (token.length < 3 || !REQ_TOKEN_CHARS_RE.test(token) || !REQ_SHAPE_RE.test(token)) return undefined;
  return `${token}:${parts[1]}`;
}

// Not from bulletFields: each tenant puts there what it likes (place, job family, number), so they identify nothing.
function reqFromWorkday(j) {
  return reqTokenFromPath(j.externalPath);
}

function parsePostedOn(label) {
  if (!label) return undefined;
  if (/posted\s+today/i.test(label)) return Date.now();
  if (/posted\s+yesterday/i.test(label)) return Date.now() - 86_400_000;
  const m = label.match(/posted\s+(\d+)(\+?)\s*day/i);
  if (!m || m[2] === '+') return undefined; // "30+ Days Ago" is no date
  return Date.now() - Number(m[1]) * 86_400_000;
}

// "Posted 30+ Days Ago" gives a lowest age. The filters drop a posting that is surely too old, and postedAt holds no made-up date.
function minAgeFromPostedOn(label) {
  const m = String(label || '').match(/posted\s+(\d+)\+\s*day/i);
  return m ? Number(m[1]) : undefined;
}

// Workday writes "<City> Area" for a posting in that town, so the suffix goes.
// A region keeps it: "San Francisco Bay Area", "Greater Boston Area".
const REGION_STEM_RE = /(?:^greater\b|\b(?:bay|metro|metropolitan|capital|tri\s?state|service)$)/i;
const AREA_SEPARATOR_RE = /[\s_-]/;

/**
 * A loop for the separators, because a regex that backtracks takes quadratic time on a long run of spaces.
 * @param {unknown} text
 * @returns {string} '' for anything but a string.
 */
export function stripAreaSuffix(text) {
  if (typeof text !== 'string') return '';
  const t = text.trim();
  if (t.length < 8 || t.slice(-4).toLowerCase() !== 'area') return text;
  let end = t.length - 4;
  while (end > 0 && AREA_SEPARATOR_RE.test(t[end - 1])) end--;
  const stem = t.slice(0, end).trim();
  if (end === t.length - 4 || stem.length < 3 || /[\r\n]/.test(stem)) return text;
  // "Greater_Boston_Area" is a region too.
  if (REGION_STEM_RE.test(stem.replace(/[_-]+/g, ' '))) return text;
  return stem;
}

// The place in the path, for the tenants that send no locationsText.
function locationFromPath(externalPath) {
  const m = String(externalPath || '').match(/\/job\/([^/]+)\//);
  if (!m) return '';
  let segment;
  try { segment = decodeURIComponent(m[1]); } catch { segment = m[1]; }
  return stripAreaSuffix(segment).replace(/[-_]/g, ' ');
}

/**
 * The requisition id in lower case, without the "-N" that Workday adds when a requisition is published again on another site.
 * scan.mjs reads the ids in tracker notes with the same rule, so that a note and a URL name the same requisition.
 *
 * "-N" is that suffix only when both hold:
 * - N has one or two digits, so "R-2593225" stays whole.
 * - What stands before it looks like an id: a digit, with at least two more at the end. So "R-25" stays whole.
 *
 * After a base with a hyphen ("REQ-271559-1") only 1 to 9 counts, so REQ-2026-01 to REQ-2026-12 of one tenant stay apart.
 * REQ-2026-1 to REQ-2026-9 cannot be told from reposts and fold into one.
 * The scan history is keyed with this: a rule that moves a key brings back postings the person has seen.
 *
 * @param {unknown} raw
 * @returns {string} '' when `raw` is empty.
 */
export function stripWorkdayRepostSuffix(raw) {
  const token = raw == null ? '' : String(raw).toLowerCase();
  return stripRepostSuffixKeepCase(token);
}

// The same rule with the case kept, for requisitionId.
function stripRepostSuffixKeepCase(token) {
  const m = token.match(/^(.*?)-(\d{1,2})$/);
  if (!m) return token;
  const base = m[1];
  // The i flags are for requisitionId, which keeps the case of the site.
  const isDisambiguator = base.includes('-')
    ? /^[a-z-]*\d[a-z0-9_-]*\d{2,}$/i.test(base) && /^[1-9]$/.test(m[2])
    : /^[a-z]*\d[a-z0-9_]*\d{2,}$/i.test(base);
  return isDisambiguator ? base : token;
}

/**
 * Whether the URL is a posting on Workday.
 *
 * @param {unknown} url
 * @returns {boolean|null} null when there is no URL to read, which proves nothing either way.
 */
export function isWorkdayJobUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return /\.myworkday(jobs|site)\.com$/.test(parsed.hostname.toLowerCase());
}

/**
 * One key for a requisition that a tenant shows on several sites (careers page, Indeed feed, Glassdoor feed), each with its own URL.
 * The host is part of it, because two tenants can use the same id.
 */
export function workdayDedupKey(job) {
  // On another site an underscore in the last segment means nothing.
  if (!isWorkdayJobUrl(job?.url)) return null;
  const parsed = new URL(job.url);
  const segments = parsed.pathname.split('/').filter(Boolean);
  const lastSegment = segments[segments.length - 1];
  if (!lastSegment) return null;
  // Without a valid token there is no key, and the URL decides.
  const reqId = validReqToken(lastSegment).toLowerCase();
  if (!reqId) return null;
  let scope = parsed.hostname.toLowerCase();
  // One myworkdaysite.com host serves many tenants, so the tenant in the path counts too, but not the site.
  // No colon in it: scan.mjs reads the id after the second one.
  if (scope.endsWith('.myworkdaysite.com')) {
    const tenant = parsed.pathname.match(/^\/recruiting\/([\w-]+)\//)?.[1];
    if (!tenant) return null;
    scope += `/recruiting/${tenant.toLowerCase()}`;
  }
  return `workday:${scope}:${reqId}`;
}

// For a posting in several places the list has a count ("53 Locations") and names none. The location filter matches words, so
// without the detail document it would only know the first place, from the URL.
// The whole text has to match: "100 Locations Plaza" is a place.
const MULTI_LOCATION_PLACEHOLDER_RE = /^\s*\d+\s+locations?\s*$/i;
// What withFullyRemote appends.
const REMOTE_SUFFIX_RE = /\s*·\s*remote\s*$/i;

/**
 * @param {unknown} location - `locationsText` from the list.
 * @returns {boolean}
 */
export function isMultiLocationPlaceholder(location) {
  if (typeof location !== 'string') return false;
  // "5 Locations · Remote" is still a count.
  const bare = location.replace(REMOTE_SUFFIX_RE, '');
  return MULTI_LOCATION_PLACEHOLDER_RE.test(bare);
}

/** Adds the "Fully Remote" of the list to the place. "Partially Remote" is hybrid and stays the city.
 *  @param {string} location
 *  @param {unknown} remoteType */
function withFullyRemote(location, remoteType) {
  const fully = typeof remoteType === 'string' && remoteType.trim().toLowerCase() === 'fully remote';
  if (!fully || /remote/i.test(location)) return location;
  return location ? `${location} · Remote` : 'Remote';
}

// Requests for detail documents in one board, retries included. Half of the postings of a board can need one, so without a limit
// a large board would cost a thousand more.
const MAX_DETAIL_REQUESTS = 200;

/**
 * All places of a posting from its detail document: `location` is the first, `additionalLocations` holds the rest.
 * normalizeLocationForDedup in scan.mjs splits at ' · ' and sorts, so their order does not matter.
 *
 * @param {unknown} detail
 * @returns {string} '' when the document has none.
 */
export function locationsFromDetail(detail) {
  const info = detail?.jobPostingInfo;
  if (!info || typeof info !== 'object') return '';
  const extra = Array.isArray(info.additionalLocations) ? info.additionalLocations : [];
  const places = [info.location, ...extra]
    .filter((p) => typeof p === 'string' && p.trim() !== '')
    .map((p) => stripAreaSuffix(p.trim()));
  // A tenant can repeat the first place in additionalLocations.
  return [...new Set(places)].join(' · ');
}

/**
 * The date of a posting from its detail document, exact where the list only has a label.
 * Only ISO 8601: what Date.parse makes of another format depends on the version of Node.
 *
 * @param {unknown} detail
 * @returns {number|undefined} Epoch ms, or undefined when there is no usable date.
 */
export function postedAtFromDetail(detail) {
  const raw = detail?.jobPostingInfo?.startDate;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  // A time needs its offset: Date.parse reads one without it in the time zone of this computer, and the day can move.
  const shape = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2}))?$/.exec(trimmed);
  if (!shape) return undefined;
  // Date.parse turns 2026-02-30 into March 2. The day is checked as it is written, because with an offset the UTC day can be the next.
  const [, y, m, d] = shape;
  const asUtc = new Date(0);
  // Not Date.UTC, which reads the years 0 to 99 as 19xx.
  asUtc.setUTCFullYear(Number(y), Number(m) - 1, Number(d));
  if (asUtc.getUTCFullYear() !== Number(y) || asUtc.getUTCMonth() !== Number(m) - 1 || asUtc.getUTCDate() !== Number(d)) {
    return undefined;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : undefined;
}

function listingIdentityOf(ep, externalPath) {
  const postingId = workdayPostingId(externalPath);
  if (!ep?.boardSlug || !postingId) return {};
  return { listingIdentity: { ats_provider: 'workday', board_slug: ep.boardSlug, posting_id: postingId } };
}

/** Whether the location is a count ("6 Locations") that names no place. */
export function isLocationCountPlaceholder(location) {
  return /^\s*\d+\s+locations?\s*$/i.test(String(location || ''));
}

// Whether no place is named, by a count or by "Multiple Locations". After the detail request it means not known, not a wrong place.
function isUnresolvedMultiLocation(location) {
  const bare = String(location || '').replace(REMOTE_SUFFIX_RE, '');
  return isLocationCountPlaceholder(bare) || /^\s*multiple\s+locations?\s*$/i.test(bare);
}

// The URL of a posting is jobBase + externalPath, and its detail document has the same path below the CXS base.
const WORKDAY_JOB_URL_RE = /^(https:\/\/([\w-]+)\.wd[\w-]*\.myworkdayjobs\.com)\/([^/]+)(\/job\/[^?#]*)/;
function workdayDetailUrlFromJobUrl(jobUrl) {
  const m = String(jobUrl || '').match(WORKDAY_JOB_URL_RE);
  if (!m) return null;
  const [, origin, tenant, site, path] = m;
  return `${origin}/wday/cxs/${cxsTenantFromHost(tenant)}/${site}${path}`;
}

export function parseWorkdayResponse(json, entry) {
  const ep = resolveEndpoint(entry);
  const jobBase = ep?.jobBase || '';
  const postings = Array.isArray(json?.jobPostings) ? json.jobPostings : [];
  const jobs = [];
  for (const j of postings) {
    if (j == null || typeof j !== 'object') continue;
    const title = typeof j.title === 'string' ? j.title.trim() : '';
    if (typeof j.externalPath !== 'string' || !j.externalPath || !title) continue;
    const minAgeDays = minAgeFromPostedOn(j.postedOn);
    jobs.push({
      title,
      url: jobBase + j.externalPath,
      company: entry.name,
      // Not the whole externalPath: it holds the title, so a changed title would change the id.
      requisitionId: reqFromWorkday(j),
      ...(listingIdentityOf(ep, j.externalPath)),
      location: withFullyRemote(stripAreaSuffix(j.locationsText) || locationFromPath(j.externalPath), j.remoteType),
      postedAt: parsePostedOn(j.postedOn),
      ...(minAgeDays !== undefined && { minAgeDays }),
    });
  }
  return jobs;
}

/**
 * The `keywords` of an entry as search terms: trimmed, each one once.
 *
 * @param {unknown} values
 * @returns {string[]}
 */
export function normalizeWorkdaySearchTerms(values) {
  if (!Array.isArray(values)) return [];
  const terms = [];
  const seen = new Set();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const term = value.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(term);
  }
  return terms;
}

/**
 * No terms mean a read of the whole board.
 *
 * @param {{ keywords?: unknown }} entry
 * @returns {string[]}
 */
export function resolveWorkdaySearchTerms(entry) {
  return normalizeWorkdaySearchTerms(entry?.keywords);
}

/** @type {Provider} */
export default {
  id: 'workday',

  detect(entry) {
    const ep = resolveEndpoint(entry);
    return ep ? { url: ep.api } : null;
  },

  /**
   * A tenant that turns software away is reported as refused. The request says who is asking and is not dressed up to get past that.
   *
   * @param {{ name?: string, api?: string, careers_url?: string, max_pages?: number, keywords?: string[] }} entry
   * @param {{ fetchJson: (url: string, opts?: object) => Promise<any>, sinceMs?: number, maxPages?: number }} ctx
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string, postedAt?: number}>>}
   */
  async fetch(entry, ctx) {
    const ep = resolveEndpoint(entry);
    if (!ep) throw new Error(`workday: cannot derive CXS endpoint for ${entry.name}`);

    const postOpts = {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
    };
    const makeBody = (offset, appliedFacets, searchText) => JSON.stringify({ limit: PAGE_SIZE, offset, searchText, appliedFacets });
    const sinceMs = typeof ctx?.sinceMs === 'number' ? ctx.sinceMs : null;
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);

    // A probe (verify-portals, discover-ats) sets `ctx.maxPages: 1`, because it only asks whether the board answers. verify-portals
    // throws on a second request, which would look like a broken connection and be tried again. Kept apart from `maxPages`, so that
    // the warning about the cap stays quiet.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;

    // A probe does not ask once for each keyword.
    const terms = ctxCap === Infinity ? resolveWorkdaySearchTerms(entry) : [];
    const searchText = terms.length === 1 ? terms[0] : '';
    const useSplitPath = terms.length <= 1;
    const queryLabel = terms.length === 1 ? `keyword "${terms[0]}" ` : '';

    // For the plain crawl and all slices together.
    const pageBudget = maxPages * SPLIT_PAGE_BUDGET_FACTOR;
    let pagesSpent = 0;
    let budgetExhausted = false;

    // A probe asks for one page and needs no time limit.
    const startedAt = Date.now();
    const deadlineAt = startedAt + WORKDAY_SOFT_BUDGET_MS;
    // Or the pauses of a late retry would run past the time of the board.
    const pagePolicy = ctxCap === Infinity ? { ...RETRY_POLICY, deadlineAt } : RETRY_POLICY;
    let timeBudgetHit = false;
    const overTimeBudget = () => {
      if (ctxCap !== Infinity) return false;
      if (!timeBudgetHit && Date.now() - startedAt >= WORKDAY_SOFT_BUDGET_MS) timeBudgetHit = true;
      return timeBudgetHit;
    };
    // When the time of a board is up, scan-ats-full.mjs aborts it (boardScope), and every later request fails at once.
    // The loops stop then, and the board says so once instead of once for each slice or posting.
    let abortLogged = false;
    const boardAborted = () => {
      if (currentAbortSignal()?.aborted !== true) return false;
      if (!abortLogged) {
        abortLogged = true;
        console.error(`⚠️  workday: ${entry.name} stopped: the scan cancelled this board (time limit or shutdown)`);
      }
      return true;
    };

    /** Whether paging cannot finish this query: `total` is not above the ceiling, but the facets, which are not clamped, are. */
    const isClamped = (total, facets, appliedFacets = {}) => {
      if (ctxCap !== Infinity) return false;
      if (total === null || total > WORKDAY_OFFSET_CEILING) return false;
      const exclude = Object.keys(appliedFacets || {});
      if (facetAccountsForTotal(total, facets, { exclude })) return false;
      const trueTotal = trueTotalFromFacets(facets, { exclude });
      return trueTotal !== null && trueTotal > WORKDAY_OFFSET_CEILING;
    };

    /** One read of one query, page by page. The facets come back too: they show whether it is clamped and what to split it on. */
    const runQuery = async (appliedFacets, searchText = '', label = '') => {
      pagesSpent++;
      const first = await wdFetchJson(ctx, ep.api, { ...postOpts, body: makeBody(0, appliedFacets, searchText) }, pagePolicy);
      const jobs = parseWorkdayResponse(first, entry);

      const total = typeof first?.total === 'number' ? first.total : null;
      const facets = Array.isArray(first?.facets) ? first.facets : [];
      const firstPostings = Array.isArray(first?.jobPostings) ? first.jobPostings : [];

      // Without a `total` only a full first page means that there can be more.
      let pagesToFetch = total !== null
        ? Math.min(Math.ceil(total / PAGE_SIZE), maxPages)
        : (firstPostings.length >= PAGE_SIZE ? maxPages : 1);
      pagesToFetch = Math.min(pagesToFetch, ctxCap);

      // FETCH_ERROR must not lead to the advice to raise max_pages, which does nothing for a tenant that failed.
      let stopReason = STOP_REASON.COMPLETE;
      // By its filter a country comes newest first, so an old page ends the read, and a read that breaks off has the new jobs.
      // By its name it comes in no order.
      const place = searchText && pagesToFetch > 1 ? placeFilter(facets, searchText) : null;
      if (place && !Object.keys(place).some((key) => appliedFacets[key])) {
        await sleep(INTER_PAGE_DELAY_MS, ctx);
        try {
          return await runQuery({ ...appliedFacets, ...place }, '', label);
        } catch (err) {
          if (isRefusal(err)) stopReason = STOP_REASON.FETCH_ERROR; // after any other failure the name still works
        }
      }
      // With a search text the order is not known, so an old page says nothing about the next one.
      const windowMs = searchText ? null : sinceMs;
      const isPast = (pageJobs) => pageIsPastWindow(pageJobs, windowMs) && newestFirst(jobs);
      if (isPast(jobs)) stopReason = STOP_REASON.EARLY_STOP;
      // A clamped query is still read up to the ceiling: those postings are real, and the split only adds to them.
      const clamped = stopReason === STOP_REASON.COMPLETE && isClamped(total, facets, appliedFacets);

      // One page after another: no burst for the tenant, and a failure keeps the pages before it.
      let page = 1;
      // Counted before parsing drops rows. A short page is the end of the board and never the cap.
      let lastRawCount = firstPostings.length;
      if (stopReason === STOP_REASON.COMPLETE) {
        for (; page < pagesToFetch; page++) {
          if (pagesSpent >= pageBudget || overTimeBudget()) { budgetExhausted = true; break; }
          if (boardAborted()) { stopReason = STOP_REASON.FETCH_ERROR; break; }
          await sleep(INTER_PAGE_DELAY_MS, ctx);
          pagesSpent++;
          let json;
          try {
            json = await wdFetchJson(ctx, ep.api, { ...postOpts, body: makeBody(page * PAGE_SIZE, appliedFacets, searchText) }, pagePolicy);
          } catch (err) {
            stopReason = STOP_REASON.FETCH_ERROR;
            if (boardAborted()) break;
            if (err?.deadlineExceeded) { timeBudgetHit = true; budgetExhausted = true; break; }
            const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
            // An error that is not tried again ends after one attempt.
            const attempts = err.attempts ?? RETRY_POLICY.retries + 1;
            console.error(`⚠️  workday: ${entry.name} ${label}truncated at ${page + 1} of ${pagesToFetch} pages after ${attempts} attempts (${jobsSummary}): ${err.message}`);
            stopReason = STOP_REASON.FETCH_ERROR;
            break;
          }
          const pageJobs = parseWorkdayResponse(json, entry);
          jobs.push(...pageJobs);
          lastRawCount = Array.isArray(json?.jobPostings) ? json.jobPostings.length : 0;
          if (total === null && lastRawCount < PAGE_SIZE) break;
          if (isPast(pageJobs)) { stopReason = STOP_REASON.EARLY_STOP; break; }
        }
        // The limit of a probe is no cap.
        if (stopReason === STOP_REASON.COMPLETE && page === pagesToFetch && pagesToFetch === maxPages
          && lastRawCount >= PAGE_SIZE && ctxCap === Infinity) {
          stopReason = STOP_REASON.CAP;
        }
      }

      // The newest come first, so a query that stopped early has every posting of the window. Slices would read the same ones again.
      return { jobs, total, facets, stopReason, clamped: clamped && stopReason !== STOP_REASON.EARLY_STOP };
    };

    let jobs = [];
    let total = null;
    let stopReason = STOP_REASON.COMPLETE;
    let rootClamped = false;
    let splitIncomplete = false;
    let splitStructural = false;
    let slicesSpent = 0;
    // The terms that were really asked. With several, each one is added when its query succeeds.
    let keywordScope = terms.length === 1 ? terms : [];
    let anyKeywordCap = false;
    let anyKeywordFetchError = false;

    if (terms.length > 1) {
      // The keywords share the page budget, so more of them do not mean more requests to the tenant.
      const seen = new Map();
      for (const term of terms) {
        if (budgetExhausted) break;
        if (pagesSpent >= pageBudget || overTimeBudget()) {
          budgetExhausted = true;
          break;
        }
        let result;
        try {
          result = await runQuery({}, term, `keyword "${term}" `);
        } catch (err) {
          if (keywordScope.length === 0 && err.status === 422
            && await confirmDeadViaCareersPage(ep, ctx)) {
            const notFound = new Error(`workday: ${entry.name} confirmed dead (maintenance page)`);
            notFound.status = 404;
            throw notFound;
          }
          if (keywordScope.length === 0) throw err;
          if (err?.deadlineExceeded) { timeBudgetHit = true; budgetExhausted = true; break; }
          anyKeywordFetchError = true;
          console.error(`⚠️  workday: ${entry.name} keyword "${term}" failed after ${keywordScope.length} successful keyword(s) — keeping the ${seen.size} jobs collected so far: ${err.message}`);
          break;
        }
        keywordScope.push(term);
        for (const job of result.jobs) {
          if (!seen.has(job.url)) seen.set(job.url, job);
        }
        if (result.stopReason === STOP_REASON.FETCH_ERROR) {
          anyKeywordFetchError = true;
          break;
        }
        if (result.clamped || result.stopReason === STOP_REASON.CAP) {
          anyKeywordCap = true;
          if (result.clamped) {
            console.error(`⚠️  workday: ${entry.name} keyword "${term}" offset-clamped at ${WORKDAY_OFFSET_CEILING} — keyword search returned ${result.jobs.length} jobs; narrow the keyword for full coverage`);
          } else {
            console.error(`⚠️  workday: ${entry.name} keyword "${term}" truncated at max_pages=${maxPages} (${result.jobs.length}${result.total !== null ? ` of ${result.total}` : ''} jobs) — raise max_pages on this entry or narrow the keyword`);
          }
        }
      }
      jobs = [...seen.values()];
      stopReason = anyKeywordFetchError
        ? STOP_REASON.FETCH_ERROR
        : anyKeywordCap
          ? STOP_REASON.CAP
          : STOP_REASON.COMPLETE;
    } else {
      // No keyword or one: the whole board, with the split.
      let root;
      try {
        root = await runQuery({}, searchText, queryLabel);
      } catch (err) {
        if (err.status === 422 && await confirmDeadViaCareersPage(ep, ctx)) {
          const notFound = new Error(`workday: ${entry.name} confirmed dead (maintenance page)`);
          notFound.status = 404;
          throw notFound;
        }
        throw err;
      }
      total = root.total;
      stopReason = root.stopReason;
      rootClamped = root.clamped;
      jobs = root.jobs;

      if (root.clamped) {
        // Slices overlap where a posting has several values of the facet, and they repeat postings of the plain crawl.
        const seen = new Set();
        const out = [];
        const absorb = (pageJobs) => {
          for (const job of pageJobs) {
            if (seen.has(job.url)) continue;
            seen.add(job.url);
            out.push(job);
          }
        };

        /** Takes the jobs of a query and splits it when it is clamped. `applied` has its filters, `excluded` the facets used so far. */
        const split = async (result, applied, depth, excluded) => {
          absorb(result.jobs);
          // A slice that stopped with pages unread is not `clamped`, so without this it would pass as finished. After an early stop it
          // is finished. A clamped query always ends at the cap, and the split brings what lies behind it, so there the cap says nothing.
          if (result.stopReason === STOP_REASON.FETCH_ERROR) {
            splitIncomplete = true; // a later run can do better
          } else if (result.stopReason === STOP_REASON.CAP && !result.clamped) {
            splitIncomplete = true;
            splitStructural = true;
          }
          if (!result.clamped) return;

          if (depth >= MAX_SPLIT_DEPTH) { splitIncomplete = true; splitStructural = true; return; }
          const facet = chooseSplitFacet(result.facets, {
            exclude: excluded,
            locationHints: ctx?.locationHints,
          });
          if (!facet) { splitIncomplete = true; splitStructural = true; return; }

          // The split can run on a facet that covers less than the largest one, and no slice asks for the postings outside it.
          // Facets always differ a little, because a posting can lack a value, so only a gap wider than the spread of the others counts.
          // The chosen facet is not in that spread, or one that covers too little would raise the bar to its own gap.
          const chosenCoverage = facet.values.reduce((sum, v) => sum + v.count, 0);
          const trueTotal = trueTotalFromFacets(result.facets, { exclude: Object.keys(applied) });
          if (trueTotal !== null && !facet.locationScoped) {
            const others = [];
            for (const f of Array.isArray(result.facets) ? result.facets : []) {
              if (f?.facetParameter === facet.facetParameter) continue;
              if (Object.prototype.hasOwnProperty.call(applied, f?.facetParameter)) continue; // see trueTotalFromFacets
              const coverage = facetCoverage(f);
              if (coverage !== null) others.push(coverage);
            }
            const spread = others.length > 0 ? Math.max(...others) - Math.min(...others) : 0;
            if (trueTotal - chosenCoverage > spread) { splitIncomplete = true; splitStructural = true; }
          }

          for (const value of facet.values) {
            if (boardAborted()) { splitIncomplete = true; break; }
            if (slicesSpent >= MAX_SPLIT_SLICES) { splitIncomplete = true; splitStructural = true; break; }
            if (pagesSpent >= pageBudget) { splitIncomplete = true; splitStructural = true; break; }
            if (overTimeBudget()) { splitIncomplete = true; splitStructural = true; break; }
            slicesSpent++;
            await sleep(INTER_PAGE_DELAY_MS, ctx);
            const nextApplied = { ...applied, [facet.facetParameter]: [value.id] };
            // A slice that fails on its first page must not throw away the whole board. The others are still tried, unless the
            // tenant refused.
            let sliceResult;
            try {
              sliceResult = await runQuery(nextApplied, searchText, queryLabel);
            } catch (err) {
              splitIncomplete = true;
              if (boardAborted() || refused(ep.api)) break;
              if (err?.deadlineExceeded) { timeBudgetHit = true; splitStructural = true; break; }
              const attempts = err.attempts ?? RETRY_POLICY.retries + 1;
              console.error(`⚠️  workday: ${entry.name} slice ${facet.facetParameter}=${value.id} failed on its first page after ${attempts} attempts: ${err.message}`);
              splitIncomplete = true;
              continue;
            }
            await split(
              sliceResult,
              nextApplied,
              depth + 1,
              [...excluded, facet.facetParameter],
            );
          }
        };

        await split(root, {}, 0, []);
        jobs = out;

        // No advice to raise max_pages here: no setting of the entry helps.
        const short = timeBudgetHit
          ? ` (still incomplete: stopped at the ${Math.round(WORKDAY_SOFT_BUDGET_MS / 1000)}s time budget)`
          : splitIncomplete || budgetExhausted ? ' (still incomplete)' : '';
        console.error(`⚠️  workday: ${entry.name} offset-clamped at ${WORKDAY_OFFSET_CEILING} — recovered ${jobs.length} jobs via ${slicesSpent} facet slices${short}`);
      }

    }

    // The real places behind "53 Locations". Only after the split has removed the duplicates, or a posting would cost one GET for
    // each slice. Not for a probe, which would cost more the larger the board is.
    if (ctxCap === Infinity) {
      const detailOpts = {
        redirect: 'error',
        headers: { accept: 'application/json' },
      };
      // No GET for a posting that the title filter of the caller will drop. On a large board that is most of them.
      const titleWanted = typeof ctx.titleWanted === 'function' ? ctx.titleWanted : null;
      const allPlaceholders = jobs.filter((j) => isMultiLocationPlaceholder(j.location));
      const placeholders = titleWanted ? allPlaceholders.filter((j) => titleWanted(j.title)) : allPlaceholders;
      const skippedByTitle = allPlaceholders.length - placeholders.length;
      // `job.url` is jobBase + externalPath. One that is not has no detail document, and it is left out here, not in the loop,
      // so that it is not counted as stopped by the cap.
      const placeholderPending = placeholders.filter((j) => j.url.startsWith(`${ep.jobBase}/`));
      const unaddressable = placeholders.length - placeholderPending.length;
      // The detail document also dates a "30+ Days Ago" posting with one place. That is worth a GET only when the window goes back
      // further than those days, because only then the date decides.
      const dateDecidesWindow = (j) => sinceMs !== null && sinceMs < Date.now() - j.minAgeDays * 86_400_000;
      const undatedPending = jobs.filter((j) =>
        j.postedAt === undefined && j.minAgeDays !== undefined && dateDecidesWindow(j)
        && !isMultiLocationPlaceholder(j.location)
        && j.url.startsWith(`${ep.jobBase}/`)
        && (!titleWanted || titleWanted(j.title)));
      const pending = [...placeholderPending, ...undatedPending];
      let resolved = 0;
      let redated = 0;
      let failed = 0;
      // A 404: the posting was taken down after the list was read. Counted and not logged.
      let gone = 0;
      let stoppedByTime = false;
      // `requests` is what the tenant sees, retries included, and what the cap limits.
      // `attempted` is how far the loop came in `pending`.
      let requests = 0;
      let attempted = 0;
      // Counted at the call, because a retry that succeeds is reported nowhere. Object.create keeps the getters and the methods of
      // the caller's ctx.
      const meteredCtx = Object.create(ctx);
      meteredCtx.fetchJson = (url, opts) => { requests++; return ctx.fetchJson(url, opts); };
      for (const job of pending) {
        if (requests >= MAX_DETAIL_REQUESTS) break;
        if (boardAborted()) break;
        if (overTimeBudget()) { stoppedByTime = true; break; }
        const externalPath = job.url.slice(ep.jobBase.length);
        const dateOnly = !isMultiLocationPlaceholder(job.location);
        attempted++;
        if (attempted > 1) await sleep(INTER_PAGE_DELAY_MS, ctx);
        // The last postings get fewer retries, so that the cap also holds on a tenant that fails.
        const remaining = MAX_DETAIL_REQUESTS - requests;
        const policy = { ...RETRY_POLICY, retries: Math.min(RETRY_POLICY.retries, remaining - 1), maxAttempts: remaining, deadlineAt };
        let detail;
        try {
          detail = await wdFetchJson(meteredCtx, `${ep.cxsBase}${externalPath}`, detailOpts, policy);
        } catch (err) {
          // A failure leaves the count as it is. An empty location would mean "not known", which passes the filters.
          // The summary is about places, so a GET only for a date is not in `failed` or `gone`.
          if (!dateOnly) failed++;
          if (boardAborted()) break;
          if (err?.deadlineExceeded) { stoppedByTime = true; break; }
          if (err?.status === 404) { if (!dateOnly) gone++; continue; }
          console.error(`⚠️  workday: ${entry.name} detail fetch failed for ${externalPath} (status ${err?.status ?? 'none'}): ${err?.message ?? err}`);
          if (isRefusal(err)) break;
          continue;
        }
        if (!isMultiLocationPlaceholder(job.location)) {
          // The place is known, only the date was missing.
          const started = postedAtFromDetail(detail);
          if (started !== undefined) {
            job.postedAt = started;
            redated++;
          }
          continue;
        }
        const places = locationsFromDetail(detail);
        if (places === '') {
          failed++;
          console.error(`⚠️  workday: ${entry.name} detail document for ${externalPath} carried no location`);
          continue;
        }
        // The places replace "5 Locations · Remote", and a filter for remote jobs needs its last word.
        const wasFullyRemote = typeof job.location === 'string' && REMOTE_SUFFIX_RE.test(job.location);
        job.location = places;
        if (wasFullyRemote && !/remote/i.test(places)) job.location = `${places} · Remote`;
        resolved++;
        // Without a date in the document the one from the list stays.
        const started = postedAtFromDetail(detail);
        if (started !== undefined) {
          job.postedAt = started;
          redated++;
        }
      }
      for (const job of jobs) {
        if (isUnresolvedMultiLocation(job.location)) job.locationUnresolved = true;
      }
      // Said also on a board where every place was known.
      const dateUnrequested = undatedPending.length - Math.max(0, attempted - placeholderPending.length);
      if (dateUnrequested > 0 && !abortLogged && (stoppedByTime || requests >= MAX_DETAIL_REQUESTS)) {
        const cause = stoppedByTime ? `${Math.round(WORKDAY_SOFT_BUDGET_MS / 1000)}s time budget` : `${MAX_DETAIL_REQUESTS}-request cap`;
        console.error(`⚠️  workday: ${entry.name} left ${dateUnrequested} single-location "30+ Days Ago" posting(s) undated by the ${cause}`);
      }
      if (allPlaceholders.length > 0) {
        const stopCause = stoppedByTime ? `${Math.round(WORKDAY_SOFT_BUDGET_MS / 1000)}s time budget` : `${MAX_DETAIL_REQUESTS}-request cap`;
        // The time can also end in the last request, and then no posting is left to count.
        const capped = placeholderPending.length > attempted
          ? `, ${placeholderPending.length - attempted} left unresolved by the ${stopCause}`
          : stoppedByTime ? `, stopped by the ${stopCause}` : '';
        const unreadable = failed - gone > 0 ? `, ${failed - gone} detail document(s) unreadable` : '';
        const removed = gone > 0 ? `, ${gone} posting(s) no longer listed (404)` : '';
        const unroutable = unaddressable > 0 ? `, ${unaddressable} with no site-relative path` : '';
        // Not the same number as `resolved`: a document can have places and no date.
        const dated = redated > 0 ? `, ${redated} dated exactly from the detail document` : '';
        const notWanted = skippedByTitle > 0 ? `, ${skippedByTitle} skipped by the title filter` : '';
        const summary = `workday: ${entry.name} resolved ${resolved} of ${placeholders.length} multi-location placeholder(s)${unreadable}${removed}${unroutable}${capped}${dated}${notWanted}`;
        // Places that were never looked up are a warning, also for a caller that hides ctx.info.
        if (!abortLogged) {
          if (capped) console.error(`⚠️  ${summary}`);
          else providerInfo(ctx, `ℹ️  ${summary}`);
        }
      }
    }

    if (stopReason === STOP_REASON.CAP && !rootClamped && useSplitPath) {
      const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
      console.error(`⚠️  workday: ${entry.name} ${queryLabel}truncated at max_pages=${maxPages} (${jobsSummary}) — raise max_pages on this entry for more`);
      // workdayTruncated has no value for a page cap. A `total` of exactly max_pages x PAGE_SIZE is marked too: it can be the clamp.
      if (ctxCap === Infinity) {
        /** @type {any} */ (jobs).truncated = { reason: 'page-cap', fetched: jobs.length, ...(total !== null ? { total } : {}) };
      }
    }
    // With several keywords. Those that the budget left out make the read partial too.
    if (!useSplitPath && ctxCap === Infinity) {
      if (anyKeywordFetchError) {
        markTruncated(jobs, 'fetch-error', { fetched: jobs.length });
      } else if (anyKeywordCap) {
        markTruncated(jobs, 'page-cap', { fetched: jobs.length });
      }
      if (budgetExhausted) {
        markTruncated(jobs, 'page-budget', { fetched: jobs.length });
      }
    }
    // Only a stop before the list was complete sets budgetExhausted. When only details are missing, every posting is there.
    if (useSplitPath && ctxCap === Infinity && budgetExhausted && !/** @type {any} */ (jobs).truncated) {
      markTruncated(jobs, timeBudgetHit ? 'time-budget' : 'page-budget', { fetched: jobs.length });
    }
    if (stopReason === STOP_REASON.FETCH_ERROR) jobs.workdayTruncated = WORKDAY_TRUNCATED_REASON.TRANSIENT;
    // A fixed limit wins over a slice that failed, because a later run meets it again.
    if (splitIncomplete || budgetExhausted) {
      jobs.workdayTruncated = (splitStructural || budgetExhausted)
        ? WORKDAY_TRUNCATED_REASON.STRUCTURAL
        : WORKDAY_TRUNCATED_REASON.TRANSIENT;
    }

    if (terms.length > 0 && keywordScope.length > 0) {
      markKeywordScope(jobs, 'keywords', keywordScope);
    }

    return jobs;
  },

  /** The real places for one job that only has a count ("6 Locations"). Any other job costs no request. A failure leaves the count. */
  async enrichLocation(job, ctx) {
    // A probe only asks whether the board answers.
    if (Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0) return;
    if (!isUnresolvedMultiLocation(job.location)) return;
    // fetch() has already tried this one.
    if (job.locationUnresolved) return;
    if (!isLocationCountPlaceholder(job.location)) { job.locationUnresolved = true; return; }
    const detailUrl = workdayDetailUrlFromJobUrl(job.url);
    if (!detailUrl) { job.locationUnresolved = true; return; }
    let json;
    try {
      json = await ctx.fetchJson(detailUrl, {
        redirect: 'error',
        headers: { accept: 'application/json' },
      });
    } catch (err) {
      job.locationUnresolved = true;
      // The posting was taken down after the list was read.
      if (err?.status === 404) return;
      console.error(`⚠️  workday: detail fetch failed for ${detailUrl} (status ${err?.status ?? 'none'}): ${err?.message ?? err}`);
      return;
    }
    const info = json?.jobPostingInfo;
    const locations = info
      ? [info.location, ...(Array.isArray(info.additionalLocations) ? info.additionalLocations : [])]
        .filter((v) => typeof v === 'string' && v.trim())
      : [];
    if (locations.length) job.location = locations.join(' · ');
    else job.locationUnresolved = true;
  },
};
