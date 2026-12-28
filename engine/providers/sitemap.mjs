// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// An employer's own sitemap (https://www.sitemaps.org/protocol.html), for careers sites without a public API.
// One employer for each entry, and only when the entry asks for it:
//
//   - name: ExampleCo
//     provider: sitemap
//     careers_url: https://careers.example.com/jobs/
//     sitemap:
//       url: https://careers.example.com/sitemap.xml
//       job_path: '/jobs/(?<posting_id>\d+)/(?<slug>[^/]+)/?$'
//       index_filter: 'jobs'   # optional: regex over child <loc> in a sitemapindex
//       max_sitemaps: 50       # optional: child sitemaps read from an index (1..1000)
//       fetchDetails: false    # optional: JSON-LD JobPosting enrichment
//       detailLimit: 25        # optional: 1..200 detail pages per scan
//
// `job_path` is matched against the path of each <loc>. (?<slug>…) is required and gives the title, (?<posting_id>…)
// is the externalId and (?<req_id>…) the requisitionId (_types.js says how they differ).
//
// The site's robots.txt (RFC 9309) is asked before every sitemap and every detail page.
// The protocol: at most 50,000 URLs and 50 MB in a file, every address on the sitemap's own host, no index inside an
// index. `<lastmod>` is the day of a change and not of publication, so it is not used as postedAt.
//
// Detail pages give title, place, text and date from schema.org JobPosting JSON-LD, only for the titles the scan keeps
// (`ctx.titleWanted`). A page that fails, or asks for a bot check, leaves the sitemap row as it is.

import { robotsAllows } from '../robots-check.mjs';
import { intInRange } from './_config-utils.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { fetchTextWithRetry, sleep } from './_http.mjs';
import { flattenJsonLd, isJobPosting } from './_json-ld.mjs';
import { toEpochMs } from './_dates.mjs';

const ACRONYMS = new Map([
  ['ai', 'AI'], ['api', 'API'], ['cio', 'CIO'], ['cto', 'CTO'], ['eu', 'EU'],
  ['hcm', 'HCM'], ['hr', 'HR'], ['it', 'IT'], ['ml', 'ML'], ['qa', 'QA'],
  ['uk', 'UK'], ['ui', 'UI'], ['ux', 'UX'],
]);

/** @param {string} slug */
export function titleFromSlug(slug) {
  let decoded;
  try { decoded = decodeURIComponent(slug); } catch { decoded = slug; }
  return decoded.split(/--+/).map((segment) => segment
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word) => {
      const acronym = ACRONYMS.get(word.toLowerCase());
      return acronym || (word ? word[0].toUpperCase() + word.slice(1) : '');
    })
    .join(' ')
    .trim())
    .filter(Boolean)
    .join(' - ');
}

const MAX_URLS_PER_SITEMAP = 50_000;
export const MAX_SITEMAP_BYTES = 52_428_800;
const DEFAULT_MAX_SITEMAPS = 50;
const MAX_SITEMAPS_CAP = 1000;
const DEFAULT_DETAIL_LIMIT = 25;
const DETAIL_LIMIT_CAP = 200;
/**
 * The transport with a pause before every request. A robots.txt states its pace for the host, so the root sitemap, the
 * child sitemaps and the detail pages all keep it.
 *
 * @param {object} ctx - Transport context, with `fetchText` and `sleep`.
 * @param {number} paceMs
 * @returns {object}
 */
export function paceRequests(ctx, paceMs) {
  let last = 0;
  return {
    ...ctx,
    async fetchText(url, opts) {
      const waitMs = last + paceMs - Date.now();
      if (waitMs > 0) await sleep(waitMs, ctx);
      try {
        return await ctx.fetchText(url, opts);
      } finally {
        last = Date.now();
      }
    },
  };
}

const DETAIL_PACE_MS = 250;
// The longest Crawl-delay, in seconds, that is kept. A longer one refuses the board: a user agent that goes faster
// than asked gets blocked.
export const MAX_CRAWL_DELAY_S = 60;

