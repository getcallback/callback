// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Oracle Recruiting Cloud (Fusion Candidate Experience), the careers site of many large employers. No sign-in.
//
// Hosts: <tenant>.fa.oraclecloud.com, <tenant>.fa.<region>.oraclecloud.com, <tenant>.fa.ocs.oraclecloud.com, and the
// same on the numbered oraclecloud<NN>.com that newer tenants get. An employer that shows it only on a domain of its own
// (Dell: enterpriseplatform.dell.com) names that one host in `oracle_host:`.
//
// Board: https://<host>/hcmUI/CandidateExperience/<lang>/sites/<siteNumber>/jobs   (CX_1 when nothing is named)
// API:   GET https://<host>/hcmRestApi/resources/latest/recruitingCEJobRequisitions
//   ?onlyData=true
//   &expand=requisitionList.workLocation,requisitionList.secondaryLocations   without it the list comes back empty
//   &finder=findReqs;siteNumber=<site>,facetsList=...,limit=<n>,sortBy=POSTING_DATES_DESC,offset=<n>
//   &limit=<n>&offset=<n>   in both places, because some tenants read only one
//   Some tenants need locationId=<number> too.
//   Answer: items[0].requisitionList[] and items[0].TotalJobsCount. A job has Id, Title, PostedDate, PrimaryLocation,
//   WorkplaceTypeCode, ShortDescriptionStr, sometimes ExternalURL, workLocation[] (the parts of the first place) and
//   secondaryLocations[] ({ Name, CountryCode, … } for each other place).
//
// Known limit: some tenants answer 403 to the addresses of data centres. The same request works from a home.

import { decodeEntities } from './_html-entities.mjs';
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';
import { isWorkModelOnly } from './greenhouse.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

// oraclecloud.com and oraclecloud1.com to oraclecloud99.com, and no more: an open end would let any domain in.
const ORACLE_HOST_RE = /^[a-z0-9-]+\.fa\.(?:[a-z0-9-]+\.)?(?:ocs\.)?oraclecloud(?:[1-9][0-9]?)?\.com$/i;

const PAGE_SIZE = 200;
const MAX_PAGES = 25; // about 5,000 jobs, for a tenant that reports no total
// The most an entry can ask for: about 20,000 jobs. JPMorgan Chase alone has more than 7,000.
export const HARD_MAX_PAGES = 100;
const RETRY_POLICY = { retries: 3 };
const INTER_PAGE_DELAY_MS = 250;

// %3B is an encoded ';'.
const FACETS_LIST = 'LOCATIONS%3BWORK_LOCATIONS%3BWORKPLACE_TYPES%3BTITLES%3BCATEGORIES%3BORGANIZATIONS%3BPOSTING_DATES%3BFLEX_FIELDS';

// A bare hostname, as in eightfold.mjs.
const BRANDED_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The entry's own host (`oracle_host`), lowercased, or null. Only this exact name is trusted, never a pattern.
 *
 * @param {any} entry
 * @returns {string|null}
 */
function brandedOracleHost(entry) {
  const raw = entry?.oracle_host;
  if (typeof raw !== 'string') return null;
  const host = raw.trim().toLowerCase();
  return host.length <= 253 && BRANDED_HOST_RE.test(host) ? host : null;
}

/** @param {string} hostname @param {string|null} branded */
function isTrustedOracleHost(hostname, branded) {
  return ORACLE_HOST_RE.test(hostname) || (branded !== null && hostname.toLowerCase() === branded);
}

const assertOracleUrl = (/** @type {string} */ url, /** @type {string | null} */ branded) => assertTrustedUrl(url, 'oraclecloud', (host) => isTrustedOracleHost(host, branded), "*.fa[.<region>][.ocs].oraclecloud[1-99].com or the entry's oracle_host");

/**
 * `api` wins over `careers_url`, so a branded careers page can stay next to the real host and site.
 *
 * @param {import('./_types.js').PortalEntry & {siteNumber?:string, locationId?:string|number}} entry
 * @returns {{host:string, lang:string, siteNumber:string, locationId:(string|null)}|null}
 */
