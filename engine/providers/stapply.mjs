// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Stapply provider: an open index of the job boards of over 100 hiring systems, rebuilt daily and
// given to the public domain (CC0, https://github.com/kalil0321/ats-scrapers). Every row links to
// the employer's own posting. It finds companies nobody has listed in portals.yml yet.
//
// The index has millions of rows and whole job texts, so this reads only the columns it needs
// (see _parquet.mjs) and keeps only rows this scan would keep: a wanted title and place, inside the
// scan's date window. It asks for the dates first and for the links last, because the links are the
// largest and most groups of rows have no job for this person. The scanner's own checks run
// afterwards as always. Every piece it reads is saved with the ETag of its file, so a second search
// on the same day, or one that was stopped, does not download it again.
//
//   - name: Open job index
//     provider: stapply
//     systems: [greenhouse, ashby]   # optional; the default is SYSTEMS below
//     enough: 300                    # optional; start no further system once this many jobs are found
//     enabled: true
//
// Rows without a date are left out: in an index this large, an old one cannot be told from a new one.

import { isRefusal } from '../lib/refusal.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { openParquet } from './_parquet.mjs';
import { toEpochMs } from './_dates.mjs';

const HOME = 'https://storage.stapply.ai/jobs/v1';
const AT_ONCE = 6;
const MAX_BYTES = 40 * 1024 * 1024;
const DEFAULT_MAX_AGE_DAYS = 60;

/** Where employers post software and AI jobs in English. Left out: public job centres, shop and care-home systems, and sites that republish other boards. */
export const SYSTEMS = [
  'greenhouse', 'ashby', 'lever', 'workable', 'rippling', 'gem', 'workday', 'eightfold', 'phenom', 'oracle', 'successfactors', 'icims', 'avature', 'talentbrew',
  'keka', 'darwinbox', 'zoho_recruit', 'bamboohr', 'jazzhr', 'breezy', 'recruitee', 'teamtailor', 'personio', 'pinpoint', 'jobvite', 'manatal', 'comeet',
  'recruiterflow', 'cornerstone', 'dayforce', 'career_site', 'amazon', 'apple', 'google', 'meta', 'uber', 'ycombinator',
];

const countries = new Intl.DisplayNames(['en'], { type: 'region' });

/** "Koramangala" with the source's own country code IN reads "Koramangala, India", which the place filter can judge. @param {string} place @param {string | null} code */
function placeOf(place, code) {
  const country = /^[A-Z]{2}$/.test(code ?? '') ? countries.of(/** @type {string} */ (code)) : '';
  return !country || place.toLowerCase().includes(country.toLowerCase()) ? place : [place, country].filter(Boolean).join(', ');
}

/** @type {Provider} */
export default {
  id: 'stapply',

  async fetch(entry, ctx) {
    const given = /** @type {any} */ (entry).systems;
    const systems = Array.isArray(given) && given.length ? given.map(String) : SYSTEMS;
    const unknown = systems.filter((name) => !/^[a-z0-9_]+$/.test(name));
    if (unknown.length) throw new Error(`stapply: "${unknown[0]}" is not a hiring system's name`);
    const oldest = Date.now() - DEFAULT_MAX_AGE_DAYS * 86_400_000;
    // Only says which groups to pass over. A row in a group I read can be new to the index and older than my last look.
    const since = ctx.sinceMs ?? oldest;
    const titleWanted = ctx.titleWanted ?? (() => true);
    const placeWanted = ctx.placeWanted ?? (() => true);
    const enough = Number(/** @type {any} */ (entry).enough) || Infinity;
    /** @type {Job[] & { truncated?: { reason: string } }} */
    const jobs = [];
    /** @type {string[]} */
    const failed = [];
    /** @type {any} the site said no, so nothing more is asked of it */
    let refused = null;

    /** @param {string} system */
    const readSystem = async (system) => {
      let version = '';
      const groups = await openParquet(async (range) => {
        let from = '';
        // The shared fetcher returns text. This decoder keeps every byte as the low half of one character, so nothing is lost.
        const text = await fetchTextWithRetry(ctx, `${HOME}/${system}/jobs.parquet`, { headers: { range: `bytes=${range}` }, charset: 'x-user-defined', maxBytes: MAX_BYTES, timeoutMs: 60_000, redirect: 'error', ...(version && { version }), onResponse: ({ headers }) => { from = headers.get('etag') ?? ''; } });
        if (version && from !== version) throw new Error('its file was built again while I read it');
        version = from; // the first piece is always asked for, so this is the file of today
        ctx.heard?.(text.length);
        return Buffer.from(text, 'latin1');
      });
      for (const group of groups) {
        const { posted_at: dates } = await group.columns(['posted_at']);
        const times = dates.map((date) => toEpochMs(date) ?? 0);
        if (!times.some((time) => time >= since)) continue;
        const [name, place] = await Promise.all([group.columns(['title', 'company']), group.columns(['location', 'country_iso'])]);
        /** @param {number} i @param {boolean} remote */
        const jobAt = (i, remote) => ({
          title: name.title[i]?.trim(), company: name.company[i]?.trim(), postedAt: times[i],
          location: placeOf(place.location[i]?.trim() ?? '', place.country_iso[i]) || (remote ? 'Remote' : ''),
          ...(place.country_iso[i] ? { country: place.country_iso[i] } : {}),
          ...(remote ? { workplaceType: /** @type {const} */ ('remote') } : {}),
        });
        // Whether a row is remote is a request of its own, so a row stays when either answer would keep it.
        const kept = times.flatMap((time, i) => {
          const job = time >= Math.min(since, oldest) ? jobAt(i, false) : null;
          return job?.title && job.company && titleWanted(job.title) && (placeWanted(job) || placeWanted(jobAt(i, true))) ? [i] : [];
        });
        if (!kept.length) continue;
        const [{ url: links }, { is_remote: remote }, { is_stale: gone }] = await Promise.all([group.columns(['url']), group.columns(['is_remote']), group.columns(['is_stale'])]);
        for (const i of kept) if (!gone[i] && /^https:\/\//.test(links[i] ?? '')) jobs.push({ ...jobAt(i, Boolean(remote[i])), url: links[i] });
      }
    };

    const queue = [...systems];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let system = queue.shift(); system && jobs.length < enough && !refused; system = queue.shift()) {
        try {
          await readSystem(system);
        } catch (err) {
          if (isRefusal(err)) refused = err;
          failed.push(`${system} (${/** @type {Error} */ (err).message})`);
        }
      }
    }));
    if (!jobs.length && (refused || failed.length === systems.length)) throw Object.assign(new Error(`stapply: nothing could be read: ${failed[0]}`), { status: refused?.status });
    if (failed.length) jobs.truncated = { reason: refused ? 'rate-limited' : `could not read ${failed.join(', ')}` };
    return jobs;
  },
};
