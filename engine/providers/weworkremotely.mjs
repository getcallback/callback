// @ts-check
import { tagText } from './_html-entities.mjs';
import { normalizeEmploymentType } from './_employment-type.mjs';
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
    if (!/<(?:rss|channel)\b/i.test(text)) throw new Error('weworkremotely: the answer is not a feed');
    return parseWwrFeed(text, fallbackCompany(entry));
  },
};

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
 * Parse the feed. An `<item>` has `<title>` (mostly "Company: Role"), `<link>` and `<pubDate>`, and often `<region>`,
 * `<category>` and `<type>`. One without a link on this site is dropped.
 *
 * @param {string} xml
 * @param {string} [defaultCompany] - for a title without a company
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number, employmentType?: string}>}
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
    const employmentType = normalizeEmploymentType(tagText(item, 'type'));
    if (employmentType) job.employmentType = employmentType;
    jobs.push(job);
  }

  return jobs;
}
