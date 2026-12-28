// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { coerceId } from './_ids.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { toEpochMs } from './_dates.mjs';

// Google provider. Google publishes every open posting in one public file, no login:
//   GET https://www.google.com/about/careers/applications/jobs/feed.xml
// Its robots.txt closes the pages of its search results, so only this file is read.
// Each <job> carries jobid, published, title, description (entity-escaped HTML),
// url, employer (Google / DeepMind / YouTube) and structured <location>s. The feed
// is global; `location` filters it client-side. A feed that is not the jobs file, is
// cut off, or parses to fewer than FEED_MIN_JOBS postings is an error, never a silent
// empty board.
//   google:
//     location: "United States"      # optional, and the default

const BASE = 'https://www.google.com/about/careers/applications/jobs/results/';
const FEED_URL = 'https://www.google.com/about/careers/applications/jobs/feed.xml';
// ~2,860 postings worldwide on 2026-11-30; far below that means a changed format.
const FEED_MIN_JOBS = 1000;
// The feed was 17 MB on 2026-11-30; the default 10 MB body cap would refuse it.
const FEED_MAX_BYTES = 64 * 1024 * 1024;
const FEED_TIMEOUT_MS = 60_000;
const FEED_COMPANY = { google: 'Google', deepmind: 'Google DeepMind', youtube: 'YouTube' };

/** Inner text of the first <tag>…</tag> in `block` (empty for a missing or self-closed tag). */
function feedTag(/** @type {string} */ block, /** @type {string} */ tag) {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return m ? m[1] : '';
}

// The feed XML-escapes text once, and some titles are escaped twice
// ("T&amp;amp;I"), so a title is decoded twice and then flattened.
const feedText = (/** @type {string} */ s) => decodeEntities(decodeEntities(s)).replace(/\s+/g, ' ').trim();

/**
 * The structured places of one <job>: [{city, state, country}], blanks dropped.
 * @param {string} block
 */
function feedPlaces(block) {
  const places = [];
  for (const m of block.matchAll(/<location>([\s\S]*?)<\/location>/g)) {
    const city = feedText(feedTag(m[1], 'city'));
    const state = feedText(feedTag(m[1], 'state'));
    const country = feedText(feedTag(m[1], 'country'));
    if (city || state || country) places.push({ city, state, country });
  }
  return places;
}

