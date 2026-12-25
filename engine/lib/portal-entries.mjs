// @ts-check
/** engine/lib/portal-entries.mjs: what a program needs before it adds a company to portals.yml. */
import { parseBoardUrl } from './parse-board-url.mjs';

/**
 * The public API URLs that portals.yml keeps under `api:`, read back to the board URL they name.
 * parseBoardUrl() reads board and posting links; these five API hosts name the same board.
 * @type {ReadonlyArray<[RegExp, (m: RegExpMatchArray) => string]>}
 */
const API_FORMS = Object.freeze([
  [/^https?:\/\/boards-api\.(eu\.)?greenhouse\.io\/v1\/boards\/([A-Za-z0-9._-]+)/i, (m) => `https://job-boards.${m[1] ?? ''}greenhouse.io/${m[2]}`],
  [/^https?:\/\/api\.(eu\.)?lever\.co\/v0\/postings\/([A-Za-z0-9._-]+)/i, (m) => `https://jobs.${m[1] ?? ''}lever.co/${m[2]}`],
  [/^https?:\/\/api\.ashbyhq\.com\/posting-api\/job-board\/([A-Za-z0-9._-]+)/i, (m) => `https://jobs.ashbyhq.com/${m[1]}`],
  [/^https?:\/\/apply\.workable\.com\/api\/v[0-9]+\/(?:accounts|widget\/accounts)\/([A-Za-z0-9._-]+)/i, (m) => `https://apply.workable.com/${m[1]}`],
  [/^https?:\/\/api\.smartrecruiters\.com\/v1\/companies\/([A-Za-z0-9._-]+)/i, (m) => `https://careers.smartrecruiters.com/${m[1]}`],
]);

/**
 * parseBoardUrl(), after reading an API URL back to its board URL.
 * @param {string} url
 */
function readBoard(url) {
  for (const [re, toBoard] of API_FORMS) { const m = url.match(re); if (m) return parseBoardUrl(toBoard(m)); }
  return parseBoardUrl(url);
}

/**
 * portals.yml entries for the dedupe: tracked_companies and job_boards (one name
 * namespace for the validator), plus each careers_url and api read back to its
 * canonical board, so an entry written on a legacy host or as an API URL still
 * matches the board's own careers_url.
 * @param {any} doc
 */
export function portalEntriesForDedupe(doc) {
  const out = [];
  for (const key of ['tracked_companies', 'job_boards']) {
    for (const e of Array.isArray(doc?.[key]) ? doc[key] : []) {
      if (!e || typeof e !== 'object') continue;
      out.push(e);
      for (const u of [e.careers_url, e.api]) {
        if (typeof u !== 'string') continue;
        const p = readBoard(u.trim());
        if (!('error' in p) && p.careers_url !== u) out.push({ careers_url: p.careers_url });
      }
    }
  }
  return out;
}

/** The time in the name of the copy of portals.yml that is made before it changes. */
export const backupStamp = (/** @type {Date} */ d) => d.toISOString().replace(/[:.]/g, '');
