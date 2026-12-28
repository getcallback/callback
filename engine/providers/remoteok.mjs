// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { htmlToText } from './_html-to-text.mjs';
import { toEpochMs } from './_dates.mjs';

// RemoteOK: one public feed with about 100 of the newest postings. The first item is {last_updated, legal} and no job. It needs
// a `job_boards:` entry with `provider: remoteok`.
//
// Its terms ask for a link back from whoever publishes the feed again. Do not publish it without one.

const FEED_URL = 'https://remoteok.com/api';
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** The feed gives some UTF-8 bytes as Latin-1 characters ("Ã©" for "é"). */
function repairFeedText(value) {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/u.test(value) || /[^\u0000-\u00ff]/u.test(value)) return value;
  try {
    return utf8Decoder.decode(Buffer.from(value, 'latin1'));
  } catch {
    // A real Latin-1 character in the text makes the bytes invalid. Then the text stays as it is.
    return value;
  }
}

/**
 * A number above 0, or a text that is one. The feed gives 0 when there is no salary.
 * @param {unknown} value
 */
function salaryBound(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** @type {Provider} */
export default {
  id: 'remoteok',

  /**
   * @param {{ name?: string }} entry
   * @param {{ fetchJson: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<any> }} ctx
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string, description?: string, postedAt?: number}>>}
   */
  async fetch(entry, ctx) {
    const data = await ctx.fetchJson(FEED_URL, { redirect: 'error' });
    if (!Array.isArray(data)) {
      throw new Error(`remoteok: unexpected API response — expected a JSON array, got ${data === null ? 'null' : typeof data}`);
    }

    return data
      .filter(j => j && typeof j === 'object'
        && typeof j.position === 'string' && j.position.trim() !== ''
        && typeof j.url === 'string' && /^https?:\/\//i.test(j.url.trim()))
      .map(j => {
        const company = typeof j.company === 'string' ? repairFeedText(j.company).trim() : '';
        const job = {
          title: repairFeedText(j.position).trim(),
          url: j.url.trim(),
          company: company || entry.name || 'RemoteOK',
          location: typeof j.location === 'string' ? repairFeedText(j.location).trim() : '',
          // All jobs here are remote, but the place only says who can apply ("Worldwide", "Europe", "USA").
          isRemote: true,
        };
        const postedAt = toEpochMs(j.date);
        if (postedAt !== undefined) job.postedAt = postedAt;
        // In USD per year. One bound alone counts as both.
        const lo = salaryBound(j.salary_min);
        const hi = salaryBound(j.salary_max);
        if (lo !== undefined || hi !== undefined) {
          job.salary = {
            min: Math.min(lo ?? hi, hi ?? lo),
            max: Math.max(lo ?? hi, hi ?? lo),
            currency: 'USD',
            period: 'year',
            posted: { ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) },
          };
        }
        if (typeof j.description === 'string') {
          const description = htmlToText(repairFeedText(j.description));
          if (description) job.description = description;
        }
        return job;
      })
      .filter(job => job.title !== '');
  },
};
