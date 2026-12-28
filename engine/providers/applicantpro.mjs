// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// ApplicantPro (now "isolved Talent Acquisition"): `<tenant>.applicantpro.com`, one employer per entry.
//
// The `/jobs/` page has no postings in its HTML. Its script gets all of them with one public request:
//
//   GET https://<tenant>.applicantpro.com/core/jobs/<domainId>?getParams={}
//
// `<domainId>` is a number in that page. It is kept in `ctx.idCache`, or set with `applicantpro: { domainId }`.
// The sitemap has no titles, so it would cost one request per posting. A list shorter than its `jobCount` is marked as
// partly read.
//
// The JSON-LD of a posting's own page is not read. Its `validThrough` is years ahead when there is no deadline, its
// `employmentType` can be wrong (CONTRACTOR on a permanent job), and its `identifier` is the id of the POSTING, so there is
// no `requisitionId`.

import { markTruncated } from '../lib/board-truncation.mjs';
import { cachedLookup } from './_cached-lookup.mjs';
import { coerceId } from './_ids.mjs';
import { fetchJsonWithRetry, fetchTextWithRetry } from './_http.mjs';
import { compensationPeriod, parseAmount } from './_salary-text.mjs';
import { toEpochMs } from './_dates.mjs';

const HOST_RE = /^[a-z0-9][a-z0-9-]*\.applicantpro\.com$/;
// Hosts of the vendor that are no employer.
const NON_TENANT_LABELS = new Set(['www', 'feeds']);
const TENANT_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * `https://<tenant>.applicantpro.com` for an entry. A `www.applicantpro.com/openings/<tenant>/…` link, as the sitemap and
 * other sites hand out, leads there too.
 * @param {any} entry
 * @returns {string | null}
 */
function resolveOrigin(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    let parsed;
    try { parsed = new URL(raw.trim()); } catch { continue; }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) continue;
    const host = parsed.hostname.toLowerCase();
    if (host === 'www.applicantpro.com') {
      const tenant = parsed.pathname.match(/^\/openings\/([^/]+)(?:\/|$)/i)?.[1]?.toLowerCase();
      if (tenant && TENANT_RE.test(tenant) && !NON_TENANT_LABELS.has(tenant)) {
        return `https://${tenant}.applicantpro.com`;
      }
      continue;
    }
    if (!HOST_RE.test(host) || NON_TENANT_LABELS.has(host.split('.')[0])) continue;
    return `https://${host}`;
  }
  return null;
}

/**
 * The site id in the source of a `/jobs/` page (`organizationId : 1, domainId : 2, getParams : …`). The lookbehind keeps
 * `rootDomainId` out, which is another number.
 * @param {unknown} html
 * @returns {number | null}
 */
export function extractDomainId(html) {
  if (typeof html !== 'string' || !html) return null;
  const match = html.match(/(?<![A-Za-z0-9_])domainId["']?\s*[:=]\s*["']?(\d+)/)
    || html.match(/\/core\/jobs\/(\d+)/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** @param {any} entry @param {string} origin @param {any} ctx */
async function resolveDomainId(entry, origin, ctx) {
  const pinned = entry?.applicantpro?.domainId;
  if (Number.isSafeInteger(pinned) && pinned > 0) return pinned;
  const host = new URL(origin).hostname;
  return cachedLookup(ctx?.idCache, host, async () => {
    const html = await fetchTextWithRetry(ctx, `${origin}/jobs/`, { redirect: 'error' });
    const id = extractDomainId(html);
    if (id === null) throw new Error(`applicantpro: could not find the site id on ${origin}/jobs/`);
    return id;
  }, {
    isValid: (v) => Number.isSafeInteger(v) && v > 0,
    isGone: (err) => err?.status === 404 || err?.status === 410,
  });
}

/** @param {any} row */
function locationOf(row) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  if (text(row.jobLocation)) return text(row.jobLocation);
  return [text(row.city), text(row.abbreviation) || text(row.stateName)].filter(Boolean).join(', ');
}

/** Pay per year only. Nothing is converted. @param {any} row */
function salaryOf(row) {
  if (compensationPeriod(row.payTypeFrame) !== 'annual') return undefined;
  const lo = parseAmount(row.minSalary);
  const hi = parseAmount(row.maxSalary);
  const min = lo && lo.min > 0 ? lo.min : undefined;
  const max = hi && hi.max > 0 ? hi.max : undefined;
  if (min === undefined && max === undefined) return undefined;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}

/**
 * Parse `{ success: true, data: { jobs: [{ id, title, jobLocation, city, abbreviation, startDateRef, minSalary, maxSalary,
 * payTypeFrame, … }], jobCount } }`. `jobs: []` is an employer without openings. Any other shape is a changed API and throws.
 * @param {any} json
 * @param {string} origin
 * @param {string} companyName
 */
export function parseListResponse(json, origin, companyName) {
  const rows = json && json.success !== false && Array.isArray(json?.data?.jobs) ? json.data.jobs : null;
  if (!rows) {
    const got = json && typeof json === 'object'
      ? Object.keys(json.data && typeof json.data === 'object' ? json.data : json).join(', ')
      : typeof json;
    throw new Error(`applicantpro: unexpected response — expected data.jobs[], got: [${got}]`);
  }
  const jobs = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = coerceId(row.id);
    const title = typeof row.title === 'string' ? row.title.replace(/\s+/g, ' ').trim() : '';
    // The id becomes a part of the URL, so digits only.
    if (!title || !id || !/^\d+$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const postedAt = toEpochMs(row.startDateRef);
    const salary = salaryOf(row);
    jobs.push({
      title,
      url: `${origin}/jobs/${id}`,
      company: companyName,
      location: locationOf(row),
      ...(postedAt !== undefined ? { postedAt } : {}),
      ...(salary ? { salary } : {}),
    });
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'applicantpro',

  detect(entry) {
    const origin = resolveOrigin(entry);
    return origin ? { url: `${origin}/jobs/` } : null;
  },

  async fetch(entry, ctx) {
    const origin = resolveOrigin(entry);
    if (!origin) throw new Error(`applicantpro: cannot derive an <tenant>.applicantpro.com origin for ${entry?.name}`);
    const domainId = await resolveDomainId(entry, origin, ctx);
    // `{}` means no filter.
    const listUrl = `${origin}/core/jobs/${domainId}?getParams=${encodeURIComponent('{}')}`;
    const json = await fetchJsonWithRetry(ctx, listUrl, { redirect: 'error' });
    const jobs = parseListResponse(json, origin, String(entry?.name || ''));

    const reported = Number(json?.data?.jobCount);
    const returned = json.data.jobs.length;
    if (Number.isFinite(reported) && reported > returned) {
      console.error(`⚠️  applicantpro: ${entry?.name} returned ${returned} of ${reported} postings — the list may be incomplete`);
      markTruncated(jobs, 'unread-postings', { fetched: returned, total: reported });
    }
    return jobs;
  },
};
