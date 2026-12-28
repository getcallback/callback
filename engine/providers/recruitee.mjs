// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

// Recruitee: the public offers of one employer, claimed from a careers_url on <slug>.recruitee.com.
//   GET https://<slug>.recruitee.com/api/offers/
//   { offers: [{ id, title, careers_url?, url?, city?, country?, remote?, location?, locations?, description?,
//     requirements?, translations?, published_at?: "YYYY-MM-DD HH:MM:SS UTC", salary? }] }

import { employmentTypeField } from './_employment-type.mjs';
import { departmentTeamFields } from './_department-team.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl } from './_safe-url.mjs';

const RECRUITEE_HOST_RE = /^[a-z0-9][a-z0-9-]*\.recruitee\.com$/;
// The answer has the full text of every offer, about 14.5 KB each, so a board of 760 is over the shared 10 MB limit.
export const RECRUITEE_MAX_BYTES = 32 * 1024 * 1024;

const assertRecruiteeUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'recruitee', (host) => RECRUITEE_HOST_RE.test(host), '<slug>.recruitee.com');

function resolveApiUrl(entry) {
  const raw = typeof entry?.careers_url === 'string' ? entry.careers_url : '';
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!RECRUITEE_HOST_RE.test(parsed.hostname)) return null;
  return `https://${parsed.hostname}/api/offers/`;
}

/**
 * The language a careers_url asks for (`?lang=xx`), lowercased, or null.
 *
 * @param {any} entry
 * @returns {string|null}
 */
function entryLanguage(entry) {
  if (typeof entry?.careers_url !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(entry.careers_url);
  } catch {
    return null;
  }
  if (!RECRUITEE_HOST_RE.test(parsed.hostname)) return null;
  const language = (parsed.searchParams.get(LANGUAGE_PARAM) || '').trim().toLowerCase();
  return LANGUAGE_RE.test(language) ? language : null;
}

/**
 * The posting's own identity on Recruitee. All languages of one offer share it: they are one posting.
 * Without a clean slug and a positive whole id there is none, and the row is told apart by its address.
 *
 * @param {string | null | undefined} slug
 * @param {unknown} id
 * @returns {{ats_provider: 'recruitee', board_slug: string, posting_id: string} | undefined}
 */
export function recruiteeListingIdentity(slug, id) {
  if (typeof slug !== 'string' || slug === '' || slug !== slug.trim() || /[\u0000-\u001f\u007f]/u.test(slug)) return undefined;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return undefined;
  return { ats_provider: 'recruitee', board_slug: slug, posting_id: String(id) };
}

/** @type {Provider} */
export default {
  id: 'recruitee',

  detect(entry) {
    const apiUrl = resolveApiUrl(entry);
    return apiUrl ? { url: apiUrl } : null;
  },

  async fetch(entry, ctx) {
    const apiUrl = resolveApiUrl(entry);
    if (!apiUrl) throw new Error(`recruitee: cannot derive API URL for ${entry.name}`);
    assertRecruiteeUrl(apiUrl);
    const json = await ctx.fetchJson(apiUrl, { redirect: 'error', maxBytes: RECRUITEE_MAX_BYTES });
    return parseRecruiteeResponse(json, entry.name, {
      entryLanguage: entryLanguage(entry),
      boardSlug: new URL(apiUrl).hostname.split('.')[0],
    });
  },
};

// Without it an offer's page shows its default language.
const LANGUAGE_PARAM = 'lang';

// Codes go into addresses as they are, so only the characters of a language tag pass.
const LANGUAGE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i;

/**
 * @param {string} url - Already validated as an https URL.
 * @param {string} language - Already checked against LANGUAGE_RE.
 * @returns {string}
 */
function withLanguage(url, language) {
  const parsed = new URL(url);
  parsed.searchParams.set(LANGUAGE_PARAM, language);
  return parsed.href;
}

