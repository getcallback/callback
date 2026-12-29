// @ts-check
/** @typedef {import('./_types.js').Job} Job */
/** @typedef {import('./_types.js').Context} Context */
// A public list of jobs that comes as JSON in numbered pages.
import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';

/**
 * Reads the pages one after the other, each job once. When a later page fails, the jobs before it are kept and the list
 * is marked as cut. A probe of verify-portals.mjs (`ctx.maxPages`) is never marked, and sees its own error.
 *
 * @param {Context} ctx
 * @param {object} list
 * @param {string} list.id        the provider, for the messages
 * @param {number} list.pages     the most pages to read
 * @param {number} list.pauseMs   between two pages, as the site asks
 * @param {(page: number) => string} list.address   counted from 1
 * @param {(json: any) => unknown} list.rows        the array of a page; anything else is not a page of this site
 * @param {(json: any, page: number) => boolean} list.more   whether a page follows
 * @param {(row: any) => Job | null} list.job       null for a row that cannot be used
 * @param {Object<string, string>} [list.headers]
 * @returns {Promise<Job[]>}
 */
export async function readPages(ctx, { id, pages, pauseMs, address, rows, more, job, headers }) {
  const probing = Number.isInteger(ctx.maxPages) && Number(ctx.maxPages) > 0;
  const most = probing ? Math.min(pages, Number(ctx.maxPages)) : pages;
  /** @type {Map<string, Job>} */
  const jobs = new Map();
  const cut = (/** @type {string} */ reason) => markTruncated([...jobs.values()], reason, { fetched: jobs.size });
  for (let page = 1; page <= most; page++) {
    if (page > 1) await sleep(pauseMs, ctx);
    let json;
    try {
      json = await fetchJsonWithRetry(ctx, address(page), { redirect: 'error', ...(headers && { headers }) });
    } catch (err) {
      if (page === 1 || probing) throw err;
      return cut('fetch-error');
    }
    const found = rows(json);
    if (!Array.isArray(found)) {
      if (page > 1) return cut('unrecognised-page');
      throw new Error(`${id}: unexpected answer, got ${json && typeof json === 'object' ? `the keys ${Object.keys(json).join(', ')}` : typeof json}`);
    }
    for (const row of found) {
      const one = row && typeof row === 'object' ? job(row) : null;
      if (one && !jobs.has(one.url)) jobs.set(one.url, one);
    }
    if (!found.length || !more(json, page)) return [...jobs.values()];
  }
  return probing ? [...jobs.values()] : cut('page-cap');
}

/** A text field without the space around it, or ''. @param {unknown} value */
export const textOf = (value) => (typeof value === 'string' ? value.trim() : '');

/** To spread into a job: absent when the source gave no date. @param {number | undefined} postedAt */
export const postedField = (postedAt) => (postedAt === undefined ? {} : { postedAt });
