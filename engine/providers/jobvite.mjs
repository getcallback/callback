// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { fetchTextWithRetry } from './_http.mjs';
import { decodeEntities } from './_html-entities.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

// Jobvite: the public XML feed of one company.
//
//   GET https://app.jobvite.com/CompanyJobs/Xml.aspx?c={companyEId}
//   <result><job>
//     <id>…</id><title>…</title><category>…</category>
//     <location>…</location><date>M/D/YYYY</date>
//     <detail-url><![CDATA[…]]></detail-url>
//     <apply-url><![CDATA[…]]></apply-url>
//   </job>…</result>
//
// The JSON API (jobs.jobvite.com/api/company/{slug}/jobs) is retired and answers 302, also for companies that are still there.
//
// The feed wants the `companyEId` ("q6NaVfwI"), which is not in the careers URL ("tylertech"). It comes from `company_eid:`
// of the entry, from `c=` of its `api:` URL, or else from the board page, which costs one more request:
//
//   careers_url: https://jobs.jobvite.com/{slug}
//   company_eid: {companyEId}
//
// No redirect is followed. The feed is asked with redirect: 'manual' only to read where it points (isEmptyBoardRedirect).
// The job URLs are never fetched here, so they may be on the company's own domain.

const BOARD_HOST = 'jobs.jobvite.com';
const FEED_HOST = 'app.jobvite.com';
const ALLOWED_HOSTS = new Set([BOARD_HOST, FEED_HOST]);

// The feed holds the full text of every job: 236 jobs are about 1.9 MB and take 11 s.
const FEED_TIMEOUT_MS = 45_000;

const assertJobviteHost = (/** @type {string} */ url) => assertTrustedUrl(url, 'jobvite', (host) => ALLOWED_HOSTS.has(host), [...ALLOWED_HOSTS].join(' or '));

/**
 * The company's name in a careers URL, or null.
 *
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string | null}
 */
export function resolveSlug(entry) {
  const raw = typeof entry?.careers_url === 'string' ? entry.careers_url.trim() : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hostname !== BOARD_HOST) return null;
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (!segments.length || segments[0] === 'api') return null;
  return segments[0];
}

/**
 * The companyEId that the entry itself names, or null.
 *
 * @param {import('./_types.js').PortalEntry & {company_eid?: string}} entry
 * @returns {string | null}
 */
export function resolveConfiguredEid(entry) {
  const direct = typeof entry?.company_eid === 'string' ? entry.company_eid.trim() : '';
  if (direct) return direct;

  const api = typeof entry?.api === 'string' ? entry.api.trim() : '';
  if (!api) return null;
  let parsed;
  try {
    parsed = new URL(api);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !ALLOWED_HOSTS.has(parsed.hostname)) return null;
  const c = parsed.searchParams.get('c');
  return c && c.trim() ? c.trim() : null;
}

/**
 * `companyEId: 'q6NaVfwI'` from the script of a board page. Quotes and spaces differ between companies.
 *
 * @param {string} html
 * @returns {string | null}
 */
