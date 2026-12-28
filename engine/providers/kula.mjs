// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Kula: the public RSS feed of one employer, no sign-in.
//   Board: https://careers.kula.ai/<slug>        Feed: https://careers.kula.ai/<slug>/feed
// The board's own page has its jobs only inside React data, so the feed is the steadier source. An unknown tenant
// answers 404.
//
// An item: <title>, <link>, <guid>, <pubDate>, <category> (department), <description> (the full text, in CDATA),
//   <job:employmentType>, <job:workplace> (OFFICE|HYBRID|REMOTE),
//   <job:location>{ officeName, remote, city?, state?, country?, isHQ }</job:location>*,
//   <job:salary>{ currency, minAmount, maxAmount, interval, type }</job:salary>?
// Some tenants have one item for each posting (<link> /<slug>/<id>). Others have one for each office
// (/<slug>/<id>/apply), and items with the same id are put together here.
//
// The address we keep is /<slug>/<id>, which Kula sends on to /<slug>/<id>-<title-slug>: that one changes when somebody
// edits the title. The id is only in a link, so there is no `listingIdentity`.

import { feedText } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { normalizeWorkplaceType } from './_workplace-type.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

const KULA_HOST = 'careers.kula.ai';
const KULA_ORIGIN = `https://${KULA_HOST}`;
// Kula does not care about upper and lower case in a slug, so a slug is lowercased first.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
// Paths of Kula itself. `_next` and `robots.txt` never pass SLUG_RE.
const RESERVED_SEGMENTS = new Set(['api']);
const JOB_PATH_RE = /^\/([^/]+)\/(\d{1,15})(?:\/apply)?\/?$/;

// The feed is one document without pages, so the items are limited. Items and not jobs: a posting can have many.
export const MAX_FEED_ITEMS = 20_000;
// The feed of a large tenant is several MB, too much for the shared 10 s.
const FEED_TIMEOUT_MS = 30_000;

// Times a year. BI_WEEKLY and SEMI_MONTHLY are left out on purpose: there the interval says how often pay is paid, and
// the amounts are for a year. ONE_TIME and anything unknown is left out too.
const INTERVAL_MULTIPLIERS = {
  YEARLY: 1,
  QUARTERLY: 4,
  MONTHLY: 12,
  WEEKLY: 52,
  DAILY: 260,
  HOURLY: 2080,
};
// The same mix-up happens with the intervals above ("HOURLY" 80000–100000). So a range that is not yearly counts only
// when its top is under the first number, and under the second for a whole year. Known limit: this also drops real
// monthly pay in currencies with large numbers (₹1,00,000).
const ANNUAL_SIZED_AMOUNT = 20_000;
const MAX_ANNUALIZED = 2_000_000;
const INTERVAL_PERIODS = {
  YEARLY: 'year',
  MONTHLY: 'month',
  WEEKLY: 'week',
  DAILY: 'day',
  HOURLY: 'hour',
};

/**
 * The first part of the path of `api` (a feed) or `careers_url` (the board or a page of it), or null.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string|null}
 */
function resolveSlug(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== KULA_HOST) continue;
    const segment = (parsed.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    if (!SLUG_RE.test(segment) || RESERVED_SEGMENTS.has(segment)) continue;
    return segment;
  }
  return null;
}

function feedUrlForSlug(slug) {
  return `${KULA_ORIGIN}/${slug}/feed`;
}

const assertKulaFeedUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'kula', (host) => host === KULA_HOST, KULA_HOST);

/** @param {import('./_types.js').PortalEntry} entry */
function entryName(entry) {
  return typeof entry?.name === 'string' ? entry.name.trim() : '';
}

/** @type {Provider} */
export default {
  id: 'kula',

  detect(entry) {
    const slug = resolveSlug(entry);
    return slug ? { url: feedUrlForSlug(slug) } : null;
  },

  async fetch(entry, ctx) {
    const slug = resolveSlug(entry);
    if (!slug) throw new Error(`kula: cannot derive a ${KULA_HOST}/<slug> feed for ${entryName(entry) || 'entry'}`);
    const feedUrl = assertKulaFeedUrl(feedUrlForSlug(slug));
    // A probe costs the same one request: the feed is the whole board.
    const xml = await fetchTextWithRetry(ctx, feedUrl, { redirect: 'error', timeoutMs: FEED_TIMEOUT_MS });
    return parseKulaFeed(xml, slug, entryName(entry));
  },
};

// The inside of the first <tag>, or null. A name can have a prefix (job:city).
function tagInner(block, tag) {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1] : null;
}

function tagInners(block, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi');
  return [...block.matchAll(re)].map((m) => m[1]);
}

// The text of the first <tag>, '' when there is none.
function tagText(block, tag) {
  const inner = tagInner(block, tag);
  return inner === null ? '' : feedText(inner);
}

/**
 * @param {string} meta - item markup with <description> removed
 * @param {string} slug
 */