/**
 * Why the Crawl-delay a robots.txt states cannot be honoured, or null when it can.
 *
 * @param {{ crawlDelay?: number | null }} [rootVerdict]
 * @returns {string | null}
 */
export function crawlDelayRefusal(rootVerdict) {
  const stated = Number(rootVerdict?.crawlDelay);
  if (!Number.isFinite(stated) || stated <= MAX_CRAWL_DELAY_S) return null;
  return `robots.txt asks for ${stated}s between requests, more than the ${MAX_CRAWL_DELAY_S}s this provider will wait`;
}

/**
 * The pause between two requests, never shorter than robots.txt asks for.
 *
 * @param {{ crawlDelay?: number | null }} [rootVerdict]
 * @returns {number} Milliseconds.
 */
export function detailPaceMs(rootVerdict) {
  const stated = Number(rootVerdict?.crawlDelay);
  if (!Number.isFinite(stated) || stated <= 0) return DETAIL_PACE_MS;
  return Math.max(DETAIL_PACE_MS, Math.ceil(stated * 1000));
}
const SITEMAP_TIMEOUT_MS = 30_000;
const DETAIL_TIMEOUT_MS = 15_000;

/** @param {unknown} value */
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** @param {string} message */
function warn(message) {
  console.error(`⚠️  sitemap: ${message}`);
}

/**
 * An entry can name any employer's host, so there is no list to check. This refuses what is never a public site, and
 * the guard in _http.mjs checks the address behind the name.
 * @param {unknown} raw
 * @returns {URL|null}
 */
function resolveSitemapUrl(raw) {
  let parsed;
  try {
    parsed = new URL(text(raw));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  let host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host.startsWith('[') || host.includes(':')) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return null;
  if (host === 'localhost' || host === 'localhost.localdomain') return null;
  if (host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (!host.includes('.')) return null;
  parsed.hash = '';
  return new URL(`https://${host}${parsed.pathname}${parsed.search}`);
}

/**
 * @param {unknown} source
 * @param {string} field
 * @returns {RegExp}
 */
function compileRegex(source, field) {
  const pattern = text(source);
  if (!pattern) throw new Error(`sitemap: ${field} is required`);
  try {
    return new RegExp(pattern);
  } catch (err) {
    throw new Error(`sitemap: ${field} is not a valid regex (${/** @type {Error} */ (err).message})`);
  }
}

/** @param {any} entry */
export function parseSitemapConfig(entry) {
  const cfg = entry?.sitemap && typeof entry.sitemap === 'object' ? entry.sitemap : {};
  const url = resolveSitemapUrl(cfg.url);
  if (!url) {
    throw new Error(`sitemap: entry "${text(entry?.name) || '(unnamed)'}" needs sitemap.url, a public https URL`);
  }
  if (/\.gz$/i.test(url.pathname)) {
    throw new Error('sitemap: gzipped sitemaps (.gz) are not supported; point sitemap.url at the uncompressed XML');
  }
  const jobPath = compileRegex(cfg.job_path, 'job_path');
  if (!/\(\?<slug>/.test(jobPath.source)) {
    throw new Error('sitemap: job_path must declare a (?<slug>...) group for the title');
  }
  return {
    url,
    jobPath,
    indexFilter: text(cfg.index_filter) ? compileRegex(cfg.index_filter, 'index_filter') : null,
    maxSitemaps: intInRange(cfg.max_sitemaps, DEFAULT_MAX_SITEMAPS, 1, MAX_SITEMAPS_CAP),
    fetchDetails: cfg.fetchDetails === true,
    detailLimit: intInRange(cfg.detailLimit, DEFAULT_DETAIL_LIMIT, 1, DETAIL_LIMIT_CAP),
  };
}

/**
 * @param {URL} url
 * @param {URL} sitemapUrl
 */
function isSameSiteUrl(url, sitemapUrl) {
  return url.protocol === 'https:'
    && !url.username
    && !url.password
    && !url.port
    && url.hostname.toLowerCase().replace(/\.$/, '') === sitemapUrl.hostname.toLowerCase();
}

/** @param {string} block */
function locOf(block) {
  const raw = block.match(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/i)?.[1];
  if (!raw) return '';
  return decodeEntities(raw.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim());
}

/**
 * A scan by hand, because a regex can leave a `<!--` behind. One that never closes drops the rest of the document.
 * @param {string} xml
 */
export function stripXmlComments(xml) {
  let out = '';
  let i = 0;
  for (;;) {
    const open = xml.indexOf('<!--', i);
    if (open === -1) return out + xml.slice(i);
    out += xml.slice(i, open);
    const close = xml.indexOf('-->', open + 4);
    if (close === -1) return out;
    i = close + 3;
  }
}

/**
 * @param {unknown} raw
 * @returns {{kind: 'urlset', locs: string[]} | {kind: 'index', locs: string[]}}
 * @throws when the body is no sitemap: a challenge or login page must not read as zero jobs
 */
export function parseSitemapDocument(raw) {
  // An empty board is an empty <urlset>, so an empty body is an error.
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('sitemap: empty response (expected an XML <urlset> or <sitemapindex>)');
  }
  // A tag inside a comment is no entry, and closes no root.
  const xml = stripXmlComments(raw);
  // A root that never closes is a body cut short, not a small board. `<urlset/>` is complete.
  /** @param {string} tag */
  const complete = (tag) => new RegExp(`<${tag}\\b[^>]*\\/>|<${tag}\\b[^>]*>[\\s\\S]*<\\/${tag}\\s*>`, 'i').test(xml);
  /** @param {string} tag */
  const incomplete = (tag) => new Error(`sitemap: truncated response (<${tag}> without a closing </${tag}>)`);
  if (/<sitemapindex\b[^>]*>/i.test(xml)) {
    if (!complete('sitemapindex')) throw incomplete('sitemapindex');
    const locs = [];
    for (const m of xml.matchAll(/<sitemap\b[^>]*>([\s\S]*?)<\/sitemap\s*>/gi)) {
      const loc = locOf(m[1]);
      if (loc) locs.push(loc);
    }
    return { kind: 'index', locs };
  }
  if (/<urlset\b[^>]*>/i.test(xml)) {
    if (!complete('urlset')) throw incomplete('urlset');
    const locs = [];
    for (const m of xml.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url\s*>/gi)) {
      const loc = locOf(m[1]);
      if (loc) locs.push(loc);
    }
    return { kind: 'urlset', locs };
  }
  throw new Error('sitemap: unexpected response (expected an XML <urlset> or <sitemapindex>)');
}

