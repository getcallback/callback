// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { decodeEntities } from './_html-entities.mjs';
import { boardTruncation, markTruncated } from '../lib/board-truncation.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { parseShortDate } from './_dates.mjs';
import { inlineText } from './_html-to-text.mjs';

// SAP SuccessFactors career sites, which large employers run on their own domains (jobs.zf.com, jobs.sap.com).
// Such a domain does not say SuccessFactors, so detect() claims only *.successfactors.eu/.com, jobs2web.com and
// <tenant>.jobs.hr.cloud.sap. Any other board needs `provider: successfactors`. `api:` wins over careers_url.
//
// RMK (Recruiting Marketing): GET {origin}/tile-search-results/?startrow={N}[&locale=xx_XX]
//   HTML with <li class="job-tile job-id-{id}">: data-url, the title link, sometimes a city. No date and no total.
//   `startrow` counts rows and the page size differs per tenant, so each step is the number of tiles that came.
//
// CSB (Career Site Builder, newer): the address above answers an empty shell, and the jobs come from
//   POST {origin}/services/recruiting/v1/jobs
//   {"keywords":"","locale":"de_DE","location":"","pageNumber":0,"sortBy":"recent"}
//   {"jobSearchResult":[{"response":{id,unifiedStandardTitle,unifiedUrlTitle,jobLocationShort:[…],
//     unifiedStandardStart:"6/18/26",…}}],"totalJobs":N}
//   10 rows a page, pageNumber starts at 0. A posting is at {origin}/job/{urlTitle}/{id}-{locale}.
//
// Both list a posting only under the locales it was published in, so every locale in the language switcher of
// {origin}/search/ is read, and postings are told apart by id.
//
// `sfVariant: csb` on the entry goes straight to CSB. Otherwise RMK is read, and CSB only when RMK has no postings.

const MAX_PAGES = 40; // default cap on tile pages per RMK read (the default set, or one locale)
const MAX_JOBS = 1000; // default cap on total postings pulled per site (both strategies)
// The most an entry can ask for with `max_pages` and `max_jobs`.
const RMK_MAX_PAGES_CEILING = 400;
const MAX_JOBS_CEILING = 10000;

const CSB_PAGE_SIZE = 10; // fixed by the /services/recruiting/v1/jobs API
const CSB_MAX_PAGES_PER_LOCALE = 100; // default cap per locale (100*10 = 1000 postings)
const CSB_MAX_PAGES_CEILING = 500; // opt-in ceiling per locale via `max_pages`
const CSB_MAX_LOCALES = 16; // guard against a tenant advertising an absurd locale list
// The site's own sort, "recent", shuffles equal dates on every request, so paging misses postings. "date" still
// shuffles a few of the same day, and a second sweep finds those.
const CSB_SORT = 'date';
const CSB_SWEEPS = 2;
// Pages asked for at the same time once page 0 has told totalJobs.
const CSB_PAGE_CONCURRENCY = 6;
// Read when /search/ names no locale.
const CSB_DEFAULT_LOCALES = ['de_DE', 'en_US'];
// Read first, so a probe meets postings early and a posting in several languages has one of these in its address.
const CSB_LOCALE_PRIORITY = ['de_DE', 'en_US', 'en_GB', 'en_EN'];

// Employers choose the domain, so there is no list of hosts to check: only a public named https host passes.
/** @param {URL} u */
function isAllowedHost(u) {
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || h.startsWith('[')) return false; // single-label or IPv6 literal
  if (/^\d+(?:\.\d+){0,3}$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return false; // IPv4 in any spelling
  if (/(^|\.)(localhost|local|internal|localdomain|home\.arpa|lan)$/.test(h)) return false;
  return true;
}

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
  if (!isAllowedHost(u)) return null;
  // A path in front can be a brand on a shared site (careers.nemetschek.com/Bluebeam/), and stays. What people copy
  // from the browser does not: a saved search (/go/All-Jobs/9170201/25/), a posting (/job/<Title>/<id>[-<locale>]) or an
  // address this module builds itself. With one of those in front the site answers 200 without tiles, and the board
  // looks empty.
  const path = u.pathname
    .replace(/\/job\/[^/]+\/\d+(?:-[a-z]{2}_[a-z]{2})?\/?$/i, '')
    .replace(/\/go\/[^/]+\/\d+(?:\/\d+)?\/?$/i, '')
    .replace(/\/(?:search|tile-search-results|services\/recruiting\/v1\/jobs)\/?$/i, '')
    .replace(/\/+$/, '');
  const base = u.origin + path;
  return {
    origin: u.origin,
    base,
    tileApi: `${base}/tile-search-results/`,
    // Without the path: data-url of a tile already has the brand in it.
    jobBase: u.origin,
    jobsApi: `${base}/services/recruiting/v1/jobs`,
    searchPage: `${base}/search/`,
  };
}