// The feed names the country "USA" / "UK"; a portals.yml location is written the
// way the results page spells it ("United States").
const COUNTRY_ALIASES = new Map([
  ['united states', 'usa'], ['united states of america', 'usa'], ['us', 'usa'], ['u.s.', 'usa'], ['america', 'usa'],
  ['united kingdom', 'uk'], ['great britain', 'uk'], ['gb', 'uk'],
]);
const norm = (/** @type {string} */ s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Does a posting sit in `location`? Matched client-side, since the feed is
 * global: the wanted place equals a posting's country (aliases applied), state,
 * city or "City, State, Country" line. An empty `location` keeps everything.
 *
 * @param {{city: string, state: string, country: string}[]} places
 * @param {string} location
 */
export function feedMatchesLocation(places, location) {
  const want = norm(String(location ?? ''));
  if (!want) return true;
  const wantCountry = COUNTRY_ALIASES.get(want) ?? want;
  return places.some((p) => {
    const country = norm(p.country);
    const full = norm([p.city, p.state, p.country].filter(Boolean).join(', '));
    return country === wantCountry || norm(p.state) === want || norm(p.city) === want || full === want;
  });
}

/**
 * Parse the whole feed into rows. Throws when the body is not the jobs feed, is
 * cut off, or parses to fewer than FEED_MIN_JOBS postings, so a changed or
 * truncated feed never reads as an empty board. A single malformed <job> (no
 * numeric jobid, no title) is skipped.
 *
 * @param {string} xml
 * @param {{minJobs?: number}} [opts]
 * @returns {{jobId: string, identityId?: string, title: string, url: string, company: string, location: string, locations: string[], postedAt?: number, description: string, places: {city: string, state: string, country: string}[]}[]}
 */
export function parseFeed(xml, { minJobs = FEED_MIN_JOBS } = {}) {
  const body = String(xml ?? '');
  if (!/<jobs[\s>]/.test(body.slice(0, 2000))) throw new Error('google: response is not the jobs feed (no <jobs> root)');
  if (!/<\/jobs>\s*$/.test(body)) throw new Error('google: feed truncated (no closing </jobs>)');
  // Every <job> must close before the next opens. A lazy match over a feed with a
  // missing </job> would run into the next posting and pair one posting's id with
  // another's title, and the sanity floor would not notice.
  const opens = body.match(/<job>/g)?.length ?? 0;
  const closes = body.match(/<\/job>/g)?.length ?? 0;
  if (opens !== closes) {
    throw new Error(`google: malformed feed — ${opens} <job> opening tag(s) but ${closes} closing tag(s)`);
  }
  const out = [];
  for (const m of body.matchAll(/<job>([\s\S]*?)<\/job>/g)) {
    const block = m[1];
    if (block.includes('<job>')) throw new Error('google: malformed feed — a <job> opens before the previous one closes');
    const rawJobId = feedTag(block, 'jobid');
    const jobId = rawJobId.trim();
    const title = feedText(feedTag(block, 'title'));
    if (!/^\d+$/.test(jobId) || !title) continue;
    const employer = feedText(feedTag(block, 'employer'));
    const places = feedPlaces(block);
    const locations = places.map((p) => [p.city, p.state, p.country].filter(Boolean).join(', ')).filter(Boolean);
    const postedAt = toEpochMs(feedTag(block, 'published'));
    out.push({
      jobId,
      // The row is read from the trimmed id, but a posting identity is never built
      // from a changed value: a padded id leaves it off and the row falls back to URL dedup.
      identityId: rawJobId === jobId ? jobId : undefined,
      title,
      url: `${BASE}${jobId}`,
      company: FEED_COMPANY[employer.toLowerCase()] || employer || 'Google',
      location: locations.join('; '),
      locations,
      ...(postedAt !== undefined && { postedAt }),
      // Entity-escaped HTML: one XML decode here, then htmlToText strips tags and decodes again.
      description: htmlToText(decodeEntities(feedTag(block, 'description'))),
      places,
    });
  }
  if (out.length < minJobs) {
    throw new Error(`google: parsed ${out.length} jobs from the feed, expected at least ${minJobs} — the feed format may have changed`);
  }
  return out;
}

/** @param {any} entry @param {any} ctx */
async function fetchFeed(entry, ctx) {
  const location = entry.google?.location || 'United States';
  // One request, so a liveness probe (ctx.maxPages) needs no special cap, and a
  // rejection propagates as it is: there is no page walk to keep a partial board from.
  const xml = await fetchTextWithRetry(ctx, FEED_URL, { redirect: 'error', maxBytes: FEED_MAX_BYTES, timeoutMs: FEED_TIMEOUT_MS });
  return parseFeed(xml)
    .filter((r) => feedMatchesLocation(r.places, location))
    .map((r) => ({
      title: r.title,
      url: r.url,
      company: r.company,
      location: r.location,
      ...(r.locations.length > 0 ? { locations: r.locations } : {}),
      ...(r.postedAt !== undefined ? { postedAt: r.postedAt } : {}),
      ...(r.description ? { description: r.description } : {}),
      ...(coerceId(r.jobId) ? { externalId: /** @type {string} */ (coerceId(r.jobId)) } : {}),
      // jobid is the feed's own posting id (digits only, checked in parseFeed; the
      // ids exceed 2^53, so it stays a string). One fixed board, so the slug is the provider id.
      ...(r.identityId ? { listingIdentity: { ats_provider: 'google', board_slug: 'google', posting_id: r.identityId } } : {}),
    }));
}

/** @type {Provider} */

export default {
  id: 'google',

  detect(entry) {
    return entry.google ? { url: FEED_URL } : null;
  },

  fetch: fetchFeed,
};
