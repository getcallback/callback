// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// InRecruiting (Zucchetti, formerly Intervieweb), common in Italy: `https://<tenant>.intervieweb.it`, one employer per entry.
//
// `/{lang}/career` has the first 15 jobs in its HTML. More come from a POST to the URL in its hidden `#url-for-announces`
// input (`/app.php?opmode=guest&module=newcareer&ajax=1&IdAzienda=…&CSRFToken=…&CSRFHash=…`) with
// `act1=vacancyListCareer`, the page's `section` token and `page=N`. It answers `{"success":true,"data":"<html>"}` with
// the same cards.
//
// What is read from the HTML:
//   - the link `https://<tenant>.intervieweb.it/jobs/<slug>-<id>/<lang>/` around the `<h3>` title;
//   - the `mi-location_on` icon before the place (the title of that span is translated, the class is not);
//   - `researchAnnounces(N, '<order>')` on `pagination_next`, which names the next page.
//
// The cards have no date. "Azienda" on a card can be a subsidiary, so `company` is the name of the entry.

import { fetchTextWithRetry, sleep } from './_http.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { maxPagesOf } from './_config-utils.mjs';

const INRECRUITING_HOST_RE = /^[a-z0-9][a-z0-9-]*\.intervieweb\.it$/;

/** Hosts of the vendor that are no career site. */
const NON_TENANT_HOSTS = new Set(['inrecruiting.intervieweb.it', 'www.intervieweb.it']);

const DEFAULT_LANG = 'it';

/** Of 15 jobs each. */
const DEFAULT_MAX_PAGES = 40;

/** The limit for `max_pages` of an entry. */
const MAX_PAGES_CAP = 200;

/** The usual pause between two pages of a board. */
const INTER_PAGE_DELAY_MS = 200;

