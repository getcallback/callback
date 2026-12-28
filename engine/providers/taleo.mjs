// Taleo Enterprise Edition, the board of one employer at https://<tenant>.taleo.net/careersection/<section>/jobsearch.ftl.
// That page gives the portal number and the names of the columns. The jobs come from the request the page itself makes,
// without a sign-in: POST /careersection/rest/jobboard/searchjobs.
// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchJsonWithRetry, fetchTextWithRetry, sleep } from './_http.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

const TALEO_HOST_RE = /^[a-z0-9-]+\.taleo\.net$/i;
const TALEO_BUSINESS_EDITION_HOST = 'tre.taleo.net';
const SECTION_RE = /^\/careersection\/([a-z0-9._-]+)\/(?:jobsearch|joblist|jobdetail)\.ftl$/i;
const DEFAULT_MAX_PAGES = 100;
const MAX_PAGES_CAP = 1000;
const INTER_PAGE_DELAY_MS = 200;

function safeEncode(value) {
  try {
    return encodeURIComponent(String(value));
  } catch {
    return encodeURIComponent(String(value).replace(/[\uD800-\uDFFF]/g, '\uFFFD'));
  }
}

function parseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (url.port && url.port !== '443') return null;
    const hostname = url.hostname.replace(/\.$/, '').toLowerCase();
    if (hostname === TALEO_BUSINESS_EDITION_HOST || !TALEO_HOST_RE.test(hostname)) return null;
    url.hostname = hostname;
    const match = url.pathname.match(SECTION_RE);
    if (!match) return null;
    return { url, section: match[1] };
  } catch { return null; }
}

// Its own check, not assertTrustedUrl: the path must name a section too.
function assertTaleoUrl(raw) {
  const parsed = parseUrl(raw);
  if (!parsed) throw new Error(`taleo: untrusted or invalid TEE URL: ${raw}`);
  return parsed.url;
}

function resolveBoard(entry) {
  if (!entry || typeof entry !== 'object') return null;
  for (const raw of [entry.api, entry.careers_url]) {
    const parsed = parseUrl(raw);
    if (parsed) return parsed;
  }
  return null;
}

/** Some boards give the places as JSON in a text: `["AB-Calgary","AB-Edmonton"]`. */
function parseLocationField(value) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) {
          const joined = parsed.map((v) => htmlToText(v)).filter(Boolean).join('; ');
          return joined;
        }
      } catch { /* not valid JSON; fall through to the raw string */ }
    }
  }
  return value;
}

function textValue(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return htmlToText(String(value));
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(', ');
  if (typeof value === 'object') {
    for (const key of ['value', 'text', 'label', 'name', 'displayValue']) {
      if (value[key] != null) return textValue(value[key]);
    }
  }
  return '';
}

function extractPortal(html) {
  const matches = [
    /[?&]portal=(\d+)/i,
    /["']portal(?:Id)?["']?\s*[:=]\s*["']?(\d+)/i,
    /name=["']portal["'][^>]*value=["'](\d+)/i,
  ];
  for (const re of matches) {
    const hit = html.match(re);
    if (hit) return hit[1];
  }
  return '';
}

function extractLang(url) {
  return url.searchParams.get('lang') || 'en';
}

