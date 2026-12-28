// @ts-check
import { tagText } from './_html-entities.mjs';
import { fetchTextWithRetry, resolveDefaultTimeoutMs, sleep } from './_http.mjs';
import { isWorkModelOnly } from './greenhouse.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { SUBDOMAIN_RESERVED_LABELS } from '../lib/ats-board-url.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl, httpsLink } from './_safe-url.mjs';
import { maxPagesOf } from './_config-utils.mjs';
/** @typedef {import('./_types.js').Provider} Provider */

// Teamtailor: the public RSS feed of one employer, no sign-in.
//   GET https://<slug>.teamtailor.com/jobs.rss[?offset=N]
//
// - The feed gives 100 postings at a time. `?page=` is ignored, and nobody knows how far `per_page` is honoured, so the
//   walk uses `?offset=` with the normal page size, and a short page is the end.
// - A page that is no whole <channel> (an error page with a 200, a body cut off) is a failed page, not a short one.
// - The walk ends itself before the scan's limit of 5 minutes for a board, because that limit throws away every page read.
// - Many employers have the same feed on their own domain. It is read only when the entry says `provider: teamtailor`.
//   Links of postings are often on that domain too: they are shown, never requested.

const TEAMTAILOR_HOST_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.teamtailor\.com$/i;
// The company's own hosts, not tenants. app.teamtailor.com/jobs.rss answers 200 with a page.
const VENDOR_SHELL_LABELS = new Set(SUBDOMAIN_RESERVED_LABELS.teamtailor);

const assertFeedUrl = (/** @type {string} */ url, explicit = false) => assertTrustedUrl(url, 'teamtailor', (host) => explicit || TEAMTAILOR_HOST_RE.test(host), '<slug>.teamtailor.com (or set "provider: teamtailor" to use a branded careers domain)');

// Any path on the host becomes /jobs.rss.
/**
 * @param {import('./_types.js').PortalEntry} entry
 * @param {{ explicit?: boolean }} [opts]
 */
function resolveFeedUrl(entry, { explicit = false } = {}) {
  const raw = entry?.api || entry?.careers_url || '';
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!explicit) {
    const tenant = TEAMTAILOR_HOST_RE.exec(parsed.hostname);
    if (!tenant || VENDOR_SHELL_LABELS.has(tenant[1].toLowerCase())) return null;
  }
  return `https://${parsed.hostname}/jobs.rss`;
}

const PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 20; // 2,000 postings
const MAX_PAGES_CAP = 100; // the most an entry can ask for
const INTER_PAGE_DELAY_MS = 250;
// The walk is over by then: 50 s before the 5 minutes that a board gets.
const WALK_END_MS = 5 * 60_000 - 50_000;
// As in _http.mjs: two retries, each after a wait of at most 32 s.
const RETRIES = 2;
const RETRY_WAIT_CAP_MS = 32_000;

function fallbackCompany(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Teamtailor';
}

/** @type {Provider} */
export default {
  id: 'teamtailor',

  detect(entry) {
    const url = resolveFeedUrl(entry, { explicit: false });
    return url ? { url } : null;
  },

  async fetch(entry, ctx) {
    const explicit = entry?.provider === 'teamtailor';
    const feedUrl = resolveFeedUrl(entry, { explicit });
    if (!feedUrl) throw new Error(`teamtailor: cannot derive jobs.rss URL for ${fallbackCompany(entry)}`);
    assertFeedUrl(feedUrl, explicit);
    const company = fallbackCompany(entry);
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // A probe of verify-portals.mjs asks for one page. Kept apart from maxPages, so that it is never reported as a cut.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pagesToFetch = Math.min(maxPages, ctxCap);

    const jobs = [];
    const seen = new Set();
    const seenItems = new Set(); // counted before any row is left out
    // A page starts only when one attempt still ends in time, and gets retries only when three attempts and two waits do.
    const attemptMs = resolveDefaultTimeoutMs(process.env.CALLBACK_HTTP_TIMEOUT_MS);
    const budgetMs = WALK_END_MS - attemptMs;
    const retryUntilMs = WALK_END_MS - (RETRIES + 1) * attemptMs - RETRIES * RETRY_WAIT_CAP_MS;
    const startedAt = Date.now();
    // 'complete', 'cap' (a full page and no pages left), 'offset-ignored' (a full page of postings we have), 'time-budget' or
    // 'fetch-error'.
    let stopReason = 'complete';
    let page = 0;
    for (; page < pagesToFetch; page++) {
      if (page > 0) {
        if (Date.now() - startedAt >= budgetMs) {
          stopReason = 'time-budget';
          break;
        }
        await sleep(INTER_PAGE_DELAY_MS, ctx);
      }
      const pageUrl = page === 0 ? feedUrl : `${feedUrl}?offset=${page * PAGE_SIZE}`;
      const lastStretch = Date.now() - startedAt >= retryUntilMs;
      let text;
      try {
        text = await fetchTextWithRetry(ctx, pageUrl, { redirect: 'error' }, lastStretch ? { retries: 0 } : {});
        if (!isWholeChannel(text)) {
          throw new Error(`teamtailor: ${pageUrl} is not a complete RSS feed (no closed <channel> in the response)`);
        }
      } catch (err) {
        // The first page, or any page of a probe, throws as it is. A later one keeps what was read.
        if (page === 0 || Number.isFinite(ctxCap)) throw err;
        console.error(`⚠️  teamtailor: ${company} truncated at page ${page + 1} of ${maxPages} (${jobs.length} jobs): ${err.message}`);
        stopReason = 'fetch-error';
        break;
      }
      // Rows as they came: a short page is the end, whatever the parser left out.
      const items = rawItems(text);
      for (const job of parseTeamtailorFeed(text, company)) {
        // The feed can move during the walk, so a posting can come twice.
        if (seen.has(job.url)) continue;
        seen.add(job.url);
        jobs.push(job);
      }
      if (items.length < PAGE_SIZE) break;
      // Also by the rows as they came, so that a page of rows without a link or title is not taken for a repeat.
      const repeated = items.every((item) => seenItems.has(item));
      for (const item of items) seenItems.add(item);
      if (repeated) {
        stopReason = 'offset-ignored';
        break;
      }
    }
    // A probe that stops at its own limit is not a cut.
    if (page === pagesToFetch && maxPages < ctxCap) stopReason = 'cap';

    if (stopReason === 'cap') {
      const advice = maxPages < MAX_PAGES_CAP
        ? 'raise max_pages on this entry for more'
        : `the hard ceiling of ${MAX_PAGES_CAP} pages was reached`;
      console.error(`⚠️  teamtailor: ${company} truncated at max_pages=${maxPages} (${jobs.length} jobs) — ${advice}`);
      markTruncated(jobs, 'page-cap', { fetched: jobs.length });
    } else if (stopReason === 'time-budget') {
      console.error(`⚠️  teamtailor: ${company} stopped at page ${page} of ${maxPages} after its ${Math.round(budgetMs / 1000)} s time budget (${jobs.length} jobs read, the rest of the board was not reached)`);
      markTruncated(jobs, 'time-budget', { fetched: jobs.length });
    } else if (stopReason === 'fetch-error') {
      markTruncated(jobs, 'fetch-error', { fetched: jobs.length });
    } else if (stopReason === 'offset-ignored') {
      console.error(`⚠️  teamtailor: ${company} ignored ?offset= (page ${page + 1} repeated earlier postings), so only the first ${jobs.length} jobs were read`);
      markTruncated(jobs, 'offset-ignored', { fetched: jobs.length });
    }
    return jobs;
  },
};

