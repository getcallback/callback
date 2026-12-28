// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Comeet (Spark Hire Recruit): the public careers API, which wants the uid and the token of the company:
//   https://www.comeet.co/careers-api/2.0/company/<uid>/positions?token=<token>
// An entry has that URL as `api:` or `careers_url:`, or the careers page at Comeet as `careers_url:`
// (https://www.comeet.com/jobs/<slug>/<uid>). That page has the token in `COMPANY_DATA = {...};` for its own apply form.
// A careers page on the company's own domain does not work, because it names no uid.

import { cachedLookup } from './_cached-lookup.mjs';
import { toEpochMs } from './_dates.mjs';

const COMEET_API_HOST = 'www.comeet.co';
// www.comeet.co/jobs/... redirects to the same path on www.comeet.com.
const COMEET_PAGE_HOSTS = new Set(['www.comeet.com', 'comeet.com', 'www.comeet.co']);
// Such as "30.005", "D1.00C", "5A.002".
const COMEET_UID = /^[0-9A-F]{1,8}\.[0-9A-F]{1,8}$/i;
const COMEET_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// Tokens are 26 to 36 uppercase hex characters. Any letters and digits pass, but nothing that could leave the query.
const COMEET_TOKEN = /^[0-9A-Za-z]{8,128}$/;

/**
 * The company that a careers page at Comeet, or a posting under it, belongs to.
 *
 * @param {unknown} raw
 * @returns {{ slug: string, uid: string } | null}
 */
export function parseComeetCareersPage(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  if (!COMEET_PAGE_HOSTS.has(parsed.hostname.replace(/\.$/, '').toLowerCase())) return null;
  const [jobs, slug, uid] = parsed.pathname.split('/').filter(Boolean);
  if (jobs !== 'jobs' || !slug || !uid) return null;
  if (!COMEET_SLUG.test(slug) || !COMEET_UID.test(uid)) return null;
  return { slug, uid };
}

/** @param {{ slug: string, uid: string }} tenant */
function careersPageUrl({ slug, uid }) {
  return `https://www.comeet.com/jobs/${slug}/${uid}`;
}

/**
 * The token for `uid` in a careers page. No error has the token in its message.
 *
 * @param {string} html
 * @param {string} uid
 * @returns {string}
 */
export function extractComeetToken(html, uid) {
  const match = String(html ?? '').match(/^\s*COMPANY_DATA\s*=\s*(\{.*\})\s*;?\s*$/m);
  if (!match) throw new Error(`comeet: careers page for ${uid} has no COMPANY_DATA record`);
  let record;
  try {
    record = JSON.parse(match[1]);
  } catch {
    throw new Error(`comeet: careers page for ${uid} has a COMPANY_DATA record that is not JSON`);
  }
  if (!record || typeof record !== 'object' || String(record.company_uid ?? '').toUpperCase() !== uid.toUpperCase()) {
    throw new Error(`comeet: careers page for ${uid} describes another company (company_uid ${JSON.stringify(record?.company_uid ?? null)})`);
  }
  const token = record.token;
  if (typeof token !== 'string' || !COMEET_TOKEN.test(token)) {
    throw new Error(`comeet: careers page for ${uid} carries no usable careers-api token`);
  }
  return token;
}

/** @param {unknown} raw */
function isComeetApiUrl(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    (!parsed.port || parsed.port === '443') &&
    hostname === COMEET_API_HOST &&
    parsed.pathname.startsWith('/careers-api/')
  );
}

// Its own check, not assertTrustedUrl: the address holds the token, which must not reach a message.
/** @param {string} url */
function assertComeetUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`comeet: invalid URL: ${redactToken(url)}`);
  }
  if (parsed.protocol !== 'https:') throw new Error(`comeet: URL must use HTTPS: ${redactToken(url)}`);
  if (parsed.username || parsed.password) throw new Error(`comeet: URL must not include credentials: ${redactToken(url)}`);
  if (parsed.port && parsed.port !== '443') throw new Error(`comeet: unexpected port "${parsed.port}" in ${redactToken(url)}`);
  const hostname = parsed.hostname.replace(/\.$/, '').toLowerCase();
  if (hostname !== COMEET_API_HOST)
    throw new Error(`comeet: untrusted hostname "${parsed.hostname}" — must be ${COMEET_API_HOST}`);
  if (!parsed.pathname.startsWith('/careers-api/'))
    throw new Error(`comeet: URL path must be the careers-api endpoint: ${redactToken(url)}`);
  parsed.hostname = hostname;
  return parsed.href;
}