/**
 * The offer in the language its careers_url asks for, else as it stands at the top level.
 * Nothing names the default language: it is the translation whose text equals the top-level one.
 *
 * @param {any} j - One offer.
 * @param {string|null} entryLanguage - The careers_url language, lowercased, if any.
 * @returns {{title: string, description: string, language?: string}}
 */
function languageVersion(j, entryLanguage) {
  const top = versionText(j.title, j.description, j.requirements);
  const translations = j.translations && typeof j.translations === 'object' ? j.translations : {};
  const entries = Object.entries(translations)
    .filter(([code, t]) => LANGUAGE_RE.test(code) && t && typeof t === 'object')
    .map(([code, t]) => ({ ...versionText(t.title, t.description, t.requirements), language: code }));
  return (entryLanguage && entries.find(v => v.title && v.language.toLowerCase() === entryLanguage))
    || entries.find(v => v.title === top.title && v.description === top.description)
    || top;
}

/**
 * `description` is the introduction, `requirements` the tasks and the profile. Together they are the text of the job.
 *
 * @param {unknown} title
 * @param {unknown} description
 * @param {unknown} requirements
 * @returns {{title: string, description: string}}
 */
function versionText(title, description, requirements) {
  const body = [description, requirements].filter(part => typeof part === 'string' && part.trim());
  return {
    title: typeof title === 'string' ? title.trim() : '',
    description: htmlToText(body.join('\n')),
  };
}

// Recruitee puts one made-up posting, "Senior Marketer (Sample)", on accounts that never hired. Known limit: other
// leftovers of a trial carry no mark, and stay.
const RECRUITEE_SAMPLE_TITLE_RE = /\(sample\)/i;

function isRecruiteeSamplePosting(j) {
  const title = typeof j?.title === 'string' ? j.title : '';
  return RECRUITEE_SAMPLE_TITLE_RE.test(title);
}

// Whole words, so the city "Paris" is not found in "Parisian HQ".
import { hasWholeWord as containsWholeWord } from './_country.mjs';

/**
 * `location` holds only the first place of an offer. Two or more different `locations` are joined instead, each with
 * its city and country when the name lacks them, so that location_filter in scan.mjs sees every place.
 * `remote` is a signal of its own, and is added when no place says it.
 *
 * @param {any} j
 * @returns {string}
 */
function assembleLocation(j) {
  const names = Array.isArray(j.locations)
    ? j.locations.map(l => {
        const name = typeof l?.name === 'string' ? l.name.trim() : '';
        if (!name) return '';
        const parts = [name];
        const city = typeof l?.city === 'string' ? l.city.trim() : '';
        if (city && !containsWholeWord(name, city)) parts.push(city);
        const country = typeof l?.country === 'string' ? l.country.trim() : '';
        if (country && !containsWholeWord(name, country)) parts.push(country);
        return parts.join(', ');
      }).filter(Boolean)
    : [];
  const distinctNames = [...new Set(names)];
  if (distinctNames.length > 1) {
    const hasRemote = distinctNames.some(n => n.toLowerCase().includes('remote'));
    return j.remote && !hasRemote ? [...distinctNames, 'Remote'].join(' · ') : distinctNames.join(' · ');
  }
  const city = typeof j.city === 'string' ? j.city.trim() : '';
  const country = typeof j.country === 'string' ? j.country.trim() : '';
  const parts = typeof j.location === 'string' && j.location.trim()
    ? [j.location.trim()]
    : [];
  if (city && !parts.some(p => containsWholeWord(p, city))) parts.push(city);
  if (country && !parts.some(p => containsWholeWord(p, country))) parts.push(country);
  if (j.remote && !parts.some(p => p.toLowerCase().includes('remote'))) parts.push('Remote');
  return parts.join(', ');
}

// Any other period leaves the salary out: a guess would turn a monthly figure into a wrong yearly one.
const PERIOD_MULTIPLIERS = {
  hour: 2080,
  month: 12,
  year: 1,
};

