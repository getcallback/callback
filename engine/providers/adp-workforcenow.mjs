// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { assertTrustedUrl, safeEncodeURIComponent } from './_safe-url.mjs';

// ADP Workforce Now: the public API behind one employer's recruitment page, no sign-in. Claimed from
//   https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=...&ccId=...
//
//   List:   GET {base}/job-requisitions?cid={CID}&ccId={CCID}&$skip=1&$top=20&lang={lang}&locale={lang}
//           { jobRequisitions: [...], meta: { totalNumber } }
//   Detail: GET {base}/job-requisitions/{itemID}?cid={CID}&ccId={CCID}&lang={lang}&locale={lang}
//
// `$skip` counts rows and starts at 1, so each step is the number of rows that came.
//
// Three ids, not to be mixed up:
// - itemID ("9200947568911_1") is ADP's own, for the detail page and for telling postings apart.
// - ExternalJobID is the public number, in customFieldGroup.stringFields. It goes into the posting's address; without
//   it itemID opens the page too.
// - clientRequisitionID is the employer's own number and is not used.
//
// Only the detail answer has the full text, so reading it is a choice of the entry:
//   adpWorkforcenow:
//     fetchDetails: true
//     detailLimit: 25      # most detail pages for one scan
//
// ADP limits requests and does not say how, so pages and details are asked for one at a time with a pause.

import { fetchJsonWithRetry, sleep } from './_http.mjs';
import { intInRange, maxPagesOf } from './_config-utils.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { markTruncated } from '../lib/board-truncation.mjs';
import { toEpochMs } from './_dates.mjs';

const ADP_HOST = 'workforcenow.adp.com';
const API_BASE = `https://${ADP_HOST}/mascsr/default/careercenter/public/events/staffing/v1`;

const PAGE_SIZE = 20;

// An answer cannot make the walk endless, whatever total it reports. An entry can raise it with `max_pages`.
const DEFAULT_MAX_PAGES = 100; // 2,000 postings
const MAX_PAGES_CAP = 1500; // the most an entry can ask for

const RETRY_POLICY = { retries: 2, baseDelayMs: 500, maxDelayMs: 8_000 };

const INTER_PAGE_DELAY_MS = 250;

/**
 * `lang` matters: a tenant set up for another language (en_CA, for example) answers 0 rows without it or with a wrong one.
 * @param {import('./_types.js').PortalEntry} entry
 * @returns {{ cid: string, ccId: string, lang: string } | null}
 */
function resolveTenant(entry) {
  let found = null;
  let foundHasExplicitLang = false;
  for (const raw of [entry?.api, entry?.careers_url]) {
    if (typeof raw !== 'string' || !raw) continue;
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:') continue;
    if (parsed.hostname.toLowerCase() !== ADP_HOST) continue;
    const cid = parsed.searchParams.get('cid');
    const ccId = parsed.searchParams.get('ccId');
    if (!cid || !ccId) continue;
    const lang = parsed.searchParams.get('lang');
    if (!found) {
      found = { cid, ccId, lang: lang || 'en_US' };
      foundHasExplicitLang = Boolean(lang);
      if (foundHasExplicitLang) return found;
      continue;
    }
    // `api` had no lang: take it from a careers_url of the same tenant, never from another one.
    if (!foundHasExplicitLang && lang && found.cid === cid && found.ccId === ccId) {
      found.lang = lang;
      return found;
    }
  }
  return found;
}

/**
 * @param {string} cid
 * @param {string} ccId
 * @param {number} skip
 * @param {string} lang
 */
function buildListUrl(cid, ccId, skip, lang) {
  const u = new URL(`${API_BASE}/job-requisitions`);
  u.searchParams.set('cid', cid);
  u.searchParams.set('ccId', ccId);
  u.searchParams.set('$skip', String(skip));
  u.searchParams.set('$top', String(PAGE_SIZE));
  u.searchParams.set('lang', lang);
  u.searchParams.set('locale', lang);
  return u.href;
}

/**
 * @param {string} itemId
 * @param {string} cid
 * @param {string} ccId
 * @param {string} lang
 */