function extractHeadings(html) {
  const jobsTable = html.match(/<table\b[^>]*id=["']jobs["'][^>]*>[\s\S]*?<thead\b[^>]*>([\s\S]*?)<\/thead>/i);
  const source = jobsTable ? jobsTable[1] : html;
  const labels = [];
  for (const m of source.matchAll(/<(?:th|label)[^>]*>([\s\S]*?)<\/(?:th|label)>/gi)) {
    const value = htmlToText(m[1]);
    if (value && !/^(?:icons?|actions?)$/i.test(value)) labels.push(value);
  }
  return labels;
}

function fieldIndex(headings, patterns) {
  return headings.findIndex((h) => patterns.some((p) => p.test(h)));
}

function parseColumns(row, headings) {
  const columns = Array.isArray(row?.column) ? row.column : [];
  const values = columns.map(textValue);
  const labels = Array.isArray(headings) ? headings : [];
  const positional = labels.length === 0;
  const titleMatch = fieldIndex(labels, [/requisition\s*title/i, /job\s*title/i, /^title$/i]);
  const locationMatch = fieldIndex(labels, [/location/i, /city/i]);
  const postedMatch = fieldIndex(labels, [/posting\s*date/i, /date\s*posted/i, /posted/i]);
  const titleIndex = titleMatch >= 0 ? titleMatch : (positional ? 0 : -1);
  const locationIndex = locationMatch >= 0 ? locationMatch : (positional ? 1 : -1);
  const postedIndex = postedMatch >= 0 ? postedMatch : (positional ? 2 : -1);
  const title = titleIndex >= 0 ? values[titleIndex] : textValue(row?.title || row?.jobTitle);
  const location = parseLocationField(locationIndex >= 0 ? values[locationIndex] : textValue(row?.location || row?.locationsColumns));
  const posted = postedIndex >= 0 ? values[postedIndex] : '';
  return { title, location, posted };
}

/** @param {any} json @param {{url:URL,section:string}} board @param {string[]} headings @param {string} company */
export function parseTaleoResponse(json, board, headings, company) {
  if (json == null || Array.isArray(json)) return [];
  if (typeof json !== 'object') {
    throw new Error(`taleo: unexpected API response — expected an object with requisitionList[], got ${typeof json}`);
  }
  const keys = Object.keys(json);
  if (keys.length === 0) return [];
  const rows = json?.requisitionList;
  if (!Array.isArray(rows)) {
    throw new Error(`taleo: unexpected API response — expected requisitionList[], got keys: [${keys.join(', ')}]`);
  }
  const lang = extractLang(board.url);
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const contestNo = row.contestNo == null ? '' : String(row.contestNo).trim();
    const jobId = row.jobId == null ? '' : String(row.jobId).trim();
    const id = contestNo || jobId;
    if (id == null || String(id).trim() === '') continue;
    const parsed = parseColumns(row, headings);
    if (!parsed.title) continue;
    const detail = new URL(`https://${board.url.hostname}/careersection/${safeEncode(board.section)}/jobdetail.ftl`);
    detail.searchParams.set('job', String(id));
    detail.searchParams.set('lang', lang);
    const job = { title: parsed.title, url: detail.href, company: company || '', location: parsed.location };
    const postedAt = toEpochMs(parsed.posted);
    if (postedAt !== undefined) job.postedAt = postedAt;
    out.push(job);
  }
  return out;
}

function buildSearchUrl(board, portal) {
  const url = new URL(`https://${board.url.hostname}/careersection/rest/jobboard/searchjobs`);
  url.searchParams.set('lang', extractLang(board.url));
  url.searchParams.set('portal', portal);
  return url.href;
}

function buildBody(page) {
  return {
    multilineEnabled: false,
    sortingSelection: { sortBySelectionParam: '5', ascendingSortingOrder: 'true' },
    fieldData: { fields: { KEYWORD: '', LOCATION: '' }, valid: true },
    filterSelectionParam: { searchFilterSelections: [] },
    advancedSearchFiltersSelectionParam: { searchFilterSelections: [] },
    pageNo: page,
  };
}

/** @type {Provider} */
export default {
  id: 'taleo',
  detect(entry) {
    const board = resolveBoard(entry);
    return board ? { url: board.url.href } : null;
  },
  async fetch(entry, ctx) {
    const board = resolveBoard(entry);
    if (!board) throw new Error(`taleo: cannot derive a public Taleo career-section URL for ${entry.name}`);
    const shellUrl = assertTaleoUrl(board.url.href);
    const shell = await fetchTextWithRetry(ctx, shellUrl.href, { redirect: 'error' });
    const portal = extractPortal(shell);
    if (!portal) throw new Error(`taleo: career section is private, unavailable, or missing a public portal id (${shellUrl.href})`);
    const headings = extractHeadings(shell);
    const maxEntry = Number.isInteger(entry.max_pages) && entry.max_pages > 0 ? entry.max_pages : DEFAULT_MAX_PAGES;
    const maxPages = Math.min(maxEntry, MAX_PAGES_CAP, Number.isInteger(ctx.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : MAX_PAGES_CAP);
    const apiUrl = buildSearchUrl(board, portal);
    const all = [];
    const probing = Number.isInteger(ctx.maxPages) && ctx.maxPages > 0;
    let page = 1;
    for (; page <= maxPages; page++) {
      if (page > 1) await sleep(INTER_PAGE_DELAY_MS, ctx);
      let json;
      try {
        json = await fetchJsonWithRetry(ctx, apiUrl, {
          method: 'POST',
          redirect: 'error',
          headers: { Accept: 'application/json, text/javascript, */*; q=0.01', 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', tz: 'America/Toronto', tzname: 'America/Toronto' },
          body: JSON.stringify(buildBody(page)),
        });
        all.push(...parseTaleoResponse(json, board, headings, entry.name));
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 1 || probing) throw err;
        console.error(`⚠️  taleo: ${entry.name} truncated at page ${page} (${all.length} jobs): ${err.message}`);
        markTruncated(all, 'fetch-error', { fetched: all.length });
        break;
      }
      const rawCount = Array.isArray(json?.requisitionList) ? json.requisitionList.length : 0;
      const paging = json?.pagingData || {};
      const rawTotal = paging.totalCount;
      const total = rawTotal == null || (typeof rawTotal === 'string' && !rawTotal.trim())
        ? Number.NaN
        : Number(rawTotal);
      // A short page is not the end: some boards give 14 rows and then 16. Without a usable total only max_pages ends the walk.
      if (!rawCount || (Number.isFinite(total) && all.length >= total)) break;
    }

    // No break ended the walk, so more may follow.
    if (page > maxPages && !probing) {
      console.error(`⚠️  taleo: ${entry.name} truncated at max_pages=${maxPages} (${all.length} jobs) — raise max_pages on this entry for more`);
      markTruncated(all, 'page-cap', { fetched: all.length });
    }
    return all;
  },
};

export { extractHeadings };
