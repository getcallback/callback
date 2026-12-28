// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { coerceId, identityId } from './_ids.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

// Atlassian's own careers site. The iCIMS portals behind it answer a scanner with a captcha, so this reads the page of
// all jobs, which carries every open posting:
//   GET https://www.atlassian.com/company/careers/all-jobs
//   window._uniformPreloadedComposition={...}, a tree with one component of `type: "careersGallery"`, whose
//   `parameters.data.value` is [{ sys, fields: { id, title, category, locations[], applyUrl } }]. `applyUrl` is the iCIMS form.
//
// A row keeps the site's own page of the posting, …/careers/details/<id>, because its text can be read. That page can
// still answer 200 after the posting closed, so liveness-api.mjs looks in the list instead.

export const BOARD_URL = 'https://www.atlassian.com/company/careers/all-jobs';
const DETAILS_URL = 'https://www.atlassian.com/company/careers/details/';
const ALLOWED_HOST = 'www.atlassian.com';
const COMPOSITION_MARKER = '_uniformPreloadedComposition=';
const GALLERY_TYPE = 'careersGallery';

const assertAtlassianUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'atlassian', (host) => host === ALLOWED_HOST, ALLOWED_HOST);

/**
 * The JSON object that starts at `text[start]`, or undefined when it does not end.
 * @param {string} text
 * @param {number} start
 * @returns {string|undefined}
 */
function objectSourceAt(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return undefined;
}

/**
 * @param {unknown} root
 * @returns {any}
 */
function findGallery(root) {
  /** @type {unknown[]} */
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (!Array.isArray(node) && /** @type {any} */ (node).type === GALLERY_TYPE) return node;
    const children = Array.isArray(node) ? node : Object.values(node);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return null;
}

/**
 * An empty list is an empty board. A page without the list has changed, so that throws.
 * @param {string} html
 * @returns {unknown[]}
 */
export function parseListings(html) {
  const text = typeof html === 'string' ? html : '';
  const marker = text.indexOf(COMPOSITION_MARKER);
  if (marker < 0) {
    throw new Error(`atlassian: ${BOARD_URL} carried no ${COMPOSITION_MARKER.slice(0, -1)} (page structure changed?)`);
  }
  const start = marker + COMPOSITION_MARKER.length;
  const source = text[start] === '{' ? objectSourceAt(text, start) : undefined;
  let composition;
  try {
    if (source === undefined) throw new Error('not a terminated object');
    composition = JSON.parse(source);
  } catch (err) {
    throw new Error(`atlassian: the page composition did not parse as JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const gallery = findGallery(composition);
  if (!gallery) throw new Error(`atlassian: the page composition has no ${GALLERY_TYPE} component (page structure changed?)`);
  const value = gallery.parameters?.data?.value;
  if (!Array.isArray(value)) {
    throw new Error(`atlassian: the ${GALLERY_TYPE} component carried no listing array — got ${value === null ? 'null' : typeof value}`);
  }
  return value;
}

// A place comes as "San Francisco - United States -   San Francisco, California 94104 United States".
/** @param {any} job */
function formatLocation(job) {
  const locs = Array.isArray(job.locations) ? job.locations : [];
  return locs.map(l => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean).join('; ');
}

// The site's own page needs a numeric id. Without one, the iCIMS form.
/** @param {any} job @param {string|undefined} id @returns {string|null} */
function postingUrl(job, id) {
  if (id && /^\d+$/.test(id)) return `${DETAILS_URL}${id}`;
  const raw = job.applyUrl;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password) return raw.trim();
  } catch {
    // relative or malformed
  }
  return null;
}

/** @type {Provider} */
export default {
  id: 'atlassian',

  detect(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const url = entry.careers_url;
    if (typeof url !== 'string') return null;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.replace(/\.$/, '').toLowerCase();
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && host === ALLOWED_HOST && /careers/i.test(parsed.pathname)) {
        return { url: BOARD_URL };
      }
    } catch {
      // not an address
    }
    return null;
  },

  async fetch(entry, ctx) {
    assertAtlassianUrl(BOARD_URL);
    const html = await ctx.fetchText(BOARD_URL, { redirect: 'error' });
    /** @type {import('./_types.js').Job[]} */
    const out = [];
    for (const item of parseListings(html)) {
      const j = item && typeof item === 'object' ? /** @type {any} */ (item).fields : null;
      if (!j || typeof j !== 'object') continue;
      const title = typeof j.title === 'string' ? j.title.trim() : '';
      const externalId = coerceId(j.id);
      const url = postingUrl(j, externalId);
      if (!title || !url) continue;
      const postingId = identityId(j.id);
      out.push({
        title,
        url,
        company: entry?.name || 'Atlassian',
        location: formatLocation(j),
        // No postedAt: the list has no date, and an absent one means "unknown".
        ...(externalId ? { externalId } : {}),
        ...(postingId ? { listingIdentity: { ats_provider: 'atlassian', board_slug: 'atlassian', posting_id: postingId } } : {}),
      });
    }
    return out;
  },
};