function buildDetailUrl(itemId, cid, ccId, lang) {
  const u = new URL(`${API_BASE}/job-requisitions/${safeEncodeURIComponent(itemId)}`);
  u.searchParams.set('cid', cid);
  u.searchParams.set('ccId', ccId);
  u.searchParams.set('lang', lang);
  u.searchParams.set('locale', lang);
  return u.href;
}

const assertAdpUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'adp-workforcenow', (host) => host === ADP_HOST, ADP_HOST);

// customFieldGroup is a list of names and values for each type: nameCode.codeValue is the name, `*Value` the value.
/**
 * @param {any} customFieldGroup
 * @param {string} groupKey e.g. 'stringFields' | 'dateFields'
 * @param {string} codeValue e.g. 'ExternalJobID'
 */
function findCustomField(customFieldGroup, groupKey, codeValue) {
  const list = customFieldGroup?.[groupKey];
  if (!Array.isArray(list)) return null;
  return list.find((f) => f?.nameCode?.codeValue === codeValue) ?? null;
}

/** @param {any} customFieldGroup */
export function extractExternalJobId(customFieldGroup) {
  const field = findCustomField(customFieldGroup, 'stringFields', 'ExternalJobID');
  const v = field?.stringValue;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** @param {any} job */
export function extractPostedAt(job) {
  const direct = toEpochMs(job?.postDate);
  if (direct !== undefined) return direct;
  const field = findCustomField(job?.customFieldGroup, 'dateFields', 'PostingDate');
  return toEpochMs(field?.dateValue);
}

// Some tenants leave the ready-made label empty and fill in only the address.
/** @param {any} job */
export function extractLocation(job) {
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const list = Array.isArray(job?.requisitionLocations) ? job.requisitionLocations : [];
  const out = [];
  for (const loc of list) {
    const nameCode = loc?.nameCode;
    let label = str(nameCode?.shortName) || str(nameCode?.longName);
    if (!label) {
      const addr = loc?.address;
      const city = str(addr?.cityName);
      const region = str(addr?.countrySubdivisionLevel1?.codeValue);
      const country = str(addr?.country?.codeValue);
      label = [city, region, country].filter(Boolean).join(', ');
    }
    if (label && !out.includes(label)) out.push(label);
  }
  return out.join(' / ');
}

/**
 * payGradeRange, or else the numbers in the SalaryRange text that some tenants use. Null when there is neither.
 * @param {any} job
 * @returns {{min?: number, max?: number, currency?: string} | null}
 */
export function extractSalary(job) {
  const salaryRange = findCustomField(job?.customFieldGroup, 'stringFields', 'SalaryRange')?.stringValue;
  if (typeof salaryRange === 'string' && /\bhour(?:ly)?\b|\bper\s+hour\b/i.test(salaryRange)) return null;
  const range = job?.payGradeRange;
  const minAmt = range?.minimumRate?.amountValue;
  const maxAmt = range?.maximumRate?.amountValue;
  const min = typeof minAmt === 'number' && Number.isFinite(minAmt) ? minAmt : null;
  const max = typeof maxAmt === 'number' && Number.isFinite(maxAmt) ? maxAmt : null;
  if (min !== null || max !== null) {
    const currency = range?.minimumRate?.currencyCode || range?.maximumRate?.currencyCode || '';
    return {
      ...(min !== null ? { min } : {}),
      ...(max !== null ? { max } : {}),
      ...(typeof currency === 'string' && currency ? { currency } : {}),
    };
  }

  // For example "$50,000 - $70,000". One number alone is both the lowest and the highest.
  const symbolOrCode = findCustomField(job?.customFieldGroup, 'stringFields', 'CurrencySymbolOrCode')?.stringValue;
  if (typeof salaryRange === 'string' && salaryRange.trim()) {
    const nums = (salaryRange.match(/\d[\d,]*(?:\.\d+)?/g) || [])
      .map((n) => Number(n.replace(/,/g, '')))
      .filter((n) => Number.isFinite(n));
    if (nums.length > 0) {
      return {
        min: Math.min(...nums),
        max: Math.max(...nums),
        currency: typeof symbolOrCode === 'string' && /^[A-Z]{3}$/.test(symbolOrCode.trim())
          ? symbolOrCode.trim()
          : '',
      };
    }
  }
  return null;
}

/** @param {string} cid @param {string} ccId @param {string} itemId @param {string | null} externalJobId */
export function buildPostingUrl(cid, ccId, itemId, externalJobId) {
  const jobId = externalJobId || itemId;
  // Only a check for a broken character: URLSearchParams does the encoding, and twice would spoil a `%`.
  if (safeEncodeURIComponent(jobId) === null || safeEncodeURIComponent(itemId) === null) return null;
  const u = new URL(`https://${ADP_HOST}/mascsr/default/mdf/recruitment/recruitment.html`);
  u.searchParams.set('cid', cid);
  u.searchParams.set('ccId', ccId);
  u.searchParams.set('lang', 'en_US');
  u.searchParams.set('type', 'JS');
  u.searchParams.set('jobId', jobId);
  u.searchParams.set('jwId', itemId);
  return u.href;
}

/**
 * A row without an itemID or a title is left out: it could not be told apart from others.
 *
 * @param {any} json
 * @param {{ cid: string, ccId: string, companyName: string }} cfg
 * @returns {{ jobs: Array<{title: string, url: string, company: string, location: string, postedAt?: number, salary?: {min?: number, max?: number, currency?: string}}>, total: number | null, raw: any[] }}
 */
export function parseListPage(json, cfg) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('adp-workforcenow: unrecognized job-requisitions response');
  }
  if (!Array.isArray(json.jobRequisitions) && (!json.meta || typeof json.meta !== 'object' || Array.isArray(json.meta))) {
    throw new Error('adp-workforcenow: unrecognized job-requisitions response');
  }
  if (json.meta && typeof json.meta === 'object' && !Array.isArray(json.meta)
    && typeof json.meta.totalNumber === 'number' && json.meta.totalNumber > 0
    && !Array.isArray(json.jobRequisitions)) {
    throw new Error('adp-workforcenow: response has a positive totalNumber but no jobRequisitions array');
  }
  const raw = Array.isArray(json.jobRequisitions) ? json.jobRequisitions : [];
  const total = typeof json?.meta?.totalNumber === 'number' ? json.meta.totalNumber : null;
  const jobs = [];
  for (const job of raw) {
    if (!job || typeof job !== 'object') continue;
    const itemId = typeof job.itemID === 'string' ? job.itemID.trim() : '';
    const title = typeof job.requisitionTitle === 'string' ? job.requisitionTitle.trim() : '';
    if (!itemId || !title) continue;
    const externalJobId = extractExternalJobId(job.customFieldGroup);
    const url = buildPostingUrl(cfg.cid, cfg.ccId, itemId, externalJobId);
    if (!url) continue; // an id with a broken character
    /** @type {{title: string, url: string, company: string, location: string, postedAt?: number, salary?: {min?: number, max?: number, currency?: string}}} */
    const row = {
      title,
      url,
      company: cfg.companyName,
      location: extractLocation(job),
    };
    const postedAt = extractPostedAt(job);
    if (postedAt !== undefined) row.postedAt = postedAt;
    const salary = extractSalary(job);
    if (salary) row.salary = salary;
    jobs.push(Object.assign(row, { _itemId: itemId }));
  }
  return { jobs, total, raw };
}

