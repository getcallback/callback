// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// HiBob: the careers sites of its hiring module, one employer per entry.
//
//   - name: Acme
//     careers_url: https://acme.careers.hibob.com/jobs
//
// The name before `careers.hibob.com` can end in something HiBob added (`acme-641e1b39232b`) and is used as it is. Any path
// works, a link to one posting too. The page gets all postings from one address:
//
//   GET https://<tenant>.careers.hibob.com/api/job-ad
//   companyidentifier: <tenant>
//
// Without that header the request is refused. The answer is `{ filterGroups, jobAdDetails: [...], jobOpeningMetadata }` with
// every posting and its full text. A large board can pass the default limit of 10 MB, hence MAX_BODY_BYTES.
//
// Pay (`payTransparencyMinSalary` and the like) is read only when its period is `Annual`. A bound of 0 means "not set".
//
// An unknown tenant answers 401 with an HTML page, or 404. The 401 is reported as 404, so that it counts as a missing
// board and not as one behind a login.

import { htmlToText } from './_html-to-text.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { hasWholeWord as containsWholeWord } from './_country.mjs';
import { toEpochMs } from './_dates.mjs';

const HIBOB_CAREERS_SUFFIX = '.careers.hibob.com';
const TENANT_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const MAX_BODY_BYTES = 32 * 1024 * 1024;

/**
 * The tenant in a HiBob careers URL. Only the host name is read.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function resolveHibobTenant(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(HIBOB_CAREERS_SUFFIX)) return null;
  const tenant = host.slice(0, -HIBOB_CAREERS_SUFFIX.length);
  return TENANT_LABEL_RE.test(tenant) ? tenant : null;
}

/** @param {{ api?: unknown, careers_url?: unknown } | null | undefined} entry */
function tenantOf(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return resolveHibobTenant(entry.api) || resolveHibobTenant(entry.careers_url);
}

/** @param {unknown} value */
function str(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The pay per year of a posting. One bound alone counts as both.
 * @param {any} row
 * @returns {{min: number, max: number, currency: string} | null}
 */
export function parseHibobSalary(row) {
  if (str(row?.payTransparencySalaryPayPeriod).toLowerCase() !== 'annual') return null;
  /** @param {unknown} v */
  const amount = (v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const min = amount(row.payTransparencyMinSalary);
  const max = amount(row.payTransparencyMaxSalary);
  if (min == null && max == null) return null;
  const low = /** @type {number} */ (min ?? max);
  const high = /** @type {number} */ (max ?? min);
  return { min: Math.min(low, high), max: Math.max(low, high), currency: str(row.payTransparencySalaryCurrency).toUpperCase() };
}

/**
 * "<site>, <country>", without the country when the site names it, and with "Remote" when a remote job does not say so.
 * @param {any} row
 */
function locationOf(row) {
  const site = str(row.site);
  const country = str(row.country);
  const parts = [site];
  if (country && !containsWholeWord(site, country)) parts.push(country);
  if (str(row.workspaceTypeId) === 'remote' && !containsWholeWord(site, 'remote')) parts.push('Remote');
  return parts.filter(Boolean).join(', ');
}

/**
 * Parse the answer of `/api/job-ad`. An empty `jobAdDetails` is an empty board, a missing one throws. A row without a title
 * or an id is dropped.
 *
 * @param {any} json
 * @param {string} origin - `https://<tenant>.careers.hibob.com`
 * @param {string} company
 * @returns {Job[]}
 */
export function parseHibobJobAds(json, origin, company) {
  const rows = json && typeof json === 'object' && Array.isArray(json.jobAdDetails) ? json.jobAdDetails : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`hibob: unexpected response from ${origin}/api/job-ad — expected jobAdDetails[], got: [${got}]`);
  }
  /** @type {Job[]} */
  const jobs = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const title = str(row.title);
    const id = str(row.id);
    if (!title || !id) continue;
    const seg = safeEncodeURIComponent(id);
    if (seg === null) continue;
    /** @type {Job} */
    const job = { title, url: `${origin}/jobs/${seg}`, company, location: locationOf(row) };
    const postedAt = toEpochMs(row.publishedAt);
    if (postedAt !== undefined) job.postedAt = postedAt;
    const language = str(row.language);
    if (language) job.language = language;
    const salary = parseHibobSalary(row);
    if (salary) job.salary = salary;
    const description = htmlToText(
      ['description', 'responsibilities', 'requirements', 'benefits']
        .map((key) => (typeof row[key] === 'string' ? row[key] : ''))
        .filter(Boolean)
        .join('<br>'),
    );
    if (description) job.description = description;
    jobs.push(job);
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'hibob',

  /** @param {{ careers_url?: unknown, api?: unknown }} entry */
  detect(entry) {
    const tenant = tenantOf(entry);
    return tenant ? { url: `https://${tenant}${HIBOB_CAREERS_SUFFIX}/api/job-ad` } : null;
  },

  /**
   * @param {{ name?: string, careers_url?: unknown, api?: unknown }} entry
   * @param {import('./_types.js').Context} ctx
   */
  async fetch(entry, ctx) {
    const tenant = tenantOf(entry);
    if (!tenant) {
      throw new Error(`hibob: ${entry?.name ?? 'entry'} is not a HiBob careers site (https://<tenant>.careers.hibob.com)`);
    }
    const origin = `https://${tenant}${HIBOB_CAREERS_SUFFIX}`;
    let json;
    try {
      json = await ctx.fetchJson(`${origin}/api/job-ad`, {
        redirect: 'error',
        headers: { accept: 'application/json', companyidentifier: tenant },
        maxBytes: MAX_BODY_BYTES,
      });
    } catch (err) {
      if (/** @type {any} */ (err)?.status === 401) {
        // Without the tenant's name: verify-portals takes the word "network" in a message for a network failure, and a name can
        // contain it.
        const gone = /** @type {Error & { status?: number }} */ (
          new Error('hibob: not a HiBob careers site (HTTP 401) — check the tenant label in careers_url')
        );
        gone.status = 404;
        throw gone;
      }
      throw err;
    }
    return parseHibobJobAds(json, origin, String(entry?.name ?? ''));
  },
};
