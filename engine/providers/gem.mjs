// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Gem: the public GraphQL endpoint behind the boards at jobs.gem.com/<boardId>, no sign-in.
//   POST https://jobs.gem.com/api/public/graphql/batch, a list of queries in one request
//   - JobBoardList(boardId): title, places, department, kind of work. No date.
//   - ExternalJobPostingQuery(boardId, extId): the date (firstPublishedTsSec), the text and the pay.
// All details go into one second request. A posting is at jobs.gem.com/{boardId}/{extId}.
//
// Gem's documented REST API (api.gem.com/job_board/v0/<board>/job_posts) is read when an entry's `api:` names it.

import { htmlToText as sharedHtmlToText } from './_html-to-text.mjs';
import { countryNameFromIso, hasWholeWord as containsWholeWord } from './_country.mjs';
import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';
import { toEpochMs } from './_dates.mjs';

const GEM_API_URL = 'https://jobs.gem.com/api/public/graphql/batch';
const ALLOWED_GEM_HOSTS = new Set(['jobs.gem.com', 'api.gem.com']);

const JOB_BOARD_LIST_QUERY = `query JobBoardList($boardId: String!) {
  oatsExternalJobPostings(boardId: $boardId) {
    jobPostings {
      id
      extId
      title
      locations {
        id
        name
        city
        isoCountry
        isRemote
        extId
        __typename
      }
      job {
        id
        department {
          id
          name
          extId
          __typename
        }
        locationType
        employmentType
        __typename
      }
      __typename
    }
    __typename
  }
}
`;

const JOB_DETAIL_QUERY = `query ExternalJobPostingQuery($boardId: String!, $extId: String!) {
  oatsExternalJobPosting(boardId: $boardId, extId: $extId) {
    extId
    firstPublishedTsSec
    descriptionHtml
    jobPostSectionHtml {
      introHtml
      outroHtml
    }
    compensationHtml
    __typename
  }
}
`;

function htmlToText(html) {
  return sharedHtmlToText(html);
}

// The pay is a field of its own, so it comes last and with a label.
/** @param {any} posting */
function buildJobDescriptionText(posting) {
  const intro = htmlToText(posting?.jobPostSectionHtml?.introHtml);
  const body = htmlToText(posting?.descriptionHtml);
  const outro = htmlToText(posting?.jobPostSectionHtml?.outroHtml);
  const compensation = htmlToText(posting?.compensationHtml);

  const text = [intro, body, outro].filter(Boolean).join('\n\n');
  return compensation ? [text, `Compensation: ${compensation}`].filter(Boolean).join('\n\n') : text;
}

const assertGemUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'gem', (host) => ALLOWED_GEM_HOSTS.has(host), [...ALLOWED_GEM_HOSTS].join(', '));

function resolveRestApiUrl(entry) {
  const raw = typeof entry?.api === 'string' ? entry.api.trim() : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.gem.com') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  if (!/^\/job_board\/v0\/[^/?#]+\/job_posts\/?$/.test(parsed.pathname)) return null;
  return parsed;
}

