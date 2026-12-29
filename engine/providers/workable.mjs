// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Workable: the public list of one employer, no sign-in. Claimed from https://apply.workable.com/<slug>.
//   GET https://apply.workable.com/api/v1/widget/accounts/<slug>?details=true
//   { name, description, jobs: [{ title, shortcode, shortlink, url, city, state, country, telecommuting,
//     published_on, description, … }] }: every posting in one answer.
//
// /<slug>/jobs.md is only for when that fails: it stops at 30 rows, has no pages, and shows a large account as a summary
// of departments without any jobs. It is not asked after a refusal.

import { employmentTypeField } from './_employment-type.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { replaceScriptStyleBlocks } from './_html-to-text.mjs';
import { fetchJsonWithRetry, fetchTextWithRetry } from './_http.mjs';
import { isRefusal } from '../lib/refusal.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

const ALLOWED_WORKABLE_HOSTS = new Set(['apply.workable.com']);

// Anything else could leave the path of the address we build (`..%2f..%2f`).
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const RETRY_POLICY = { retries: 3 };

// One request at a time: all tenants are on this one host.
let workableQueue = Promise.resolve();
function serialized(fn) {
  const result = workableQueue.then(fn, fn);
  workableQueue = result.then(() => undefined, () => undefined);
  return result;
}

const assertWorkableUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'workable', (host) => ALLOWED_WORKABLE_HOSTS.has(host), [...ALLOWED_WORKABLE_HOSTS].join(', '));

const API_ACCOUNT_RE = /^\/api\/v\d+\/(?:widget\/)?accounts\/([^/]+)/i;

/** @returns {string|null} */
export function resolveWorkableSlug(entry) {
  const rawApi = typeof entry?.api === 'string' ? entry.api.trim() : '';
  const rawCareers = typeof entry?.careers_url === 'string' ? entry.careers_url.trim() : '';
  const raw = rawApi || rawCareers;
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  if (parsed.hostname !== 'apply.workable.com') return null;
  const segs = parsed.pathname.split('/').filter(Boolean);
  const first = segs[0]?.toLowerCase();
  if (!first || first === 'j') return null;
  const slug = first === 'api' ? parsed.pathname.match(API_ACCOUNT_RE)?.[1] : segs[0];
  if (!slug || !SLUG_RE.test(slug)) return null;
  return slug;
}

const widgetUrlFor = (slug) => `https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`;
const feedUrlFor = (slug) => `https://apply.workable.com/${slug}/jobs.md`;

/** @type {Provider} */
export default {
  id: 'workable',

  detect(entry) {
    const slug = resolveWorkableSlug(entry);
    return slug ? { url: widgetUrlFor(slug) } : null;
  },

  async fetch(entry, ctx) {
    const slug = resolveWorkableSlug(entry);
    if (!slug) throw new Error(`workable: cannot derive feed URL for ${entry.name}`);

    return serialized(async () => {
      const apiUrl = assertWorkableUrl(widgetUrlFor(slug));
      let payload = null;
      let why = new Error('workable: the answer has no list of jobs');
      try {
        payload = await fetchJsonWithRetry(ctx, apiUrl, { redirect: 'error' }, RETRY_POLICY);
      } catch (err) {
        if (isRefusal(err)) throw err;
        why = err; // the markdown feed below
      }
      if (payload && Array.isArray(payload.jobs)) {
        return parseWorkableWidget(payload, entry.name, slug);
      }

      const feedUrl = assertWorkableUrl(feedUrlFor(slug));
      const text = await fetchTextWithRetry(ctx, feedUrl, { redirect: 'error' }, RETRY_POLICY);
      const jobs = parseWorkableMarkdown(text, entry.name);
      // An account without jobs says so in the first answer. Here it is a summary of departments, or a page that is no list.
      if (!jobs.length) throw why;
      return jobs;
    });
  },
};

