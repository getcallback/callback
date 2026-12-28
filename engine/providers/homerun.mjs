// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Homerun: the public Atom feed of one employer, `https://feed.homerun.co/<slug>`. The slug is the subdomain of the careers
// site (`<slug>.homerun.co`). One request returns the whole board.
//
// A careers site on the company's own domain does not show the slug. Such an entry needs the feed URL as `api:`, which the
// careers page links.
//
//   <feed xmlns="http://www.w3.org/2005/Atom"> ... <entry>
//     <author><name>Acme</name></author>
//     <title type="text">Backend Engineer</title>
//     <link rel="alternate" type="text/html" href="https://acme.homerun.co/backend-engineer"></link>
//     <id>job_…</id>
//     <description type="html"><![CDATA[<p>…</p>]]></description>
//     <location><name>Amsterdam</name></location>
//     <salary_indication>€60000.00 to €70000.00 per year</salary_indication>
//     <updated>2026-09-29 15:07:45</updated>
//   </entry>
//
// An employer without open jobs has the same <feed> with no <entry>. Links can be on the company's own domain, so their host
// is not checked. They are never fetched. The location is free text (`Remote-<City>`, a timezone) and stays as written.

import { attrsOf } from './_html-attrs.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { compensationCurrency, compensationPeriod, parseAnnualCompensation } from './_salary-text.mjs';
import { toEpochMs } from './_dates.mjs';
import { httpsLink } from './_safe-url.mjs';

const FEED_HOST = 'feed.homerun.co';

// One DNS label, so nothing in it can change the path.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const TENANT_HOST_RE = /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.homerun\.co$/i;

// Homerun's own, never an employer.
const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'feed', 'help', 'static', 'cdn', 'api', 'developers', 'blog', '404']);

// Where feed.homerun.co sends an unknown slug.
const NOT_FOUND_LOCATION_RE = /^https:\/\/404\.homerun\.co\//i;

/**
 * The feed URL of an entry. Only the slug comes from the entry.
 * @param {any} entry
 * @returns {string | null}
 */
export function resolveHomerunFeedUrl(entry) {
  const raw = entry?.api || entry?.careers_url;
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  let slug = '';
  if (host === FEED_HOST) {
    slug = parsed.pathname.split('/')[1] || '';
  } else {
    const m = host.match(TENANT_HOST_RE);
    if (!m || RESERVED_SUBDOMAINS.has(m[1])) return null;
    slug = m[1];
  }
  if (!SLUG_RE.test(slug)) return null;
  return `https://${FEED_HOST}/${slug.toLowerCase()}`;
}

/** @type {Provider} */
export default {
  id: 'homerun',

  detect(entry) {
    const url = resolveHomerunFeedUrl(entry);
    return url ? { url } : null;
  },

  async fetch(entry, ctx) {
    const feedUrl = resolveHomerunFeedUrl(entry);
    if (!feedUrl) {
      throw new Error(`homerun: cannot derive the feed URL for ${entry?.name} — use a <slug>.homerun.co careers_url, or set api: to the https://${FEED_HOST}/<slug> feed the careers page links`);
    }
    let xml;
    try {
      xml = await ctx.fetchText(feedUrl, { redirect: 'manual' }); // only to read where a 3xx points, it is never followed
    } catch (err) {
      if (typeof err?.status === 'number' && err.status >= 300 && err.status < 400) {
        const tenantMissing = NOT_FOUND_LOCATION_RE.test(String(err.location || ''));
        const named = new Error(`homerun: ${feedUrl} redirected (${err.status} -> ${err.location})${tenantMissing ? ' — no such tenant' : ''}`);
        if (tenantMissing) /** @type {any} */ (named).status = 404;
        throw named;
      }
      throw err;
    }
    return parseHomerunFeed(xml, entry?.name);
  },
};

// The HTML in a CDATA section can hold a <title> or a <location> of its own, so it is hidden while the tags are read.
/** @param {string} block */
function maskCdata(block) {
  /** @type {string[]} */
  const parts = [];
  const masked = block.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner) => {
    parts.push(inner);
    return `\u0000${parts.length - 1}\u0000`;
  });
  return { masked, parts };
}

