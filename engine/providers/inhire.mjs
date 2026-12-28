// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { safeEncodeURIComponent } from './_safe-url.mjs';
import { workplaceField } from './_workplace-type.mjs';

// InHire, a Brazilian system, the board of one employer at https://<tenant>.inhire.app. No sign-in.
//   GET https://api.inhire.app/job-posts/public/pages   header X-Tenant: <tenant>
//   { tenantName, about, logo, ..., jobsPage: [{ jobId, displayName, status, workplaceType, location, careerPageId,
//     careerPageIds }] }: every posting in one answer.
//
// The list has no date and no text of the job. Those need a request for each posting (…/pages/<jobId>), which is not made.
// `jobsPage: []` is an employer without open jobs. An unknown tenant answers 404, a missing X-Tenant 400.
// A posting is at <tenant>.inhire.app/vagas/<jobId>/<slug>.

const API_URL = 'https://api.inhire.app/job-posts/public/pages';
const INHIRE_HOST_RE = /^([a-z0-9][a-z0-9-]*)\.inhire\.app$/;
// InHire's own, never an employer's.
const NON_TENANT_HOSTS = new Set(['api', 'www', 'files']);

/**
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
export function resolveInhireTenant(entry) {
  const raw = (typeof entry?.api === 'string' && entry.api.trim()) || (typeof entry?.careers_url === 'string' && entry.careers_url.trim()) || '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const tenant = INHIRE_HOST_RE.exec(parsed.hostname)?.[1];
  if (!tenant || NON_TENANT_HOSTS.has(tenant)) return null;
  return tenant;
}

/** @param {string} title */
function slugify(title) {
  return title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vaga';
}

/**
 * An odd id gives undefined, and the row is then told apart by its address.
 *
 * @param {string} tenant
 * @param {unknown} id
 * @returns {{ats_provider: 'inhire', board_slug: string, posting_id: string} | undefined}
 */
function inhireListingIdentity(tenant, id) {
  if (typeof tenant !== 'string' || !INHIRE_HOST_RE.test(`${tenant}.inhire.app`)) return undefined;
  if (typeof id !== 'string' || id === '' || id !== id.trim() || /[\u0000-\u001f\u007f]/.test(id)) return undefined;
  return { ats_provider: 'inhire', board_slug: tenant, posting_id: id };
}

/**
 * @param {any} json
 * @param {string} companyName
 * @param {string} tenant
 */
export function parseInhireResponse(json, companyName, tenant) {
  const rows = json && Array.isArray(json.jobsPage) ? json.jobsPage : null;
  if (!rows) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
    throw new Error(`inhire: unexpected response for ${companyName} — expected jobsPage[], got: [${got}]`);
  }
  const company = companyName || (typeof json.tenantName === 'string' ? json.tenantName.trim() : '');
  const jobs = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || row.status !== 'published') continue;
    const title = typeof row.displayName === 'string' ? row.displayName.trim() : '';
    const id = typeof row.jobId === 'string' ? row.jobId.trim() : '';
    if (!title || !id) continue;
    const segment = safeEncodeURIComponent(id);
    if (segment === null) continue;
    const listingIdentity = inhireListingIdentity(tenant, row.jobId);
    jobs.push({
      title,
      url: `https://${tenant}.inhire.app/vagas/${segment}/${slugify(title)}`,
      company,
      location: typeof row.location === 'string' ? row.location.trim() : '',
      ...workplaceField(row.workplaceType),
      ...(listingIdentity ? { listingIdentity } : {}),
    });
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'inhire',

  detect(entry) {
    const tenant = resolveInhireTenant(entry);
    return tenant ? { url: `https://${tenant}.inhire.app` } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveInhireTenant(entry);
    if (!tenant) throw new Error(`inhire: cannot derive tenant for ${entry?.name} — careers_url must be https://<tenant>.inhire.app`);
    let json;
    try {
      json = await ctx.fetchJson(API_URL, { headers: { 'X-Tenant': tenant }, redirect: 'error' });
    } catch (err) {
      if (err?.status === 404) {
        const dead = new Error(`inhire: tenant "${tenant}" not found (404) — wrong careers_url, or the employer left InHire`);
        /** @type {any} */ (dead).status = 404;
        throw dead;
      }
      throw err;
    }
    return parseInhireResponse(json, entry.name, tenant);
  },
};