// Two tests and not one pattern over the whole body, which would be slow on a large page.
function isWholeChannel(xml) {
  if (typeof xml !== 'string') return false;
  return /<channel\b[^>]*\/>/i.test(xml) || (/<channel\b/i.test(xml) && /<\/channel\s*>/i.test(xml));
}

// One text for each item: its link, or all of it when it has none.
function rawItems(xml) {
  if (typeof xml !== 'string') return [];
  const out = [];
  for (const m of xml.matchAll(/<item\b[^>]*?(?:\/>|>[\s\S]*?<\/item>)/gi)) {
    out.push(tagText(m[0], 'link') || m[0]);
  }
  return out;
}

// Each <tt:location> is one place and is read alone: an empty tag (`<tt:city/>`) would otherwise read on into the next.
function resolvePlaces(item) {
  const places = [];
  for (const [, block] of item.matchAll(/<tt:location\b[^>]*>([\s\S]*?)<\/tt:location>/gi)) {
    const place = [tagText(block, 'tt:city'), tagText(block, 'tt:country')].filter(Boolean).join(', ');
    if (place && !places.includes(place)) places.push(place);
  }
  return places;
}

// `remoteStatus` is `fully` or `temporary` for remote work, also on postings that name a city.
function resolveLocation(item, places) {
  const status = tagText(item, 'remoteStatus').toLowerCase();
  const remote = (status === 'fully' || status === 'temporary') && !places.some((p) => /\bremote\b/i.test(p));
  return [...places, remote ? 'Remote' : ''].filter(Boolean).join(' · ');
}

/**
 * An item has `<title>`, `<link>`, `<pubDate>`, sometimes `<remoteStatus>`, and one `<tt:location>` for each place. The
 * employer is not in it, so the name of the entry is used.
 *
 * @param {string} xml
 * @param {string} [defaultCompany]
 * @returns {Array<{title: string, url: string, company: string, location: string, locations?: string[], postedAt?: number}>}
 */
export function parseTeamtailorFeed(xml, defaultCompany = 'Teamtailor') {
  if (typeof xml !== 'string') return [];
  const company = typeof defaultCompany === 'string' && defaultCompany.trim() ? defaultCompany.trim() : 'Teamtailor';
  const jobs = [];
  const blocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];

  for (const item of blocks) {
    // Any host: the link is often on the employer's own domain.
    const url = httpsLink(tagText(item, 'link'));
    if (!url) continue;

    const title = tagText(item, 'title');
    if (!title) continue;

    const postedAt = toEpochMs(tagText(item, 'pubDate'));
    const places = resolvePlaces(item);
    // `locations` holds places only: "Remote" stays in the text of `location`.
    const locations = places.filter((p) => !isWorkModelOnly(p));
    const job = {
      title,
      company,
      location: resolveLocation(item, places),
      url,
      ...(locations.length > 0 ? { locations } : {}),
    };
    if (postedAt !== undefined) job.postedAt = postedAt;
    jobs.push(job);
  }

  return jobs;
}
