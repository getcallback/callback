// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Ashby: the public posting API, for a careers_url like `https://jobs.ashbyhq.com/<slug>`.
// The API needs about 10 s for any board and limits repeated requests, so it gets a longer timeout and longer pauses
// between tries than the defaults of _http.mjs.
import { fetchJsonWithRetry, fetchTextWithRetry, providerInfo } from './_http.mjs';
import { coerceId } from './_ids.mjs';
import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';
import { departmentTeamFields } from './_department-team.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { workplaceField } from './_workplace-type.mjs';
import { isWorkModelOnly } from './greenhouse.mjs';
import { toEpochMs } from './_dates.mjs';

// verify-portals.mjs probes Ashby boards with it too, so both read the same board.
export const ASHBY_TIMEOUT_MS = 30_000;
const ASHBY_RETRIES = 2;
const ASHBY_BACKOFF_BASE_MS = 1_000;

// One document holds the whole board with every description, and there is no paging
// (https://developers.ashbyhq.com/docs/public-job-posting-api). A big board is over the 10 MB cap of _http.mjs.
// A board over this cap is read from the embed page, which has no descriptions.
export const ASHBY_MAX_BYTES = 64 * 1024 * 1024;

// How often an interval fits in a year.
const INTERVAL_MULTIPLIERS = {
  '1 HOUR': 2080,
  '1 DAY': 260,
  '1 WEEK': 52,
  '2 WEEK': 26,
  '0.5 MONTH': 24,
  '1 MONTH': 12,
  '2 MONTH': 6,
  '3 MONTH': 4,
  '6 MONTH': 2,
  '1 YEAR': 1,
};

// Only these intervals get a `period` and `posted`. The others ('2 WEEK', '0.5 MONTH') have no word of their own.
const INTERVAL_TO_PERIOD = {
  '1 HOUR': 'hour',
  '1 DAY': 'day',
  '1 WEEK': 'week',
  '1 MONTH': 'month',
  '1 YEAR': 'year',
};

/**
 * The yearly pay of an Ashby job, or null when it has none. The numbers are not on the compensation object itself:
 *
 *   compensationTiers[].components[] = {
 *     compensationType: 'Salary', interval: '1 YEAR',
 *     minValue, maxValue, currencyCode, summary
 *   }
 *
 * The flat shape with the numbers on `compensation` is read too.
 *
 * @param {any} job - Ashby job object
 * @returns {{min: number, max: number, currency: string, period?: string, posted?: {min?: number, max?: number}}|null}
 */