function jobIdFromItem(meta, slug) {
  for (const tag of ['link', 'guid']) {
    const raw = tagText(meta, tag);
    if (!raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== KULA_HOST) continue;
    const m = parsed.pathname.match(JOB_PATH_RE);
    if (m && m[1].toLowerCase() === slug) return m[2];
  }
  return null;
}

/**
 * City, state and country tell a filter more than an office name ("Headquarters") does, so the name is the last resort.
 * @param {string} block - inner of one <job:location>
 */
function officePlace(block) {
  /** @type {string[]} */
  const parts = [];
  for (const tag of ['job:city', 'job:state', 'job:country']) {
    const v = tagText(block, tag);
    if (v && !parts.some((p) => p.toLowerCase() === v.toLowerCase())) parts.push(v);
  }
  const place = parts.length ? parts.join(', ') : tagText(block, 'job:officeName');
  // An office named "Remote" is a way of working, not a place.
  return /^remote$/i.test(place) ? '' : place;
}

/**
 * @param {string} block - inner of one <job:location>
 * @param {boolean} postingIsRemote
 */
function officeLabel(block, postingIsRemote) {
  const place = officePlace(block);
  const remote = postingIsRemote || tagText(block, 'job:remote').toLowerCase() === 'true';
  if (!remote) return place;
  if (!place) return 'Remote';
  return /\bremote\b/i.test(place) ? place : `${place} (Remote)`;
}

/**
 * Ranges for a year, without a guess: other pay than BASE, unknown intervals, bounds of 0 and pay that looks yearly under
 * a shorter interval are left out. So is "0.0–1.0", which tenants enter to hide the pay.
 * `raw` is the range as posted, `bothBounds` whether the feed gave both ends.
 * @param {string} meta
 * @returns {Array<{lo: number, hi: number, currency: string, period: string, raw: {min: number, max: number}, bothBounds: boolean}>}
 */