/**
 * The text of the first <tag>: a CDATA section as it is, anything else decoded.
 * @param {string} masked @param {string[]} parts @param {string} tag
 */
function tagText(masked, parts, tag) {
  const m = masked.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  const cdata = m[1].match(/^\s*\u0000(\d+)\u0000\s*$/);
  if (cdata) return (parts[Number(cdata[1])] ?? '').trim();
  return decodeEntities(m[1].replace(/\u0000(\d+)\u0000/g, (_, i) => parts[Number(i)] ?? '')).trim();
}

/** @param {string} masked */
function linkHref(masked) {
  const links = (masked.match(/<link(?=[\s/>])[^>]*>/gi) || []).map(attrsOf);
  const alternate = links.find((a) => (a.rel || '').toLowerCase() === 'alternate') || links[0];
  return alternate?.href ? decodeEntities(alternate.href).trim() : '';
}

/**
 * Free text: `€60000.00 to €70000.00 per year`, `€75000.00 per year`, `N/A`. Only pay per year is kept.
 * @param {string} text
 * @returns {{min: number, max: number, currency?: string} | undefined}
 */
export function parseHomerunSalary(text) {
  if (!text || compensationPeriod(text) !== 'annual') return undefined;
  const amount = parseAnnualCompensation(text.replace(/\s+to\s+/i, ' - '));
  if (!amount || !(amount.max > 0)) return undefined;
  const currency = compensationCurrency(text);
  return { min: amount.min, max: amount.max, ...(currency ? { currency } : {}) };
}

/**
 * Parse the feed. No `<entry>` is an empty board. Entries that are not closed, or none that can be read, throw. One entry
 * without a title or an https link is dropped.
 *
 * @param {unknown} xml
 * @param {unknown} [companyName] - without it, the <author><name> of the entry is used
 * @returns {import('./_types.js').Job[]}
 */
export function parseHomerunFeed(xml, companyName) {
  if (typeof xml !== 'string') {
    throw new Error(`homerun: unexpected response — expected an Atom <feed>, got: ${typeof xml}`);
  }
  // Hidden in the whole document first, so an `</entry>` inside a description ends nothing.
  const { masked: doc, parts } = maskCdata(xml);
  if (!/<feed\b/i.test(doc)) {
    throw new Error(`homerun: unexpected response — expected an Atom <feed>, got: ${xml.length} chars, no <feed>`);
  }
  // A cut answer would pass as a short or empty board.
  if (!/<\/feed\s*>/i.test(doc)) {
    throw new Error(`homerun: truncated response — <feed> has no closing </feed> (${xml.length} chars)`);
  }
  const configured = typeof companyName === 'string' ? companyName.trim() : '';
  const blocks = doc.match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi) || [];
  // An open <entry> matches nothing or runs into the next one, and the board would look shorter.
  const opened = (doc.match(/<entry\b/gi) || []).length;
  if (opened !== blocks.length) {
    throw new Error(`homerun: malformed feed — ${opened} <entry> tags but ${blocks.length} closed entries`);
  }
  /** @type {import('./_types.js').Job[]} */
  const jobs = [];

  for (const masked of blocks) {
    const title = tagText(masked, parts, 'title');
    const url = httpsLink(linkHref(masked));
    if (!title || !url) continue;

    const author = masked.match(/<author\b[^>]*>([\s\S]*?)<\/author>/i);
    const location = masked.match(/<location\b[^>]*>([\s\S]*?)<\/location>/i);
    /** @type {import('./_types.js').Job} */
    const job = {
      title,
      url,
      company: configured || (author ? tagText(author[1], parts, 'name') : ''),
      location: location ? tagText(location[1], parts, 'name') : '',
    };
    const postedAt = toEpochMs(tagText(masked, parts, 'updated'));
    if (postedAt !== undefined) job.postedAt = postedAt;
    const description = htmlToText(tagText(masked, parts, 'description'));
    if (description) job.description = description;
    const salary = parseHomerunSalary(tagText(masked, parts, 'salary_indication'));
    if (salary) job.salary = salary;
    jobs.push(job);
  }

  if (blocks.length > 0 && jobs.length === 0) {
    throw new Error(`homerun: feed has ${blocks.length} <entry> elements but none parsed (no title or https link) — feed format changed?`);
  }
  return jobs;
}