// The path is /job/{City-Words}-{Title-Words}-{reqCode}/{id}/. When a tenant shows no city, it is what stands there
// before the first two words of the title. The end of a title is no help: "(m/w/d)" is changed in the path.
/** @param {string} dataUrl @param {string} title */
export function cityFromSlug(dataUrl, title) {
  let path;
  try {
    path = decodeURIComponent(dataUrl);
  } catch {
    path = dataUrl;
  }
  const m = path.match(/\/job\/([^/]+)\//);
  if (!m) return '';
  const slug = m[1].toLowerCase();
  const words = title.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!words || !words.length) return '';
  // Anything but a letter or digit may stand between the words: "Program & Release" is "program-amp-release".
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let anchorRe;
  try {
    // Start on a whole slug word: a title of "IT" must not match inside "detroit".
    // The end stays open, because a slug can drop a "/" ("S/4HANA" → "S4HANA").
    anchorRe = new RegExp(`(?<![\\p{L}\\p{N}])${words.slice(0, 2).map(esc).join('[^\\p{L}\\p{N}]+')}`, 'u');
  } catch {
    return '';
  }
  const hit = slug.match(anchorRe);
  if (!hit || hit.index === undefined || hit.index <= 0) return '';
  return slug
    .slice(0, hit.index)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// A tile holds the posting three times (desktop, tablet, phone) in one <li>. The first match of a field wins.
/** @param {string} htmlText @param {string} jobBase */
export function parseTiles(htmlText, jobBase) {
  const out = [];
  const tileRe = /<li class="job-tile job-id-(\d+)\b[\s\S]*?<\/li>/g;
  let t;
  while ((t = tileRe.exec(htmlText)) !== null) {
    const id = t[1];
    const block = t[0];
    const urlM = block.match(/data-url="([^"]+)"/);
    if (!urlM) continue;
    const titleM = block.match(/class="jobTitle-link[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    const title = titleM ? inlineText(titleM[1]) : '';
    if (!title) continue;
    // data-url is an HTML attribute. Decode it first, or the "amp" of &amp; ends up in the city.
    const path = decodeEntities(urlM[1]);
    // Only the value: the label beside it names the same id in aria-describedby.
    const cityM = block.match(/id="[^"]*-section-city-value">([\s\S]*?)<\/div>/);
    const city = cityM ? inlineText(cityM[1]) : cityFromSlug(path, title);
    const trimmedPath = path.trim();
    if (!trimmedPath) continue;
    if (trimmedPath.startsWith('//')) {
      try {
        const resolved = new URL(trimmedPath, jobBase);
        if (resolved.origin !== new URL(jobBase).origin) continue;
      } catch {
        continue;
      }
    }
    let url;
    if (/^https?:\/\//i.test(trimmedPath)) {
      url = trimmedPath;
    } else {
      let parsedUrl;
      try {
        parsedUrl = new URL(trimmedPath, jobBase);
      } catch {
        continue;
      }
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') continue;
      url = parsedUrl.origin === new URL(jobBase).origin
        ? jobBase + (trimmedPath.startsWith('/') ? trimmedPath : '/' + trimmedPath)
        : parsedUrl.href;
    }
    out.push({ id, title, url, location: city });
  }
  return out;
}

// The language switcher links to `/search/?q=&startrow=0&locale=xx_XX`. This is the whole list, so a caller can name
// the locales over the limit.
/** @param {string} html */
function listLocales(html) {
  const found = new Set();
  const re = /locale=([a-z]{2}_[A-Z]{2})\b/g;
  let m;
  while ((m = re.exec(html)) !== null) found.add(m[1]);
  const all = [...found];
  const prio = (loc) => {
    const i = CSB_LOCALE_PRIORITY.indexOf(loc);
    return i === -1 ? CSB_LOCALE_PRIORITY.length : i;
  };
  all.sort((a, b) => prio(a) - prio(b) || a.localeCompare(b));
  return all;
}

/** @param {string} html */
export function extractLocales(html) {
  return listLocales(html).slice(0, CSB_MAX_LOCALES);
}

// The date is written the way the query's locale writes it: "6/18/26" (en_US), "20.11.23" (de_DE),
// "05/10/2026" (fr_FR, pt_BR), "2025. 07. 03." (hu_HU). With slashes, only the US locales put the month first.
const CSB_MONTH_FIRST_LOCALES = new Set(['en_US', 'es_US']);

// Strings like "Karlovy Vary, CZE, 36004<br/>", some with a comma at the end ("Bend, OR, USA, "). It comes off here
// and not in inlineText(), because a title may end in one.
/** @param {unknown} raw */
export function cleanCsbLocation(raw) {
  const parts = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const cleaned = [];
  for (const p of parts) {
    const s = inlineText(String(p)).replace(/,+$/, '').trim();
    if (s && !cleaned.includes(s)) cleaned.push(s);
  }
  return cleaned.join(' / ');
}

// The useful fields are under `.response`.
/** @param {any} json @param {{origin:string, base?:string}} cfg @param {string} locale */
export function parseCsbJobs(json, cfg, locale) {
  const list = Array.isArray(json?.jobSearchResult) ? json.jobSearchResult : [];
  const out = [];
  for (const item of list) {
    const r = item?.response;
    if (!r) continue;
    const id = r.id != null ? String(r.id) : '';
    const title = inlineText(String(r.unifiedStandardTitle || r.jobTitle || ''));
    if (!id || !title) continue;
    // The server reads only {id}-{locale}, the slug is for people. Some tenants leave HTML entities in it
    // ("Mergers-&amp;-Acquisitions"): decode them, and drop what would end the path (& ? #). %XX stays as it is.
    const slug = (decodeEntities(String(r.unifiedUrlTitle || r.urlTitle || 'job')).trim() || 'job')
      .replace(/[?#&\s/\\]+/g, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-|-$/g, '') || 'job';
    // "." and ".." (also as %2e) are steps in a path: /job/../1-en_US would become /1-en_US.
    const safeSlug = /^(?:\.|%2e){1,2}$/i.test(slug) ? 'job' : slug;
    const url = `${cfg.base || cfg.origin}/job/${safeSlug}/${id}-${locale}`;
    out.push({
      id,
      title,
      url,
      location: cleanCsbLocation(r.jobLocationShort),
      postedAt: parseShortDate(r.unifiedStandardStart, !CSB_MONTH_FIRST_LOCALES.has(locale)),
    });
  }
  return out;
}

function posInt(v) {
  return Number.isInteger(v) && v > 0 ? v : null;
}

/**
 * `raised`: the entry asks for more than the defaults. A `max_pages` below the default counts on CSB only.
 * @param {any} entry @param {'rmk'|'csb'} kind
 */
export function resolveLimits(entry, kind) {
  const mp = posInt(entry?.max_pages);
  const mj = posInt(entry?.max_jobs);
  const defPages = kind === 'csb' ? CSB_MAX_PAGES_PER_LOCALE : MAX_PAGES;
  const ceiling = kind === 'csb' ? CSB_MAX_PAGES_CEILING : RMK_MAX_PAGES_CEILING;
  let maxPages = defPages;
  if (mp !== null) maxPages = kind === 'csb' ? Math.min(mp, ceiling) : Math.max(defPages, Math.min(mp, ceiling));
  const maxJobs = mj !== null ? Math.min(mj, MAX_JOBS_CEILING) : MAX_JOBS;
  return { maxPages, maxJobs, raised: maxPages > defPages || maxJobs > MAX_JOBS };
}

// `probe`: RMK answered without tiles, so a CSB that fails is not a dead board, and [] comes back.
// `quiet`: the entry is read again at its own limits, so one posting is enough and nothing is reported.
/** @param {import('./_types.js').PortalEntry} entry @param {any} cfg @param {import('./_types.js').Context} ctx @param {{probe?: boolean}} [opts] */
async function fetchCsb(entry, cfg, ctx, { probe = false, quiet = false } = {}) {
  // The limits of an RMK entry say nothing about CSB.
  const limits = resolveLimits(probe ? { ...entry, max_pages: undefined, max_jobs: undefined } : entry, 'csb');
  const { maxPages } = limits;
  const maxJobs = quiet ? 1 : limits.maxJobs;
  let locales = CSB_DEFAULT_LOCALES;
  try {
    const html = await ctx.fetchText(cfg.searchPage, { redirect: 'error', headers: { accept: 'text/html' } });
    const discovered = extractLocales(html);
    if (discovered.length) locales = discovered;
  } catch {
    // The default locales are read.
  }

  const jobs = [];
  const truncated = [];
  const seen = new Set();
  // When no request at all succeeded the board is out of reach, not empty, so the first error is thrown.
  let succeededOnce = false;
  let firstErr = null;

  for (const locale of locales) {
    if (jobs.length >= maxJobs) {
      truncated.push(`locales not read: ${locales.slice(locales.indexOf(locale)).join(', ')}`);
      break;
    }
    const fetchPage = (page) => ctx.fetchJson(cfg.jobsApi, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ keywords: '', locale, location: '', pageNumber: page, sortBy: CSB_SORT }),
    });
    let total = null;
    let failed = false;
    // True only when a limit ended this locale, not an error or the end of the board.
    let capHit = false;
    const localeIds = new Set();
    for (let sweep = 0; sweep < CSB_SWEEPS; sweep++) {
      const lastPageFor = (count) => Math.min(maxPages - 1, Math.ceil(count / CSB_PAGE_SIZE) - 1);
      let lastPage = total === null ? maxPages - 1 : lastPageFor(total);
      let page = 0;
      // Without a total nobody knows where the board ends, so pages go one at a time.
      pages: while (page <= lastPage) {
        const width = total === null ? 1 : CSB_PAGE_CONCURRENCY;
        const batch = Array.from({ length: Math.min(width, lastPage - page + 1) }, (_, i) => page + i);
        const results = await Promise.allSettled(batch.map(fetchPage));
        for (let i = 0; i < batch.length; i++) {
          const result = results[i];
          if (result.status === 'rejected') {
            firstErr ??= result.reason;
            failed = true;
            // The pages that did arrive in this batch still count.
            continue;
          }
          succeededOnce = true;
          const json = result.value;
          if (total === null) {
            total = Number.isFinite(json?.totalJobs) && json.totalJobs >= 0 ? json.totalJobs : null;
            if (total !== null) lastPage = lastPageFor(total);
          }
          // Rows as they came: parseCsbJobs leaves some out, and a full page would look like the last one.
          const rawCount = Array.isArray(json?.jobSearchResult) ? json.jobSearchResult.length : 0;
          if (rawCount === 0) break pages;
          const rows = parseCsbJobs(json, cfg, locale);

          for (const row of rows) {
            localeIds.add(row.id);
            if (seen.has(row.id)) continue;
            seen.add(row.id);
            const job = { title: row.title, url: row.url, company: entry.name, location: row.location };
            if (typeof row.postedAt === 'number') job.postedAt = row.postedAt;
            jobs.push(job);
            if (jobs.length >= maxJobs) {
              capHit = total === null || localeIds.size < total;
              break pages;
            }
          }
          if (batch[i] === maxPages - 1 && rawCount >= CSB_PAGE_SIZE && (total === null || (batch[i] + 1) * CSB_PAGE_SIZE < total)) capHit = true;
          if (total !== null && (batch[i] + 1) * CSB_PAGE_SIZE >= total) break pages;
          if (rawCount < CSB_PAGE_SIZE) break pages;
        }
        if (failed) break pages;
        page = batch[batch.length - 1] + 1;
      }
      if (failed || total === null || localeIds.size >= total || jobs.length >= maxJobs) break;
    }
    // A later sweep may have read every posting after all.
    if (capHit && total !== null && localeIds.size >= total) capHit = false;
    if (capHit) truncated.push(total !== null ? `${locale} ${localeIds.size} of ${total} jobs` : `${locale} ${localeIds.size} jobs, total unknown`);
  }
  if (truncated.length && !quiet) {
    warnTruncated(entry, truncated.join('; '), 'csb', maxPages, maxJobs);
    if (!probe && !boardTruncation(jobs)) {
      markTruncated(jobs, jobs.length >= maxJobs ? 'job-cap' : 'page-cap', { fetched: jobs.length });
    }
  }
  if (!probe && !succeededOnce && firstErr) throw firstErr;
  if (!quiet && firstErr && succeededOnce && (!probe || jobs.length > 0)) {
    markTruncated(jobs, 'fetch-error', { fetched: jobs.length });
  }
  return jobs;
}

