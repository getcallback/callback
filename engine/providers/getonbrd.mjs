// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Get on Board, a board for technology jobs in Chile and the rest of Latin America, for a `job_boards:` entry with
// `provider: getonbrd`. Its public API needs no key: https://api-doc.getonbrd.com
//   GET https://www.getonbrd.com/api/v0/categories/{category}/jobs?per_page=100&page=1&expand=["company",...]
//   { data: [{ attributes, links: { public_url } }], meta: { page, total_pages } }
//
// Settings of the entry:
//   categories: [programming, cybersecurity]   # default: the six for software, data and security
//
// Its terms (7.1) let a program show these jobs when each links to its page there, and ask for a new look every 24 hours.

import { hasControlChar } from './_config-utils.mjs';
import { toEpochMs } from './_dates.mjs';
import { employmentTypeField } from './_employment-type.mjs';
import { postedField, readPages, textOf } from './_json-pages.mjs';
import { httpsLink } from './_safe-url.mjs';
import { boardTruncation, markTruncated } from '../lib/board-truncation.mjs';

const API = 'https://www.getonbrd.com/api/v0/categories';
const CATEGORIES = ['programming', 'machine-learning-ai', 'data-science-analytics', 'sysadmin-devops-qa', 'mobile-developer', 'cybersecurity'];
const PARTS = encodeURIComponent(JSON.stringify(['company', 'location_cities', 'location_regions', 'modality']));
/** @type {Record<string, 'remote' | 'hybrid' | 'onsite'>} `remote_local`: from home, inside the countries of the job */
const WORKPLACE = { fully_remote: 'remote', remote_local: 'remote', hybrid: 'hybrid', no_remote: 'onsite' };
/** @type {Record<string, string>} */
const REGIONS = { Sudamérica: 'South America', Centroamérica: 'Central America', Norteamérica: 'North America', Europa: 'Europe' };

/** @param {any} part */
const attributesOf = (part) => [part?.data ?? []].flat().map((/** @type {any} */ one) => one?.attributes ?? {});

/** @param {any} row @returns {Job | null} */
function jobOf(row) {
  const said = row.attributes ?? {};
  const title = textOf(said.title);
  const url = httpsLink(row.links?.public_url, 'getonbrd.com');
  const company = textOf(attributesOf(said.company)[0]?.name);
  if (!title || !url || !company) return null;
  const cities = attributesOf(said.location_cities).map(({ name, country }) => [name, country].map(textOf).filter(Boolean).join(', '));
  const regions = attributesOf(said.location_regions).map(({ name }) => textOf(name)).filter(Boolean).map((name) => REGIONS[name] ?? name);
  // `countries` says "Remote" where it names none.
  const countries = (Array.isArray(said.countries) ? said.countries : []).map(textOf).filter((/** @type {string} */ name) => name && name !== 'Remote');
  const places = cities.filter(Boolean).length ? cities.filter(Boolean) : [...countries, ...regions];
  return {
    title,
    url,
    company,
    location: places.join(' · ') || (said.remote === true ? 'Remote' : ''),
    ...(Object.hasOwn(WORKPLACE, said.remote_modality) && { workplaceType: WORKPLACE[said.remote_modality] }),
    ...postedField(toEpochMs(said.published_at)),
    ...employmentTypeField(attributesOf(said.modality)[0]?.name),
  };
}

/** @type {Provider} */
export default {
  id: 'getonbrd',

  detect(entry) {
    return entry?.provider === 'getonbrd' ? { url: API } : null;
  },

  async fetch(entry, ctx) {
    const given = [/** @type {any} */ (entry).categories ?? []].flat().map(String);
    const wrong = given.find((name) => !name || hasControlChar(name));
    if (wrong !== undefined) throw new Error(`getonbrd: ${JSON.stringify(wrong)} in entry "${entry.name}" is not a category`);
    const categories = given.length ? given : CATEGORIES;
    /** @type {Map<string, Job>} a job can be in two categories */
    const found = new Map();
    let cut = '';
    for (const category of ctx.maxPages ? categories.slice(0, 1) : categories) {
      /** @type {Job[]} */
      let part = [];
      try {
        part = await readPages(ctx, {
          id: 'getonbrd',
          pages: 10,
          pauseMs: 400,
          address: (page) => `${API}/${encodeURIComponent(category)}/jobs?per_page=100&page=${page}&expand=${PARTS}`,
          rows: (json) => json?.data,
          more: (json, page) => json.meta?.total_pages > page,
          job: jobOf,
        });
      } catch (err) {
        if (!found.size) throw err;
        cut = 'fetch-error';
        break;
      }
      cut ||= boardTruncation(part)?.reason ?? '';
      for (const job of part) if (!found.has(job.url)) found.set(job.url, job);
    }
    const jobs = [...found.values()];
    return cut ? markTruncated(jobs, cut, { fetched: jobs.length }) : jobs;
  },
};
