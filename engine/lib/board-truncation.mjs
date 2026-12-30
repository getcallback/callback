// @ts-check
// Whether a job board was read to its end, so that scan.mjs never counts half a board as a whole one.
// A provider says so on the array it returns: `jobs.truncated = { reason, fetched?, total? }`, or an older mark of its own.
import { cutText } from './cut-text.mjs';

/**
 * @typedef {{ reason: string, fetched?: number, total?: number, away?: string[], source: string }} BoardTruncation  `away`: the parts of the open index that had nothing of today
 */

// The older marks: `workdayTruncated` and the like, and `peoplesoftIncomplete`.
const LEGACY_TAG_RE = /^[a-z][A-Za-z0-9]*(?:Truncated|Incomplete)$/;

/**
 * @param {unknown} value
 * @returns {string}
 */
function reasonOf(value) {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object') {
    const r = /** @type {any} */ (value).reason;
    if (typeof r === 'string' && r) return r;
  }
  return 'incomplete';
}

/**
 * Whether a provider's result says the board was only partly read, and why.
 *
 * @param {unknown} jobs - the array a provider's fetch() returned.
 * @returns {BoardTruncation | null}
 */
export function boardTruncation(jobs) {
  if (!Array.isArray(jobs)) return null;
  const anyJobs = /** @type {any} */ (jobs);
  const canonical = anyJobs.truncated;
  if (canonical) {
    /** @type {BoardTruncation} */
    const out = { reason: reasonOf(canonical), source: 'truncated' };
    if (typeof canonical === 'object') {
      if (Number.isFinite(canonical.fetched)) out.fetched = canonical.fetched;
      if (Number.isFinite(canonical.total)) out.total = canonical.total;
      if (Array.isArray(canonical.away)) out.away = canonical.away;
    }
    return out;
  }
  for (const key of Object.keys(jobs)) {
    if (!LEGACY_TAG_RE.test(key)) continue;
    const value = anyJobs[key];
    if (!value) continue;
    return { reason: value === true ? 'cap-or-fetch-error' : reasonOf(value), source: key };
  }
  return null;
}

/**
 * Marks the array as partly read, and returns it.
 *
 * @template T
 * @param {T[]} jobs
 * @param {string} reason - short machine-readable cause, e.g. 'page-cap', 'rate-limited'.
 * @param {{ fetched?: number, total?: number }} [counts]
 * @returns {T[]}
 */
export function markTruncated(jobs, reason, counts = {}) {
  /** @type {any} */ (jobs).truncated = { ...counts, reason };
  return jobs;
}

const LONGEST_FIELD = 5_000; // a post open in a hundred places names them in less

/**
 * A job as its board gave it, with no title, place or company longer than a real one. A site can put a megabyte of
 * spaces in a title, and the checks that read it again and again would stand still on that one job.
 *
 * @template {Record<string, any>} T
 * @param {T} job
 * @returns {T}
 */
export function cutFields(job) {
  for (const key of ['title', 'location', 'company']) if (job?.[key]?.length > LONGEST_FIELD && typeof job[key] === 'string') /** @type {any} */ (job)[key] = cutText(job[key], LONGEST_FIELD);
  return job;
}

/**
 * Marks the array as read through searches only (see engine/providers/_types.js): each search can succeed while other titles are
 * never seen. An empty keyword reads the whole board, so a list with one gets no mark.
 *
 * @template T
 * @param {T[]} jobs
 * @param {string} config - the portals.yml key that scopes the entry, e.g. 'keywords'.
 * @param {unknown} queries - the keywords the provider ran.
 * @returns {T[]}
 */
export function markKeywordScope(jobs, config, queries) {
  const list = Array.isArray(queries) ? queries.map((q) => String(q ?? '')) : [];
  if (list.length === 0 || list.some((q) => !q.trim())) return jobs;
  return Object.assign(jobs, { queryScope: { config, queries: list.map((q) => q.trim()) } });
}
