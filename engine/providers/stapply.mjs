// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
/** @typedef {import('./_types.js').Job} Job */

// Stapply, an open index of the job boards of over 100 hiring systems, built again every day and given to the public domain
// (CC0, https://github.com/kalil0321/ats-scrapers). Every row links to the employer's own posting. It finds companies that
// nobody has listed in portals.yml.
//
// The index has millions of rows with whole job texts, so this reads only the columns it needs (see _parquet.mjs) and keeps
// only rows with a wanted title and place, inside the scan's dates. The dates come first and the links last, because the
// links are the largest and most groups of rows have no job for this person. Every piece is saved with the ETag of its
// file, so a second search on the same day does not download it again.
//
//   - name: Open job index
//     provider: stapply
//     systems: [greenhouse, ashby]   # optional; the default is SYSTEMS below
//     enough: 300                    # optional; start no further system once this many jobs are found
//     seen: true                     # optional; say when the index last saw each job, as `seenAt`
//     enabled: true
//
// Rows without a date are left out, because an old one cannot be told from a new one. SuccessFactors (UNDATED) is the
// exception: hardly any of its rows has a date, and large employers are on it. Its jobs get their day from their own page.

import { isRefusal } from '../lib/refusal.mjs';
import { currentAbortSignal, currentPaceMeter, withAbortScope } from './_connection-scope.mjs';
import { fetchTextWithRetry } from './_http.mjs';
import { openParquet } from './_parquet.mjs';
import { toEpochMs } from './_dates.mjs';

const HOME = 'https://storage.stapply.ai/jobs/v1';
const AT_ONCE = 6;
const MAX_BYTES = 40 * 1024 * 1024;
const DEFAULT_MAX_AGE_DAYS = 60;
/** It is built every day, so a file older than this was left out of the last builds. */
const OLD_MS = 2 * 86_400_000;

/** Where employers post software and AI jobs in English. Left out: public job centres, shop and care-home systems, and sites that republish other boards. */
export const SYSTEMS = [
  'greenhouse', 'ashby', 'lever', 'workable', 'rippling', 'gem', 'workday', 'eightfold', 'phenom', 'oracle', 'successfactors', 'icims', 'avature', 'talentbrew',
  'keka', 'darwinbox', 'zoho_recruit', 'bamboohr', 'jazzhr', 'breezy', 'recruitee', 'teamtailor', 'personio', 'pinpoint', 'jobvite', 'manatal', 'comeet',
  'recruiterflow', 'cornerstone', 'dayforce', 'career_site', 'amazon', 'apple', 'google', 'meta', 'uber', 'ycombinator',
];

/** Taken without a date. Of 45 employers' pages opened on 2026-12-30, 33 gave a day, and all 33 were under a month old. Personio's and Workday's undated rows were mostly older than two months. */
const UNDATED = new Set(['successfactors']);

const countries = new Intl.DisplayNames(['en'], { type: 'region' });

/** "Koramangala" with the country code IN reads "Koramangala, India", which the place filter can judge. @param {string} place @param {string | null} code */
function placeOf(place, code) {
  const country = /^[A-Z]{2}$/.test(code ?? '') ? countries.of(/** @type {string} */ (code)) : '';
  return !country || place.toLowerCase().includes(country.toLowerCase()) ? place : [place, country].filter(Boolean).join(', ');
}