/**
 * The salary for a year. It comes as `{ min, max, period, currency }` with the bounds as strings, and each can be null.
 * One bound alone counts for both.
 *
 * @param {any} salary
 * @returns {{min: number, max: number, currency: string}|null}
 */
function parseSalary(salary) {
  if (!salary || typeof salary !== 'object') return null;
  const period = typeof salary.period === 'string' ? salary.period.trim().toLowerCase() : '';
  if (!Object.hasOwn(PERIOD_MULTIPLIERS, period)) return null;
  const multiplier = PERIOD_MULTIPLIERS[/** @type {keyof typeof PERIOD_MULTIPLIERS} */ (period)];
  /** @param {unknown} v */
  const toNumber = (v) => {
    if (v == null || (typeof v === 'string' && v.trim() === '')) return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n * multiplier : null;
  };
  const min = toNumber(salary.min);
  const max = toNumber(salary.max);
  if (min == null && max == null) return null;
  const low = /** @type {number} */ (min ?? max);
  const high = /** @type {number} */ (max ?? min);
  const currency = typeof salary.currency === 'string' ? salary.currency.trim().toUpperCase() : '';
  return { min: Math.min(low, high), max: Math.max(low, high), currency };
}

/**
 * An offer without a title or an https address is left out: the address tells offers apart later, and two without one
 * would become one. It is often on the employer's own domain, which is fine: it is shown and never requested.
 * An answer without an `offers` list throws, so that a changed API does not read as an empty board.
 *
 * @param {any} json
 * @param {string} companyName
 * @param {{entryLanguage?: string|null, boardSlug?: string|null}} [options] Without `boardSlug` no row has a `listingIdentity`.
 * @returns {Array<{title: string, url: string, company: string, location: string, description?: string, postedAt?: number, salary?: {min: number, max: number, currency: string}, language?: string, listingIdentity?: {ats_provider: 'recruitee', board_slug: string, posting_id: string}}>}
 */
export function parseRecruiteeResponse(json, companyName, { entryLanguage = null, boardSlug = null } = {}) {
  const offers = json && typeof json === 'object' && Array.isArray(json.offers) ? json.offers : null;
  if (!offers) {
    const got = json && typeof json === 'object' ? Object.keys(json).join(', ') : typeof json;
    throw new Error(`recruitee: unexpected response — expected offers[], got: [${got}]`);
  }
  const out = [];
  for (const j of offers) {
    if (!j || typeof j !== 'object') continue;
    if (isRecruiteeSamplePosting(j)) continue;
    const title = typeof j.title === 'string' ? j.title.trim() : '';
    if (!title) continue;

    // Each address is checked on its own, so a broken one does not hide the other.
    let url = '';
    for (const candidate of [j.careers_url, j.url]) {
      if (typeof candidate !== 'string' || !candidate) continue;
      try {
        const parsed = new URL(candidate);
        if (parsed.protocol === 'https:') {
          url = parsed.href;
          break;
        }
      } catch {
        // try the next one
      }
    }
    if (!url) continue;

    const location = assembleLocation(j);
    const postedAt = toEpochMs(j.published_at);
    const salary = parseSalary(j.salary);
    const listingIdentity = recruiteeListingIdentity(boardSlug, j.id);

    const version = languageVersion(j, entryLanguage);
    out.push({
      title: version.title,
      url: version.language ? withLanguage(url, version.language) : url,
      location,
      company: companyName,
      ...departmentTeamFields(j.department),
      ...(version.description ? { description: version.description } : {}),
      ...(postedAt !== undefined ? { postedAt } : {}),
      ...(salary ? { salary } : {}),
      ...(version.language ? { language: version.language } : {}),
      ...(listingIdentity ? { listingIdentity } : {}),
      // employment_type_code: "fulltime_permanent", "parttime_fixed_term", "contract", "internship", "freelance"
      ...employmentTypeField(j.employment_type_code),
    });
  }
  return out;
}