/**
 * One row for each posting id, or for each address when it has none.
 *
 * @param {string[]} locs
 * @param {{ url: URL, jobPath: RegExp }} cfg
 * @param {string} company
 */
export function jobsFromLocs(locs, cfg, company) {
  const jobs = [];
  const seen = new Set();
  for (const loc of locs) {
    let parsed;
    try { parsed = new URL(loc); } catch { continue; }
    if (!isSameSiteUrl(parsed, cfg.url)) continue;
    const match = parsed.pathname.match(cfg.jobPath);
    const slug = match?.groups?.slug;
    if (!slug) continue;
    const title = titleFromSlug(slug);
    if (!title) continue;
    const postingId = text(match.groups?.posting_id);
    const reqId = text(match.groups?.req_id);
    parsed.hash = '';
    const key = postingId || parsed.href;
    if (seen.has(key)) continue;
    seen.add(key);
    /** @type {any} */
    const job = { title, url: parsed.href, company, location: '' };
    if (postingId) job.externalId = postingId;
    if (reqId) job.requisitionId = reqId;
    jobs.push(job);
  }
  return jobs;
}

/** @param {any} address */
function locationFromAddress(address) {
  if (!address || typeof address !== 'object') return '';
  const country = typeof address.addressCountry === 'object'
    ? text(address.addressCountry?.name)
    : text(address.addressCountry);
  return [...new Set([
    text(address.addressLocality), text(address.addressRegion), country,
  ].filter(Boolean))].join(', ');
}

