// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Greenhouse: the public boards API, from an `api:` URL or a careers_url.

import { departmentTeamFields, sourceLabels } from './_department-team.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { coerceId } from './_ids.mjs';
import { fetchJsonWithRetry, sleep, providerInfo } from './_http.mjs';
import { isCloudflareChallenge } from '../lib/refusal.mjs';
import { intInRange } from './_config-utils.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

// `?content=true` adds every posting's full text to the list, and "GET /v1/boards/{board_token}/jobs/{id}" gives one job
// with its text (https://developers.greenhouse.io/job-board.html#list-jobs, #retrieve-a-job).
// A caller that reads no texts (ctx.textsUnused) gets the plain list, and so does a board that is too big with its texts.
// With `greenhouse: { fetchDetails: true, detailLimit: 25 }` the texts of the postings this scan keeps are then read one by one.
const DETAIL_DELAY_MS = 200; // ADDING_A_PROVIDER.md: 150-250 ms between sequential requests

// boards-api.greenhouse.io answers 403 as well as 429 under load, so either one is
// counted as a rate limit in the sweep's summary.
async function fetchBoardListJson(ctx, url, opts) {
  try {
    return await fetchJsonWithRetry(ctx, url, opts);
  } catch (err) {
    if ((err?.status === 429 || err?.status === 403) && !isCloudflareChallenge(err)
      && err !== null && (typeof err === 'object' || typeof err === 'function')) {
      err.rateLimited = true;
    }
    throw err;
  }
}

/** @param {any} entry */
function parseDetailConfig(entry) {
  const cfg = entry?.greenhouse || {};
  return {
    fetchDetails: cfg.fetchDetails === true,
    detailLimit: intInRange(cfg.detailLimit, 25, 1, 100),
  };
}

const LEGACY_BOARD_HOSTS = new Set(['boards.greenhouse.io', 'boards.eu.greenhouse.io']);
const JOB_BOARD_HOSTS = new Set(['job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io']);
const BOARD_SLUG_RE = /^[A-Za-z0-9._-]+$/;

const ALLOWED_GREENHOUSE_HOSTS = new Set([
  'boards-api.greenhouse.io',
  'boards.greenhouse.io',
  'boards.eu.greenhouse.io',
  'job-boards.greenhouse.io',
  'job-boards.eu.greenhouse.io',
]);

const assertGreenhouseUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'greenhouse', (host) => ALLOWED_GREENHOUSE_HOSTS.has(host), [...ALLOWED_GREENHOUSE_HOSTS].join(', '));

