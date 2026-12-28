// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Deel: `https://jobs.deel.com/<slug>`, one employer per entry.
//
// robots.txt closes `/api/`. The page itself has the whole list in its Next.js stream, so one request is enough:
//
//   self.__next_f.push([1,"...\"jobPostings\":[{id, title,
//     createdAt, job:{workArrangementEnum, jobLocations:[{location:{name,country}}]},
//     jobPostingPublications:[{currentState:{stateSlug, createdAt}}]}, ...]..."])
//
// Pay is not read, because `minAmount` and `maxAmount` come without a period.
// A company that shows its jobs on its own site answers with a redirect. It is not followed, and the error says so.

import { fetchTextWithRetry, isRefusedRedirectError } from './_http.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

const DEEL_HOST = 'jobs.deel.com';
// Safe in a URL as it is.
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * The company's name in the URL of an entry.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
function resolveSlug(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try {
      parsed = new URL(raw.trim());
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname !== DEEL_HOST) continue;
    const slug = parsed.pathname.split('/').filter(Boolean)[0];
    if (slug && SLUG_RE.test(slug)) return slug;
  }
  return null;
}

/** @type {Provider} */
export default {
  id: 'deel',

  detect(entry) {
    const slug = resolveSlug(entry);
    return slug ? { url: `https://${DEEL_HOST}/${slug}` } : null;
  },

  async fetch(entry, ctx) {
    const slug = resolveSlug(entry);
    if (!slug) throw new Error(`deel: cannot derive a jobs.deel.com/<slug> board for ${entry.name}`);
    let html;
    try {
      html = await fetchTextWithRetry(ctx, `https://${DEEL_HOST}/${slug}`, { redirect: 'error' });
    } catch (err) {
      if (isRefusedRedirectError(err)) {
        throw new Error(`deel: jobs.deel.com/${slug} redirects away from the board — the company serves its careers elsewhere`);
      }
      throw err;
    }
    return parseDeelBoard(html, { slug, company: entry.name });
  },
};

/**
 * All `self.__next_f.push([1,"..."])` chunks joined into one stream. A chunk that cannot be read is skipped.
 * @param {string} html
 * @returns {string}
 */
export function readFlightStream(html) {
  const parts = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try {
      parts.push(JSON.parse(`"${m[1]}"`));
    } catch { /* skip the chunk */ }
  }
  return parts.join('');
}

/**
 * The JSON array that starts at `stream[start]`. Brackets inside strings do not count.
 * @param {string} stream
 * @param {number} start
 * @returns {unknown}
 */
function readJsonArrayAt(stream, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < stream.length; i++) {
    const ch = stream[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) return JSON.parse(stream.slice(start, i + 1));
  }
  throw new Error('deel: unterminated array in page payload');
}

/**
 * The places of a posting with their countries, and "Remote" for a remote job, so that the location filter sees it.
 * @param {any} job
 * @returns {string}
 */
function locationOf(job) {
  const places = [];
  for (const jl of Array.isArray(job?.jobLocations) ? job.jobLocations : []) {
    const name = typeof jl?.location?.name === 'string' ? jl.location.name.trim() : '';
    if (!name) continue;
    const country = typeof jl.location.country?.name === 'string' ? jl.location.country.name.trim() : '';
    places.push(country && !name.toLowerCase().includes(country.toLowerCase()) ? `${name}, ${country}` : name);
  }
  let text = places.join('; ');
  if (job?.workArrangementEnum === 'REMOTE' && !/remote/i.test(text)) {
    text = text ? `${text}; Remote` : 'Remote';
  }
  return text;
}

/**
 * @param {string} slug
 * @param {unknown} id
 * @returns {string | null}
 */
function postingUrl(slug, id) {
  const seg = typeof id === 'string' ? safeEncodeURIComponent(id) : null;
  return seg ? `https://${DEEL_HOST}/${slug}/job-details/${seg}/overview` : null;
}

/**
 * Parse the page of a board. An empty `jobPostings` is an empty board. The "Job Board Not Found" page and a page without
 * `jobPostings` throw.
 *
 * @param {string} html
 * @param {{slug: string, company: string}} opts
 * @returns {Array<import('./_types.js').Job>}
 */
export function parseDeelBoard(html, { slug, company }) {
  if (typeof html !== 'string' || !html) throw new Error('deel: empty response body');
  if (/<title>\s*Job Board Not Found\s*<\/title>/i.test(html)) {
    throw new Error(`deel: no board at jobs.deel.com/${slug} (Job Board Not Found)`);
  }
  const stream = readFlightStream(html);
  if (!stream) throw new Error('deel: page carries no Next.js flight data — markup changed?');

  const tenant = stream.indexOf('"jobPostings":[');
  if (tenant >= 0) {
    const rows = readJsonArrayAt(stream, tenant + '"jobPostings":'.length);
    if (!Array.isArray(rows)) throw new Error('deel: jobPostings is not an array');
    return parseTenantPostings(rows, { slug, company });
  }

  throw new Error('deel: no jobPostings in page payload — markup changed?');
}

/**
 * @param {any[]} rows
 * @param {{slug: string, company: string}} opts
 */
function parseTenantPostings(rows, { slug, company }) {
  const out = [];
  for (const r of rows) {
    const title = typeof r?.title === 'string' ? r.title.trim() : '';
    const url = postingUrl(slug, r?.id);
    if (!title || !url) continue;
    // When it went live, because the draft can be weeks older.
    const published = Array.isArray(r.jobPostingPublications)
      ? r.jobPostingPublications.map((p) => p?.currentState).find((s) => typeof s?.stateSlug === 'string' && s.stateSlug.startsWith('published'))
      : undefined;
    out.push({
      title,
      url,
      company,
      location: locationOf(r.job),
      postedAt: toEpochMs(published?.createdAt) ?? toEpochMs(r.createdAt),
    });
  }
  return out;
}
