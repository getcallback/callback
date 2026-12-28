// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { intInRange, maxPagesOf } from './_config-utils.mjs';
import { identityId } from './_ids.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';

// UKG Ready (formerly Kronos Workforce Ready). The page `https://secureN.saashr.com/ta/{company}.careers` reads one public
// address on the same host:
//
//   GET /ta/rest/ui/recruitment/companies/%7C{company}/job-requisitions
//         ?offset={page}&size={n}&sort=desc
//   → {"job_requisitions":[{"id":738859525,"job_title":…,"location":{"city":…,
//        "state":…,"country":…},"selected_loc_value_for_cp_display":
//        "Remote - United States","is_remote_job":true,
//        "job_description":"<teaser ending in ...>"}],
//      "_paging":{"offset":1,"size":100,"total":8}}
//
// `offset` is the number of the PAGE, from 1, and not of a row. A `size` above 200 answers 400. There is no posting date, and
// `job_description` is cut short. `ukg_ready.fetchDetails` reads the full text from
//
//   GET /ta/rest/ui/recruitment/companies/%7C{company}/job-requisitions/{id}
//   → {"job_preview":"<html>","job_description":"<html>","job_requirement":"<html>",…}
//
// A careers page can redirect to another `secureN` host, but this address answers on any of them, so no redirect is followed.
// An unknown company answers 410.
//
//   - name: Example Co
//     careers_url: https://secure6.saashr.com/ta/1234567.careers?CareersSearch
//     ukg_ready:
//       fetchDetails: false  # optional, the full text of each posting
//       detailLimit: 25      # 1 to 100, default 25

const HOST_RE = /^secure\d{0,3}\.saashr\.com$/;
const PATH_RE = /^\/ta\/([A-Za-z0-9_-]{1,64})\.careers\/?$/;
const PAGE_SIZE = 100;
const DEFAULT_MAX_PAGES = 20;
const MAX_PAGES_CAP = 100;
const PAGE_DELAY_MS = 250;
const DETAIL_PACE_MS = 250;
const TIMEOUT_MS = 15_000;

/** @param {unknown} value */
function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Only the host and the company come from the entry.
 * @param {any} entry
 * @returns {{ origin: string, company: string } | null}
 */
function resolveBoard(entry) {
  let parsed;
  try {
    parsed = new URL(text(entry?.careers_url));
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  if (!HOST_RE.test(host)) return null;
  const company = parsed.pathname.match(PATH_RE)?.[1];
  if (!company) return null;
  return { origin: `https://${host}`, company };
}

/** @param {{ origin: string, company: string }} board */
function requisitionsBase(board) {
  return `${board.origin}/ta/rest/ui/recruitment/companies/%7C${board.company}/job-requisitions`;
}

/** @param {unknown} location */
function placeName(location) {
  if (!location || typeof location !== 'object') return '';
  const loc = /** @type {Record<string, unknown>} */ (location);
  return [text(loc.city), text(loc.state), text(loc.country)].filter(Boolean).join(', ');
}

/**
 * One page of the list. A missing `job_requisitions` throws, because a changed API must not look like an empty board.
 * `rawCount` counts the dropped rows too.
 * @param {any} json
 * @param {{ origin: string, company: string }} board
 * @param {string} companyName
 */
function parseRequisitions(json, board, companyName) {
  const rows = json && typeof json === 'object' ? json.job_requisitions : null;
  if (!Array.isArray(rows)) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`ukg-ready: unexpected response, expected job_requisitions[], got: [${got}]`);
  }
  const total = Number.isInteger(json._paging?.total) ? json._paging.total : null;
  const jobs = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = decodeEntities(text(row.job_title));
    // Digits only, because the id becomes part of the URL.
    const id = typeof row.id === 'number' || typeof row.id === 'string' ? String(row.id) : '';
    if (!title || !/^\d{1,20}$/.test(id)) continue;
    const display = decodeEntities(text(row.selected_loc_value_for_cp_display));
    const posting = identityId(row.id);
    jobs.push({
      id,
      job: {
        title,
        url: `${board.origin}/ta/${board.company}.careers?ShowJob=${id}`,
        company: companyName,
        location: display || placeName(row.location),
        ...(posting ? { listingIdentity: { ats_provider: 'ukg-ready', board_slug: board.company, posting_id: posting } } : {}),
      },
    });
  }
  return { rows: jobs, rawCount: rows.length, total };
}