/** @param {any} entry */
function parseAdpConfig(entry) {
  const cfg = (entry && entry.adpWorkforcenow) || {};
  return {
    fetchDetails: cfg.fetchDetails === true,
    detailLimit: intInRange(cfg.detailLimit, 25, 1, 100),
  };
}

/** @type {Provider} */
export default {
  id: 'adp-workforcenow',

  detect(entry) {
    const tenant = resolveTenant(entry);
    return tenant ? { url: buildListUrl(tenant.cid, tenant.ccId, 1, tenant.lang) } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) throw new Error(`adp-workforcenow: cannot derive cid/ccId for ${entry.name}`);
    const { cid, ccId, lang } = tenant;
    const cfg = { cid, ccId, companyName: entry.name };

    const maxPages = maxPagesOf(entry, DEFAULT_MAX_PAGES, MAX_PAGES_CAP);
    // A probe of verify-portals.mjs sets ctx.maxPages and costs one request.
    const ctxCap = Number.isInteger(ctx?.maxPages) && ctx.maxPages > 0 ? ctx.maxPages : Infinity;
    const pageLimit = Math.min(maxPages, ctxCap);

    const jobs = [];
    const seen = new Set();
    let skip = 1;
    let total = null;
    // The page limit ended the walk while more may follow. Also when the tenant reports no total, so that a partial board
    // never looks complete.
    let cappedIncomplete = false;
    let failed = false; // a page after the first did not answer

    for (let page = 0; page < pageLimit; page++) {
      if (page > 0) await sleep(INTER_PAGE_DELAY_MS, ctx);
      const listUrl = assertAdpUrl(buildListUrl(cid, ccId, skip, lang));
      let parsed;
      try {
        const json = await fetchJsonWithRetry(ctx, listUrl, { redirect: 'error' }, RETRY_POLICY);

        // Neither the list nor `meta`: an answer we do not know, not an empty board.
        if (json && typeof json === 'object' && !Array.isArray(json.jobRequisitions) && json.meta === undefined) {
          throw new Error(`adp-workforcenow: unrecognized job-requisitions response for ${entry.name} — keys: ${Object.keys(json).join(', ') || '(none)'}`);
        }
        parsed = parseListPage(json, cfg);
      } catch (err) {
        // A failed first page is a broken board, and a probe needs the error as it is.
        if (page === 0 || ctxCap !== Infinity) throw err;
        console.error(`⚠️  adp-workforcenow: ${entry.name} truncated at page ${page + 1} (${jobs.length} jobs): ${err.message}`);
        failed = true;
        break;
      }
      const { jobs: pageJobs, total: pageTotal, raw } = parsed;
      if (pageTotal !== null) total = pageTotal;

      if (raw.length === 0) break;

      let fresh = 0;
      for (const job of pageJobs) {
        const { _itemId, ...clean } = /** @type {any} */ (job);
        if (seen.has(_itemId)) continue;
        seen.add(_itemId);
        fresh++;
        jobs.push(Object.assign(clean, { _itemId }));
      }
      // No new id: the server ignores $skip.
      if (fresh === 0) break;

      skip += raw.length;
      // A short page is the end of the board, also when no total was reported.
      if (raw.length < PAGE_SIZE) break;
      if (page === pageLimit - 1) cappedIncomplete = true;
    }

    const truncated = cappedIncomplete && ctxCap === Infinity;
    if (truncated) {
      const jobsSummary = `${jobs.length}${total !== null ? ` of ${total}` : ''} jobs`;
      console.error(`⚠️  adp-workforcenow: ${entry.name} truncated at max_pages=${maxPages} (${jobsSummary}) — raise max_pages on this entry for more`);
    }

    const { fetchDetails, detailLimit } = parseAdpConfig(entry);
    const probing = ctxCap !== Infinity;
    if (fetchDetails && !probing) {
      const targets = jobs.slice(0, detailLimit);
      for (const target of targets) {
        const job = /** @type {any} */ (target);
        await sleep(INTER_PAGE_DELAY_MS, ctx);
        try {
          const detailUrl = assertAdpUrl(buildDetailUrl(job._itemId, cid, ccId, lang));
          const detail = await fetchJsonWithRetry(ctx, detailUrl, { redirect: 'error' }, RETRY_POLICY);
          const description = htmlToText(detail?.requisitionDescription);
          if (description) job.description = description;
        } catch {
          // The row from the list stays as it is.
        }
      }
    }

    const result = jobs.map(({ _itemId, ...job }) => job);
    if (truncated || failed) {
      /** @type {any} */ (result).adpTruncated = true;
      markTruncated(result, failed ? 'fetch-error' : 'page-cap', { fetched: result.length });
    }
    return result;
  },
};