export function parseCompensation(job) {
  const comp = job?.compensation;
  if (!comp) return null;

  /** @param {any} v */
  const normalizeNum = (v) => {
    if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  let source = comp;
  let nested = false;
  /** @type {any[]} */
  const components = (Array.isArray(comp.compensationTiers) ? comp.compensationTiers : [])
    .flatMap((tier) => (Array.isArray(tier?.components) ? tier.components : []));
  if (components.length) {
    // An EquityPercentage or bonus component can hold a number too, and that is not a salary.
    const salaryComponents = components.filter(
      (c) => typeof c?.compensationType === 'string' && c.compensationType.toLowerCase() === 'salary',
    );
    if (!salaryComponents.length) return null;
    const withRange = salaryComponents.filter(
      (c) => normalizeNum(c?.minValue) != null || normalizeNum(c?.maxValue) != null,
    );
    if (!withRange.length) return null;
    // The widest range is the role's band. The others are usually a narrower tier of it. Choose only among those with a
    // usable interval, or an unreadable wide one hides a readable narrow one.
    const readable = (c) => {
      const raw = c?.interval;
      return typeof raw === 'string'
        && raw.trim() !== ''
        && Object.hasOwn(INTERVAL_MULTIPLIERS, raw);
    };
    const candidates = withRange.filter(readable);
    if (!candidates.length) return null;
    source = candidates.reduce((best, c) => {
      const span = (normalizeNum(c?.maxValue) ?? normalizeNum(c?.minValue) ?? 0)
        - (normalizeNum(c?.minValue) ?? normalizeNum(c?.maxValue) ?? 0);
      const bestSpan = (normalizeNum(best?.maxValue) ?? normalizeNum(best?.minValue) ?? 0)
        - (normalizeNum(best?.minValue) ?? normalizeNum(best?.maxValue) ?? 0);
      return span > bestSpan ? c : best;
    }, candidates[0]);
    nested = true;
  }

  // Only the flat shape gets the `1 YEAR` default. A component without an interval could be monthly pay.
  const rawInterval = nested ? source.interval : (source.interval || comp.interval || '1 YEAR');
  if (typeof rawInterval !== 'string' || !Object.hasOwn(INTERVAL_MULTIPLIERS, rawInterval)) return null;
  const interval = /** @type {keyof typeof INTERVAL_MULTIPLIERS} */ (rawInterval);
  const multiplier = INTERVAL_MULTIPLIERS[interval];

  const minValue = normalizeNum(source.minValue ?? comp.minValue);
  const maxValue = normalizeNum(source.maxValue ?? comp.maxValue);
  const rawCurrency = source.currencyCode ?? source.currency ?? comp.currency;
  const currency = typeof rawCurrency === 'string' ? rawCurrency.trim() : '';

  // { min: 0, max: 0 } is a placeholder, not a salary.
  if ((minValue ?? 0) <= 0 && (maxValue ?? 0) <= 0) return null;

  const min = minValue != null ? minValue * multiplier : null;
  const max = maxValue != null ? maxValue * multiplier : null;

  if (min == null && max == null) return null;

  const resolvedMin = /** @type {number} */ (min ?? max);
  const resolvedMax = /** @type {number} */ (max ?? min);

  const period = Object.hasOwn(INTERVAL_TO_PERIOD, interval) ? INTERVAL_TO_PERIOD[interval] : undefined;
  let posted;
  if (period) {
    if (minValue != null && maxValue != null) {
      posted = {
        min: Math.min(minValue, maxValue),
        max: Math.max(minValue, maxValue),
      };
    } else if (minValue != null) {
      posted = { min: minValue };
    } else if (maxValue != null) {
      posted = { max: maxValue };
    }
  }

  return {
    min: Math.min(resolvedMin, resolvedMax),
    max: Math.max(resolvedMin, resolvedMax),
    currency: currency.toUpperCase(),
    ...(period ? { period } : {}),
    ...(posted ? { posted } : {}),
  };
}

const ALLOWED_ASHBY_HOSTS = new Set(['api.ashbyhq.com']);

const assertAshbyUrl = (/** @type {string} */ url, hosts = ALLOWED_ASHBY_HOSTS) => assertTrustedUrl(url, 'ashby', (host) => hosts.has(host), [...hosts].join(', '));

/** @param {import('./_types.js').PortalEntry} entry */
function resolveApiUrl(entry) {
  // `api:` wins, so an entry can keep the company's own careers page as careers_url.
  const api = typeof entry?.api === 'string' ? entry.api.trim() : '';
  if (api) {
    assertAshbyUrl(api);
    return api;
  }
  const slug = boardSlugFromCareersUrl(entry?.careers_url || '');
  if (!slug) return null;
  return `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`;
}

/**
 * The board slug of a careers_url on Ashby's own host. The URL is parsed, because another site can carry
 * `jobs.ashbyhq.com/<slug>` in its path or query.
 *
 * @param {string} url
 * @returns {string|null}
 */
function boardSlugFromCareersUrl(url) {
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.hostname !== EMBED_HOST) return null;
    return parsed.pathname.split('/').find(Boolean) ?? null;
  } catch {
    return null;
  }
}

const EMBED_HOST = 'jobs.ashbyhq.com';

/**
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {string|null}
 */
function resolveBoardSlug(entry) {
  const explicit = /** @type {any} */ (entry).ashby?.board;
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  // The segment is still percent-encoded ("hippocratic%20ai"), and every caller encodes the slug again.
  const segment = boardSlugFromCareersUrl(entry.careers_url || '');
  if (!segment) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * The page that Ashby's own embed script loads into a careers site. The robots.txt of jobs.ashbyhq.com
 * closes only /meeting/, /b/ and /api/.
 *
 * @param {string} slug
 * @returns {string}
 */
export function buildEmbedUrl(slug) {
  return `https://${EMBED_HOST}/${encodeURIComponent(slug)}?embed=js`;
}

const APP_DATA_START_RE = /window\.__appData\s*=\s*\{/;

/**
 * The JSON object assigned to window.__appData, as source text. It counts braces outside strings, because a title
 * or theme CSS can contain `};`.
 *
 * @param {string} html
 * @returns {string|null|undefined} null when the assignment is absent, undefined when it never closes.
 */
function appDataSource(html) {
  const m = APP_DATA_START_RE.exec(html);
  if (!m) return null;
  const start = m.index + m[0].length - 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
    } else if (c === '{') {
      depth++;
    } else if (c === '}' && --depth === 0) {
      return html.slice(start, i + 1);
    }
  }
  return undefined;
}

/**
 * The job board in the embed page. A switched-off posting API and a slug that does not exist both answer 404 there,
 * and only this page tells them apart: `jobBoard` is null when the board does not exist.
 *
 * @param {string} html
 * @returns {{jobPostings: any[]} | null} null when there is no such board.
 * @throws when __appData cannot be found or parsed: Ashby changed the page.
 */