/** @param {any} entry @param {string} what @param {'rmk'|'csb'} kind @param {number} maxPages @param {number} maxJobs */
function warnTruncated(entry, what, kind, maxPages, maxJobs) {
  const pages = kind === 'csb' ? `max_pages=${maxPages} per locale` : `max_pages=${maxPages}`;
  console.error(`⚠️  successfactors: ${entry.name} truncated at ${pages}, max_jobs=${maxJobs} (${what}) — raise max_pages and/or max_jobs on this entry for more`);
}

// Reads the default list, then every locale the site names, because on some tenants each locale lists other postings.
// The address of a posting has no locale, so it is the same whichever read found it. `max_pages` holds for each read
// and `max_jobs` for the board. A probe, or an empty default list, ends after the first read.
/** @param {import('./_types.js').PortalEntry} entry @param {any} cfg @param {import('./_types.js').Context} ctx */
async function fetchRmk(entry, cfg, ctx) {
  // A probe stops at ctx.maxPages and warns about nothing.
  const probeLimit = posInt(ctx?.maxPages);
  const { maxPages: cappedPages, maxJobs } = resolveLimits(
    probeLimit ? { ...entry, max_pages: undefined, max_jobs: undefined } : entry, 'rmk');
  const maxPages = probeLimit ? Math.min(cappedPages, probeLimit) : cappedPages;
  const jobs = [];
  const seen = new Set();
  // `truncated`: a limit stopped a read. `unread`: something else did, and raising the limits does not help.
  const truncated = [];
  const unread = [];
  // The number of jobs cannot tell which limit it was: a board can end on its own at exactly max_jobs.
  const capReasons = new Set();
  // A default list that fails on its first page fails the board. Any later failure leaves it partial.
  let defaultCap = null;
  try {
    defaultCap = await readRmkPass(entry, cfg, ctx, { locale: null, maxPages, maxJobs, probeLimit, jobs, seen });
  } catch (err) {
    if (probeLimit || jobs.length === 0) throw err;
    unread.push(`default list stopped after ${jobs.length} jobs, other locales not read: ${err?.message || err}`);
  }
  if (defaultCap) {
    capReasons.add(defaultCap);
    truncated.push(`stopped at ${Math.min(jobs.length, maxJobs)} jobs, more were still being returned`);
  }
  if (!probeLimit && jobs.length > 0 && unread.length === 0) {
    let locales = [];
    try {
      const all = listLocales(await fetchTextWithRetry(ctx, cfg.searchPage, { redirect: 'error', headers: { accept: 'text/html' } }));
      locales = all.slice(0, CSB_MAX_LOCALES);
      if (all.length > locales.length) unread.push(`over the ${CSB_MAX_LOCALES}-locale limit: ${all.slice(locales.length).join(', ')}`);
    } catch (err) {
      unread.push(`locale list not read: ${err?.message || err}`);
    }
    for (let i = 0; i < locales.length; i++) {
      const locale = locales[i];
      if (jobs.length >= maxJobs) {
        capReasons.add('job-cap');
        truncated.push(`locales not read: ${locales.slice(i).join(', ')}`);
        break;
      }
      try {
        const localeCap = await readRmkPass(entry, cfg, ctx, { locale, maxPages, maxJobs, probeLimit, jobs, seen });
        if (localeCap) {
          capReasons.add(localeCap);
          truncated.push(`${locale} stopped at a cap, more were still being returned`);
        }
      } catch (err) {
        unread.push(`${locale} failed: ${err?.message || err}`);
      }
    }
  }
  const cappedResult = jobs.slice(0, maxJobs);
  if (truncated.length) {
    warnTruncated(entry, truncated.join('; '), 'rmk', maxPages, maxJobs);
    // Raising max_jobs alone does not read the pages that a page limit skipped, so that one is named.
    markTruncated(cappedResult, capReasons.has('page-cap') ? 'page-cap' : 'job-cap', { fetched: cappedResult.length });
  }
  // Named before a limit: raising the limits would not bring these postings back.
  if (unread.length) {
    console.error(`⚠️  successfactors: ${entry.name} read only part of its locales (${unread.join('; ')}) — the result may be partial`);
    markTruncated(cappedResult, 'fetch-error', { fetched: cappedResult.length });
  }
  // The limit is checked between pages, so the last page can go over it.
  return cappedResult;
}