/** @type {Provider} */
export default {
  id: 'stapply',
  // About 90 MB, so a slow line needs longer than for one employer. What it got by then is saved, and the next search goes on from there.
  boardTimeoutMs: 30 * 60_000,
  onlyNew: true,

  async fetch(entry, ctx) {
    const given = /** @type {any} */ (entry).systems;
    const systems = Array.isArray(given) && given.length ? given.map(String) : SYSTEMS;
    const unknown = systems.filter((name) => !/^[a-z0-9_]+$/.test(name));
    if (unknown.length) throw new Error(`stapply: "${unknown[0]}" is not a hiring system's name`);
    const oldest = Date.now() - DEFAULT_MAX_AGE_DAYS * 86_400_000;
    // Only says which groups to pass over. A row in a group that is read can be new to the index and older than the last look.
    const since = ctx.sinceMs ?? oldest;
    const titleWanted = ctx.titleWanted ?? (() => true);
    const placeWanted = ctx.placeWanted ?? (() => true);
    const enough = Number(/** @type {any} */ (entry).enough) || Infinity;
    /** @type {Job[] & { truncated?: { reason: string, away: string[] } }} */
    const jobs = [];
    /** @type {string[]} */
    const failed = [];
    /** @type {string[]} systems with nothing of today: their file could not be read, or is an old one */
    const away = [];
    /** @type {any} the site said no, so nothing more is asked of it */
    let refused = null;
    const stop = new AbortController();
    // Until one piece came, nobody may be there at all, and each wait is a minute. So a reader that fails before that takes no other system.
    let heard = false;

    /** @param {string} system */
    const readSystem = async (system) => {
      let version = '';
      const groups = await openParquet(async (range) => {
        let from = '';
        let age = 0;
        // The shared fetcher gives text. This charset keeps every byte as the low half of one character, so nothing is lost.
        const text = await fetchTextWithRetry(ctx, `${HOME}/${system}/jobs.parquet`, { headers: { range: `bytes=${range}` }, charset: 'x-user-defined', maxBytes: MAX_BYTES, timeoutMs: 60_000, redirect: 'error', ...(version && { version }), onResponse: ({ headers }) => { from = headers.get('etag') ?? ''; age = (Date.parse(headers.get('date') ?? '') || Date.now()) - Date.parse(headers.get('last-modified') ?? ''); } }, heard ? undefined : { retries: 1 });
        if (version && from !== version) throw new Error('its file was built again while I read it');
        const [start, end] = range.split('-').map(Number);
        if (text.length !== (range[0] === '-' ? end : end - start + 1)) throw new Error('a piece of its file was cut off');
        if (!version && age > OLD_MS) away.push(system);
        heard = true;
        version = from; // the first piece is always asked for, so this is the file of today
        ctx.heard?.(text.length);
        return Buffer.from(text, 'latin1');
      });
      for (const group of groups) {
        const { posted_at: dates } = await group.columns(['posted_at']);
        const times = dates.map((date) => toEpochMs(date) ?? (UNDATED.has(system) ? null : 0));
        // Written in another way than before, they would all read as too old, and the search as one without new jobs.
        if (dates.some(Boolean) && !times.some(Boolean)) throw new Error('its dates are written in a way I cannot read');
        if (!times.some((time) => time === null || time >= since)) continue;
        const [name, place] = await Promise.all([group.columns(['title', 'company']), group.columns(['location', 'country_iso'])]);
        /** @param {number} i @param {boolean} remote */
        const jobAt = (i, remote) => ({
          title: name.title[i]?.trim(), company: name.company[i]?.trim(), ...(times[i] !== null && { postedAt: times[i] }),
          location: placeOf(place.location[i]?.trim() ?? '', place.country_iso[i]) || (remote ? 'Remote' : ''),
          ...(remote ? { workplaceType: /** @type {const} */ ('remote') } : {}),
        });
        // Whether a row is remote is a request of its own, so a row stays when either answer would keep it.
        const kept = times.flatMap((time, i) => {
          const job = time === null || time >= Math.min(since, oldest) ? jobAt(i, false) : null;
          return job?.title && job.company && titleWanted(job.title) && (placeWanted(job) || placeWanted(jobAt(i, true))) ? [i] : [];
        });
        if (!kept.length) continue;
        const [{ url: links }, { is_remote: remote }, { is_stale: gone }, { fetched_at: seen }] = await Promise.all([group.columns(['url']), group.columns(['is_remote']), group.columns(['is_stale']), /** @type {any} */ (entry).seen ? group.columns(['fetched_at']) : /** @type {any} */ ({})]);
        for (const i of kept) if (!gone[i] && /^https:\/\//.test(links[i] ?? '')) jobs.push({ ...jobAt(i, Boolean(remote[i])), url: links[i], ...(seen && { seenAt: toEpochMs(seen[i]) }) });
      }
    };

    const queue = [...systems];
    const readers = () => Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let system = queue.shift(); system && jobs.length < enough && !refused; system = queue.shift()) {
        try {
          await readSystem(system);
        } catch (err) {
          if (isRefusal(err)) {
            refused ??= err;
            stop.abort(); // the others wait up to five minutes for their turn, to be told the same
          }
          failed.push(`${system} (${/** @type {Error} */ (err).message})`);
          away.push(system);
          if (!heard) return;
        }
      }
    }));
    await withAbortScope(AbortSignal.any([stop.signal, currentAbortSignal()].filter((signal) => signal !== null)), readers, currentPaceMeter() ?? undefined);
    if (!jobs.length && (refused || !heard || failed.length === systems.length)) throw Object.assign(new Error(`stapply: nothing could be read: ${failed[0]}`), { status: refused?.status });
    if (away.length) jobs.truncated = { reason: refused ? 'rate-limited' : failed.length ? `could not read ${failed.join(', ')}` : 'old', away: refused ? systems : [...new Set(away)] };
    return jobs;
  },
};