export function resolveSite(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const branded = brandedOracleHost(entry);
  for (const raw of [entry.api, entry.careers_url]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try {
      parsed = new URL(raw.trim());
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.username || parsed.password || parsed.port) continue;
    if (!isTrustedOracleHost(parsed.hostname, branded)) continue;

    const segs = parsed.pathname.split('/').filter(Boolean);
    // /hcmUI/CandidateExperience/<lang>/sites/<siteNumber>/...
    const ceIdx = segs.findIndex((s) => s === 'CandidateExperience');
    const lang = ceIdx !== -1 && segs[ceIdx + 1] ? segs[ceIdx + 1] : 'en';
    const sitesIdx = segs.indexOf('sites');
    const siteFromUrl = sitesIdx !== -1 && segs[sitesIdx + 1] ? segs[sitesIdx + 1] : null;

    const cleanFinderVal = (v) => (typeof v === 'string' && v.trim() && !/[,;?#\s]/.test(v.trim()) ? v.trim() : null);
    const overrideSite = cleanFinderVal(entry.siteNumber);
    const siteNumber = overrideSite || siteFromUrl || 'CX_1';
    const rawLocId = entry.locationId != null ? String(entry.locationId).trim() : '';
    const locationId = rawLocId && !/[,;?#\s]/.test(rawLocId) ? rawLocId : null;

    return { host: parsed.hostname.toLowerCase(), lang, siteNumber, locationId };
  }
  return null;
}

/**
 * @param {{host:string, siteNumber:string, locationId?:(string|null)}} site
 * @param {number} offset
 * @param {number} limit
 */
function buildApiUrl(site, offset = 0, limit = PAGE_SIZE) {
  // A ';' after findReqs, then commas between the pairs. A comma after findReqs is a 400.
  const finderParams = [
    `siteNumber=${site.siteNumber}`,
    `facetsList=${FACETS_LIST}`,
    `limit=${limit}`,
    'sortBy=POSTING_DATES_DESC',
    `offset=${offset}`,
  ];
  if (site.locationId) finderParams.push(`locationId=${site.locationId}`);
  const finder = `findReqs;${finderParams.join(',')}`;
  const expand = 'requisitionList.workLocation,requisitionList.secondaryLocations';
  return `https://${site.host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions`
    + `?onlyData=true`
    + `&expand=${encodeURIComponent(expand)}`
    + `&finder=${finder}`
    + `&limit=${limit}&offset=${offset}`;
}

/**
 * @param {{host:string, lang:string, siteNumber:string}} site
 * @param {string} id
 */
export function buildJobUrl(site, id) {
  const seg = safeEncodeURIComponent(id);
  if (seg === null) return '';
  return `https://${site.host}/hcmUI/CandidateExperience/${site.lang}/sites/${site.siteNumber}/job/${seg}`;
}

/**
 * Every place once, in the API's order, without a word about working from home.
 * @param {any} req
 * @returns {string[]}
 */
function resolvePlaces(req) {
  let primary = typeof req.PrimaryLocation === 'string' ? req.PrimaryLocation.trim() : '';
  if (!primary && Array.isArray(req.workLocation) && req.workLocation.length) {
    const wl = req.workLocation[0] || {};
    primary = [wl.TownOrCity, wl.Region, wl.Country]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .filter(Boolean)
      .join(', ');
  }
  const places = primary ? [primary] : [];
  for (const loc of Array.isArray(req.secondaryLocations) ? req.secondaryLocations : []) {
    const name = typeof loc?.Name === 'string' ? loc.Name.trim() : '';
    if (name && !places.includes(name)) places.push(name);
  }
  return places;
}

/**
 * @param {any} req
 * @param {string[]} places - from resolvePlaces(req)
 */
function assembleLocation(req, places) {
  const wt = req.WorkplaceTypeCode;
  const remoteHint = wt === 'ORA_REMOTE' ? 'Remote' : wt === 'ORA_HYBRID' ? 'Hybrid' : '';
  return [...places, remoteHint].filter(Boolean).join(' · ');
}

/**
 * @param {any} json
 * @param {{host:string, lang:string, siteNumber:string}} site
 * @param {string} companyName
 * @returns {Array<{title:string, url:string, company:string, location:string, locations?:string[], description?:string, postedAt?:number}>}
 */
export function parseOracleResponse(json, site, companyName) {
  const item = Array.isArray(json?.items) ? json.items[0] : null;
  const list = item && Array.isArray(item.requisitionList) ? item.requisitionList : null;
  if (!list) return [];
  const out = [];
  for (const req of list) {
    if (!req || typeof req !== 'object') continue;
    const rawId = req.Id != null && String(req.Id).trim()
      ? String(req.Id).trim()
      : (req.RequisitionNumber != null && String(req.RequisitionNumber).trim() ? String(req.RequisitionNumber).trim() : '');
    let externalUrl = '';
    if (typeof req.ExternalURL === 'string' && req.ExternalURL.trim()) {
      try {
        const parsedExt = new URL(req.ExternalURL.trim());
        if (parsedExt.protocol === 'https:' && !parsedExt.username && !parsedExt.password && !parsedExt.port) {
          externalUrl = parsedExt.href;
        }
      } catch {
        // the job's page on the board is used below
      }
    }
    const url = externalUrl || (rawId ? buildJobUrl(site, rawId) : '');
    if (!url) continue; // the address tells jobs apart
    const places = resolvePlaces(req);
    // `locations` holds places only: "Remote" stays in the text of `location`.
    const locations = places.filter((p) => !isWorkModelOnly(p));
    const job = {
      title: typeof req.Title === 'string' ? req.Title : '',
      url,
      company: companyName,
      location: assembleLocation(req, places),
      ...(locations.length > 0 ? { locations } : {}),
    };
    if (typeof req.ShortDescriptionStr === 'string' && req.ShortDescriptionStr.trim()) {
      job.description = decodeEntities(req.ShortDescriptionStr);
    }
    const postedAt = toEpochMs(req.PostedDate);
    if (postedAt !== undefined) job.postedAt = postedAt;
    out.push(job);
  }
  return out;
}

/** @type {Provider} */
export default {
  id: 'oraclecloud',

  detect(entry) {
    try {
      const site = resolveSite(entry);
      return site ? { url: buildApiUrl(site, 0, PAGE_SIZE) } : null;
    } catch {
      return null;
    }
  },

  async fetch(entry, ctx) {
    const site = resolveSite(entry);
    if (!site) throw new Error(`oraclecloud: cannot derive API URL for ${entry?.name}`);

    let entryMaxPages = maxPagesOf(entry, MAX_PAGES, HARD_MAX_PAGES);
    // Without max_pages on the entry the limit rises to the total the tenant reports. MAX_PAGES holds only when there is no
    // total, because then nothing else ends the walk.
    const autoRaise = !(Number.isInteger(entry?.max_pages) && entry.max_pages > 0);
    // A probe asks for one page (ctx.maxPages), and stopping there is not a cut.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    let maxPages = Math.min(entryMaxPages, ctxCap);

    const all = [];
    let total = null;
    let capped = true; // false once the board itself ends the walk
    for (let page = 0; page < maxPages; page++) {
      const offset = page * PAGE_SIZE;
      const apiUrl = buildApiUrl(site, offset, PAGE_SIZE);
      assertOracleUrl(apiUrl, brandedOracleHost(entry));
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);

      let json;
      try {
        json = await fetchJsonWithRetry(ctx, apiUrl, {
          redirect: 'error',
          headers: { Accept: 'application/json' },
        }, RETRY_POLICY);
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 0 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  oraclecloud: ${entry.name} truncated at page ${page + 1} (${all.length} jobs): ${err.message}`);
        markTruncated(all, 'fetch-error', { fetched: all.length, ...(total === null ? {} : { total }) });
        return all;
      }

      const parsed = parseOracleResponse(json, site, entry?.name);
      all.push(...parsed);

      const item = Array.isArray(json?.items) ? json.items[0] : null;
      if (total === null && item && Number.isFinite(item.TotalJobsCount) && item.TotalJobsCount >= 0) {
        total = item.TotalJobsCount;
        if (autoRaise) {
          entryMaxPages = Math.max(entryMaxPages, Math.min(Math.ceil(total / PAGE_SIZE), HARD_MAX_PAGES));
          maxPages = Math.min(entryMaxPages, ctxCap);
        }
      }
      const listLen = item && Array.isArray(item.requisitionList) ? item.requisitionList.length : 0;

      // `hasMore` is no help: some tenants say false on every page. A short page is not the end either, because rows are
      // filtered out on the server (200, 199, 54 for a total of 454). It ends the walk only when there is no total.
      if (listLen === 0) { capped = false; break; }
      if (total !== null) {
        if (offset + PAGE_SIZE >= total) { capped = false; break; }
      } else if (listLen < PAGE_SIZE) { capped = false; break; }
    }

    // A short board that says nothing reads as a complete one.
    if (capped && entryMaxPages < ctxCap) {
      const counts = total === null ? `${all.length} jobs fetched, total unknown` : `${all.length} of ${total} jobs`;
      const advice = maxPages < HARD_MAX_PAGES
        ? `raise max_pages on this entry for more (up to ${HARD_MAX_PAGES})`
        : `max_pages is already at the ${HARD_MAX_PAGES}-page ceiling`;
      console.error(`⚠️  oraclecloud: ${entry.name} truncated at max_pages=${maxPages} (${counts}) — ${advice}`);
      // workday.mjs and eightfold.mjs set the same kind of mark.
      /** @type {any} */ (all).oraclecloudTruncated = true;
      // Read by engine/lib/board-truncation.mjs.
      /** @type {any} */ (all).truncated = { reason: 'page-cap', fetched: all.length, ...(total === null ? {} : { total }) };
    }
    return all;
  },
};
