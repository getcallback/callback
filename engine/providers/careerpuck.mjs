// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// CareerPuck, the board of one employer at https://app.careerpuck.com/job-board/<permalink>. No sign-in.
//   GET https://api.careerpuck.com/v1/public/job-boards/<permalink>
//   { jobs: [...], employerProfile, departments, offices }: every job with its full text, in one answer.
//
// - `content` is HTML that was escaped, with names for punctuation too (`&lt;h3&gt;`, `&semi;`, `&lpar;`).
// - `applyUrl` is the employer's own link (iCIMS, Workday, …) and is used when it is https; else the row's `publicUrl`.
// - An unknown permalink answers 404, a board without open jobs 200 with `jobs: []`. Only `status: public` counts.

import { fetchJsonWithRetry } from './_http.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { coerceId } from './_ids.mjs';
import { workplaceField } from './_workplace-type.mjs';
import { toEpochMs } from './_dates.mjs';
import { httpsLink } from './_safe-url.mjs';

const CAREERPUCK_APP_HOST = 'app.careerpuck.com';
const API_ORIGIN = 'https://api.careerpuck.com';

const BOARD_PATH_RE = /^\/job-board\/([A-Za-z0-9][A-Za-z0-9_-]{0,99})(?:\/|$)/;

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
export function boardPermalinkOf(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== CAREERPUCK_APP_HOST) return null;
  const m = parsed.pathname.match(BOARD_PATH_RE);
  return m ? m[1] : null;
}

/**
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
export function resolvePermalink(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    const permalink = boardPermalinkOf(raw);
    if (permalink) return permalink;
  }
  return null;
}

/** @param {string} permalink */
function apiUrl(permalink) {
  return `${API_ORIGIN}/v1/public/job-boards/${encodeURIComponent(permalink)}`;
}

/** @param {unknown} v */
function str(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

/**
 * @param {any} row
 * @returns {string | null}
 */
export function postingUrl(row) {
  const apply = httpsLink(row?.applyUrl);
  if (apply) return apply;
  const page = httpsLink(row?.publicUrl);
  return page && new URL(page).hostname === CAREERPUCK_APP_HOST ? page : null;
}

/**
 * @param {unknown} content
 * @returns {string}
 */
export function descriptionText(content) {
  if (typeof content !== 'string' || !content) return '';
  return htmlToText(decodeEntities(content, { bareNumeric: true }));
}

/**
 * @param {any} row
 * @param {string} companyName
 * @param {string} permalink
 */
export function parseCareerPuckJob(row, companyName, permalink) {
  if (!row || typeof row !== 'object') return null;
  if (row.status !== 'public') return null;
  const title = str(row.title);
  const url = postingUrl(row);
  if (!title || !url) return null;
  /** @type {import('./_types.js').Job} */
  const job = { title, url, company: companyName, location: str(row.location) };
  const postedAt = toEpochMs(row.postedAt);
  if (postedAt !== undefined) job.postedAt = postedAt;
  const description = descriptionText(row.content);
  if (description) job.description = description;
  const requisitionId = coerceId(row.requisitionId);
  if (requisitionId) job.requisitionId = requisitionId;
  const language = str(row.language);
  if (language) job.language = language;
  Object.assign(job, workplaceField(row.workplaceType));
  const postingId = typeof row.permalink === 'string' && row.permalink && row.permalink === row.permalink.trim()
    ? row.permalink
    : '';
  if (postingId && !/[\u0000-\u001f\u007f]/.test(postingId)) {
    job.listingIdentity = { ats_provider: 'careerpuck', board_slug: permalink, posting_id: postingId };
  }
  return job;
}

/**
 * Throws without a `jobs` list, so that a changed API does not read as an empty board.
 * @param {any} json
 * @param {string} companyName
 * @param {string} permalink
 * @returns {import('./_types.js').Job[]}
 */
export function parseCareerPuckBoard(json, companyName, permalink) {
  const rows = json && typeof json === 'object' && Array.isArray(json.jobs) ? json.jobs : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`careerpuck: unexpected response — expected jobs[], got: [${got}]`);
  }
  const company = str(companyName) || str(json.employerProfile?.name);
  /** @type {import('./_types.js').Job[]} */
  const jobs = [];
  const seen = new Set();
  for (const row of rows) {
    const job = parseCareerPuckJob(row, company, permalink);
    if (!job || seen.has(job.url)) continue;
    seen.add(job.url);
    jobs.push(job);
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'careerpuck',

  detect(entry) {
    const permalink = resolvePermalink(entry);
    return permalink ? { url: apiUrl(permalink) } : null;
  },

  async fetch(entry, ctx) {
    const permalink = resolvePermalink(entry);
    if (!permalink) {
      throw new Error(`careerpuck: no app.careerpuck.com/job-board/<permalink> in careers_url/api for ${entry?.name}`);
    }
    let json;
    try {
      json = await fetchJsonWithRetry(ctx, apiUrl(permalink), { redirect: 'error' });
    } catch (err) {
      if (err?.status === 404) {
        const gone = new Error(`careerpuck: board "${permalink}" answered 404 — no such CareerPuck job board`);
        /** @type {any} */ (gone).status = 404;
        throw gone;
      }
      throw err;
    }
    return parseCareerPuckBoard(json, entry.name, permalink);
  },
};
