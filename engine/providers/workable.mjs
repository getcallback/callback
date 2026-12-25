// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Workable provider — public, no-auth account widget API:
//   GET https://apply.workable.com/api/v1/widget/accounts/<slug>?details=true
//   → { name, description, jobs: [{ title, shortcode, shortlink, url, department,
//        city, state, country, telecommuting, published_on, description, … }] }
//
// The widget API returns the account's FULL posting list in one request (verified
// live against a 259-posting account) and ships `description` + `published_on`
// for free, so scan.mjs's content_filter and posting-age filter both work for
// Workable companies.
//
// The older markdown feed at /<slug>/jobs.md is kept as a fallback only. It
// cannot be the primary path:
//   · on a large account the bare feed returns a department *summary* instead of
//     the job table, so there are no rows to parse — a 259-posting account
//     silently yielded ZERO jobs;
//   · it is hard-capped at 30 rows and honours no pagination parameter
//     (page/offset/limit/startrow all return the same first 30);
//   · segmenting by `?department=` is incomplete (departments listed in the
//     summary sum to less than the account total, and a department over 30 roles
//     is itself truncated).
//
// Auto-detects from careers_url pattern `https://apply.workable.com/<slug>`. A
// tracked_companies entry can also set `provider: workable` to bypass detection.
//
// Requests are serialized process-wide against apply.workable.com, which serves
// every tenant. A refusal ends the read: the markdown feed is not asked after it.

import { employmentTypeField } from './_employment-type.mjs';
import { sourceLabel } from './_department-team.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { replaceScriptStyleBlocks } from './_html-to-text.mjs';
import { fetchJsonWithRetry, fetchTextWithRetry } from './_http.mjs';
import { isRefusal } from '../lib/refusal.mjs';

const ALLOWED_WORKABLE_HOSTS = new Set(['apply.workable.com']);

// Workable account slugs are alphanumerics plus - and _ . Anything else is
// rejected rather than interpolated, so a crafted careers_url cannot escape the
// path (e.g. `..%2f..%2f`) when we build the API URL.
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const RETRY_POLICY = { retries: 3 };

// Process-wide serialization: apply.workable.com fronts every tenant on the
// same host, so this process never needs more than one in-flight request to
// it at a time.
let workableQueue = Promise.resolve();
function serialized(fn) {
  const result = workableQueue.then(fn, fn);
  workableQueue = result.then(() => undefined, () => undefined);
  return result;
}

function assertWorkableUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`workable: invalid URL: ${url}`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw new Error(`workable: URL must use HTTPS on default port without credentials: ${url}`);
  }
  if (!ALLOWED_WORKABLE_HOSTS.has(parsed.hostname)) {
    throw new Error(`workable: untrusted hostname "${parsed.hostname}" — must be one of: ${[...ALLOWED_WORKABLE_HOSTS].join(', ')}`);
  }
  return url;
}

const API_ACCOUNT_RE = /^\/api\/v\d+\/(?:widget\/)?accounts\/([^/]+)/i;

/**
 * Extract the account slug from a tracked_companies entry's api or careers_url.
 * @returns {string|null}
 */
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
      // Primary: widget API. assertWorkableUrl + redirect:'error' together
      // guarantee the final hostname stays in the allowlist (no SSRF via
      // redirect).
      const apiUrl = assertWorkableUrl(widgetUrlFor(slug));
      let payload = null;
      try {
        payload = await fetchJsonWithRetry(ctx, apiUrl, { redirect: 'error' }, RETRY_POLICY);
      } catch (err) {
        if (isRefusal(err)) throw err;
        payload = null; // fall through to the markdown feed
      }
      if (payload && Array.isArray(payload.jobs)) {
        return parseWorkableWidget(payload, entry.name, slug);
      }

      // Fallback: legacy markdown feed (small accounts only — see header note).
      const feedUrl = assertWorkableUrl(feedUrlFor(slug));
      const text = await fetchTextWithRetry(ctx, feedUrl, { redirect: 'error' }, RETRY_POLICY);
      return parseWorkableMarkdown(text, entry.name);
    });
  },
};

/**
 * Validate a job URL against the Workable allowlist.
 * @returns {string|null} normalized href, or null when it must be dropped
 */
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

// Joins the locations of a multi-country posting into one cell. This is the
// shape location_filter already expects — see buildLocationFilter in scan.mjs,
// whose always_allow tier exists precisely so "Stockholm · London · Madrid"
// survives one blocked city — and the shape the Ashby provider already emits.
const LOCATION_SEPARATOR = ' · ';

