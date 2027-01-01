// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';
import { countryCodeOf, knownCity, namesPlaceOutsideHome } from './_country.mjs';
import { usStatesOf } from '../lib/location-normalize.mjs';
import { fetchJsonWithRetry, sleep } from './_http.mjs';

// Hacker News "Ask HN: Who is hiring?", for a `job_boards:` entry with `provider: hackernews`. No sign-in.
// With `startups: true` it reads the jobs that Y Combinator startups post there instead (startupJobs below).
//
// The search names the newest thread, https://hn.algolia.com/api/v1/items/<id> gives it, and each of its `children` is a
// comment with a job, often "Company | Role | Location | URL" on the first line, but in any form.
//
// The search goes by the account that posts the threads (author_whoishiring) and not by words: other stories with the
// same words can be newer, and the thread would not be found.
const SEARCH_URL =
  'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5';

/** @param {string} id */
function itemUrl(id) {
  return `https://hn.algolia.com/api/v1/items/${id}`;
}

const URL_RE = /https?:\/\/[^\s<>"')]+/g;

/** @param {string} text */
function extractUrls(text) {
  return (text.match(URL_RE) || []).map(u => {
    let trimmed = u.replace(/[.,;!?)]+$/, '');
    // `[https://…/jobs/123]`: a `]` without its `[` is not part of the address. The two of an IPv6 host stay.
    const count = (ch) => trimmed.split(ch).length - 1;
    while (trimmed.endsWith(']') && count(']') > count('[')) trimmed = trimmed.slice(0, -1);
    return trimmed;
  });
}

const JOBS_PATH_RE = /\/(?:careers?|jobs)(?:\/|$)/i;

/**
 * A page of a known job board (the list of ats-vendor.mjs), or a path with /careers or /jobs in it.
 * @param {string} raw
 */
function looksLikeJobUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (ATS_HOST_PATTERNS.some(({ test }) => test(host))) return true;
  return JOBS_PATH_RE.test(u.pathname);
}

// A template that nobody filled in.
const COMPANY_PLACEHOLDER_RE = /^[[<({]?\s*(?:company(?:\s+name)?|name)\s*[\]>)}]?$/i;

/**
 * The first field without addresses. '' for a placeholder, and then the name of the entry is used.
 * @param {string} field
 */
