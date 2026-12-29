// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// JazzHR: the public career page `https://<tenant>.applytojob.com/apply`, one employer per entry. There is no list of
// tenants, so scan-ats-full.mjs cannot search them all.
//
// All postings are in the HTML of that one page, without a date.

import { fetchTextWithRetry } from './_http.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { entryUrls } from './_safe-url.mjs';

const HOST_RE = /^[a-z0-9][a-z0-9-]*\.applytojob\.com$/i;
const MAX_JOBS = 1000; // no single employer has this many

/** `https://<tenant>.applytojob.com` for an entry. Only the host name comes from it, so a path or a port does no harm. */
function resolveOrigin(entry) {
  for (const parsed of entryUrls(entry)) {
    if (!HOST_RE.test(parsed.hostname)) continue;
    return `https://${parsed.hostname}`;
  }
  return null;
}

const boardUrl = (origin) => `${origin}/apply`;

function clean(value) {
  return htmlToText(typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();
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
    // A board without jobs still has the parts of a board.
    if (!jobs.length && !/jobs-list|resumator/i.test(html)) throw new Error('jazzhr: the page is not a job board');
    return jobs;
  },
};