function salaryRanges(meta) {
  /** @param {string} v */
  const positive = (v) => {
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const out = [];
  for (const block of tagInners(meta, 'job:salary')) {
    const type = tagText(block, 'job:type').toUpperCase();
    if (type && type !== 'BASE') continue;
    const interval = tagText(block, 'job:interval').toUpperCase();
    if (!Object.hasOwn(INTERVAL_MULTIPLIERS, interval)) continue;
    const multiplier = INTERVAL_MULTIPLIERS[/** @type {keyof typeof INTERVAL_MULTIPLIERS} */ (interval)];
    const period = INTERVAL_PERIODS[/** @type {keyof typeof INTERVAL_PERIODS} */ (interval)];
    const min = positive(tagText(block, 'job:minAmount'));
    const max = positive(tagText(block, 'job:maxAmount'));
    if (min === null && max === null) continue;
    const a = /** @type {number} */ (min ?? max);
    const b = /** @type {number} */ (max ?? min);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (hi <= 1) continue;
    if (multiplier !== 1 && (hi >= ANNUAL_SIZED_AMOUNT || hi * multiplier > MAX_ANNUALIZED)) continue;
    out.push({
      lo: lo * multiplier,
      hi: hi * multiplier,
      currency: tagText(block, 'job:currency').toUpperCase(),
      period,
      raw: { min: lo, max: hi },
      bothBounds: min !== null && max !== null,
    });
  }
  return out;
}

/**
 * An item without a title or a link to a posting of this tenant is left out. A feed that is empty, cut off, no RSS, or
 * without one link we know throws, so that a changed format does not read as an empty board.
 *
 * @param {unknown} xml - raw feed body
 * @param {string} slug - validated tenant slug
 * @param {string} [companyName]
 * @param {{maxItems?: number}} [opts] - for tests, at most MAX_FEED_ITEMS
 * @returns {Array<{title: string, url: string, company: string, location: string, externalId: string, postedAt?: number, description?: string, employmentType?: string, workplaceType?: string, locations?: string[], salary?: {min: number, max: number, currency: string, period?: string, posted?: {min: number, max: number}}}>}
 */
export function parseKulaFeed(xml, slug, companyName = '', opts = {}) {
  const label = companyName || slug;
  if (typeof xml !== 'string' || !xml.trim()) {
    throw new Error(`kula: ${label}: empty or non-text feed body (got ${xml === null ? 'null' : typeof xml})`);
  }
  if (!/<rss\b/i.test(xml) || !/<channel\b/i.test(xml)) {
    throw new Error(`kula: ${label}: feed is not RSS (body starts ${JSON.stringify(xml.trim().slice(0, 80))})`);
  }
  // A body cut off on its way has no closing tags, and would read as an empty board. CDATA goes first, because the text
  // of a job can mention `<item>`.
  const outside = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const opened = (outside.match(/<item\b/gi) || []).length;
  const closed = (outside.match(/<\/item\s*>/gi) || []).length;
  if (!/<\/channel\s*>/i.test(outside) || !/<\/rss\s*>\s*$/i.test(outside) || opened !== closed) {
    throw new Error(`kula: ${label}: feed is incomplete or truncated (${opened} <item> opened, ${closed} closed; ends ${JSON.stringify(xml.trim().slice(-60))})`);
  }
  // The first <title> before any item is the employer's name.
  const firstItem = xml.search(/<item\b/i);
  const company = companyName || tagText(firstItem === -1 ? xml : xml.slice(0, firstItem), 'title');

  const allItems = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  const cap = Number.isInteger(opts?.maxItems) && /** @type {number} */ (opts.maxItems) > 0
    ? Math.min(/** @type {number} */ (opts.maxItems), MAX_FEED_ITEMS)
    : MAX_FEED_ITEMS;
  const items = allItems.slice(0, cap);
  const itemsCut = allItems.length > items.length;
  if (itemsCut) {
    console.error(`⚠️  kula: ${label}: feed has ${allItems.length} items; parsed the first ${items.length} (MAX_FEED_ITEMS)`);
  }

  /** @type {Map<string, {title: string, postedAt?: number, description: string, employmentType: string, workplaces: Set<string>, locations: string[], places: string[], salaries: ReturnType<typeof salaryRanges>}>} */
  const byId = new Map();
  let linked = 0;
  for (const item of items) {
    // Without the description, so that markup in the text of a job never hides a tag of the item.
    const desc = item.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i);
    const meta = desc ? item.slice(0, desc.index) + item.slice(/** @type {number} */ (desc.index) + desc[0].length) : item;

    const id = jobIdFromItem(meta, slug);
    if (!id) continue;
    linked++;
    // Before the posting is made, so that nothing of a broken item reaches a good one with the same id.
    const title = tagText(meta, 'title');
    if (!title) continue;

    let agg = byId.get(id);
    if (!agg) {
      agg = { title: '', description: '', employmentType: '', workplaces: new Set(), locations: [], places: [], salaries: [] };
      byId.set(id, agg);
    }
    if (!agg.title) agg.title = title;
    const postedAt = toEpochMs(tagText(meta, 'pubDate'));
    if (postedAt !== undefined && (agg.postedAt === undefined || postedAt < agg.postedAt)) agg.postedAt = postedAt;
    if (!agg.description && desc) {
      // A text with `]]>` in it comes in several CDATA sections.
      agg.description = htmlToText(desc[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
    }
    if (!agg.employmentType) agg.employmentType = tagText(meta, 'job:employmentType');
    const workplace = tagText(meta, 'job:workplace').toUpperCase();
    if (workplace) agg.workplaces.add(workplace);
    const postingIsRemote = workplace === 'REMOTE';
    const offices = tagInners(meta, 'job:location');
    const labels = offices.length ? offices.map((o) => officeLabel(o, postingIsRemote)) : [postingIsRemote ? 'Remote' : ''];
    for (const l of labels) {
      if (l && !agg.locations.some((x) => x.toLowerCase() === l.toLowerCase())) agg.locations.push(l);
    }
    for (const o of offices) {
      const place = officePlace(o);
      if (place && !agg.places.some((x) => x.toLowerCase() === place.toLowerCase())) agg.places.push(place);
    }
    agg.salaries.push(...salaryRanges(meta));
  }

  if (items.length > 0 && linked === 0) {
    const sample = tagText(items[0], 'link') || tagText(items[0], 'guid');
    throw new Error(`kula: ${label}: ${items.length} feed item(s) but none links to ${KULA_HOST}/${slug}/<id> (first link: ${JSON.stringify(sample)}) — feed format changed?`);
  }

  const jobs = [];
  for (const [id, agg] of byId) {
    /** @type {any} */
    const job = {
      title: agg.title,
      url: `${KULA_ORIGIN}/${slug}/${id}`,
      company,
      location: agg.locations.join('; '),
      externalId: id,
    };
    if (agg.places.length) job.locations = agg.places;
    if (agg.postedAt !== undefined) job.postedAt = agg.postedAt;
    if (agg.description) job.description = agg.description;
    Object.assign(job, employmentTypeField(agg.employmentType));
    if (agg.workplaces.size === 1) {
      const raw = [...agg.workplaces][0];
      const workplaceType = normalizeWorkplaceType(raw === 'OFFICE' ? 'onsite' : raw);
      if (workplaceType) job.workplaceType = workplaceType;
    }
    const currencies = new Set(agg.salaries.map((s) => s.currency));
    if (agg.salaries.length && currencies.size === 1) {
      job.salary = {
        min: Math.min(...agg.salaries.map((s) => s.lo)),
        max: Math.max(...agg.salaries.map((s) => s.hi)),
        currency: [...currencies][0],
      };
      const periods = new Set(agg.salaries.map((s) => s.period));
      if (periods.size === 1) {
        job.salary.period = [...periods][0];
        if (agg.salaries.every((s) => s.bothBounds)) {
          job.salary.posted = {
            min: Math.min(...agg.salaries.map((s) => s.raw.min)),
            max: Math.max(...agg.salaries.map((s) => s.raw.max)),
          };
        }
      }
    }
    jobs.push(job);
  }
  if (itemsCut) markTruncated(jobs, 'item-cap', { fetched: items.length, total: allItems.length });
  return jobs;
}