function cleanCompany(field) {
  const name = field
    .replace(URL_RE, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return COMPANY_PLACEHOLDER_RE.test(name) ? '' : name;
}

import { decodeEntities } from './_html-entities.mjs';
import { ATS_HOST_PATTERNS } from '../ats-vendor.mjs';

/**
 * The same as `text.replace(/<a\s[^>]*href="([^"]+)"[^>]*>.*?<\/a>/gi, (_, href) => href)`, without that pattern's cost:
 * it reads the rest of the text again for every `<a`. Here each `href="` is tried once and found by binary search.
 * As in the pattern, the last `href="` of an opening tag that has a full link behind it counts.
 *
 * @param {string} text
 * @returns {string}
 */
export function replaceAnchorsWithHref(text) {
  const positions = (re) => [...text.matchAll(re)].map((m) => m.index);
  const gts = positions(/>/g);
  const quotes = positions(/"/g);
  const closers = positions(/<\/a>/gi);
  const lineEnds = positions(/[\n\r\u2028\u2029]/g);
  const hrefs = positions(/href="/gi);
  const firstAtOrAfter = (list, pos) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const next = (list, pos) => {
    const i = firstAtOrAfter(list, pos);
    return i < list.length ? list[i] : -1;
  };
  /** @type {Map<number, {end: number, href: string} | null>} */
  const completions = new Map();
  const completion = (h) => {
    if (completions.has(h)) return completions.get(h);
    let result = null;
    const quote = next(quotes, h + 6);
    if (quote > h + 6) {
      const gt = next(gts, quote + 1);
      const closer = gt === -1 ? -1 : next(closers, gt + 1);
      const lineEnd = gt === -1 ? -1 : next(lineEnds, gt + 1);
      if (closer !== -1 && (lineEnd === -1 || lineEnd > closer)) {
        result = { end: closer + 4, href: text.slice(h + 6, quote) };
      }
    }
    completions.set(h, result);
    return result;
  };
  // The last `href="` inside this tag that has a full link behind it.
  /** @type {Map<number, {h: number, end: number, href: string} | null>} */
  const rightmost = new Map();
  const rightmostBefore = (g1) => {
    if (rightmost.has(g1)) return rightmost.get(g1);
    const g1Index = firstAtOrAfter(gts, g1);
    const previousGt = g1Index > 0 ? gts[g1Index - 1] : -1;
    let found = null;
    for (let i = firstAtOrAfter(hrefs, g1 - 5) - 1; i >= 0 && hrefs[i] > previousGt; i--) {
      const done = completion(hrefs[i]);
      if (done) {
        found = { h: hrefs[i], ...done };
        break;
      }
    }
    rightmost.set(g1, found);
    return found;
  };
  const opener = /<a\s/gi;
  let out = '';
  let from = 0;
  for (let m = opener.exec(text); m; m = opener.exec(text)) {
    const bodyStart = m.index + 3;
    const g1 = next(gts, bodyStart);
    // No later opener has one either.
    if (g1 === -1) break;
    const found = rightmostBefore(g1);
    if (found && found.h >= bodyStart) {
      out += text.slice(from, m.index) + found.href;
      from = found.end;
      opener.lastIndex = found.end;
    } else {
      opener.lastIndex = m.index + 1;
    }
  }
  return from === 0 ? text : out + text.slice(from);
}

/**
 * The address is, in this order: one in the fourth field of the first line or later, the first one that looks like a job
 * link, `fallbackUrl`. Simply the first address is often a homepage, a video or another comment.
 *
 * @param {string} text  Raw comment, may contain HTML.
 * @param {string} fallbackUrl
 * @returns {{ title: string, url: string, company: string, location: string } | null} null without a title or an address
 */
export function parseHnComment(text, fallbackUrl = '') {
  if (!text || typeof text !== 'string') return null;

  // A link becomes its address. <p>, <br> and the like become new lines, so that the text never joins the first line.
  const plain = decodeEntities(replaceAnchorsWithHref(text)
    .replace(/<\/?(?:p|br|div|li|h[1-6])\b[^>]*(>?)/gi, (tag, close) => (close ? '\n' : tag))
    .replace(/<([^>]*)(>?)/g, (tag, body, close) => (close && body ? ' ' : tag)))
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = plain.split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;

  const firstLine = lines[0];
  if (!firstLine) return null;

  const parts = firstLine.split('|').map(p => p.trim());

  let company = '';
  let location = '';

  if (parts.length >= 3) {
    company = cleanCompany(parts[0]);
    // Some people write the address into the field of the place.
    location = parts[2].replace(/https?:\/\/\S+/g, '').trim();
  } else if (parts.length === 2) {
    company = cleanCompany(parts[0]);
  }

  const title = firstLine.replace(/https?:\/\/[^\s]+/g, '').replace(/\s{2,}/g, ' ').trim();
  if (!title) return null;

  const url = extractUrls(parts.slice(3).join(' '))[0]
    || extractUrls(plain).find(looksLikeJobUrl)
    || fallbackUrl;
  if (!url) return null;

  return { title, url, company, location };
}

/** @param {unknown} data  Parsed Algolia search response. */
export function resolveLatestThreadId(data) {
  if (!data || typeof data !== 'object') return null;
  const hits = /** @type {any} */ (data).hits;
  if (!Array.isArray(hits) || hits.length === 0) return null;

  // The newest comes first.
  const RE = /ask\s+hn[:\s]+who\s+is\s+hiring/i;
  for (const hit of hits) {
    if (hit && typeof hit.objectID === 'string' && typeof hit.title === 'string') {
      if (RE.test(hit.title)) return hit.objectID;
    }
  }
  return null;
}

// The open API of Hacker News (https://github.com/HackerNews/API). `jobstories` has up to 200 ids, and each id is one more request.
const API = 'https://hacker-news.firebaseio.com/v0';
const MOST_STORIES = 200;
const AT_ONCE = 4;
const PAUSE_MS = 250;
const MAX_AGE_MS = 60 * 86_400_000;

const OFTEN_NAMED = /\b(?:remote(?:ly)?|hybrid|on-?site|in-(?:person|office)|SF|Bay Area|NYC|US|UK|EU|Europe|Latam)\b/i;
/** @param {string} text */
const namesPlace = (text) => OFTEN_NAMED.test(text) || namesPlaceOutsideHome(text, new Set())
  || text.split(/,|[/&]|\b(?:or|and)\b/).map((part) => part.trim())
    .some((part) => knownCity(part) || usStatesOf(part).length || (part.length > 2 && countryCodeOf(part))); // ML is Mali, and AI Anguilla

/**
 * "Acme (YC S21) Is Hiring a Founding Engineer in SF" is the job of a founding engineer at Acme, in SF. Without a role the
 * title stays whole, so that it is never one that somebody made up.
 *
 * @param {string} headline
 * @returns {{ company: string, title: string, location: string } | null} null when it does not say that a company hires
 */
export function parseStartupHeadline(headline) {
  const text = decodeEntities(headline).replace(/\s+/g, ' ').trim();
  const [name, ...rest] = text.split(/\s*\([^()]*\bYC\b[^()]*\)\s*|\s+(?=is hiring\b)/i);
  const company = name.replace(/\s*\(.*$|\s+[–—-]\s.*$/, '');
  const said = rest.join(' ');
  if (!company || !said) return null;
  let title = said.replace(/^.*?\b(?:hiring|looking for|seeks|seeking|needs)\b/i, '').replace(/^[\s:–—-]*(?:for\s+)?(?:(?:an?|the|our)\s+)?/i, '')
    .replace(/(?:^|\s)to\s[^()[\]]*?(?=(?:\s*[([][^()[\]]+[)\]])?$)/i, ''); // what the work is for: "a Growth Lead to test new channels"
  const places = [];
  title = title.replace(/\s*[([]([^()[\]]+)[)\]]$/, (all, inside) => (namesPlace(inside) ? (places.push(inside), '') : all));
  title = title.replace(/(?:^|\s+)in\s+(?:the\s+)?(\p{Lu}(?:(?!\sin\s)[^()[\]–—])*)$/u, (all, place) => (namesPlace(place) ? (places.unshift(place), '') : all)).trim(); // "in Healthcare" is no place
  return { company, title: title.replace(/^[a-z](?=[a-z]*\b)/, (first) => first.toUpperCase()) || text, location: places.join(', ') };
}

/** One item of the API as a job, or nothing. @param {any} item */
function startupJob(item) {
  if (item?.type !== 'job' || item.dead || item.deleted || typeof item.title !== 'string') return [];
  const parsed = parseStartupHeadline(item.title);
  if (!parsed) return [];
  const url = /^https?:\/\//i.test(item.url ?? '') ? item.url : `https://news.ycombinator.com/item?id=${Number(item.id)}`;
  return [{ ...parsed, url, postedAt: toEpochMs(item.time) }];
}

/**
 * Many of these links lead to ycombinator.com or workatastartup.com, which keep software out. Nothing here opens a link, and
 * the scan leaves such a job out. The open job index has it too, and agent/links.mjs shows it from there for the person to open.
 * @param {import('./_types.js').Context} ctx
 */
async function startupJobs(ctx) {
  const ids = await fetchJsonWithRetry(ctx, `${API}/jobstories.json`, { redirect: 'error' });
  if (!Array.isArray(ids)) throw new Error(`hackernews: expected a list of job stories, got: ${ids === null ? 'null' : typeof ids}`);
  const newest = ids.filter(Number.isInteger).sort((a, b) => b - a).slice(0, MOST_STORIES);
  const oldest = Date.now() - MAX_AGE_MS;
  const jobs = [];
  for (let i = 0; i < newest.length; i += AT_ONCE) {
    if (i > 0) await sleep(PAUSE_MS, ctx);
    const items = await Promise.all(newest.slice(i, i + AT_ONCE).map((id) => fetchJsonWithRetry(ctx, `${API}/item/${id}.json`, { redirect: 'error' })));
    const young = items.filter((item) => (toEpochMs(item?.time) ?? 0) >= oldest);
    jobs.push(...young.flatMap(startupJob));
    if (items.some(Boolean) && !young.length) break;
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'hackernews',

  async fetch(entry, ctx) {
    if (/** @type {any} */ (entry).startups === true) return startupJobs(ctx);
    const searchData = await ctx.fetchJson(SEARCH_URL, { redirect: 'error' });
    const threadId = resolveLatestThreadId(searchData);
    if (!threadId) {
      throw new Error('hackernews: could not find "Ask HN: Who is hiring?" thread in search results');
    }

    const threadHnUrl = `https://news.ycombinator.com/item?id=${threadId}`;

    const item = await ctx.fetchJson(itemUrl(threadId), { redirect: 'error' });
    if (!item || typeof item !== 'object') {
      throw new Error(`hackernews: unexpected item response for thread ${threadId}`);
    }

    const children = /** @type {any} */ (item).children;
    if (!Array.isArray(children)) return [];

    const jobs = [];
    for (const child of children) {
      if (!child || child.deleted || child.dead) continue;
      const text = typeof child.text === 'string' ? child.text : '';
      if (!text.trim()) continue;

      // Without a link of its own a post gets the address of its comment. With the thread's address all such posts would count
      // as one job, so a post whose id cannot be used is left out, and only a comment without any id gets the thread's.
      let encodedCommentId = null;
      let unusableId = false;
      for (const candidate of [child.id, child.objectID]) {
        if (candidate == null || candidate === '') continue;
        const usable = (typeof candidate === 'string') || (typeof candidate === 'number' && Number.isFinite(candidate));
        const encoded = usable ? safeEncodeURIComponent(String(candidate)) : null;
        if (encoded) { encodedCommentId = encoded; break; }
        unusableId = true;
      }
      const fallbackUrl = encodedCommentId
        ? `https://news.ycombinator.com/item?id=${encodedCommentId}`
        : threadHnUrl;
      const parsed = parseHnComment(text, fallbackUrl);
      if (parsed && !encodedCommentId && unusableId && parsed.url === threadHnUrl) continue;
      if (!parsed) continue;

      jobs.push({
        title: parsed.title,
        url: parsed.url,
        company: parsed.company || (entry.name || 'HN Hiring'),
        location: parsed.location,
        ...(child.created_at ? { postedAt: toEpochMs(child.created_at) } : {}),
      });
    }

    return jobs;
  },
};
