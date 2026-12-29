// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// A careers page that an employer wrote itself, with one card for each job. One employer for each entry, and only when
// the entry asks for it:
//
//   - name: ExampleCo
//     provider: careers-page
//     careers_url: https://example.com/careers/
//     job: '<h5>(?<title>[^<]+)</h5><small>(?<place>[^<]+)</small><a href="(?<url>/jobs/[^"]+)">'
//     more: '?page={n}'   # optional: the address of page 2, 3 and so on, read until one has nothing new
//     places: { HYD: Hyderabad, BLR: Bengaluru }   # optional: what its short names mean, in "HYD/BLR"
//     place: 'London, United Kingdom'              # optional: where every job is, when only the posts say so
//
// `job` is one card. It is matched on the bare page: no scripts, styles, drawings or comments, no attribute except the
// `href` of a link, and no space beside a tag. So a new colour or class changes nothing. (?<url>…) and (?<title>…) are
// required, (?<place>…) is where the job is.
//
// The site's robots.txt (RFC 9309) is asked first. A page without one card is an error, because a page that was built
// anew looks the same as an employer without jobs.

import { robotsAllows } from '../robots-check.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { crawlDelayRefusal, paceRequests, requestPaceMs, resolveSitemapUrl, stripXmlComments } from './sitemap.mjs';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PAGES = 40;

const HIDDEN = /^(?:script|style|svg|noscript|template)$/;

/** In one pass: a broken page with thousands of open tags must not make it read the rest again for each one. @param {string} html */
export function barePage(html) {
  let inside = '';
  return stripXmlComments(html)
    .replace(/<(\/?)([a-z][a-z0-9]*)([^<>]*)>|[^<]+|</gi, (part, close, name, rest) => {
      const tag = name?.toLowerCase();
      if (inside) {
        if (close && tag === inside) inside = '';
        return '';
      }
      if (!tag) return part;
      if (HIDDEN.test(tag)) {
        if (!close && !rest.endsWith('/')) inside = tag;
        return '';
      }
      const href = tag === 'a' && rest.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      return href ? `<a href="${href[1] ?? href[2]}">` : `<${close}${tag}>`;
    })
    .replace(/\s+/g, ' ')
    .replace(/ ?(<[^<>]+>) ?/g, '$1');
}

/** @param {any} entry @returns {RegExp} */
function cardOf(entry) {
  const source = typeof entry?.job === 'string' ? entry.job : '';
  for (const group of ['url', 'title']) if (!source.includes(`(?<${group}>`)) throw new Error(`careers-page: job must have a (?<${group}>...) group`);
  try { return new RegExp(source, 'gs'); } catch (err) { throw new Error(`careers-page: job is not a valid regex (${/** @type {Error} */ (err).message})`); }
}

const words = (/** @type {string | undefined} */ html) => decodeEntities((html ?? '').replace(/<[^<>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** @param {string} place @param {Record<string, string>} [names] */
const placesOf = (place, names) => (names ? place.split('/').map((one) => names[one.trim()] ?? one.trim()).join('; ') : place);

/**
 * @param {string} html
 * @param {any} entry
 * @returns {import('./_types.js').Job[]}
 */
export function jobsOnPage(html, entry) {
  const page = resolveSitemapUrl(entry?.careers_url);
  if (!page) throw new Error('careers-page: careers_url must be a public https URL');
  const jobs = new Map();
  for (const { groups } of barePage(html).matchAll(cardOf(entry))) {
    const address = decodeEntities(groups?.url ?? '');
    const title = words(groups?.title);
    if (!title || !URL.canParse(address, page.href)) continue;
    const url = new URL(address, page.href);
    url.hash = '';
    if (url.protocol !== 'https:' || url.host !== page.host || jobs.has(url.href)) continue;
    jobs.set(url.href, { title, url: url.href, company: String(entry.name ?? '').trim(), location: placesOf(words(groups?.place), entry.places) || String(entry.place ?? '') });
  }
  return [...jobs.values()];
}

/**
 * @param {{ robotsGate?: (url: string) => Promise<{ allowed: boolean, code: string, reason: string, crawlDelay?: number | null }> }} [deps] A test passes its own, so it reads nothing from the network.
 * @returns {Provider}
 */
export function createCareersPageProvider({ robotsGate = robotsAllows } = {}) {
  return {
    id: 'careers-page',

    detect(entry) {
      const url = entry?.provider === 'careers-page' ? resolveSitemapUrl(entry.careers_url) : null;
      return url ? { url: url.href } : null;
    },

    async fetch(entry, ctx) {
      cardOf(entry); // a mistake in the entry is said before anything is read
      const url = resolveSitemapUrl(entry.careers_url)?.href;
      if (!url) throw new Error('careers-page: careers_url must be a public https URL');
      const jobs = new Map();
      let paced = ctx;
      for (let n = 1; n <= (entry.more && !ctx?.maxPages ? MAX_PAGES : 1); n++) {
        const at = n === 1 ? url : new URL(String(entry.more).replace('{n}', String(n)), url).href;
        const verdict = await robotsGate(at);
        const refusal = verdict.allowed ? crawlDelayRefusal(verdict) : `robots.txt ${verdict.reason} (${verdict.code})`;
        if (refusal) throw Object.assign(new Error(`careers-page: ${refusal}; not fetching ${at}`), { code: verdict.code });
        if (n === 1) paced = paceRequests(ctx, requestPaceMs(verdict));
        const before = jobs.size;
        for (const job of jobsOnPage(await fetchTextWithRetry(paced, at, { redirect: 'error', timeoutMs: 30_000, maxBytes: MAX_BYTES }), entry)) jobs.set(job.url, job);
        if (jobs.size === before) break;
      }
      if (!jobs.size) throw new Error(`careers-page: no job on ${url}; the page may have changed`);
      return [...jobs.values()];
    },
  };
}

/** @type {Provider} */
export default createCareersPageProvider();
