// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Remote (remote.com, the employer-of-record company): its own jobs at apply.remote.com. Not the job board of remoteok.mjs.
//
//   - name: Remote
//     careers_url: https://apply.remote.com/jobs
//
// The address is the one its own page calls and is not documented. One answer holds the whole board:
//
//   GET https://apply.remote.com/api/public/jobs
//   → { jobs: [{ public_id, title, location, workplace, opened_at, department,
//                employment_type, accepting_applications, status, pay, … }] }
//
// A posting is at https://apply.remote.com/jobs/{public_id}. `description` in the list is only its first paragraph, often
// just ".", so it is not read. The full text would cost one request per posting.
//
// `location` is a region code or several ("EMEA, NORAM"). A known code is kept and also written out, so a filter with
// either word matches:
//
//   "EMEA, NORAM" → "Remote · EMEA (Europe, Middle East & Africa) / NORAM (North America)"

import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

const HOST = 'apply.remote.com';
const API_URL = `https://${HOST}/api/public/jobs`;
const POSTING_BASE = `https://${HOST}/jobs/`;
const COMPANY = 'Remote';

/** Keys are upper case. An unknown code stays as it is. */
const REGION_NAMES = Object.freeze({
  EMEA: 'Europe, Middle East & Africa',
  NORAM: 'North America',
  LATAM: 'Latin America',
  APAC: 'Asia-Pacific',
});

/** An unknown `workplace` is left out. */
const WORKPLACE_LABELS = Object.freeze({
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
  on_site: 'On-site',
  'on-site': 'On-site',
  office: 'On-site',
});

/**
 * The pay per year. `pay.rows` has one row per region. With more than one the pay depends on where the person lives, so
 * only a single row is read.
 * @param {any} pay
 * @returns {Job['salary'] | undefined}
 */
function parsePay(pay) {
  const rows = pay && Array.isArray(pay.rows) ? pay.rows : [];
  if (rows.length !== 1) return undefined;
  const row = rows[0];
  const bound = (/** @type {unknown} */ v) => {
    if (typeof v !== 'number' && typeof v !== 'string') return undefined;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const lo = bound(row?.min);
  const hi = bound(row?.max);
  const currency = typeof row?.currency === 'string' ? row.currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(currency) || (lo === undefined && hi === undefined)) return undefined;
  return {
    min: Math.min(lo ?? /** @type {number} */ (hi), hi ?? /** @type {number} */ (lo)),
    max: Math.max(lo ?? /** @type {number} */ (hi), hi ?? /** @type {number} */ (lo)),
    currency,
    period: 'year',
    posted: { ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) },
  };
}

/**
 * @param {unknown} location - e.g. "EMEA, NORAM"
 * @param {unknown} workplace - e.g. "remote"
 * @returns {string}
 */
export function formatRemoteLocation(location, workplace) {
  const seen = new Set();
  const regions = [];
  if (typeof location === 'string') {
    for (const raw of location.split(',')) {
      const code = raw.trim();
      if (!code) continue;
      const key = code.toUpperCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const name = Object.prototype.hasOwnProperty.call(REGION_NAMES, key)
        ? REGION_NAMES[/** @type {keyof typeof REGION_NAMES} */ (key)]
        : '';
      regions.push(name ? `${key} (${name})` : code);
    }
  }
  const wpKey = typeof workplace === 'string' ? workplace.trim().toLowerCase() : '';
  const wp = Object.prototype.hasOwnProperty.call(WORKPLACE_LABELS, wpKey)
    ? WORKPLACE_LABELS[/** @type {keyof typeof WORKPLACE_LABELS} */ (wpKey)]
    : '';
  return [wp, regions.join(' / ')].filter(Boolean).join(' · ');
}

/**
 * Parse the list. A missing `jobs[]` throws, so that a changed API does not look like an empty board.
 * @param {any} json
 * @returns {Job[]}
 */
export function parseRemoteJobs(json) {
  const rows = json && Array.isArray(json.jobs) ? json.jobs : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`remote-com: unexpected API response — expected jobs[], got: [${got}]`);
  }

  /** @type {Job[]} */
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    // Either one closes a posting. An unknown status does not.
    if (row.accepting_applications === false || row.status === 'closed') continue;
    const title = typeof row.title === 'string' ? row.title.trim() : '';
    if (!title) continue;
    const id = typeof row.public_id === 'string' ? row.public_id.trim() : '';
    if (!id) continue;
    const seg = safeEncodeURIComponent(id);
    if (seg === null) continue;

    /** @type {Job} */
    const job = {
      title,
      url: `${POSTING_BASE}${seg}`,
      company: COMPANY,
      location: formatRemoteLocation(row.location, row.workplace),
      externalId: id,
    };
    const postedAt = toEpochMs(row.opened_at);
    if (postedAt !== undefined) job.postedAt = postedAt;
    const salary = parsePay(row.pay);
    if (salary) job.salary = salary;
    out.push(job);
  }
  return out;
}

/** @param {unknown} raw */
function isRemoteAtsUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === HOST;
}

/** @type {Provider} */
export default {
  id: 'remote-com',

  /**
   * Any path on apply.remote.com, a link to one posting too.
   * @param {{ careers_url?: unknown, api?: unknown }} entry
   */
  detect(entry) {
    if (!entry || typeof entry !== 'object') return null;
    return isRemoteAtsUrl(entry.careers_url) || isRemoteAtsUrl(entry.api) ? { url: API_URL } : null;
  },

  /**
   * @param {object} _entry
   * @param {{ fetchJson: (url: string, opts?: object) => Promise<any> }} ctx
   * @returns {Promise<Job[]>}
   */
  async fetch(_entry, ctx) {
    const json = await ctx.fetchJson(API_URL, {
      headers: { accept: 'application/json' },
      redirect: 'error',
    });
    return parseRemoteJobs(json);
  },
};