// One read of the tiles, for one locale or (null) the default list. Answers the limit that stopped it while the board
// still went on, or null when the board ended.
/**
 * @param {any} entry @param {any} cfg @param {import('./_types.js').Context} ctx
 * @param {{ locale: string|null, maxPages: number, maxJobs: number, probeLimit: number|null, jobs: any[], seen: Set<string> }} opts
 * @returns {Promise<'job-cap'|'page-cap'|null>}
 */
async function readRmkPass(entry, cfg, ctx, { locale, maxPages, maxJobs, probeLimit, jobs, seen }) {
  const seenRaw = new Set();
  const localeParam = locale ? `&locale=${encodeURIComponent(locale)}` : '';
  let startrow = 0;
  /** @type {'job-cap'|'page-cap'|null} */
  let capped = null;
  let pageSize = 0;
  for (let page = 0; page < maxPages; page++) {
    const htmlText = await fetchTextWithRetry(ctx, `${cfg.tileApi}?startrow=${startrow}${localeParam}`, {
      redirect: 'error',
      headers: { accept: 'text/html' },
    });
    const tiles = parseTiles(htmlText, cfg.jobBase);
    // Rows as they came: a tile without a title must not end the walk or shift the next offset.
    const rawIds = [...htmlText.matchAll(/<li class="job-tile job-id-(\d+)/g)].map((m) => m[1]);
    if (rawIds.length === 0) break;
    const rawTiles = rawIds.length;
    if (page === 0) pageSize = rawTiles;

    let fresh = rawIds.filter((id) => !seenRaw.has(id)).length;
    for (const id of rawIds) seenRaw.add(id);
    for (const tile of tiles) {
      if (seen.has(tile.id)) continue;
      seen.add(tile.id);
      jobs.push({
        title: tile.title,
        url: tile.url,
        company: entry.name,
        location: tile.location,
      });
    }
    // No new id: the server ignores the offset. Counted for each read, because locales can list the same postings.
    if (fresh === 0) break;
    startrow += rawTiles;
    if (jobs.length >= maxJobs || page === maxPages - 1) {
      // More exists when jobs went over the limit or the last page was full. A short page is the end of the board.
      if (!probeLimit && (jobs.length > maxJobs || rawTiles >= pageSize)) {
        capped = jobs.length >= maxJobs ? 'job-cap' : 'page-cap';
      }
      break;
    }
  }
  return capped;
}

/** @type {Provider} */
export default {
  id: 'successfactors',

  detect(entry) {
    const raw = [entry?.api, entry?.careers_url].find((v) => typeof v === 'string' && v.trim());
    if (!raw) return null;
    const url = raw.trim();
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!isAllowedHost(parsed)) return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    // The classic career site is another app, and its robots.txt closes every address.
    if (/\.successfactors\.(?:eu|com)$/.test(host) && /^\/career\/*$/i.test(parsed.pathname)) return null;
    if (/^(?:[^.]+\.)*(?:successfactors\.(?:eu|com)|jobs2web\.com)$/.test(host)) return { url };
    // One label only: a nested name on this host is not a tenant's site.
    if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.jobs\.hr\.cloud\.sap$/.test(host)) return { url };
    return null;
  },

  async fetch(entry, ctx) {
    const cfg = resolveConfig(entry);
    if (!cfg) throw new Error(`successfactors: cannot resolve a public https host for ${entry?.name}`);

    if (String(entry.sfVariant || '').toLowerCase() === 'csb') {
      return fetchCsb(entry, cfg, ctx);
    }
    const rmkJobs = await fetchRmk(entry, cfg, ctx);
    if (rmkJobs.length > 0) return rmkJobs;
    // RMK answered, so a CSB that fails must not turn this into a dead board. With raised limits this is only a look,
    // and the full read follows.
    const raised = resolveLimits(entry, 'csb').raised;
    const probed = await fetchCsb(entry, cfg, ctx, { probe: true, quiet: raised });
    if (raised && probed.length > 0) {
      // The look found a posting, so a full read that fails or misses it must not shrink the board.
      let full = [];
      let failure = null;
      try {
        full = await fetchCsb(entry, cfg, ctx);
      } catch (err) {
        failure = err;
      }
      // By id: the slug and the locale can differ between the two reads.
      const idOf = (j) => /\/(\d+)-[A-Za-z_]+\/?$/.exec(j.url)?.[1] ?? j.url;
      const have = new Set(full.map(idOf));
      const missing = probed.filter((j) => !have.has(idOf(j)));
      if (failure || missing.length > 0) {
        console.error(`⚠️  successfactors: ${entry.name} full read at the raised limits ${failure ? `failed (${failure.message})` : 'missed a posting the probe found'} — keeping the probed posting; the result may be partial`);
        if (missing.length > 0) {
          full.push(...missing);
        }
        if (failure || boardTruncation(full)) markTruncated(full, 'fetch-error', { fetched: full.length });
        return full;
      }
      return full;
    }
    return probed;
  },
};