/** @param {any} json */
function parseDetailText(json) {
  if (!json || typeof json !== 'object') return '';
  return [json.job_preview, json.job_description, json.job_requirement]
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => htmlToText(part))
    .filter(Boolean)
    .join('\n\n');
}

/** @type {Provider} */
export default {
  id: 'ukg-ready',

  detect(entry) {
    const board = resolveBoard(entry);
    return board ? { url: requisitionsBase(board) } : null;
  },

  async fetch(entry, ctx) {
    const board = resolveBoard(entry);
    if (!board) {
      throw new Error(`ukg-ready: entry "${entry?.name || '(unnamed)'}" needs a careers_url like https://secure6.saashr.com/ta/<company>.careers`);
    }
    const companyName = text(entry?.name);
    const base = requisitionsBase(board);
    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const probing = ctxCap !== Infinity;
    const pagesToFetch = Math.min(maxPages, ctxCap);

    /** @type {any[]} */
    const jobs = [];
    /** @type {string[]} */
    const ids = [];
    const seen = new Set();
    let total = null;
    let stopReason = 'complete';
    let page = 0;

    for (; page < pagesToFetch; page++) {
      if (page > 0) await sleep(PAGE_DELAY_MS, ctx);
      let parsed;
      try {
        parsed = parseRequisitions(await fetchJsonWithRetry(ctx, `${base}?offset=${page + 1}&size=${PAGE_SIZE}&sort=desc`, {
          redirect: 'error',
          headers: { accept: 'application/json' },
          timeoutMs: TIMEOUT_MS,
        }), board, companyName);
      } catch (err) {
        // The first page failing is a broken board, not an empty one. A probe needs the error as it is.
        if (page === 0 || probing) throw err;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`⚠️  ukg-ready: ${companyName} truncated at page ${page + 1} (${jobs.length} jobs): ${message}`);
        stopReason = 'fetch-error';
        break;
      }
      if (total === null) total = parsed.total;
      let fresh = 0;
      for (const row of parsed.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        fresh++;
        jobs.push(row.job);
        ids.push(row.id);
      }
      if (parsed.rawCount === 0 || parsed.rawCount < PAGE_SIZE) break;
      if (fresh === 0) { // the source ignored the page number
        stopReason = 'repeated-page';
        console.error(`⚠️  ukg-ready: ${companyName} repeated page ${page} at page ${page + 1} (${jobs.length} jobs), the board may hold more`);
        break;
      }
    }
    if (stopReason === 'complete' && page === pagesToFetch && page === maxPages && maxPages < ctxCap) stopReason = 'cap';
    if (stopReason === 'cap') {
      console.error(`⚠️  ukg-ready: ${companyName} truncated at max_pages=${maxPages} (${jobs.length}${total !== null ? ` of ${total}` : ''} jobs), raise max_pages on this entry for more`);
    }
    if (stopReason === 'cap' || stopReason === 'fetch-error' || stopReason === 'repeated-page') {
      markTruncated(jobs, stopReason === 'cap' ? 'page-cap' : stopReason, {
        fetched: jobs.length,
        ...(total === null ? {} : { total }),
      });
    }

    const cfg = entry?.ukg_ready || {};
    if (cfg.fetchDetails !== true || probing) return jobs;
    const detailLimit = intInRange(cfg.detailLimit, 25, 1, 100);
    for (let i = 0; i < Math.min(jobs.length, detailLimit); i++) {
      if (i > 0) await sleep(DETAIL_PACE_MS, ctx);
      try {
        const detail = await fetchJsonWithRetry(ctx, `${base}/${ids[i]}`, {
          redirect: 'error',
          headers: { accept: 'application/json' },
          timeoutMs: TIMEOUT_MS,
        });
        const description = parseDetailText(detail);
        if (description) jobs[i].description = description;
      } catch {
        // The posting is good without its text.
      }
    }
    return jobs;
  },
};