/** @param {import('./_types.js').PortalEntry} entry */
function resolveApiUrl(entry) {
  const api = typeof entry?.api === 'string' ? entry.api.trim() : '';
  if (api) {
    assertGreenhouseUrl(api);
    return api;
  }
  const url = typeof entry?.careers_url === 'string' ? entry.careers_url.trim() : '';
  // boards[.eu] is the old host and redirects to job-boards[.eu] with the same slug. The URL is parsed, because another
  // site can carry the address of a board in its path or query.
  let slug = null;
  try {
    const parsed = new URL(url);
    const boardHost = (JOB_BOARD_HOSTS.has(parsed.hostname) && (parsed.protocol === 'https:' || parsed.protocol === 'http:'))
      || (LEGACY_BOARD_HOSTS.has(parsed.hostname) && parsed.protocol === 'https:');
    if (boardHost) {
      slug = parsed.pathname.split('/').find(Boolean) ?? null;
      // /embed/job_board?for=stripe: the name of the board is in `for`.
      if (!slug || slug.toLowerCase() === 'embed') {
        slug = parsed.searchParams.get('for')?.trim() || null;
      }
    }
  } catch {
    // unparseable url: no board to read
  }
  if (!slug || slug.toLowerCase() === 'embed' || slug === '.' || slug.includes('..') || !BOARD_SLUG_RE.test(slug)) {
    return null;
  }
  return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`;
}

// Only { jobs: [] } is an empty board. Anything else is a changed API or an error served with a 200.
/** @param {any} json @param {{ name: string }} entry @returns {any[]} */
function usableBoardJobs(json, entry) {
  if (json && Array.isArray(json.jobs)) {
    return json.jobs.filter(/** @param {any} job */ job => (
      typeof job?.title === 'string' && job.title.trim() !== ''
      && typeof job.absolute_url === 'string' && job.absolute_url.trim() !== ''
    ));
  }
  const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
  throw new Error(`greenhouse: unexpected response for ${entry.name} — expected jobs[], got: [${got}]`);
}

// Some boards put the work model ("Hybrid") in location.name and the city in offices[]. The list with texts has offices[]
// per job. For the plain list they come from /v1/boards/{slug}/offices (offices, then departments, then jobs), one more
// request that is only made when a posting needs it.

// /offices repeats the job list once per office, so it can be much bigger than /jobs: 29 MB for a board of 769 jobs.
const OFFICES_MAX_BYTES = 64 * 1024 * 1024;
const OFFICES_TIMEOUT_MS = 60_000;

const WORK_MODEL = /^(?:hybrid|in[-\s]?office|on[-\s]?site|distributed|remote|flexible)$/i;

/**
 * Whether a location names a work model and no place ("Hybrid", "Distributed; Hybrid"). "Hybrid - London" has a place.
 * @param {unknown} name
 */
export function isWorkModelOnly(name) {
  if (typeof name !== 'string') return false;
  const parts = name.split(';').map(s => s.trim()).filter(Boolean);
  return parts.length > 0 && parts.every(p => WORK_MODEL.test(p));
}

/**
 * The /offices address of a board, or null when the URL is not a job list.
 * @param {string} apiUrl
 */
export function officesUrlFor(apiUrl) {
  const m = apiUrl.match(/^(https:\/\/[^/]+\/v1\/boards\/[^/]+)\/jobs(?:$|[?#])/);
  return m ? `${m[1]}/offices` : null;
}

/**
 * @param {any} office
 * @returns {string}
 */
function officeName(office) {
  return typeof office === 'string' ? office.trim() : (typeof office?.name === 'string' ? office.name.trim() : '');
}

/**
 * The names of offices (objects or names), each once and sorted.
 * @param {unknown} offices
 * @returns {string[]}
 */
export function extractSortedOfficeNames(offices) {
  if (!offices) return [];
  const set = new Set();
  const iter = offices instanceof Set || Array.isArray(offices) ? offices : [];
  for (const item of iter) {
    const name = officeName(item);
    if (name) set.add(name);
  }
  return [...set].sort();
}

/**
 * jobId → Set(office names). A job can be in several offices.
 * @param {any} json
 */
export function buildOfficeMap(json) {
  /** @type {Map<any, Set<string>>} */
  const map = new Map();
  /** @param {any} offices */
  const walk = (offices) => {
    if (!Array.isArray(offices)) return;
    for (const office of offices) {
      if (!office || typeof office !== 'object') continue;
      const name = officeName(office);
      if (name) {
        for (const dept of Array.isArray(office.departments) ? office.departments : []) {
          for (const job of Array.isArray(dept?.jobs) ? dept.jobs : []) {
            if (!job || job.id == null) continue;
            if (!map.has(job.id)) map.set(job.id, new Set());
            map.get(job.id).add(name);
          }
        }
      }
      walk(office.children);
    }
  };
  walk(json?.offices);
  return map;
}

/**
 * The plain text of a posting. The API sends HTML whose tags are escaped once more (`&lt;p&gt;`), which htmlToText() undoes.
 * @param {unknown} content
 */
export function contentToText(content) {
  return htmlToText(content);
}

/** @type {Provider} */
export default {
  id: 'greenhouse',

  detect(entry) {
    try {
      const apiUrl = resolveApiUrl(entry);
      return apiUrl ? { url: apiUrl } : null;
    } catch {
      return null;
    }
  },

  // Titles, URLs and dates only, from the small list without texts. scan-ats-full.mjs rules a board out with it before it
  // pays for fetch().
  async fetchListing(entry, ctx) {
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) throw new Error(`greenhouse: cannot derive API URL for ${entry.name}`);
    assertGreenhouseUrl(apiUrl);
    // `api:` can have content=true in it.
    const listUrl = new URL(apiUrl);
    listUrl.searchParams.delete('content');
    const json = /** @type {any} */ (await fetchBoardListJson(ctx, assertGreenhouseUrl(listUrl.href), { redirect: 'error' }));
    return usableBoardJobs(json, entry)
      .map(/** @param {any} j */ j => ({ title: j.title, url: j.absolute_url, postedAt: toEpochMs(j.first_published) }));
  },

  async fetch(entry, ctx) {
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) throw new Error(`greenhouse: cannot derive API URL for ${entry.name}`);
    assertGreenhouseUrl(apiUrl);
    // set() and not append(), because `api:` can have content=true in it already.
    const listUrl = new URL(apiUrl);
    listUrl.searchParams.set('content', 'true');
    const listHref = assertGreenhouseUrl(listUrl.href);
    /** @type {any} */
    let json;
    let bodiesInline = true;
    const wantedTitle = typeof ctx?.titleWanted === 'function' ? ctx.titleWanted : () => true;
    // The plain list is enough: 40 KB instead of 2 MB for 700 jobs. But when many wanted postings name no city, offices[]
    // are needed, and they come with the texts.
    if (ctx?.textsUnused) {
      const bare = new URL(apiUrl);
      bare.searchParams.delete('content');
      json = await fetchBoardListJson(ctx, assertGreenhouseUrl(bare.href), { redirect: 'error' });
      bodiesInline = usableBoardJobs(json, entry).filter((j) => isWorkModelOnly(j.location?.name) && wantedTitle(j.title)).length > parseDetailConfig(entry).detailLimit;
    }
    if (bodiesInline) try {
      json = await fetchBoardListJson(ctx, listHref, { redirect: 'error' });
    } catch (err) {
      // A board with thousands of postings is over the cap with its texts, so read the plain list. Any other error is real.
      if (/** @type {any} */ (err)?.code !== 'response_too_large') throw err;
      const bare = new URL(apiUrl);
      bare.searchParams.delete('content');
      json = await fetchBoardListJson(ctx, assertGreenhouseUrl(bare.href), { redirect: 'error' });
      bodiesInline = false;
    }
    const usable = usableBoardJobs(json, entry);
    const boardSlug = new URL(apiUrl).pathname.match(/^\/v1\/boards\/([^/]+)\/jobs\/?$/)?.[1] || '';
    const { fetchDetails, detailLimit } = parseDetailConfig(entry);
    const probing = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0;
    const titleWanted = typeof ctx?.titleWanted === 'function' ? ctx.titleWanted : null;
    // The ids asked for already, failed ones too.
    const detailTried = new Set();
    /**
     * One posting's own record, on the path of the list URL, so that a percent-encoded slug is not encoded twice.
     * @param {unknown} id
     */
    const fetchPostingDetail = async (id) => {
      detailTried.add(id);
      const detailRef = new URL(apiUrl);
      detailRef.search = '';
      detailRef.pathname = `${detailRef.pathname.replace(/\/+$/, '')}/${encodeURIComponent(String(id))}`;
      return /** @type {any} */ (await fetchJsonWithRetry(ctx, assertGreenhouseUrl(detailRef.href), { redirect: 'error' }));
    };

    if (!bodiesInline && !ctx?.textsUnused) {
      if (!fetchDetails || probing || !titleWanted || !boardSlug) {
        // Go on without texts. fetchDetails needs a title filter to choose the postings, so it is only suggested when there is one.
        const hint = !fetchDetails && titleWanted && boardSlug
          ? ' Set greenhouse.fetchDetails: true on this entry to fetch bodies for title-matched postings.'
          : '';
        if (!probing) console.warn(`[greenhouse] ${entry.name}: board too large for content=true; read without descriptions.${hint}`);
      } else {
        const wanted = usable.filter(/** @param {any} j */ j => j.id != null && titleWanted(j.title));
        const candidates = wanted.slice(0, detailLimit);
        let attempted = 0;
        let filled = 0;
        for (const j of candidates) {
          // Failures count too, so that a run of them is no burst.
          if (attempted > 0) await sleep(DETAIL_DELAY_MS, ctx);
          attempted++;
          try {
            const detail = await fetchPostingDetail(j.id);
            if (detail && typeof detail.content === 'string') { j.content = detail.content; filled++; }
            // The record has offices[] too, so this posting does not need /offices.
            if (detail && Array.isArray(detail.offices)) j.offices = detail.offices;
          } catch {
            // The posting stays, without its text.
          }
        }
        providerInfo(ctx, `ℹ️  greenhouse: ${entry.name} board too large to read with bodies inline; read the plain list (${usable.length} jobs) and fetched bodies for ${filled} of ${wanted.length} title-matched${wanted.length > detailLimit ? ` (capped at detailLimit ${detailLimit})` : ''}`);
      }
    }

    // The postings this scan keeps that name no city and whose offices[] are not known yet.
    const cityless = bodiesInline ? [] : usable.filter(/** @param {any} j */ j => isWorkModelOnly(j.location?.name)
      && !Array.isArray(j.offices)
      && (!titleWanted || titleWanted(j.title)));
    // For a few, read each posting's own record: /offices of a very big board can fail after minutes (Anduril, 2,600 jobs).
    if (titleWanted && !probing && boardSlug && cityless.length > 0 && cityless.length <= detailLimit) {
      let attempted = 0;
      for (const j of cityless) {
        if (j.id == null || detailTried.has(j.id)) continue;
        if (attempted > 0) await sleep(DETAIL_DELAY_MS, ctx);
        attempted++;
        try {
          const detail = await fetchPostingDetail(j.id);
          if (detail && Array.isArray(detail.offices)) j.offices = detail.offices;
        } catch {
          // Without offices[], so /offices below still gets its turn.
        }
      }
    }
    let officeMap = null;
    if (cityless.some(/** @param {any} j */ j => !Array.isArray(j.offices))) {
      const officesUrl = officesUrlFor(apiUrl);
      if (officesUrl) {
        try {
          assertGreenhouseUrl(officesUrl);
          officeMap = buildOfficeMap(await ctx.fetchJson(officesUrl, { redirect: 'error', maxBytes: OFFICES_MAX_BYTES, timeoutMs: OFFICES_TIMEOUT_MS }));
        } catch (err) {
          // Many boards have no /offices. The bare work model stays then. A promise can reject with something that is no Error.
          const cause = err instanceof Error ? err.message : String(err);
          console.error(`⚠️  greenhouse: ${entry.name} /offices enrichment failed — ${cause} (keeping work-model-only locations)`);
          officeMap = null;
        }
      }
    }

    const mapped = usable.map(/** @param {any} j */ (j) => {
      let location = j.location?.name || '';
      const raw = typeof j.location?.name === 'string' ? j.location.name.trim() : '';
      const workModel = isWorkModelOnly(raw);
      // Sorted, because the location is part of the key for duplicates (scan.mjs `normalizeLocationForDedup`), and the order
      // of the offices changes.
      const offices = bodiesInline || Array.isArray(j.offices) ? j.offices : officeMap?.get(j.id);
      const officeList = extractSortedOfficeNames(offices);
      if (workModel && officeList.length > 0) {
        location = [location, ...officeList].join(' · ');
      }
      const places = [
        ...(raw && !workModel ? [raw] : []),
        ...officeList.filter(name => !isWorkModelOnly(name)),
      ];
      const locations = [...new Set(places)];
      const description = contentToText(j.content);
      return {
        title: j.title,
        url: j.absolute_url,
        company: entry.name,
        listingIdentity: boardSlug && (typeof j.id === 'string' || (typeof j.id === 'number' && Number.isSafeInteger(j.id)))
          ? { ats_provider: 'greenhouse', board_slug: boardSlug, posting_id: String(j.id) }
          : undefined,
        // `requisition_id` is the employer's own and stays the same when a job is posted again. `id` is this posting.
        externalId: coerceId(j.id),
        requisitionId: coerceId(j.requisition_id),
        location,
        ...(locations.length > 0 ? { locations } : {}),
        // Left out when there is no text, so that "unknown" and "empty" stay apart.
        ...(description ? { description } : {}),
        postedAt: toEpochMs(j.first_published),
        ...departmentTeamFields(sourceLabels(Array.isArray(j.departments) ? j.departments.map(d => d?.name) : undefined)),
      };
    });
    if (!bodiesInline && !probing && !ctx?.textsUnused) {
      const withBody = mapped.filter((job) => job.description).length;
      if (withBody < mapped.length) {
        markTruncated(mapped, 'descriptions-omitted', { fetched: withBody, total: mapped.length });
      }
    }
    return mapped;
  },
};
