// @ts-check
import { tagText } from './_html-entities.mjs';
import { htmlToText } from './_html-to-text.mjs';
import { normalizeEmploymentType } from './_employment-type.mjs';
import { isAssignedCountryCode } from './_country.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl, httpsLink } from './_safe-url.mjs';
/** @typedef {import('./_types.js').Provider} Provider */

// We Work Remotely: one public RSS feed of the whole board. It needs a `job_boards:` entry with `provider: weworkremotely`.

const FEED_URL = 'https://weworkremotely.com/remote-jobs.rss';
const TRUSTED_HOST = 'weworkremotely.com';

const assertWwrUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'weworkremotely', (host) => host === TRUSTED_HOST, TRUSTED_HOST);

function fallbackCompany(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'We Work Remotely';
}

/** @type {Provider} */
export default {
  id: 'weworkremotely',

  detect(entry) {
    return entry?.provider === 'weworkremotely' ? { url: FEED_URL } : null;
  },

  async fetch(entry, ctx) {
    const feedUrl = assertWwrUrl(FEED_URL);
    const text = await ctx.fetchText(feedUrl, { redirect: 'error' });
    return parseWwrFeed(text, fallbackCompany(entry));
  },
};

/**
 * The country code behind the flag in `<country>` ("🇺🇸 United States of America" is US). A flag is two letters of its own
 * alphabet. England, Scotland and Wales are a black flag with tag letters, of which the first two are the country (gbeng
 * is GB). Flags of more than one country give none, because one code would be wrong.
 * @param {string} value
 * @returns {string | undefined}
 */
function countryCodeFromFlags(value) {
  const letter = (c) => String.fromCharCode(c.codePointAt(0) - 0x1F1E6 + 65);
  const codes = new Set([
    ...[...value.matchAll(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu)]
      .map((m) => letter(m[1]) + letter(m[2])),
    ...[...value.matchAll(/\u{1F3F4}([\u{E0061}-\u{E007A}]{2})[\u{E0061}-\u{E007A}]*\u{E007F}/gu)]
      .map((m) => [...m[1]].map((c) => String.fromCharCode(c.codePointAt(0) - 0xE0061 + 65)).join('')),
  ]);
  if (codes.size !== 1) return undefined;
  const [code] = codes;
  return isAssignedCountryCode(code) ? code : undefined;
}

/**
 * The places in `<country>`, one after each flag ("🇺🇸 United States, 🇪🇺 Europe" → ["United States", "Europe"]). Without a
 * flag the whole value is one place.
 * @param {string} value
 * @returns {string[]}
 */
function placesFromFlags(value) {
  const flag = /[\u{1F1E6}-\u{1F1FF}]{2}|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}/u;
  const parts = value.split(new RegExp(flag.source, 'gu')).slice(flag.test(value) ? 1 : 0);
  const places = parts
    .map((p) => p.trim().replace(/^(?:,\s*)?(?:and\s+)?/, '').replace(/(?:\s*,)?(?:\s+and)?\s*$/, '').trim())
    .filter(Boolean);
  return [...new Set(places)];
}

function splitTitle(rawTitle, defaultCompany) {
  const text = rawTitle.trim();
  const colon = text.indexOf(':');
  if (colon > 0) {
    const company = text.slice(0, colon).trim();
    const title = text.slice(colon + 1).trim();
    if (company && title) return { company, title };
  }
  return { company: defaultCompany, title: text };
}

/**
 * Parse the feed. An `<item>` has `<title>` (mostly "Company: Role"), `<link>`, `<pubDate>` and `<description>` (HTML), and
 * often `<region>`, `<category>`, `<type>` and `<country>`. One without a link on this site is dropped.
 *
 * @param {string} xml
 * @param {string} [defaultCompany] - for a title without a company
 * @returns {Array<{title: string, url: string, company: string, location: string, description?: string, postedAt?: number, employmentType?: string, country?: string, locations?: string[]}>}
 */
export function parseWwrFeed(xml, defaultCompany = 'We Work Remotely') {
  if (typeof xml !== 'string') return [];
  const fallback = typeof defaultCompany === 'string' && defaultCompany.trim() ? defaultCompany.trim() : 'We Work Remotely';
  const jobs = [];
  const blocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];

  for (const item of blocks) {
    const url = httpsLink(tagText(item, 'link'), TRUSTED_HOST);
    if (!url) continue;

    const rawTitle = tagText(item, 'title');
    if (!rawTitle) continue;

    const { company, title } = splitTitle(rawTitle, fallback);
    const location = tagText(item, 'region') || tagText(item, 'category');

    const job = {
      title,
      company,
      location,
      url,
      // All jobs here are remote, but the place only says who can apply ("Worldwide", "Europe", "USA").
      isRemote: true,
      postedAt: toEpochMs(tagText(item, 'pubDate')),
    };
    const description = htmlToText(tagText(item, 'description'));
    if (description) job.description = description;
    const employmentType = normalizeEmploymentType(tagText(item, 'type'));
    if (employmentType) job.employmentType = employmentType;
    const countryText = tagText(item, 'country');
    const country = countryCodeFromFlags(countryText);
    if (country) job.country = country;
    const places = placesFromFlags(countryText);
    if (places.length > 0) job.locations = places;
    jobs.push(job);
  }

  return jobs;
}