/**
 * The JobPosting in a page's JSON-LD, or `{}` when none can be read.
 * @param {unknown} html
 * @returns {{title?: string, location?: string, description?: string, postedAt?: number}}
 */
export function parseJobPostingJsonLd(html) {
  if (typeof html !== 'string' || !html.trim()) return {};
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    let parsed;
    try { parsed = JSON.parse(match[1]); } catch { continue; }
    const posting = flattenJsonLd(parsed).find(isJobPosting);
    if (!posting) continue;
    const jobLocations = Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation];
    const location = jobLocations.map((item) => locationFromAddress(item?.address)).filter(Boolean).join('; ');
    const postedAt = toEpochMs(posting.datePosted);
    /** @type {{title?: string, location?: string, description?: string, postedAt?: number}} */
    const out = {};
    const title = decodeEntities(text(posting.title));
    if (title) out.title = title;
    if (location) out.location = location;
    const description = htmlToText(posting.description);
    if (description) out.description = description;
    if (postedAt !== undefined) out.postedAt = postedAt;
    return out;
  }
  return {};
}

/**
 * @param {{ robotsGate?: (url: string) => Promise<{allowed: boolean, code: string, reason: string}> }} [deps]
 *   A test passes its own `robotsGate`, so it reads no robots.txt from the network.
 * @returns {Provider}
 */
