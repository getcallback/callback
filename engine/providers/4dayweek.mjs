// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// 4 Day Week, a board with the jobs of many employers in all countries, for a `job_boards:` entry with `provider: 4dayweek`.
// No key. Its public API is described at https://4dayweek.io/api.
//   GET https://4dayweek.io/api/v2/jobs?limit=100&page=1&country=India&category=engineering,data&posted_after=60
//   { data: [...], total, has_more }: the newest first. `posted_after` is a number of days. A new job shows there two days
//   after its date.
//
// Settings of the entry:
//   country: IN                       # a code or a name. Without one, or with `worldwide: true`: the remote jobs of all countries
//   category: [engineering, data]     # engineering, data, devops, security, product, design, ... Without it: all of them
//   max_pages: 40                     # pages of 100 (default 40, at most 100)
//
// Its terms (https://4dayweek.io/terms) keep software off the pages, and let it use this API when the job links to their page.
// So the text of a job comes from the API too: see `4dayweek` in liveness-api.mjs. The limit is 60 requests a minute.

import { hasControlChar, maxPagesOf } from './_config-utils.mjs';
import { countryCodeOf, countryName } from './_country.mjs';
import { toEpochMs } from './_dates.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { postedField, readPages, textOf } from './_json-pages.mjs';
import { httpsLink } from './_safe-url.mjs';
import { workplaceField } from './_workplace-type.mjs';

const API = 'https://4dayweek.io/api/v2/jobs';
const DAY_MS = 86_400_000;
const OLDEST_DAYS = 60;
/** A job shows up two days after its date, so a later look goes back a bit further than the last one. */
const LATE_DAYS = 3;
/** The API has its own name for this one. @type {Record<string, string>} */
const THEIR_NAME = { TR: 'Turkey' };

/** @param {any} entry @param {number | null} [sinceMs] @returns {(page: number) => string} */
function addressOf(entry, sinceMs) {
  const where = `entry "${entry?.name ?? '?'}"`;
  const params = new URLSearchParams({ limit: '100' });
  const code = entry?.country ? countryCodeOf(String(entry.country)) : '';
  if (entry?.country && !code) throw new Error(`4dayweek: country ${JSON.stringify(entry.country)} in ${where} is not a country`);
  if (code) params.set('country', THEIR_NAME[code] ?? countryName(code));
  else params.set('work_arrangement', 'remote');
  const category = [entry?.category ?? []].flat().map(String).join(',');
  if (hasControlChar(category)) throw new Error(`4dayweek: category in ${where} must be one line`);
  if (category) params.set('category', category);
  const days = sinceMs ? Math.ceil((Date.now() - sinceMs) / DAY_MS) + LATE_DAYS : OLDEST_DAYS;
  params.set('posted_after', String(Math.min(OLDEST_DAYS, Math.max(LATE_DAYS, days))));
  return (page) => `${API}?${params}&page=${page}`;
}

/** @param {any} row @returns {Job | null} */
function jobOf(row) {
  const title = textOf(row.title);
  const url = httpsLink(row.url, '4dayweek.io');
  // Without the employer's name nobody can check the job.
  const company = textOf(row.company?.name);
  if (!title || !url || !company) return null;
  const places = (Array.isArray(row.locations) ? row.locations : [])
    .map((/** @type {any} */ at) => [...new Set([at?.city, at?.state, at?.country ?? at?.continent].map(textOf).filter(Boolean))].join(', '));
  const [min, max] = [row.salary_min, row.salary_max].map((cents) => (Number.isFinite(cents) && cents > 0 ? cents / 100 : undefined));
  return {
    title,
    url,
    company,
    location: [...new Set(places.filter(Boolean))].join(' · '),
    ...postedField(toEpochMs(row.posted_at)),
    ...workplaceField(row.work_arrangement),
    ...employmentTypeField(row.contract_type),
    ...(row.salary_period === 'year' && (min || max) && { salary: { ...(min && { min }), ...(max && { max }), currency: textOf(row.salary_currency), period: 'year' } }),
  };
}

/** @type {Provider} */
export default {
  id: '4dayweek',
  onlyNew: true,

  detect(entry) {
    return entry?.provider === '4dayweek' ? { url: API } : null;
  },

  async fetch(entry, ctx) {
    return readPages(ctx, {
      id: '4dayweek',
      pages: maxPagesOf(entry, 40, 100),
      pauseMs: 1_100,
      address: addressOf(entry, ctx.sinceMs),
      rows: (json) => json?.data,
      more: (json) => json.has_more === true,
      job: jobOf,
    });
  },
};