/**
 * Build the location string for ONE widget entry. The markdown feed rendered
 * "<city>, <country>"; we match that shape so location_filter behaves
 * identically across both paths.
 *
 * State is the place only when the city is blank. A state with no city
 * (Queensland, New South Wales) otherwise collapses to the country. When a
 * city is set, state stays off the string: adding it would rewrite history
 * keys that already stored "city, country".
 *
 * telecommuting with a place is applied once by the fold below. Here it is
 * only the fallback for a row that has no place at all.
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

/** Strip HTML tags/entities from the widget's rich-text description. */
function toPlainText(html) {
  if (typeof html !== 'string' || !html) return '';
  return decodeEntities(
    replaceScriptStyleBlocks(html, ' ', { wordBoundary: true })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
      .replace(/<([^>]*)(>?)/g, (tag, body, close) => (close && body ? ' ' : tag)),
  ).replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

// Opaque board and posting ids, per docs/listing-fingerprint.md: a nonempty
// string with no surrounding whitespace and no ASCII controls. Anything else
// is not an id. Numbers are not coerced, and nothing is trimmed or case-folded.
function opaqueListingId(value) {
  if (typeof value !== 'string' || value === '' || value !== value.trim()) return undefined;
  if (/[\u0000-\u001f\u007f]/u.test(value)) return undefined;
  return value;
}

/**
 * The posting's ATS-native identity: the account slug the board was already
 * resolved at, and the widget payload's `shortcode`, never a token parsed out
 * of a URL. Returns undefined unless the shortcode is a clean opaque string
 * and the slug is an account slug this provider would resolve, so an unusable
 * shortcode or slug leaves that row on URL dedup.
 * Exported for unit tests.
 *
 * @param {string | null | undefined} slug
 * @param {unknown} shortcode
 * @returns {{ats_provider: 'workable', board_slug: string, posting_id: string} | undefined}
 */
export function workableListingIdentity(slug, shortcode) {
  const board = opaqueListingId(slug);
  const postingId = opaqueListingId(shortcode);
  // The slug is the account namespace resolveWorkableSlug already accepted.
  // A string that could not be that namespace is not a board_slug.
  if (!board || !SLUG_RE.test(board) || !postingId) return undefined;
  return { ats_provider: 'workable', board_slug: board, posting_id: postingId };
}

/**
 * The employment type of a widget row. `employment_type` takes "Full-time", "Part-time", "Contract", "Temporary",
 * "Other" or is empty. Workable states an internship in `experience`, a
 * LinkedIn-style level ("Internship", "Associate", "Mid-Senior level"), on
 * rows whose type is usually "Full-time" (feed sample 2026-11-22: 38 of 43),
 * so an "Internship" level decides for those rows.
 * @param {any} raw
 */
export function workableEmploymentType(raw) {
  // Only a string level is an internship signal. String() on an object whose
  // toString is missing throws, and this runs once per row with no try around
  // it, so one malformed optional field would drop the whole board.
  const experience = raw?.experience;
  if (typeof experience === 'string' && /^internship$/i.test(experience.trim())) return 'Internship';
  return raw?.employment_type;
}

/**
 * Parse the widget API payload. Exported for unit tests.
 *
 * A multi-country posting is FANNED OUT by this endpoint into one entry per
 * location, every one carrying the same shortlink, title, description and
 * published_on and differing only in city/state/country. Verified live
 * 2026-10-06 against DigitalGenius: "Implementation Engineer" (801183DB79)
 * comes back as four entries — London/United Kingdom, Romania, Poland,
 * Croatia — and "Solutions Engineer" (7C59A413E4) as three more.
 *
 * The siblings are therefore folded together here: the first entry supplies
 * every field, the rest contribute only their location, and the accumulated
 * set is joined with LOCATION_SEPARATOR. Discarding them (first-wins on URL,
 * which is what this did before) recorded that role as "London, United
 * Kingdom" alone, so a UK block rule rejected a posting that had three viable
 * EU alternatives.
 *
 * Two dead ends, both measured rather than assumed:
 *   · each entry's own `locations[]` array holds ONLY that entry's single
 *     location, so it is not a shortcut to the full set;
 *   · the per-job detail endpoint (/api/v1/accounts/<slug>/jobs/<shortcode>)
 *     does carry a complete array, but costs one extra request per posting.
 * The markdown fallback in parseWorkableMarkdown cannot be fixed the same way:
 * it does not fan out, it just prints the primary location and drops the rest
 * at the source, so nothing is left in its rows to accumulate.
 *
 * listingIdentity belongs to the folded posting, not to each location row.
 * It is attached once, after the fold, from the first entry's `shortcode`
 * (the same entry that supplies every non-location field) and the account
 * slug the caller already resolved. A sibling does not get its own identity,
 * and a shortcode is never read out of the URL. No slug, or a shortcode that
 * is missing, padded, numeric or carrying a control character, leaves
 * listingIdentity off so the scan keeps URL dedup.
 *
 * @param {any} payload — parsed JSON body of the widget endpoint
 * @param {string} companyName — value to write into job.company
 * @param {string} [boardSlug] Account slug the board was already resolved at.
 *   Callers with no namespace (the public XML feed) omit it and get no identity.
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

    // shortlink is the canonical public permalink; url is the same host. Either
    // is fine, both are validated. Off-domain or non-https entries are dropped.
    const url = safeJobUrl(raw?.shortlink) || safeJobUrl(raw?.url);
    if (!url) continue;

    const location = formatLocation(raw);
    // Same truthiness as the empty-place fallback above. Any sibling can carry
    // the flag; the folded posting says Remote once.
    const tele = Boolean(raw?.telecommuting);

    const merged = byUrl.get(url);
    if (merged) {
      // Fanned-out sibling of a posting already emitted: it contributes its
      // location and the telecommuting flag. Empty locations add nothing; a
      // repeated one collapses, so the cell never says "Romania · Romania".
      if (location) merged.locations.add(location);
      if (tele) merged.tele = true;
      continue;
    }

    /** @type {any} */
    const job = { title, url, location, company: companyName, ...employmentTypeField(workableEmploymentType(raw)) };

    const description = toPlainText(raw?.description);
    if (description) job.description = description;

    const stamp = Date.parse(raw?.published_on || raw?.created_at || '');
    if (Number.isFinite(stamp)) job.postedAt = stamp;

    const department = sourceLabel(raw?.department);
    if (department) job.department = department;

    jobs.push(job);
    byUrl.set(url, { job, locations: new Set(location ? [location] : []), tele, shortcode: raw?.shortcode });
  }

  // A Set iterates in insertion order, so the joined cell follows payload order
  // and a single-location posting re-joins to the exact string it already had.
  // Remote is appended once, after the join, and only when no place already
  // says it — an empty-place row already contributed the word "Remote".
  // Identity is applied here, on the merged posting, from the first entry's
  // shortcode. Siblings contributed locations only.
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
 * Parse Workable's public markdown feed. Fallback path — see the header note on
 * why this cannot be primary. Exported as a named export for unit tests. The feed
 * exposes a table:
 *   | Title | Department | Location | Type | Salary | Posted | Details |
 * where `Details` holds a markdown link
 *   [View](https://apply.workable.com/<slug>/jobs/view/<id>.md)
 * URLs are validated against `https://apply.workable.com/` — off-domain or
 * non-HTTPS [View] links are skipped (not emitted).
 *
 * @param {string} text — markdown body
 * @param {string} companyName — value to write into job.company
 * @returns {Array<{title: string, url: string, company: string, location: string, employmentType?: string}>}
 */
export function parseWorkableMarkdown(text, companyName) {
  if (typeof text !== 'string') return [];
  const jobs = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('|') || !line.includes('[View]')) continue;
    const cols = line.split('|').map(c => c.trim());
    // Cols: ['', title, dept, location, type, salary, posted, '[View](url.md)', '']
    // Title is free text and can hold a pipe, which adds a cell. Location and
    // Type are counted back from Details, and the title takes every cell
    // before Department, so an extra pipe in the title moves neither.
    const detailsIdx = cols.findLastIndex(c => c.includes('[View]'));
    if (detailsIdx < 7) continue;
    const title = cols.slice(1, detailsIdx - 5).join(' | ');
    if (!title || title === 'Title') continue;
    const location = cols[detailsIdx - 4] || '';
    const urlMatch = cols[detailsIdx].match(/\[View\]\(([^)]+)\)/);
    let url = urlMatch ? urlMatch[1].trim() : '';
    if (url.endsWith('.md')) url = url.slice(0, -3);
    if (!url) continue;  // skip rows with no resolvable URL (e.g., malformed [View] link)

    const safe = safeJobUrl(url);
    if (!safe) continue;

    // The Type column carries the widget's labels ("Full-time", "Contract").
    // The table has no experience level, so an internship listed as
    // "Full-time" reads as full_time here, unlike the widget and the feed.
    jobs.push({ title, url: safe, location, company: companyName, ...employmentTypeField(cols[detailsIdx - 3]) });
  }
  return jobs;
}