/** @param {import('./_types.js').PortalEntry} entry */
function resolveBoardId(entry) {
  const raw = typeof entry?.careers_url === 'string' ? entry.careers_url.trim() : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'jobs.gem.com') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const match = parsed.pathname.match(/^\/([^/?#]+)/);
  return match ? match[1] : null;
}

// `/{board}/{id}`: with less, a page like /login would count as a posting. The id is not always a number.
const GEM_POSTING_PATH_RE = /^\/[^/?#]+\/[^/?#]+\/?$/;

/**
 * The country comes only as a code ("USA", "GBR"), which location_filter does not know, so its name is added.
 * @param {any} loc
 */
function formatLocation(loc) {
  const parts = [];
  let place = typeof loc?.name === 'string' ? loc.name.trim() : '';
  const country = countryNameFromIso(loc?.isoCountry);
  if (country && !containsWholeWord(place, country)) place = place ? `${place}, ${country}` : country;
  if (place) parts.push(place);
  if (loc?.isRemote) parts.push('Remote');
  return parts.join(' · ');
}

/** @type {Provider} */
export default {
  id: 'gem',

  detect(entry) {
    const restApiUrl = resolveRestApiUrl(entry);
    if (restApiUrl) return { url: restApiUrl.href };
    const boardId = resolveBoardId(entry);
    return boardId ? { url: `${GEM_API_URL}?board=${boardId}` } : null;
  },

  async fetch(entry, ctx) {
    const restApiUrl = resolveRestApiUrl(entry);
    if (restApiUrl) {
      assertGemUrl(restApiUrl.href);
      const json = /** @type {any} */ (await ctx.fetchJson(restApiUrl.href, { redirect: 'error' }));
      return parseRestResponse(json, entry?.name);
    }
    const boardId = resolveBoardId(entry);
    if (!boardId) throw new Error(`gem: cannot derive board id for ${entry?.name}`);
    assertGemUrl(GEM_API_URL);

    const body = JSON.stringify([
      { operationName: 'JobBoardList', variables: { boardId }, query: JOB_BOARD_LIST_QUERY },
    ]);
    const json = /** @type {any} */ (await ctx.fetchJson(GEM_API_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', batch: 'true' },
      body,
      redirect: 'error',
    }));

    const listResult = json?.[0];
    if (Array.isArray(listResult?.errors) && listResult.errors.length > 0) {
      throw new Error(`gem: JobBoardList failed: ${listResult.errors[0]?.message || 'unknown GraphQL error'}`);
    }
    const board = listResult?.data?.oatsExternalJobPostings;
    const postings = board?.jobPostings;
    if (!Array.isArray(postings)) {
      const got = board && typeof board === 'object' ? Object.keys(board).join(', ') : String(board);
      throw new Error(`gem: unexpected response for ${entry?.name} — expected jobPostings[], got: [${got}]`);
    }

    const validPostings = [];
    for (const p of postings) {
      if (!p || typeof p !== 'object') continue;
      const extId = typeof p.extId === 'string'
        ? p.extId.trim()
        : (typeof p.extId === 'number' && Number.isFinite(p.extId) ? String(p.extId) : '');
      const title = typeof p.title === 'string' ? p.title.trim() : '';
      const encodedExtId = extId ? safeEncodeURIComponent(extId) : null;
      if (!extId || !encodedExtId || !title) continue;
      validPostings.push({ posting: p, extId, encodedExtId, title });
    }

    // The date and the text are extra: without them the board still stands.
    const postedAtByExtId = new Map();
    const descriptionByExtId = new Map();
    if (validPostings.length > 0) {
      try {
        const detailBody = JSON.stringify(
          validPostings.map(({ extId }) => ({
            operationName: 'ExternalJobPostingQuery',
            variables: { boardId, extId },
            query: JOB_DETAIL_QUERY,
          }))
        );
        const detailJson = /** @type {any} */ (await ctx.fetchJson(GEM_API_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', batch: 'true' },
          body: detailBody,
          redirect: 'error',
        }));
        if (Array.isArray(detailJson)) {
          for (const detailItem of detailJson) {
            const posting = detailItem?.data?.oatsExternalJobPosting;
            const detailId = typeof posting?.extId === 'string'
              ? posting.extId.trim()
              : (typeof posting?.extId === 'number' && Number.isFinite(posting.extId) ? String(posting.extId) : '');
            if (detailId) {
              postedAtByExtId.set(detailId, toEpochMs(posting.firstPublishedTsSec));
              descriptionByExtId.set(detailId, buildJobDescriptionText(posting));
            }
          }
        }
      } catch {
        // The list stands without them.
      }
    }

    return validPostings.map(({ posting: p, extId, encodedExtId, title }) => ({
      title,
      url: `https://jobs.gem.com/${boardId}/${encodedExtId}`,
      company: entry?.name,
      location: Array.isArray(p.locations) ? [...new Set(p.locations.map(formatLocation).filter(Boolean))].join(' · ') : '',
      description: descriptionByExtId.get(extId) || '',
      postedAt: postedAtByExtId.get(extId),
    }));
  },
};

/**
 * The answer is a list, or has one in `job_posts`. An empty answer is an empty board; anything else throws, so that a
 * changed API does not read as one.
 * @param {any} json
 */
function extractRestRows(json) {
  if (Array.isArray(json)) return json;
  if (json === null || json === undefined) return [];
  if (typeof json === 'object') {
    if (Array.isArray(json.job_posts)) return json.job_posts;
    if (Object.keys(json).length === 0) return [];
    throw new Error(
      `gem: unsupported REST response envelope — expected an array or {job_posts: [...]}, got an object with keys: ${Object.keys(json).join(', ')}`
    );
  }
  throw new Error(`gem: unsupported REST response envelope — expected an array or {job_posts: [...]}, got ${typeof json}`);
}

/**
 * @param {any} json
 * @param {string} companyName
 */
export function parseRestResponse(json, companyName) {
  const rows = extractRestRows(json);
  return rows.filter(j => j && typeof j.title === 'string' && j.title.trim() && typeof j.absolute_url === 'string')
    .map(j => {
      let url;
      try {
        const parsed = new URL(j.absolute_url);
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'jobs.gem.com'
            || parsed.username || parsed.password || parsed.port
            || !GEM_POSTING_PATH_RE.test(parsed.pathname)) return null;
        url = parsed.href;
      } catch {
        return null;
      }
      const description = typeof j.content_plain === 'string' && j.content_plain.trim()
        ? j.content_plain.trim()
        : htmlToText(j.content);
      const postedAt = toEpochMs(j.first_published_at);
      return {
        title: j.title.trim(),
        url,
        company: companyName,
        location: formatLocation(j.location),
        ...(description ? { description } : {}),
        ...(postedAt ? { postedAt } : {}),
      };
    }).filter(Boolean);
}
