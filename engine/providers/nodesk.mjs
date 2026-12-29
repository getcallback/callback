// @ts-check
import { decodeEntities, tagText } from './_html-entities.mjs';
import { toEpochMs } from './_dates.mjs';
import { assertTrustedUrl, httpsLink } from './_safe-url.mjs';
/** @typedef {import('./_types.js').Provider} Provider */

// NoDesk: one public RSS feed of the whole board. It needs a `job_boards:` entry with `provider: nodesk`.

const FEED_URL = 'https://nodesk.co/remote-jobs/index.xml';
const TRUSTED_HOST = 'nodesk.co';

const assertNodeskUrl = (/** @type {string} */ url) => assertTrustedUrl(url, 'nodesk', (host) => host === TRUSTED_HOST, TRUSTED_HOST);

function fallbackCompany(entry) {
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'NoDesk';
}

/** @type {Provider} */
export default {
  id: 'nodesk',

  detect(entry) {
    return entry?.provider === 'nodesk' ? { url: FEED_URL } : null;
  },

  async fetch(entry, ctx) {
    const feedUrl = assertNodeskUrl(FEED_URL);
    const text = await ctx.fetchText(feedUrl, { redirect: 'error' });
    if (!/<(?:rss|channel)\b/i.test(text)) throw new Error('nodesk: the answer is not a feed');
    return parseNodeskFeed(text, fallbackCompany(entry));
  },
};

// The company is in the title: "Role at Company".
function splitTitle(rawTitle, defaultCompany) {
  const text = rawTitle.trim();
  const lower = text.toLowerCase();
  const idx = lower.lastIndexOf(' at ');
  if (idx > 0) {
    const title = text.slice(0, idx).trim();
    const company = text.slice(idx + 4).trim();
    if (title && company) return { title, company };
  }
  return { title: text, company: defaultCompany };
}

/**
 * Parse the feed. An `<item>` has `<title>`, `<link>` and `<pubDate>`, and no place.
 *
 * @param {string} xml
 * @param {string} [defaultCompany] - for a title without a company
 * @returns {Array<{title: string, url: string, company: string, location: string, postedAt?: number}>}
 */
export function parseNodeskFeed(xml, defaultCompany = 'NoDesk') {
  if (typeof xml !== 'string') return [];
  const fallback = typeof defaultCompany === 'string' && defaultCompany.trim() ? defaultCompany.trim() : 'NoDesk';
  const jobs = [];
  const blocks = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];

  for (const item of blocks) {
    const url = httpsLink(tagText(item, 'link'), TRUSTED_HOST);
    if (!url) continue;

    // The feed escapes titles twice (`Platform &amp;amp; Models`). tagText() decoded once, so exactly once more.
    const rawTitle = decodeEntities(tagText(item, 'title'));
    if (!rawTitle) continue;

    const { title, company } = splitTitle(rawTitle, fallback);
    const postedAt = toEpochMs(tagText(item, 'pubDate'));
    const job = {
      title,
      company,
      location: '',
      url,
    };
    if (postedAt !== undefined) job.postedAt = postedAt;
    jobs.push(job);
  }

  return jobs;
}