export function createSitemapProvider({ robotsGate = robotsAllows } = {}) {
  /**
   * @param {any} ctx
   * @param {URL} url
   */
  async function readSitemap(ctx, url) {
    const xml = await fetchTextWithRetry(ctx, url.href, {
      redirect: 'error', timeoutMs: SITEMAP_TIMEOUT_MS, maxBytes: MAX_SITEMAP_BYTES,
    });
    return parseSitemapDocument(xml);
  }

  /**
   * @param {string[]} locs
   * @param {string} label
   * @param {string} name
   */
  function capUrls(locs, label, name) {
    if (locs.length <= MAX_URLS_PER_SITEMAP) return locs;
    warn(`${name}: ${label} lists ${locs.length} URLs, over the protocol's ${MAX_URLS_PER_SITEMAP}-per-file limit; read the first ${MAX_URLS_PER_SITEMAP}`);
    return locs.slice(0, MAX_URLS_PER_SITEMAP);
  }

  return {
    id: 'sitemap',

    detect(entry) {
      if (entry?.provider !== 'sitemap') return null;
      const url = resolveSitemapUrl(entry?.sitemap?.url);
      return url ? { url: url.href } : null;
    },

    async fetch(entry, ctx) {
      const name = text(entry?.name) || '(unnamed)';
      const cfg = parseSitemapConfig(entry);
      const probing = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0;

      const rootVerdict = await robotsGate(cfg.url.href);
      if (!rootVerdict.allowed) {
        const err = new Error(`sitemap: ${name}: robots.txt ${rootVerdict.reason} (${rootVerdict.code}); not fetching ${cfg.url.href}`);
        /** @type {any} */ (err).code = rootVerdict.code;
        throw err;
      }

      // Before anything is fetched: going faster than the host agreed to is no option.
      const delayRefusal = crawlDelayRefusal(rootVerdict);
      if (delayRefusal) {
        throw new Error(`sitemap: ${name}: ${delayRefusal}; not fetching ${cfg.url.href}`);
      }
      const paceMs = detailPaceMs(rootVerdict);
      const paced = paceRequests(ctx, paceMs);

      const root = await readSitemap(paced, cfg.url);
      /** @type {string[]} */
      let locs = [];
      if (root.kind === 'urlset') {
        locs = capUrls(root.locs, cfg.url.href, name);
      } else {
        const children = [];
        let readable = 0;
        for (const loc of root.locs) {
          let child;
          try { child = new URL(loc); } catch { continue; }
          if (!isSameSiteUrl(child, cfg.url)) continue;
          if (cfg.indexFilter && !cfg.indexFilter.test(child.href)) continue;
          if (/\.gz$/i.test(child.pathname)) {
            warn(`${name}: skipped gzipped child sitemap ${child.href} (not supported)`);
            continue;
          }
          children.push(child);
        }
        // A probe only has to see one child answer.
        const limit = probing ? 1 : cfg.maxSitemaps;
        if (!probing && children.length > limit) {
          warn(`${name}: sitemap index lists ${children.length} child sitemaps; read the first ${limit}, raise sitemap.max_sitemaps on this entry for the rest`);
        }
        for (const child of children.slice(0, limit)) {
          const verdict = await robotsGate(child.href);
          if (!verdict.allowed) {
            warn(`${name}: skipped child sitemap ${child.href}: robots.txt ${verdict.reason}`);
            continue;
          }
          let doc;
          try {
            doc = await readSitemap(paced, child);
          } catch (err) {
            if (probing) throw err;
            warn(`${name}: child sitemap ${child.href} failed (${/** @type {Error} */ (err).message}); its jobs are missing from this scan`);
            continue;
          }
          if (doc.kind === 'index') {
            warn(`${name}: skipped nested sitemap index ${child.href} (the protocol forbids index-in-index)`);
            continue;
          }
          locs.push(...capUrls(doc.locs, child.href, name));
          readable++;
        }
        // None of this is an empty board: an employer without open jobs publishes an empty <urlset>.
        if (root.locs.length === 0) {
          throw new Error(`sitemap: ${name}: the sitemap index at ${cfg.url.href} lists no child sitemaps`);
        }
        if (readable === 0) {
          throw new Error(children.length === 0
            ? `sitemap: ${name}: the sitemap index lists ${root.locs.length} child sitemaps but none is usable (same host, not .gz${cfg.indexFilter ? `, matching index_filter ${cfg.indexFilter.source}` : ''})`
            : `sitemap: ${name}: none of the ${Math.min(children.length, limit)} child sitemaps read could be used (robots-denied, failed or nested; see the warnings above)`);
        }
      }

      const jobs = jobsFromLocs(locs, cfg, text(entry?.name));
      // A probe reads one child of an index, which may be a non-job sitemap.
      if (locs.length > 0 && jobs.length === 0 && !(probing && root.kind === 'index')) {
        throw new Error(`sitemap: ${name}: ${locs.length} sitemap URLs but none matched job_path ${cfg.jobPath.source}; the site's URL scheme may have changed`);
      }
      if (!cfg.fetchDetails || probing) return jobs;

      const titleWanted = typeof ctx?.titleWanted === 'function' ? ctx.titleWanted : null;
      const wanted = titleWanted ? jobs.filter((job) => titleWanted(job.title)) : jobs;
      const candidates = wanted.slice(0, cfg.detailLimit);
      if (wanted.length > candidates.length) {
        warn(`${name}: ${wanted.length} postings qualify for detail enrichment; enriched ${candidates.length}, raise sitemap.detailLimit on this entry for the rest`);
      }
      let denied = 0;
      // A retry must not come sooner than the host allows either.
      const detailRetry = { baseDelayMs: paceMs, maxDelayMs: Math.max(8_000, paceMs) };
      for (let i = 0; i < candidates.length; i++) {
        const job = candidates[i];
        try {
          const detailUrl = new URL(job.url);
          if (isSameSiteUrl(detailUrl, cfg.url)) {
            const verdict = await robotsGate(detailUrl.href);
            if (!verdict.allowed) {
              denied++;
            } else {
              const html = await fetchTextWithRetry(paced, detailUrl.href, { redirect: 'error', timeoutMs: DETAIL_TIMEOUT_MS }, detailRetry);
              const detail = parseJobPostingJsonLd(html);
              if (detail.title) job.title = detail.title;
              if (detail.location) job.location = detail.location;
              if (detail.description) job.description = detail.description;
              if (Number.isFinite(detail.postedAt)) job.postedAt = detail.postedAt;
            }
          }
        } catch {
          // The sitemap row stays as it is.
        }
      }
      if (denied > 0) warn(`${name}: robots.txt disallows ${denied} detail page(s); those rows keep their sitemap title`);
      return jobs;
    },
  };
}

/** @type {Provider} */
export default createSitemapProvider();
