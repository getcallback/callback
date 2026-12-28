// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Cornerstone OnDemand (CSOD): career sites at https://{tenant}.csod.com/ux/ats/careersite/{siteId}/home?c={corpName}
// (OHB: career-ohb.csod.com/ux/ats/careersite/4/home?c=career-ohb). A company's own page goes in careers_url, this URL in `api:`.
//
// The search wants a token, which the home page gives to everyone as `"token":"eyJ…"`. Some companies (careers-kln) also
// want the cookies of that page back and answer 401 without them.
//
//   1. GET  {origin}/ux/ats/careersite/{siteId}/home?c={corpName}   → token and cookies
//   2. POST {origin}/services/x/career-site/v1/search
//      body: {careerSiteId, careerSitePageId, pageNumber (1-based), pageSize,
//             cultureId, cultureName, searchText:"", …empty facet arrays}
//      → {data: {totalCount, requisitions: [{requisitionId, displayJobTitle,
//                postingEffectiveDate: "M/D/YYYY", locations: [{city,state,country}]}]}}
//
// A job is at {origin}/ux/ats/careersite/{siteId}/home/requisition/{requisitionId}?c={corpName}.

// Titles arrive HTML-escaped, and "R&amp;D Engineer" would not match the title filter "r&d".
import { decodeEntities } from './_html-entities.mjs';
import { sleep } from './_http.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { parseShortDate } from './_dates.mjs';
import { maxPagesOf } from './_config-utils.mjs';

const PAGE_SIZE = 25; // the server's own page size
const MAX_PAGES = 40; // safety cap on request count (40*25 = 1000 postings)
const MAX_JOBS = 1000; // cap total postings pulled per site
const PAGE_DELAY_MS = 120; // polite pacing between search requests

/**
 * The site that a careersite URL names.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {{origin: string, siteId: number, corpName: string, homeUrl: string, searchApi: string} | null}
 */
export function resolveConfig(entry) {
  const raw = [entry?.api, entry?.careers_url].find((v) => typeof v === 'string' && v.trim());
  if (!raw) return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  // https only, because the cookies of the home page are sent back with the search.
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (host !== 'csod.com' && !host.endsWith('.csod.com')) return null;
  const m = u.pathname.match(/\/ux\/ats\/careersite\/(\d+)\//i) || u.pathname.match(/\/ux\/ats\/careersite\/(\d+)$/i);
  if (!m) return null;
  const siteId = Number(m[1]);
  const corpName = u.searchParams.get('c') || host.split('.')[0];
  const origin = `https://${host}`;
  return {
    origin,
    siteId,
    corpName,
    homeUrl: `${origin}/ux/ats/careersite/${siteId}/home?c=${encodeURIComponent(corpName)}`,
    searchApi: `${origin}/services/x/career-site/v1/search`,
  };
}

/**
 * The `Cookie` header for the cookies a response set: only name=value, and the last one of each name. '' when there is none.
 * @param {string[]} setCookies @returns {string}
 */
function cookieHeaderFrom(setCookies) {
  const jar = new Map();
  for (const raw of Array.isArray(setCookies) ? setCookies : []) {
    if (typeof raw !== 'string') continue;
    const pair = raw.split(';', 1)[0].trim();
    const eq = pair.indexOf('=');
    if (eq <= 0) continue; // no '=', or an empty name — not a cookie
    jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
}

/** @param {string} html @returns {string} */
export function extractToken(html) {
  const m = typeof html === 'string' ? html.match(/"token"\s*:\s*"([A-Za-z0-9._-]+)"/) : null;
  return m ? m[1] : '';
}

// "Bremen, DE", and several joined with " / ".
/** @param {unknown} raw @returns {string} */
export function cleanLocations(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const loc of list) {
    if (!loc || typeof loc !== 'object') continue;
    const city = String(loc.city || '').trim();
    const country = String(loc.country || '').trim();
    const s = city ? (country ? `${city}, ${country}` : city) : country;
    if (s && !out.includes(s)) out.push(s);
  }
  return out.join(' / ');
}

/**
 * One page of the search. A job without an id or a title is dropped.
 * @param {any} json @param {{origin:string, siteId:number, corpName:string}} cfg
 */
export function parseRequisitions(json, cfg) {
  const list = Array.isArray(json?.data?.requisitions) ? json.data.requisitions : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const id = r.requisitionId != null ? String(r.requisitionId).trim() : '';
    const title = decodeEntities(String(r.displayJobTitle || '').replace(/<[^>]*(>?)/g, (tag, close) => (close ? ' ' : tag))).replace(/\s+/g, ' ').trim();
    if (!id || !title) continue;
    const seg = safeEncodeURIComponent(id);
    if (seg === null) continue;
    out.push({
      id,
      title,
      url: `${cfg.origin}/ux/ats/careersite/${cfg.siteId}/home/requisition/${seg}?c=${encodeURIComponent(cfg.corpName)}`,
      location: cleanLocations(r.locations),
      postedAt: parseShortDate(r.postingEffectiveDate),
    });
  }
  return out;
}

