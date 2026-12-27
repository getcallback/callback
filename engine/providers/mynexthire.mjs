// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// MyNextHire provider — a single-company ATS adapter (→ tracked_companies:).
// Indian employers use it (ShareChat, Amagi, Angel One); each has a career page at
// `https://<tenant>.mynexthire.com/employer/jobs/careers`.
//
// That page reads its list with one zero-auth request, and so does this provider:
//
//   POST https://<tenant>.mynexthire.com/employer/careers/reqlist/get
//        { source: "careers", code: "", filterByBuId: -1 }
//   → { reqDetailsBOList: [{ reqId, reqTitle, location, approvedOn, jdDisplay, employmentType, ... }] }
//
// Every open posting is in one answer, so there is no page loop. `approvedOn` is
// the day the opening was approved, which is when it can first appear. An unknown
// tenant answers 417 and one that has left 402, so both read as errors.

import { employmentTypeField } from './_employment-type.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { fetchJsonWithRetry } from './_http.mjs';
import { toEpochMs } from './_dates.mjs';

const HOST_RE = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?)\.mynexthire\.com$/;
const VENDOR_LABELS = new Set(['www', 'app', 'api']);

const text = (/** @type {unknown} */ value) => (typeof value === 'string' ? value.trim() : '');

/**
 * The tenant label of an https `<tenant>.mynexthire.com` URL, or null. The path and
 * port are dropped: every request is rebuilt from the label.
 * @param {any} entry
 * @returns {string | null}
 */
export function resolveTenant(entry) {
  for (const raw of [entry?.api, entry?.careers_url]) {
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      continue;
    }
    const tenant = parsed.protocol === 'https:' ? parsed.hostname.match(HOST_RE)?.[1] : undefined;
    if (tenant && !VENDOR_LABELS.has(tenant)) return tenant;
  }
  return null;
}

/** The address the career page itself gives one posting, key for key, so a copy found elsewhere is the same URL. */
const postingUrl = (/** @type {string} */ tenant, /** @type {number} */ reqId) =>
  `https://${tenant}.mynexthire.com/employer/jobs?p=${btoa(JSON.stringify({ pageType: 'jd', cvSource: 'careers', reqId, requester: { id: '', code: '', name: '' }, page: 'careers', bufilter: -1, customFields: {} }))}`;

/**
 * @param {any} json
 * @param {string} company
 * @param {string} tenant
 * @returns {import('./_types.js').Job[]}
 */
export function parseMyNextHire(json, company, tenant) {
  if (!Array.isArray(json?.reqDetailsBOList)) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`mynexthire: unexpected response — expected reqDetailsBOList[], got: [${got}]`);
  }
  const jobs = [];
  for (const row of json.reqDetailsBOList) {
    const title = text(row?.reqTitle);
    if (!title || !Number.isSafeInteger(row.reqId)) continue;
    const postedAt = toEpochMs(row.approvedOn);
    const description = htmlToText(row.jdDisplay);
    jobs.push({
      title,
      url: postingUrl(tenant, row.reqId),
      company,
      location: text(row.location),
      ...(postedAt !== undefined && { postedAt }),
      ...(description && { description }),
      ...employmentTypeField(row.employmentType),
      listingIdentity: { ats_provider: 'mynexthire', board_slug: tenant, posting_id: String(row.reqId) },
    });
  }
  return jobs;
}

/** @type {Provider} */
export default {
  id: 'mynexthire',

  detect(entry) {
    const tenant = resolveTenant(entry);
    return tenant ? { url: `https://${tenant}.mynexthire.com/employer/jobs/careers` } : null;
  },

  async fetch(entry, ctx) {
    const tenant = resolveTenant(entry);
    if (!tenant) throw new Error(`mynexthire: ${entry?.name} needs an https://<tenant>.mynexthire.com careers_url`);
    const json = await fetchJsonWithRetry(ctx, `https://${tenant}.mynexthire.com/employer/careers/reqlist/get`, {
      method: 'POST',
      redirect: 'error',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'careers', code: '', filterByBuId: -1 }),
    });
    return parseMyNextHire(json, entry.name, tenant);
  },
};
