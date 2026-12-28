// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
import { coerceId } from './_ids.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { toEpochMs } from './_dates.mjs';

// Google puts every open posting in one public file:
//   GET https://www.google.com/about/careers/applications/jobs/feed.xml
// robots.txt closes the pages of the search results, so only this file is read. A <job> has jobid, published, title,
// description (escaped HTML), url, employer (Google / DeepMind / YouTube) and <location>s. The file is worldwide and is
// filtered here:
//   google:
//     location: "United States"      # optional, and the default

const BASE = 'https://www.google.com/about/careers/applications/jobs/results/';
const FEED_URL = 'https://www.google.com/about/careers/applications/jobs/feed.xml';
// Google has thousands of postings. Fewer than this means a changed format.
const FEED_MIN_JOBS = 1000;
// The file is about 17 MB, more than the default limit of 10 MB.
const FEED_MAX_BYTES = 64 * 1024 * 1024;
const FEED_TIMEOUT_MS = 60_000;
const FEED_COMPANY = { google: 'Google', deepmind: 'Google DeepMind', youtube: 'YouTube' };

/** The raw text of the first <tag> in `block`, or ''. */
function feedTag(/** @type {string} */ block, /** @type {string} */ tag) {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  return m ? m[1] : '';
}

// Some titles are escaped twice ("T&amp;amp;I").
const feedText = (/** @type {string} */ s) => decodeEntities(decodeEntities(s)).replace(/\s+/g, ' ').trim();

/** @param {string} block */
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

// The file says "USA" and "UK", a person writes "United States".
const COUNTRY_ALIASES = new Map([
  ['united states', 'usa'], ['united states of america', 'usa'], ['us', 'usa'], ['u.s.', 'usa'], ['america', 'usa'],
  ['united kingdom', 'uk'], ['great britain', 'uk'], ['gb', 'uk'],
]);
const norm = (/** @type {string} */ s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Whether a posting is in `location`: a country, a state, a city, or all three as "City, State, Country". Empty keeps all.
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
 * Parse the whole file. It throws when the file is not the feed, is cut off, or has fewer than FEED_MIN_JOBS postings. A
 * <job> without a numeric jobid or a title is dropped.
 *
 * @param {string} xml
 * @param {{minJobs?: number}} [opts]
 * @returns {{jobId: string, identityId?: string, title: string, url: string, company: string, location: string, locations: string[], postedAt?: number, description: string, places: {city: string, state: string, country: string}[]}[]}
 */
export function parseFeed(xml, { minJobs = FEED_MIN_JOBS } = {}) {
  const body = String(xml ?? '');
  if (!/<jobs[\s>]/.test(body.slice(0, 2000))) throw new Error('google: response is not the jobs feed (no <jobs> root)');
  if (!/<\/jobs>\s*$/.test(body)) throw new Error('google: feed truncated (no closing </jobs>)');
  // With a missing </job> the match would run into the next posting and join the id of one with the title of another.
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
      // An identity is never built from a changed value. Without one the posting is told apart by its URL.
      identityId: rawJobId === jobId ? jobId : undefined,
      title,
      url: `${BASE}${jobId}`,
      company: FEED_COMPANY[employer.toLowerCase()] || employer || 'Google',
      location: locations.join('; '),
      locations,
      ...(postedAt !== undefined && { postedAt }),
      // Escaped HTML: decoded once here, and once more by htmlToText after the tags are gone.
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
      // The ids are above 2^53, so they stay strings.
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