/** One card: the posting link around the title. */
const CARD_RE =
  /<a[^>]+href=["'](https:\/\/[a-z0-9-]+\.intervieweb\.it\/jobs\/[^"'#?]+)["'][^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/gi;

/** Any posting link, the sign that this is still a list. */
const POSTING_LINK_RE = /href=["']https:\/\/[a-z0-9-]+\.intervieweb\.it\/jobs\/[^"']+-\d+\/[a-z]{2}\/?["']/i;

/** The place after the location icon, without the label for screen readers. */
const LOCATION_RE =
  /mi-location_on[\s\S]*?<\/i>\s*(?:<span[^>]*sr-only[^>]*>[\s\S]*?<\/span>)?([\s\S]*?)<\/span>/i;

const ANNOUNCES_URL_RE = /id=["']url-for-announces["'][^>]*value=["']([^"']+)["']/i;
const SECTION_RE = /['"]section['"]\s*:\s*['"]([A-Za-z0-9_-]+)['"]/;
const NEXT_PAGE_RE = /pagination_next["'][^>]*onclick=["']researchAnnounces\(\s*(\d+)\s*,\s*'([a-z_]+)'/i;

/** @param {string} fragment */
function visibleText(fragment) {
  return decodeEntities(String(fragment ?? '').replace(/<([^>]*)(>?)/g, (tag, body, close) => (close && body ? ' ' : tag)))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The company's host and the language of its career page (`/en/career` is `en`, the default is `it`).
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {{ host: string, origin: string, lang: string } | null}
 */
export function resolveTenant(entry) {
  const rawApi = typeof entry?.api === 'string' ? entry.api : '';
  const rawCareers = typeof entry?.careers_url === 'string' ? entry.careers_url : '';
  const raw = (rawApi || rawCareers).trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!INRECRUITING_HOST_RE.test(host) || NON_TENANT_HOSTS.has(host)) return null;
  // `/it/career` → it; a posting link `/jobs/<slug>/en/` → en.
  const langMatch = /^\/([a-z]{2})\/career\b/.exec(parsed.pathname)
    ?? /^\/jobs\/[^/]+\/([a-z]{2})\/?$/.exec(parsed.pathname);
  const lang = langMatch ? langMatch[1] : DEFAULT_LANG;
  return { host, origin: `https://${host}`, lang };
}

/**
 * The cards in a piece of HTML. A posting on another host is dropped.
 * @param {string} html
 * @param {string} host
 * @returns {{ title: string, url: string, location: string }[]}
 */
function parseCards(html, host) {
  const source = String(html ?? '');
  /** @type {{ url: string, title: string, start: number, end: number }[]} */
  const cards = [];
  CARD_RE.lastIndex = 0;
  let m;
  while ((m = CARD_RE.exec(source)) !== null) {
    if (cards.length > 0) cards[cards.length - 1].end = m.index;
    cards.push({ url: decodeEntities(m[1]), title: visibleText(m[2]), start: m.index, end: source.length });
  }

  /** @type {{ title: string, url: string, location: string }[]} */
  const rows = [];
  for (const card of cards) {
    let url;
    try {
      url = new URL(card.url);
    } catch {
      continue;
    }
    if (url.hostname !== host) continue;
    if (!card.title) continue;
    const loc = LOCATION_RE.exec(source.slice(card.start, card.end));
    rows.push({ title: card.title, url: url.href, location: loc ? visibleText(loc[1]) : '' });
  }
  return rows;
}

/**
 * Throws when the page links postings but none could be read, because [] would look like a board without jobs.
 * @param {string} html
 * @param {string} url
 */
function assertParsedSomething(html, url) {
  if (!POSTING_LINK_RE.test(String(html ?? ''))) return;
  throw new Error(`inrecruiting: ${url} still links postings but none could be parsed — the career page markup changed`);
}

/**
 * What the further pages need: the address (only on this host and at `/app.php`) and the `section` token.
 * @param {string} html
 * @param {string} host
 * @returns {{ announcesUrl: string, section: string } | null}
 */
function parsePagingConfig(html, host) {
  const source = String(html ?? '');
  const urlMatch = ANNOUNCES_URL_RE.exec(source);
  const sectionMatch = SECTION_RE.exec(source);
  if (!urlMatch || !sectionMatch) return null;
  let parsed;
  try {
    parsed = new URL(decodeEntities(urlMatch[1]));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== host || parsed.pathname !== '/app.php') return null;
  return { announcesUrl: `https://${host}/app.php${parsed.search}`, section: sectionMatch[1] };
}

/**
 * The next page and its sort order, or null on the last page.
 * @param {string} html
 * @returns {{ page: number, order: string } | null}
 */
function parseNextPage(html) {
  const m = NEXT_PAGE_RE.exec(String(html ?? ''));
  return m ? { page: Number(m[1]), order: m[2] } : null;
}

/**
 * The HTML of a further page. Anything but `{success: true, data: string}` is a broken answer, not an empty page.
 * @param {string} text
 * @returns {string}
 */
export function parsePageResponse(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('inrecruiting: pagination response is not JSON');
  }
  if (!json || typeof json !== 'object' || json.success !== true || typeof json.data !== 'string') {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`inrecruiting: unexpected pagination response — expected {success: true, data}, got: [${got}]`);
  }
  return json.data;
}

/** @type {Provider} */
export default {
  id: 'inrecruiting',

  detect(entry) {
    const tenant = resolveTenant(entry);
    return tenant ? { url: `${tenant.origin}/${tenant.lang}/career` } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) throw new Error(`inrecruiting: cannot derive a <tenant>.intervieweb.it career URL for ${entry.name}`);
    const careerUrl = `${tenant.origin}/${tenant.lang}/career`;

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // The health probe of verify-portals.mjs sets ctx.maxPages: 1. Its cap must not give the "raise max_pages" warning.
    const probing = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0;
    const pagesToFetch = Math.min(maxPages, probing ? ctx.maxPages : Infinity);

    // Not caught: a career page that fails is a broken board, not an empty one.
    const html = await fetchTextWithRetry(ctx, careerUrl, { redirect: 'error' });
    const firstRows = parseCards(html, tenant.host);
    if (firstRows.length === 0) {
      assertParsedSomething(html, careerUrl);
      if (!ANNOUNCES_URL_RE.test(html)) {
        throw new Error(`inrecruiting: ${careerUrl} is not an InRecruiting career page (no vacancy list found)`);
      }
      return [];
    }

    const jobs = [];
    const seen = new Set();
    const push = (rows) => {
      let fresh = 0;
      for (const row of rows) {
        if (seen.has(row.url)) continue;
        seen.add(row.url);
        fresh++;
        jobs.push({ title: row.title, url: row.url, company: entry.name, location: row.location });
      }
      return fresh;
    };
    push(firstRows);

    // 'complete', 'cap' (a next page was still linked) or 'fetch-error'.
    let stopReason = 'complete';
    let next = parseNextPage(html);
    const paging = next ? parsePagingConfig(html, tenant.host) : null;
    if (next && !paging) {
      console.error(`⚠️  inrecruiting: ${entry.name} links more pages but its paging config was not found — kept page 1 only`);
      stopReason = 'fetch-error';
      next = null;
    }

    let fetched = 1;
    while (next && paging) {
      if (fetched >= pagesToFetch) {
        if (!probing) stopReason = 'cap';
        break;
      }
      await sleep(INTER_PAGE_DELAY_MS, ctx);
      const body = new URLSearchParams({
        act1: 'vacancyListCareer',
        section: paging.section,
        order: next.order,
        page: String(next.page),
        country: '',
        region: '',
        function: '',
        project: '',
        text: '',
        division: '',
        company: '',
      }).toString();
      let pageHtml;
      try {
        const text = await fetchTextWithRetry(ctx, paging.announcesUrl, {
          method: 'POST',
          redirect: 'error',
          headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
          body,
        });
        pageHtml = parsePageResponse(text);
      } catch (err) {
        // A probe needs the rejection unwrapped (ProbePageBudgetReached).
        if (probing) throw err;
        console.error(`⚠️  inrecruiting: ${entry.name} truncated at page ${next.page} (${jobs.length} jobs): ${err.message}`);
        stopReason = 'fetch-error';
        break;
      }
      fetched++;
      const rows = parseCards(pageHtml, tenant.host);
      if (rows.length === 0) {
        // The page may link postings that could not be read. Keep the pages before it.
        try {
          assertParsedSomething(pageHtml, paging.announcesUrl);
        } catch (err) {
          if (probing) throw err;
          console.error(`⚠️  inrecruiting: ${entry.name} truncated at page ${next.page} (${jobs.length} jobs): ${err.message}`);
          stopReason = 'fetch-error';
        }
        break;
      }
      // A page that only repeats postings is not the end, because a later one can have new ones. A server that ignores `page`
      // is caught below.
      push(rows);
      const following = parseNextPage(pageHtml);
      // A pager pointing backwards or at itself would loop forever.
      next = following && following.page > next.page ? following : null;
    }

    if (stopReason === 'cap') {
      console.error(`⚠️  inrecruiting: ${entry.name} truncated at max_pages=${maxPages} (${jobs.length} jobs) — raise max_pages on this entry for more`);
    }
    if (stopReason === 'cap' || stopReason === 'fetch-error') {
      /** @type {any} */ (jobs).inrecruitingTruncated = true;
      markTruncated(jobs, stopReason === 'cap' ? 'page-cap' : stopReason, { fetched: jobs.length });
    }

    return jobs;
  },
};
