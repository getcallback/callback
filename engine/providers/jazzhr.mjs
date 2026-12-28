// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// JazzHR: the public career page `https://<tenant>.applytojob.com/apply`, one employer per entry. There is no list of
// tenants, so scan-ats-full.mjs cannot search them all.
//
// All postings are in the HTML of that one page. `jazzhr: { fetchDetails: true, detailLimit: N }` also reads the page of each
// posting (25, at most 100) for the description and the date in its JSON-LD.

import { fetchTextWithRetry, sleep } from './_http.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

const HOST_RE = /^[a-z0-9][a-z0-9-]*\.applytojob\.com$/i;
const MAX_JOBS = 1000; // no single employer has this many
const DETAIL_DEFAULT_LIMIT = 25;
// The pause between two detail pages of one employer.
const DETAIL_FETCH_DELAY_MS = 200;

/** `https://<tenant>.applytojob.com` for an entry. Only the host name comes from it, so a path or a port does no harm. */
function resolveOrigin(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try { parsed = new URL(raw.trim()); } catch { continue; }
    if (parsed.protocol !== 'https:' || !HOST_RE.test(parsed.hostname)) continue;
    return `https://${parsed.hostname}`;
  }
  return null;
}

const boardUrl = (origin) => `${origin}/apply`;

const assertJazzHRUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'jazzhr', (host) => HOST_RE.test(host), '<tenant>.applytojob.com');

function clean(value) {
  return htmlToText(typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();
}

function parseJsonLd(html) {
  const out = [];
  for (const match of String(html).matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) out.push(...parsed);
      else if (Array.isArray(parsed?.['@graph'])) out.push(...parsed['@graph']);
      else out.push(parsed);
    } catch { /* unrelated analytics JSON */ }
  }
  return out;
}

function locationText(location) {
  const places = Array.isArray(location) ? location : [location];
  for (const place of places) {
    const address = place?.address || {};
    const values = [address.addressLocality, address.addressRegion, address.addressCountry]
      .filter((v) => typeof v === 'string' && v.trim());
    if (values.length) return values.join(', ');
  }
  return '';
}

/** A link to a posting. A new design is least likely to change it, because the apply form needs that URL. */
const POSTING_LINK_RE = /<a\b[^>]*href=["']([^"']*\/apply\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

/** @param {string} href @param {URL} base */
function resolvePostingUrl(href, base) {
  try {
    const url = new URL(href, base);
    if (url.origin !== base.origin || !/^\/apply\/[^/].*$/i.test(url.pathname)) return null;
    url.search = '';
    return url;
  } catch { return null; }
}

/** @param {string} html @param {string} boardHref @param {string} companyName */
export function parseJazzHRList(html, boardHref, companyName) {
  if (typeof html !== 'string') return [];
  const base = new URL(boardHref);
  const jobs = [];
  const seen = new Set();
  const addJob = (url, title, location) => {
    if (!title || seen.has(url.href)) return;
    seen.add(url.href);
    jobs.push({ title, url: url.href, company: companyName || '', location });
  };

  // The card has the title and the place together.
  const cardRe = /<li\b[^>]*class=["'][^"']*list-group-item[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  for (const match of html.matchAll(cardRe)) {
    const card = match[1];
    const link = card.match(/<a\b[^>]*href=["']([^"']*\/apply\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = resolvePostingUrl(link[1], base);
    if (!url) continue;
    const location = clean((card.match(/fa-map-marker[^<]*<\/i>\s*([^<]+)/i) || [])[1] || '');
    addJob(url, clean(link[2]), location);
    if (jobs.length >= MAX_JOBS) break;
  }

  // Then every posting link outside a card, because a new design can drop the card for some postings or for all. `seen` keeps
  // what the cards gave.
  for (const match of html.matchAll(POSTING_LINK_RE)) {
    const url = resolvePostingUrl(match[1], base);
    if (!url) continue;
    addJob(url, clean(match[2]), '');
    if (jobs.length >= MAX_JOBS) break;
  }

  // Something must follow `/apply/`: an empty board also links back to its own list.
  const POSTING_HREF_RE = /<a\b[^>]*href=["'][^"']*\/apply\/[^"']+["']/i;
  if (jobs.length === 0 && POSTING_HREF_RE.test(html)) {
    throw new Error('jazzhr: found ApplyToJob links but could not parse any posting cards');
  }
  return jobs;
}

/** @param {string} html @param {any} job */
export function parseJazzHRDetail(html, job) {
  const node = parseJsonLd(html).find((item) => item && (item['@type'] === 'JobPosting' || (Array.isArray(item['@type']) && item['@type'].includes('JobPosting'))));
  if (!node) return job;
  if (!job.title && typeof node.title === 'string') job.title = clean(node.title);
  const description = clean(node.description);
  if (description) job.description = description;
  // The list often has the fuller place ("Berlin, Berlin, Germany" against "Berlin"), and location_filter reads this field.
  if (!String(job.location || '').trim() || /^n\/?a$/i.test(String(job.location).trim())) {
    const location = locationText(node.jobLocation);
    if (location) job.location = location;
  }
  const postedAt = toEpochMs(node.datePosted);
  if (postedAt !== undefined) job.postedAt = postedAt;
  return job;
}

function config(entry) {
  const cfg = entry?.jazzhr || {};
  const limit = Number.isInteger(cfg.detailLimit) && cfg.detailLimit > 0 ? Math.min(cfg.detailLimit, 100) : DETAIL_DEFAULT_LIMIT;
  return { fetchDetails: cfg.fetchDetails === true, detailLimit: limit };
}

/** @type {Provider} */
export default {
  id: 'jazzhr',
  detect(entry) {
    const origin = resolveOrigin(entry);
    return origin ? { url: boardUrl(origin) } : null;
  },
  async fetch(entry, ctx) {
    const origin = resolveOrigin(entry);
    if (!origin) throw new Error(`jazzhr: cannot derive public ApplyToJob board URL for ${entry.name}`);
    const board = boardUrl(origin);
    const html = await fetchTextWithRetry(ctx, board, { redirect: 'error', headers: { Accept: 'text/html' } });
    const jobs = parseJazzHRList(html, board, entry.name);
    const { fetchDetails, detailLimit } = config(entry);
    const probing = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0;
    if (fetchDetails && !probing) {
      const targets = jobs.slice(0, detailLimit);
      for (let i = 0; i < targets.length; i++) {
        if (i > 0) await sleep(DETAIL_FETCH_DELAY_MS, ctx);
        const job = targets[i];
        try {
          const detailUrl = assertJazzHRUrl(job.url);
          const detail = await fetchTextWithRetry(ctx, detailUrl, { redirect: 'error', headers: { Accept: 'text/html' } });
          parseJazzHRDetail(detail, job);
        } catch { /* the posting is good without it */ }
      }
    }
    return jobs;
  },
};

