// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Platsbanken, the job board of the Swedish employment service (Arbetsförmedlingen), for a `job_boards:` entry with
// `provider: jobtech`. Its API is open data for everybody, without a key: https://jobsearch.api.jobtechdev.se
//   GET /search?occupation-field=apaJ_2ja_LuF&limit=100&offset=0&sort=pubdate-desc&published-after=2026-12-01T00:00:00
//   { total: { value }, hits: [...] }: the newest first. It gives no more than about 2,000 jobs of one search.
//
// Settings of the entry:
//   field: apaJ_2ja_LuF   # the field of work, by its id in the service's own list (default: data and IT)
//   max_pages: 20         # pages of 100 (default and at most 20)
//
// The link in an ad often leads to an empty application form. Only one that leads to the post itself is taken. In all other
// cases it is the page of the ad, whose text the API gives (see `jobtech` in liveness-api.mjs).

import { atsVendorOf } from '../ats-vendor.mjs';
import { hasControlChar, maxPagesOf } from './_config-utils.mjs';
import { countryCodeOf, countryName } from './_country.mjs';
import { toEpochMs } from './_dates.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { postedField, readPages, textOf } from './_json-pages.mjs';
import { httpsLink } from './_safe-url.mjs';

const API = 'https://jobsearch.api.jobtechdev.se/search';
const DATA_AND_IT = 'apaJ_2ja_LuF';
const PAGE = 100;
// shortcut: a first look goes back 21 days, about 1,900 ads for data and IT. More than 2,000 would need several searches.
const FIRST_LOOK_MS = 21 * 86_400_000;
// The whole answer has every text in it and is ten times as large.
const FIELDS = 'total{value},hits{id,headline,publication_date,webpage_url,removed,application_details{url},employer{name,workplace},workplace_address{municipality,country},employment_type{label},working_hours_type{label}}';
/** Hiring systems whose link names one post. */
const POST_LINKS = new Set(['ashby', 'greenhouse', 'lever', 'recruitee', 'teamtailor', 'varbi', 'workable', 'workday']);

/** The employer's own page of the post, or ''. @param {unknown} raw */
function postLink(raw) {
  const link = httpsLink(raw);
  if (!link) return '';
  const url = new URL(link);
  // On Teamtailor, also under a name of the employer: /jobs/{number}-{title}/applications/new is the form of /jobs/{number}-{title}.
  const [, post] = /^((?:\/[a-z]{2}(?:-[a-z]{2})?)?\/jobs\/\d+-[^/]+)\/applications\/new$/i.exec(url.pathname) ?? [];
  if (post) return url.origin + post;
  if (!POST_LINKS.has(atsVendorOf(link) ?? '')) return '';
  url.pathname = url.pathname.replace(/\/apply:1\/?$/, '');
  return url.href;
}

/** @param {any} row @returns {Job | null} */
function jobOf(row) {
  const title = textOf(row.headline);
  const url = postLink(row.application_details?.url) || httpsLink(row.webpage_url, 'arbetsformedlingen.se');
  const company = textOf(row.employer?.name) || textOf(row.employer?.workplace);
  if (!title || !url || !company || row.removed === true) return null;
  const country = textOf(row.workplace_address?.country);
  const location = [textOf(row.workplace_address?.municipality), countryName(countryCodeOf(country)) || country].filter(Boolean).join(', ');
  return {
    title,
    url,
    company,
    location: location || 'Sweden',
    ...postedField(toEpochMs(row.publication_date)),
    ...employmentTypeField(row.working_hours_type?.label),
  };
}

/** @type {Provider} */
export default {
  id: 'jobtech',
  onlyNew: true,

  detect(entry) {
    return entry?.provider === 'jobtech' ? { url: API } : null;
  },

  async fetch(entry, ctx) {
    const field = /** @type {any} */ (entry).field ?? DATA_AND_IT;
    if (typeof field !== 'string' || !field || hasControlChar(field)) throw new Error(`jobtech: field in entry "${entry.name}" must be the id of a field of work`);
    const from = new Date(ctx.sinceMs ?? Date.now() - FIRST_LOOK_MS).toISOString().slice(0, 19);
    const params = new URLSearchParams({ 'occupation-field': field, limit: String(PAGE), sort: 'pubdate-desc', 'published-after': from });
    return readPages(ctx, {
      id: 'jobtech',
      pages: maxPagesOf(entry, 20, 20),
      pauseMs: 500,
      headers: { 'X-Fields': FIELDS },
      address: (page) => `${API}?${params}&offset=${(page - 1) * PAGE}`,
      rows: (json) => json?.hits,
      more: (json, page) => json.total?.value > page * PAGE,
      job: jobOf,
    });
  },
};
