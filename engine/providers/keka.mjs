// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchJsonWithRetry } from './_http.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { coerceId } from './_ids.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

// Keka, common with mid-size employers in India: `https://<tenant>.keka.com/careers`, one employer per entry. Its page gets the
// whole list from one address:
//
//   GET https://<tenant>.keka.com/careers/api/jobs/default/active
//   → [{ id, title, description, jobLocations: [{ name, city, state,
//        countryName }], publishedOn, ... }]
//
// robots.txt allows only /careers/. `salaryRange` is not read, because its period is often wrong (15 to 20 "a year",
// 12,00,000 "a month"). An unknown tenant answers 302 to `/careers/Content/TenantNotFound.html`.

const KEKA_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.keka\.com$/;

// Keka's own, never an employer.
const RESERVED_LABELS = new Set(['www', 'app', 'api', 'help', 'support', 'blog', 'docs', 'status', 'mail', 'developers']);

/**
 * `https://<tenant>.keka.com` for an entry. Only the host name comes from it.
 * @param {any} entry
 * @returns {string | null}
 */
export function resolveOrigin(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try {
      parsed = new URL(raw.trim());
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    const host = parsed.hostname.toLowerCase();
    if (!KEKA_HOST_RE.test(host)) continue;
    if (RESERVED_LABELS.has(host.slice(0, -'.keka.com'.length))) continue;
    return `https://${host}`;
  }
  return null;
}

/**
 * "City, Country" for each place, joined with "; ". `name` is the office's internal name ("HQ - Tower 2"), so it only
 * stands in when both are missing.
 * @param {any} row
 * @returns {string}
 */
export function jobLocation(row) {
  const locs = Array.isArray(row?.jobLocations) ? row.jobLocations : [];
  const parts = [];
  for (const loc of locs) {
    if (!loc || typeof loc !== 'object') continue;
    const place = [loc.city, loc.countryName]
      .map((p) => (typeof p === 'string' ? p.trim() : ''))
      .filter(Boolean)
      .join(', ');
    const label = place || (typeof loc.name === 'string' ? loc.name.trim() : '');
    if (label && !parts.includes(label)) parts.push(label);
  }
  return parts.join('; ');
}

/**
 * Parse the list. `[]` is an empty board. Anything but an array is a changed API and throws. A row without a title or an id
 * is dropped.
 *
 * @param {any} json
 * @param {string} companyName
 * @param {string} origin  e.g. "https://acme.keka.com"
 * @returns {import('./_types.js').Job[]}
 */
export function parseKekaResponse(json, companyName, origin) {
  if (!Array.isArray(json)) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`keka: unexpected response — expected a jobs array, got: [${got}]`);
  }
  const jobs = [];
  for (const row of json) {
    if (!row || typeof row !== 'object') continue;
    const title = typeof row.title === 'string' ? row.title.replace(/\s+/g, ' ').trim() : '';
    const id = coerceId(row.id);
    if (!title || id === undefined) continue;
    // A lone surrogate in the id would make encodeURIComponent throw. Drop only this job.
    const seg = safeEncodeURIComponent(id);
    if (seg === null) continue;
    /** @type {import('./_types.js').Job} */
    const job = {
      title,
      url: `${origin}/careers/jobdetails/${seg}`,
      company: companyName,
      location: jobLocation(row),
    };
    const postedAt = toEpochMs(row.publishedOn);
    if (postedAt !== undefined) job.postedAt = postedAt;
    const description = htmlToText(row.description);
    if (description) job.description = description;
    jobs.push(job);
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'keka',

  detect(entry) {
    const origin = resolveOrigin(entry);
    return origin ? { url: `${origin}/careers` } : null;
  },

  async fetch(entry, ctx) {
    const origin = resolveOrigin(entry);
    if (!origin) {
      throw new Error(`keka: cannot derive a <tenant>.keka.com host for ${entry?.name} — set careers_url to https://<tenant>.keka.com/careers`);
    }

    // 'manual' only to read the 302 of an unknown tenant. It is never followed.
    let json;
    try {
      json = await fetchJsonWithRetry(ctx, `${origin}/careers/api/jobs/default/active`, { redirect: 'manual' });
    } catch (err) {
      if (err?.status >= 300 && err?.status < 400) {
        const e = new Error(`keka: ${entry.name} careers page redirected (${err.status} -> ${err.location}) — no such tenant`);
        /** @type {any} */ (e).status = 404;
        throw e;
      }
      throw err;
    }
    return parseKekaResponse(json, entry.name, origin);
  },
};
