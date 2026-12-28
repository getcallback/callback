// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Breezy HR, the board of one employer at https://<tenant>.breezy.hr. No sign-in.
//   GET https://<tenant>.breezy.hr/json
//   [{ name, url, published_date?, location: { name?, city?, state?, country?: { name }, is_remote?,
//      remote_details?: { value, label } } }]: every open position in one answer.

const BREEZY_HOST_RE = /^[a-z0-9][a-z0-9-]*\.breezy\.hr$/;

const assertBreezyUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'breezy', (host) => BREEZY_HOST_RE.test(host), '<tenant>.breezy.hr');

/**
 * `api` wins over `careers_url`.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
function resolveOrigin(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const rawApi = typeof entry.api === 'string' ? entry.api : '';
  const rawCareers = typeof entry.careers_url === 'string' ? entry.careers_url : '';
  const raw = (rawApi || rawCareers).trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const host = parsed.hostname.replace(/\.$/, '').toLowerCase();
  if (!BREEZY_HOST_RE.test(host)) return null;
  return `https://${host}`;
}

/** @type {Provider} */
export default {
  id: 'breezy',

  detect(entry) {
    const origin = resolveOrigin(entry);
    return origin ? { url: `${origin}/json` } : null;
  },

  async fetch(entry, ctx) {
    const origin = resolveOrigin(entry);
    if (!origin) throw new Error(`breezy: cannot derive API URL for ${entry.name}`);
    const apiUrl = `${origin}/json`;
    assertBreezyUrl(apiUrl);
    const json = /** @type {any} */ (await ctx.fetchJson(apiUrl, { redirect: 'error' }));
    return parseBreezyResponse(json, entry.name);
  },
};

import { hasWholeWord as containsWholeWord } from './_country.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

/**
 * `location.name` is often only "Seattle, WA". Without the country a filter on "United States" does not see the job.
 * @param {string} name
 * @param {unknown} country
 */
function withCountry(name, country) {
  const c = typeof country === 'string' ? country.trim() : '';
  return c && !containsWholeWord(name, c) ? `${name}, ${c}` : name;
}

/**
 * `is_remote` is true for a hybrid position too, so `remote_details.value` ("remote", "remote-location", "hybrid") is asked
 * first. `url` is stored and never requested here, so any https address will do.
 *
 * @param {any} json
 * @param {string} companyName
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number}>}
 */
export function parseBreezyResponse(json, companyName) {
  // [] is an empty board. Anything else is a changed or failing API.
  if (!Array.isArray(json)) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
    throw new Error(`breezy: unexpected response for ${companyName} — expected an array of positions, got: [${got}]`);
  }
  const rows = json;
  const out = [];
  for (const j of rows) {
    if (!j || !j.name) continue;

    let url = '';
    const rawUrl = typeof j.url === 'string' ? j.url : '';
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) url = parsed.href;
      } catch { /* malformed → drop */ }
    }
    if (!url) continue;

    const loc = j.location || {};
    const workModel = loc.remote_details?.value === 'hybrid' ? 'Hybrid' : loc.is_remote ? 'Remote' : '';
    const assembled = [loc.city, loc.state, loc.country?.name].filter(Boolean).join(', ');
    const base = (typeof loc.name === 'string' && loc.name.trim())
      ? withCountry(loc.name.trim(), loc.country?.name)
      : assembled;
    const location = workModel && !base.toLowerCase().includes(workModel.toLowerCase())
      ? [base, workModel].filter(Boolean).join(', ')
      : base;

    const job = {
      title: String(j.name),
      url,
      company: companyName,
      location,
    };

    const postedAt = toEpochMs(j.published_date);
    if (postedAt !== undefined) job.postedAt = postedAt;

    out.push(job);
  }
  return out;
}