// Keeps the token out of logs and error messages.
function redactToken(url) {
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has('token')) parsed.searchParams.set('token', 'REDACTED');
    return parsed.href;
  } catch {
    return typeof url === 'string' ? url.replace(/([?&]token=)[^&#]*/gi, '$1REDACTED') : url;
  }
}

/** @param {import('./_types.js').PortalEntry} entry */
function resolveApiUrl(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (isComeetApiUrl(entry.api)) return assertComeetUrl(entry.api);
  if (isComeetApiUrl(entry.careers_url)) return assertComeetUrl(entry.careers_url);
  return null;
}

/**
 * The API URL for a careers page at Comeet. The token comes from the page, or from ctx.idCache.
 *
 * @param {{ slug: string, uid: string }} tenant
 * @param {any} ctx
 */
async function resolveApiUrlFromPage(tenant, ctx) {
  const pageUrl = careersPageUrl(tenant);
  const token = await cachedLookup(ctx?.idCache, `${tenant.slug}/${tenant.uid}`, async () => {
    let html;
    try {
      // 'manual' only to name the failure: an unknown slug or uid answers 302 to the Comeet home page. It is never followed.
      html = await ctx.fetchText(pageUrl, { redirect: 'manual' });
    } catch (err) {
      if (err?.status >= 300 && err?.status < 400) {
        const where = typeof err.location === 'string' && err.location ? err.location : 'another page';
        throw Object.assign(
          new Error(`comeet: careers page ${pageUrl} redirects to ${where}; check the slug and uid in careers_url, or set api: to the careers-api URL`),
          { status: err.status },
        );
      }
      throw err;
    }
    return extractComeetToken(html, tenant.uid);
  }, {
    isValid: (v) => typeof v === 'string' && COMEET_TOKEN.test(v),
    // The page is gone for this company: drop the cached token.
    isGone: (err) => err?.status === 404 || err?.status === 410 || (err?.status >= 300 && err?.status < 400),
  });
  const url = new URL(`https://${COMEET_API_HOST}/careers-api/2.0/company/${tenant.uid}/positions`);
  url.searchParams.set('token', token);
  return assertComeetUrl(url.href);
}

/** @type {Provider} */
export default {
  id: 'comeet',

  detect(entry) {
    const apiUrl = resolveApiUrl(entry);
    // This URL can end up in a log. fetch() reads the real one from the entry again.
    if (apiUrl) return { url: redactToken(apiUrl) };
    const tenant = parseComeetCareersPage(entry?.careers_url);
    return tenant ? { url: careersPageUrl(tenant) } : null;
  },

  async fetch(entry, ctx) {
    let apiUrl = resolveApiUrl(entry);
    if (!apiUrl) {
      const tenant = parseComeetCareersPage(entry?.careers_url);
      if (!tenant) {
        throw new Error(`comeet: cannot derive API URL for ${entry.name} (set careers_url: to https://www.comeet.com/jobs/<slug>/<uid>, or api: to the full careers-api positions URL)`);
      }
      apiUrl = await resolveApiUrlFromPage(tenant, ctx);
    }
    assertComeetUrl(apiUrl);
    const json = await ctx.fetchJson(apiUrl, { redirect: 'error' });
    return parseComeetResponse(json, entry.name);
  },
};

/**
 * Parse the array of positions:
 *   [{ name, location: { name, is_remote }, url_active_page,
 *      url_comeet_hosted_page, time_updated, ... }]
 * `url_active_page` is the company's own page and goes before the one at Comeet, so its host can be any. A position without
 * an https URL is dropped. `time_updated` is the last edit, so it only says how old the job is at least.
 *
 * @param {any} json
 * @param {string} companyName
 * @returns {Array<{title: string, url: string, company: string, location: string, minAgeDays?: number}>}
 */
export function parseComeetResponse(json, companyName) {
  // [] is an empty board. Anything else is a changed or failing API, not "no open roles".
  if (!Array.isArray(json)) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
    throw new Error(`comeet: unexpected response for ${companyName} — expected an array of positions, got: [${got}]`);
  }
  const positions = json;
  return positions
    .map(row => {
      // A null row must not throw.
      const j = (row && typeof row === 'object') ? row : {};
      let url = '';
      for (const rawUrl of [j.url_active_page, j.url_comeet_hosted_page]) {
        if (typeof rawUrl !== 'string' || !rawUrl) continue;
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
            url = parsed.href;
            break;
          }
        } catch {
          // malformed active URL → try the hosted fallback
        }
      }

      const loc = j.location && typeof j.location === 'object' ? j.location : {};
      const remote = loc.is_remote ? 'Remote' : '';
      const base = (typeof loc.name === 'string' && loc.name.trim()) ? loc.name.trim() : '';
      const location = remote && !/remote/i.test(base)
        ? [base, remote].filter(Boolean).join(', ')
        : base;

      const updated = toEpochMs(j.time_updated);
      return {
        title: (typeof j.name === 'string' ? j.name.trim() : ''),
        url,
        location,
        company: companyName,
        ...(updated && { minAgeDays: Math.max(0, Math.floor((Date.now() - updated) / 86_400_000)) }),
      };
    })
    .filter(job => job.title && job.url);
}
