// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { countryNameFromIso } from './_country.mjs';
import { safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

// Taleez, the board of one employer at https://<tenant>.taleez.com. No sign-in.
//   GET https://<tenant>.taleez.com/api/careez, the configuration of the site with every open job in it:
//   { name, url, …, jobs: [{ id, label, slug, contract, lang, remote, creationDate, publishDate,
//     location: { city, region, country, … } }] }
// `jobs: []` is a site without open jobs. A tenant that is gone answers 404.
// A posting is at https://taleez.com/apply/<slug>, not on the tenant's host.

const TALEEZ_HOST_RE = /^([a-z0-9][a-z0-9-]*)\.taleez\.com$/;

// Taleez's own, never an employer.
const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'api', 'blog', 'files', 'static', 'help', 'aide', 'status']);

const APPLY_BASE = 'https://taleez.com/apply/';

/**
 * @param {string} hostname
 * @returns {string | null}
 */
function tenantOf(hostname) {
  const m = TALEEZ_HOST_RE.exec(hostname);
  if (!m || RESERVED_SUBDOMAINS.has(m[1])) return null;
  return m[1];
}

/**
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
function resolveTenant(entry) {
  const rawApi = typeof entry?.api === 'string' ? entry.api : '';
  const rawCareers = typeof entry?.careers_url === 'string' ? entry.careers_url : '';
  const raw = (rawApi || rawCareers).trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  return tenantOf(parsed.hostname);
}

/** @param {string} tenant */
function apiUrlFor(tenant) {
  return `https://${tenant}.taleez.com/api/careez`;
}

/** @type {Provider} */
export default {
  id: 'taleez',

  detect(entry) {
    const tenant = resolveTenant(entry);
    return tenant ? { url: apiUrlFor(tenant) } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) {
      throw new Error(`taleez: cannot derive a <tenant>.taleez.com careers site for ${entry?.name}`);
    }
    const json = await ctx.fetchJson(apiUrlFor(tenant), { redirect: 'error' });
    return parseTaleezResponse(json, entry.name, tenant);
  },
};

/**
 * @param {string} tenant
 * @param {unknown} id
 */
export function taleezListingIdentity(tenant, id) {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return undefined;
  if (typeof tenant !== 'string' || !tenant) return undefined;
  return { ats_provider: 'taleez', board_slug: tenant, posting_id: String(id) };
}

/**
 * The country comes as a code ("FR") and is written out, so that a filter for "France" finds it.
 * @param {any} loc
 */
function formatLocation(loc) {
  if (!loc || typeof loc !== 'object') return '';
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const parts = [str(loc.city), str(loc.region), countryNameFromIso(loc.country) || str(loc.country)];
  /** @type {string[]} */
  const out = [];
  for (const p of parts) if (p && !out.includes(p)) out.push(p);
  return out.join(', ');
}

/**
 * The date is `creationDate`: `publishDate` moves every time a job is published again. Without a `jobs` list it throws, so
 * that a changed API does not read as an empty board.
 *
 * @param {any} json
 * @param {string} companyName
 * @param {string} tenant
 */
export function parseTaleezResponse(json, companyName, tenant) {
  const rows = json && typeof json === 'object' && Array.isArray(json.jobs) ? json.jobs : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
    throw new Error(`taleez: unexpected response for ${companyName} — expected a site object with jobs[], got: [${got}]`);
  }
  const out = [];
  for (const j of rows) {
    if (!j || typeof j !== 'object') continue;
    const title = typeof j.label === 'string' ? j.label.trim() : '';
    if (!title) continue;
    const slug = typeof j.slug === 'string' ? j.slug.trim() : '';
    const seg = slug ? safeEncodeURIComponent(slug) : null;
    if (!seg) continue;

    const base = formatLocation(j.location);
    const location = j.remote === true && !/\bremote\b/i.test(base) ? [base, 'Remote'].filter(Boolean).join(', ') : base;

    /** @type {import('./_types.js').Job} */
    const job = {
      title,
      url: APPLY_BASE + seg,
      company: companyName,
      location,
    };
    const postedAt = toEpochMs(j.creationDate) ?? toEpochMs(j.publishDate);
    if (postedAt !== undefined) job.postedAt = postedAt;
    if (typeof j.lang === 'string' && j.lang.trim()) job.language = j.lang.trim();
    const identity = taleezListingIdentity(tenant, j.id);
    if (identity) {
      job.listingIdentity = identity;
      job.externalId = identity.posting_id;
    }
    out.push(job);
  }
  return out;
}