/** @returns {string|null} null when the address must not be used */
function safeJobUrl(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_WORKABLE_HOSTS.has(parsed.hostname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

// location_filter in scan.mjs reads this as several places, so that one blocked city does not cost the others.
const LOCATION_SEPARATOR = ' · ';

/**
 * "<city>, <country>", as the markdown feed writes it. The state counts only without a city: with one, it would change
 * the rows that are in the scan history already.
 */
function formatLocation(job) {
  const city = typeof job?.city === 'string' ? job.city.trim() : '';
  const state = typeof job?.state === 'string' ? job.state.trim() : '';
  const country = typeof job?.country === 'string' ? job.country.trim() : '';
  const parts = [];
  if (city) parts.push(city);
  else if (state) parts.push(state);
  if (country) parts.push(country);
  if (parts.length) return parts.join(', ');
  return job?.telecommuting ? 'Remote' : '';
}

function toPlainText(html) {
  if (typeof html !== 'string' || !html) return '';
  return decodeEntities(
    replaceScriptStyleBlocks(html, ' ', { wordBoundary: true })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<([^>]*)(>?)/g, (tag, body, close) => (close && body ? ' ' : tag)),
  ).replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

// An id by docs/listing-fingerprint.md: text without space around it and without control characters, never changed here.
function opaqueListingId(value) {
  if (typeof value !== 'string' || value === '' || value !== value.trim()) return undefined;
  if (/[\u0000-\u001f\u007f]/u.test(value)) return undefined;
  return value;
}

/**
 * The posting's own identity on Workable: the account and the `shortcode`, never read out of an address.
 * Without both, the row is told apart by its address.
 *
 * @param {string | null | undefined} slug
 * @param {unknown} shortcode
 * @returns {{ats_provider: 'workable', board_slug: string, posting_id: string} | undefined}
 */
export function workableListingIdentity(slug, shortcode) {
  const board = opaqueListingId(slug);
  const postingId = opaqueListingId(shortcode);
  if (!board || !SLUG_RE.test(board) || !postingId) return undefined;
  return { ats_provider: 'workable', board_slug: board, posting_id: postingId };
}

/**
 * `employment_type` is "Full-time", "Part-time", "Contract", "Temporary", "Other" or empty. An internship stands in
 * `experience` instead, mostly next to "Full-time", so that one wins.
 * @param {any} raw
 */
function workableEmploymentType(raw) {
  // Only text: String() can throw on an object, and one odd field would cost the whole board.
  const experience = raw?.experience;
  if (typeof experience === 'string' && /^internship$/i.test(experience.trim())) return 'Internship';
  return raw?.employment_type;
}

/**
 * A posting in several countries comes as one entry for each place, alike but for city, state and country. They become one
 * job with every place: with the first alone, a filter on that country would drop a job that is open elsewhere.
 * (`locations[]` of an entry holds only its own place.)
 *
 * @param {any} payload
 * @param {string} companyName
 * @param {string} [boardSlug] The account. Without it (the public XML feed) no job has a `listingIdentity`.
 * @returns {Job[]}
 */
export function parseWorkableWidget(payload, companyName, boardSlug) {
  if (!payload || !Array.isArray(payload.jobs)) return [];
  const jobs = [];
  /** @type {Map<string, {job: any, locations: Set<string>, tele: boolean, shortcode: unknown}>} */
  const byUrl = new Map();
  for (const raw of payload.jobs) {
    const title = typeof raw?.title === 'string' ? raw.title.trim() : '';
    if (!title) continue;

    const url = safeJobUrl(raw?.shortlink) || safeJobUrl(raw?.url);
    if (!url) continue;

    const location = formatLocation(raw);
    const tele = Boolean(raw?.telecommuting);

    const merged = byUrl.get(url);
    if (merged) {
      // Another place of a job we have.
      if (location) merged.locations.add(location);
      if (tele) merged.tele = true;
      continue;
    }

    /** @type {any} */
    const job = { title, url, location, company: companyName, ...employmentTypeField(workableEmploymentType(raw)) };

    const description = toPlainText(raw?.description);
    if (description) job.description = description;

    const postedAt = toEpochMs(raw?.published_on || raw?.created_at);
    if (postedAt !== undefined) job.postedAt = postedAt;

    jobs.push(job);
    byUrl.set(url, { job, locations: new Set(location ? [location] : []), tele, shortcode: raw?.shortcode });
  }

  // "Remote" once, and only when no place says it.
  for (const { job, locations, tele, shortcode } of byUrl.values()) {
    let location = [...locations].join(LOCATION_SEPARATOR);
    if (tele && !/remote/i.test(location)) {
      location = location ? `${location}${LOCATION_SEPARATOR}Remote` : 'Remote';
    }
    job.location = location;
    const listingIdentity = workableListingIdentity(boardSlug, shortcode);
    if (listingIdentity) job.listingIdentity = listingIdentity;
  }
  return jobs;
}

/**
 * The markdown feed is a table:
 *   | Title | Department | Location | Type | Salary | Posted | [View](https://apply.workable.com/<slug>/jobs/view/<id>.md) |
 *
 * @param {string} text
 * @param {string} companyName
 * @returns {Array<{title: string, url: string, company: string, location: string, employmentType?: string}>}
 */
export function parseWorkableMarkdown(text, companyName) {
  if (typeof text !== 'string') return [];
  const jobs = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('|') || !line.includes('[View]')) continue;
    const cols = line.split('|').map(c => c.trim());
    // A title can hold a pipe, which adds a cell, so the cells are counted from the end.
    const detailsIdx = cols.findLastIndex(c => c.includes('[View]'));
    if (detailsIdx < 7) continue;
    const title = cols.slice(1, detailsIdx - 5).join(' | ');
    if (!title || title === 'Title') continue;
    const location = cols[detailsIdx - 4] || '';
    const urlMatch = cols[detailsIdx].match(/\[View\]\(([^)]+)\)/);
    let url = urlMatch ? urlMatch[1].trim() : '';
    if (url.endsWith('.md')) url = url.slice(0, -3);
    if (!url) continue;

    const safe = safeJobUrl(url);
    if (!safe) continue;

    // Known limit: the table does not tell an internship from "Full-time".
    jobs.push({ title, url: safe, location, company: companyName, ...employmentTypeField(cols[detailsIdx - 3]) });
  }
  return jobs;
}