/** @type {Provider} */
export default {
  id: 'csod',

  detect(entry) {
    const raw = [entry?.api, entry?.careers_url].find((v) => typeof v === 'string' && v.trim());
    if (!raw) return null;
    const url = raw.trim();
    // The parsed host is checked, so evil.com/x.csod.com does not pass.
    return resolveConfig({ api: url }) ? { url } : null;
  },

  async fetch(entry, ctx) {
    const cfg = resolveConfig(entry);
    if (!cfg) throw new Error(`csod: cannot resolve careersite URL for ${entry?.name}`);

    // Token and cookies come from one response. A ctx without fetchResponse gives the token only. Both URLs have the same
    // origin and no redirect is followed, so the cookies cannot reach another host.
    let html;
    let cookie = '';
    if (typeof ctx.fetchResponse === 'function') {
      const res = await ctx.fetchResponse(cfg.homeUrl, { redirect: 'error', headers: { accept: 'text/html' } });
      const setCookies = typeof res?.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      cookie = cookieHeaderFrom(setCookies);
      html = await res.text();
    } else {
      html = await ctx.fetchText(cfg.homeUrl, { redirect: 'error', headers: { accept: 'text/html' } });
    }
    const token = extractToken(html);
    if (!token) throw new Error(`csod: no anonymous token on ${cfg.homeUrl}`);

    const entryMaxPages = maxPagesOf(entry, MAX_PAGES, MAX_PAGES);
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const maxPages = Math.min(entryMaxPages, ctxCap);
    const jobs = [];
    const seen = new Set();
    let total = null;
    let stopReason = 'complete';
    let page = 1;

    for (; page <= maxPages; page++) {
      if (page > 1) await sleep(PAGE_DELAY_MS, ctx);
      let json;
      try {
        json = await ctx.fetchJson(cfg.searchApi, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token}`,
            ...(cookie ? { cookie } : {}),
          },
          body: JSON.stringify({
            careerSiteId: cfg.siteId,
            careerSitePageId: cfg.siteId,
            pageNumber: page,
            pageSize: PAGE_SIZE,
            cultureId: 1,
            cultureName: 'en-US',
            searchText: '',
            states: [],
            countryCodes: [],
            cities: [],
            placeID: '',
            radius: null,
            postingsWithinDays: null,
            customFieldCheckboxKeys: [],
            customFieldDropdowns: [],
            customFieldRadios: [],
          }),
        });
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 1 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  csod: ${entry.name} truncated at page ${page} (${jobs.length} jobs): ${err.message}`);
        stopReason = 'fetch-error';
        break;
      }
      if (total === null && Number.isFinite(json?.data?.totalCount) && json.data.totalCount >= 0) {
        total = json.data.totalCount;
      }
      const rows = parseRequisitions(json, cfg);
      // Counted before any was dropped, or a full page with one job without a title would read as the last page.
      const rawCount = Array.isArray(json?.data?.requisitions) ? json.data.requisitions.length : 0;
      if (rawCount === 0) break;

      let fresh = 0;
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        fresh++;
        const job = { title: row.title, url: row.url, company: entry.name, location: row.location };
        if (typeof row.postedAt === 'number') job.postedAt = row.postedAt;
        jobs.push(job);
        if (jobs.length >= MAX_JOBS) {
          if (total === null || jobs.length < total) stopReason = 'job-cap';
          break;
        }
      }
      if (stopReason !== 'complete') break;
      // Only known ids: the server ignored the page number.
      if (rows.length > 0 && fresh === 0) break;
      if (total !== null && page * PAGE_SIZE >= total) break;
      if (rawCount < PAGE_SIZE) break;
      if (page === maxPages && entryMaxPages < ctxCap && (total === null || page * PAGE_SIZE < total)) {
        stopReason = 'page-cap';
      }
    }
    if (stopReason !== 'complete') {
      markTruncated(jobs, stopReason, { fetched: jobs.length, ...(total === null ? {} : { total }) });
    }
    return jobs;
  },
};
