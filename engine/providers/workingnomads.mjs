// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */

import { htmlToText } from './_html-to-text.mjs';
import { toEpochMs } from './_dates.mjs';

// Working Nomads, a board of remote jobs only, for a `job_boards:` entry with `provider: workingnomads`. No sign-in.
//   GET https://www.workingnomads.com/api/exposed_jobs/   a list of every posting with its HTML text

const FEED_URL = 'https://www.workingnomads.com/api/exposed_jobs/';

/** @type {Provider} */
export default {
  id: 'workingnomads',

  /**
   * @param {{ name?: string }} entry - The job_boards entry being processed.
   * @param {{ fetchJson: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<any> }} ctx - HTTP context.
   * @returns {Promise<Array<{title: string, url: string, company: string, location: string, description?: string, postedAt?: number}>>}
   */
  async fetch(entry, ctx) {
    const data = await ctx.fetchJson(FEED_URL, { redirect: 'error' });
    if (!Array.isArray(data)) {
      throw new Error(`workingnomads: unexpected API response — expected a JSON array, got ${data === null ? 'null' : typeof data}`);
    }

    return data
      .filter(j => j && typeof j === 'object'
        && typeof j.title === 'string' && j.title.trim() !== ''
        && typeof j.url === 'string' && /^https?:\/\//i.test(j.url.trim()))
      .map(j => {
        const job = {
          title: j.title.trim(),
          url: j.url.trim(),
          company: typeof j.company_name === 'string' && j.company_name.trim() ? j.company_name.trim() : (entry.name || 'Working Nomads'),
          location: typeof j.location === 'string' ? j.location.trim() : '',
          // `location` only says where the person may live ("Worldwide", "Europe"), never that the job is remote.
          isRemote: true,
        };
        const postedAt = toEpochMs(j.pub_date);
        if (postedAt !== undefined) job.postedAt = postedAt;
        if (typeof j.description === 'string') {
          const description = htmlToText(j.description);
          if (description) job.description = description;
        }
        return job;
      });
  },
};