export function parseEmbedAppData(html) {
  const source = appDataSource(html || '');
  if (source === null) throw new Error('ashby: embed page carried no window.__appData — Ashby changed the embed markup');
  let data;
  try {
    if (source === undefined) throw new Error('unterminated');
    data = JSON.parse(source);
  } catch {
    throw new Error('ashby: embed page __appData did not parse as JSON — Ashby changed the embed markup');
  }
  const board = data?.jobBoard;
  if (!board || typeof board !== 'object') return null;
  if (!Array.isArray(board.jobPostings)) {
    throw new Error('ashby: embed jobBoard carried no jobPostings array — Ashby changed the embed payload');
  }
  return { jobPostings: board.jobPostings };
}

import { hasWholeWord as containsWholeWord } from './_country.mjs';

/**
 * The places of a job, each once, without "Remote".
 *
 * @param {any} j
 * @returns {string[]}
 */
export function resolvePlaces(j) {
  const places = [];
  const primary = typeof j?.location === 'string' ? j.location.trim() : '';
  if (primary && !isWorkModelOnly(primary)) places.push(primary);
  if (Array.isArray(j?.secondaryLocations)) {
    for (const s of j.secondaryLocations) {
      if (!s || typeof s !== 'object') continue;
      const sec = typeof s.location === 'string' ? s.location.trim() : '';
      if (sec && !isWorkModelOnly(sec) && !places.includes(sec)) places.push(sec);
    }
  }
  return places;
}

/**
 * Everything a location filter can match on. `location` often names a region ("England") and not the country, and a
 * remote role keeps its office city there, so the country, each secondary location and "Remote" are added.
 *
 * @param {any} j
 */
function formatLocation(j) {
  const parts = [];
  if (typeof j.location === 'string' && j.location.trim()) parts.push(j.location.trim());
  const primaryPa = j.address && j.address.postalAddress;
  if (primaryPa) {
    for (const k of ['addressLocality', 'addressCountry']) {
      const v = typeof primaryPa[k] === 'string' ? primaryPa[k].trim() : '';
      if (!v) continue;
      // "London, United Kingdom" already names its country.
      if (k === 'addressCountry' && parts.some((p) => containsWholeWord(p, v))) continue;
      parts.push(v);
    }
  }
  if (Array.isArray(j.secondaryLocations)) {
    for (const s of j.secondaryLocations) {
      if (!s || typeof s !== 'object') continue;
      if (typeof s.location === 'string' && s.location.trim()) parts.push(s.location.trim());
      const pa = s.address && s.address.postalAddress;
      if (pa) {
        for (const k of ['addressLocality', 'addressCountry']) {
          if (typeof pa[k] === 'string' && pa[k].trim()) parts.push(pa[k].trim());
        }
      }
    }
  }
  // `workplaceType` wins: some boards send `isRemote: true` together with "Hybrid".
  const wt = typeof j.workplaceType === 'string' ? j.workplaceType.trim().toLowerCase() : '';
  const isRemote = wt ? wt === 'remote' : j.isRemote === true;
  if (isRemote && !parts.some((p) => containsWholeWord(p, 'remote'))) parts.push('Remote');
  return [...new Set(parts)].join(' · ');
}

/**
 * Read a board from the embed page instead of the posting API.
 *
 * @param {import('./_types.js').PortalEntry} entry
 * @param {import('./_types.js').Context} ctx
 * @returns {Promise<import('./_types.js').Job[]>}
 */
async function fetchFromEmbed(entry, ctx) {
  const slug = resolveBoardSlug(entry);
  if (!slug) throw new Error(`ashby: cannot derive the board slug for ${entry.name} — set ashby.board or a jobs.ashbyhq.com careers_url`);
  const url = buildEmbedUrl(slug);
  // Not in ALLOWED_ASHBY_HOSTS: an `api:` entry must not point at the embed page.
  assertAshbyUrl(url, new Set([EMBED_HOST]));
  const html = /** @type {string} */ (await fetchTextWithRetry(
    ctx,
    url,
    { timeoutMs: ASHBY_TIMEOUT_MS, redirect: 'error' },
    { retries: ASHBY_RETRIES, baseDelayMs: ASHBY_BACKOFF_BASE_MS },
  ));
  const board = parseEmbedAppData(html);
  if (!board) {
    // An empty list would read as "no open roles" on every scan, although the slug is wrong or moved.
    const err = new Error(`ashby: no job board at ${url} — the slug does not exist (jobBoard: null)`);
    /** @type {any} */ (err).status = 404;
    throw err;
  }
  const encodedSlug = encodeURIComponent(slug);
  return board.jobPostings.map((/** @type {any} */ p) => {
    // A broken row is dropped alone. Without an id the link would end in "/undefined".
    if (!p || typeof p !== 'object') return null;
    const id = coerceId(p.id);
    if (id === undefined) return null;
    // The embed page says `locationName` where the API says `location`. The rest is the same.
    const locInput = {
      location: p.locationName,
      secondaryLocations: Array.isArray(p.secondaryLocations)
        ? p.secondaryLocations.map((/** @type {any} */ l) => ({ location: l?.locationName }))
        : [],
      workplaceType: p.workplaceType,
      isRemote: p.isRemote,
    };
    const location = formatLocation(locInput);
    const places = resolvePlaces(locInput);
    // A lone surrogate in the id would make encodeURIComponent throw and lose the whole board.
    const encodedId = safeEncodeURIComponent(id);
    return {
      title: p.title || '',
      url: encodedId === null ? '' : `https://${EMBED_HOST}/${encodedSlug}/${encodedId}`,
      company: entry.name,
      location,
      ...(places.length > 0 ? { locations: places } : {}),
      ...workplaceField(p.workplaceType),
      // The embed page has no description and no date, and its pay is only a text whose bare "$" names no currency.
      ...employmentTypeField(p.employmentType),
    };
  }).filter((/** @type {any} */ j) => j && j.title && j.url);
}