export function extractEidFromBoard(html) {
  if (typeof html !== 'string' || !html) return null;
  const m = html.match(/companyEId\s*[:=]\s*['"]([A-Za-z0-9_-]{4,40})['"]/);
  return m ? m[1] : null;
}

/** @param {string} eid */
function buildFeedUrl(eid) {
  const u = new URL(`https://${FEED_HOST}/CompanyJobs/Xml.aspx`);
  u.searchParams.set('c', eid);
  return u.href;
}

/**
 * The board's address for the logs. buildBoardFetchUrl() makes the one that is fetched.
 *
 * @param {string} slug
 */
function buildBoardUrl(slug) {
  return `https://${BOARD_HOST}/${encodeURIComponent(slug)}`;
}

/**
 * The board page that has the companyEId. Without `fr=true&nl=1` many boards redirect to the company's own site, which
 * does not have it. The feed does not redirect like that.
 *
 * @param {string} slug
 */
function buildBoardFetchUrl(slug) {
  const u = new URL(buildBoardUrl(slug));
  u.searchParams.set('fr', 'true');
  u.searchParams.set('nl', '1');
  return u.href;
}

/**
 * Whether a redirect of the feed means "no open jobs": it then points to `NoJobs.htm`, as a relative address.
 * Any other one must stay an error, such as `search.jobvite.com?invalid=1` for a company that left Jobvite.
 *
 * @param {any} err - Error from a redirect:'manual' fetch.
 * @param {string} requestUrl - The URL that produced it.
 */
function isEmptyBoardRedirect(err, requestUrl) {
  const status = err?.status;
  if (typeof status !== 'number' || status < 300 || status > 399) return false;
  if (!err.location) return false;
  let target;
  try {
    target = new URL(err.location, requestUrl);
  } catch {
    return false;
  }
  return target.hostname === FEED_HOST && target.pathname.toLowerCase().endsWith('/nojobs.htm');
}

/** @type {Provider} */
export default {
  id: 'jobvite',

  detect(entry) {
    const eid = resolveConfiguredEid(entry);
    if (eid) return { url: buildFeedUrl(eid) };
    // fetch() looks the companyEId up.
    const slug = resolveSlug(entry);
    return slug ? { url: buildBoardUrl(slug) } : null;
  },

  async fetch(entry, ctx) {
    let eid = resolveConfiguredEid(entry);

    if (!eid) {
      const slug = resolveSlug(entry);
      if (!slug) throw new Error(`jobvite: cannot derive a company id for ${entry.name} — set company_eid: or an api: URL with ?c=`);
      const boardUrl = buildBoardFetchUrl(slug);
      assertJobviteHost(boardUrl);
      // A redirect in spite of fr=true&nl=1 means that the company left Jobvite, and that must be an error.
      const html = await fetchTextWithRetry(ctx, boardUrl, { redirect: 'error' });
      eid = extractEidFromBoard(html);
      if (!eid) {
        throw new Error(
          `jobvite: could not find companyEId on ${boardUrl} for ${entry.name}. ` +
          `Set it explicitly with company_eid: (find it in the board page source as companyEId: '…').`,
        );
      }
    }

    const feedUrl = buildFeedUrl(eid);
    assertJobviteHost(feedUrl);
    try {
      const xml = await fetchTextWithRetry(
        ctx,
        feedUrl,
        { redirect: 'manual', timeoutMs: FEED_TIMEOUT_MS },
      );
      return parseJobviteXml(xml, entry.name);
    } catch (err) {
      if (isEmptyBoardRedirect(err, feedUrl)) return [];
      throw err;
    }
  },
};

/**
 * The text of one tag of a `<job>`, without its CDATA. With indexOf, because a regular expression takes far too long
 * on a tag that never closes.
 *
 * @param {string} block
 * @param {string} name
 */
function tagText(block, name) {
  const open = `<${name}>`;
  const close = `</${name}>`;
  const start = block.indexOf(open);
  if (start === -1) return '';
  const from = start + open.length;
  const end = block.indexOf(close, from);
  if (end === -1) return '';

  let value = block.slice(from, end).trim();
  if (value.startsWith('<![CDATA[') && value.endsWith(']]>')) {
    value = value.slice('<![CDATA['.length, -']]>'.length).trim();
  }
  return value;
}

/**
 * Parse the feed. A job without a title or a usable URL is dropped. `<detail-url>` goes before `<apply-url>`, because it is
 * the page a person can read. The URLs arrive as http: and become https:.
 *
 * @param {string} xml
 * @param {string} companyName
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number}>}
 */
export function parseJobviteXml(xml, companyName) {
  if (typeof xml !== 'string' || !xml) return [];

  const out = [];
  // One posting is several <job> rows with the same URL, one for each <location>.
  /** @type {Map<string, {job: {location: string}, locations: Set<string>}>} */
  const byUrl = new Map();

  // indexOf again: with many `<job>` and no closing tag, a lazy pattern takes quadratic time.
  const OPEN = '<job>';
  const CLOSE = '</job>';
  let cursor = 0;
  for (;;) {
    const start = xml.indexOf(OPEN, cursor);
    if (start === -1) break;
    const from = start + OPEN.length;
    const end = xml.indexOf(CLOSE, from);
    if (end === -1) break; // unterminated final block — nothing further to read
    cursor = end + CLOSE.length;
    const block = xml.slice(from, end);

    const title = decodeEntities(tagText(block, 'title'));
    if (!title) continue;

    // Each address is checked before the next is tried, so a broken detail-url does not hide a good apply-url.
    let url = '';
    for (const candidate of [tagText(block, 'detail-url'), tagText(block, 'apply-url')]) {
      if (!candidate) continue;
      try {
        const p = new URL(decodeEntities(candidate));
        if (p.protocol === 'http:') p.protocol = 'https:';
        if (p.protocol === 'https:') { url = p.href; break; }
      } catch {
        // malformed — fall through to the next candidate
      }
    }
    if (!url) continue;

    const location = decodeEntities(tagText(block, 'location'));

    const merged = byUrl.get(url);
    if (merged) {
      // Only the city is new. The first title and date stay.
      if (location) merged.locations.add(location);
      continue;
    }

    /** @type {import('./_types.js').Job & {postedAt?: number}} */
    const job = { title, url, company: companyName, location };
    const postedAt = toEpochMs(tagText(block, 'date'));
    if (postedAt !== undefined) job.postedAt = postedAt;

    out.push(job);
    byUrl.set(url, { job, locations: new Set(location ? [location] : []) });
  }

  // location_filter reads ` · ` as a list.
  for (const { job, locations } of byUrl.values()) {
    job.location = [...locations].join(' · ');
  }
  return out;
}