/** @type {Provider} */
export default {
  id: 'ashby',

  detect(entry) {
    try {
      // `ashby.board` names the board when careers_url is the company's own page.
      if (/** @type {any} */ (entry).ashby?.embed) {
        const slug = resolveBoardSlug(entry);
        if (slug) return { url: buildEmbedUrl(slug) };
      }
      const apiUrl = resolveApiUrl(entry);
      return apiUrl ? { url: apiUrl } : null;
    } catch {
      return null;
    }
  },

  async fetch(entry, ctx) {
    // Some companies switch the posting API off (404) while their board stays published. `ashby: { embed: true }` reads
    // the embed page then. It is not done for every 404: nearly all of those boards are gone, and a wrong slug must stay an error.
    if (/** @type {any} */ (entry).ashby?.embed) {
      return await fetchFromEmbed(entry, ctx);
    }
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) throw new Error(`ashby: cannot derive API URL for ${entry.name}`);
    assertAshbyUrl(apiUrl);
    /** @type {any} */
    let json;
    try {
      json = await fetchJsonWithRetry(
        ctx,
        apiUrl,
        { timeoutMs: ASHBY_TIMEOUT_MS, redirect: 'error', maxBytes: ASHBY_MAX_BYTES },
        { retries: ASHBY_RETRIES, baseDelayMs: ASHBY_BACKOFF_BASE_MS },
      );
    } catch (err) {
      if (/** @type {any} */ (err)?.code !== 'response_too_large') throw err;
      providerInfo(ctx, `ℹ️  ashby: ${entry.name} posting API body over ${Math.round((/** @type {any} */ (err).maxBytes || ASHBY_MAX_BYTES) / 1048576)} MB — read the embed listing instead (no descriptions or dates)`);
      // Read the board that apiUrl names: `api:` can point to another one than careers_url.
      const apiSlug = new URL(apiUrl).pathname.match(/^\/posting-api\/job-board\/([^/]+)\/?$/)?.[1];
      const embedEntry = apiSlug
        ? { ...entry, ashby: { .../** @type {any} */ (entry).ashby, board: decodeURIComponent(apiSlug) } }
        : entry;
      return await fetchFromEmbed(embedEntry, ctx);
    }
    // { jobs: [] } is an empty board. Anything else is a changed or failing API, not "no open roles".
    if (!json || !Array.isArray(json.jobs)) {
      const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : json === null ? 'null' : typeof json;
      throw new Error(`ashby: unexpected response for ${entry.name} — expected jobs[], got: [${got}]`);
    }
    const jobs = json.jobs;
    const boardSlug = new URL(apiUrl).pathname.match(/^\/posting-api\/job-board\/([^/]+)\/?$/)?.[1] || '';
    return jobs.filter(Boolean).map(/** @param {any} j */ (j) => {
      const places = resolvePlaces(j);
      return {
        title: j.title || '',
        url: j.jobUrl || '',
        company: entry.name,
        listingIdentity: boardSlug && typeof j.id === 'string' && j.id.trim()
          ? { ats_provider: 'ashby', board_slug: boardSlug, posting_id: j.id }
          : undefined,
        // Ashby gives no requisition id of the employer, so requisitionId stays unset.
        externalId: coerceId(j.id),
        location: formatLocation(j),
        ...(places.length > 0 ? { locations: places } : {}),
        description: typeof j.descriptionPlain === 'string' ? j.descriptionPlain : '',
        salary: parseCompensation(j),
        postedAt: toEpochMs(j.publishedAt),
        ...workplaceField(j.workplaceType),
        // "FullTime" | "PartTime" | "Intern" | "Contract" | "Temporary".
        ...employmentTypeField(j.employmentType),
        ...departmentTeamFields(j.department, j.team),
      };
    });
  },
};
