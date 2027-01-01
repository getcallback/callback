#!/usr/bin/env node
/**
 * Jobs on sites that keep software out, as links for the person to open. Their title, employer, place and day come from the open index, which
 * lets everybody read it. Nobody here opens such a link, whatever for, and none of it costs a call to Claude.
 *
 *   node agent/links.mjs   read the index and write data/links.json anew
 */
import path from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { isRefusal } from '../engine/lib/refusal.mjs';
import { buildStaffingAgencyFilter } from '../engine/lib/staffing-agency-filter.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { boardScope } from '../engine/providers/_connection-scope.mjs';
import { resolveHttpCacheTtlMs, withHttpCache } from '../engine/providers/_http-cache.mjs';
import { makeHttpCtx } from '../engine/providers/_http.mjs';
import stapply from '../engine/providers/stapply.mjs';
import { openProviderIdCache, PROVIDER_ID_CACHE_DIR } from '../engine/provider-id-cache.mjs';
import { buildLocationFilter, buildPostingAgeFilter } from '../engine/scan.mjs';
import { buildTitleFilter } from '../engine/title-keywords.mjs';
import { extractCellUrl } from '../engine/tracker-parse.mjs';
import { searchSettings } from './boards.mjs';
import { loadNameBook } from './companies.mjs';
import { jobId, loadReads } from './job-reads.mjs';
import { avoider, passedIds, placeOf } from './jobs.mjs';
import { asOneStep, readJson, readShared, readText, writeWhole } from './kits.mjs';
import { history, readProfile, wherePerson } from './person.mjs';
import { onePerCompanyFirst } from './prepare-best.mjs';
import { isAboveSenior } from './quality.mjs';
import { nearThem } from './read-jobs.mjs';
import { loadSources, refusesSoftware } from '../engine/lib/refused.mjs';
import { employerKey, titleKey } from '../engine/lib/same-job.mjs';
import { openIndex, restIndex, scanList } from './sources.mjs';
import { sayWhy } from './work.mjs';

/** The parts of the index with such jobs: the hiring systems that keep software out, and three where an employer that does has its board. Workday has hardly one that these three do not have, and takes as long to read as all the others. */
export const PARTS = ['smartrecruiters', 'wellfound', 'icims', 'bamboohr', 'rippling', 'darwinbox', 'pinpoint', 'paycor', 'ukg', 'paycom', 'catsone', 'ycombinator', 'amazon', 'apple', 'meta', 'uber', 'eightfold', 'phenom', 'oracle'];
const DAY_MS = 86_400_000;
/** Put up this many days ago at most. */
const NEWEST_DAYS = 30;
/** When the index has not seen a job for this long, it no longer knows whether it is still there. */
const SEEN_DAYS = 14;
/** Not seen for this many days, it is worth saying when it was. */
const LONG_AGO = 3;
/** As many as a person looks through. The others wait for the place of one that is not for them. */
const SHOWN = 10;
const KEPT = 100;
/** Of the ones they said no to. A job can stay up for a month, and must not come back in that time. */
const NOES_KEPT = 1000;

const fileOf = (root) => path.join(root, 'data', 'links.json');
const NO_LINK = new Set(loadSources().refused.filter(({ links }) => links === false).map(({ name }) => name));
/** The name of a site that I may not read and may still link to, or null. */
const siteOf = (url) => { const site = refusesSoftware(url); return site && !NO_LINK.has(site) ? site : null; };
const isSeen = ({ seen }) => Date.now() - Date.parse(seen) < SEEN_DAYS * DAY_MS;
/** Without a title that they look for, every title passes. */
const noTitle = ({ title_filter: titles }) => buildTitleFilter({ positive: titles?.positive })('');
const dayOf = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : null);

/** How much of the name of a job they want is in this title, from 0 to 1. */
function closeTo(roles) {
  const wordsOf = (title) => titleKey(title).replaceAll('developer', 'engineer').split(' ');
  // Every title here is an engineer's, so the word beside it counts twice.
  const wanted = roles.map(wordsOf).map((words) => [...words, ...words.filter((word) => word !== 'engineer')]);
  const above = roles.some(isAboveSenior);
  return (title) => {
    const words = new Set(wordsOf(title));
    return Math.max(0, ...wanted.map((role) => role.filter((word) => words.has(word)).length / role.length)) * (isAboveSenior(title) && !above ? 0.5 : 1);
  };
}

/** "Remote" and no more, as whole hiring systems write it, does not say in which country, and most often it is another one. */
const NOWHERE = /^(?:remote|multiple locations)?$/i;

/** One of each opening, the best first: by the title and a place that says where, then near them, then the newest. No company has a second one before every other has had its first. */
function bestFirst(jobs, root) {
  const { target_roles: roles, compensation } = readProfile(root);
  const close = closeTo([roles?.primary ?? []].flat().map(String));
  const isNear = nearThem({ place: compensation?.location_flexibility ?? '', cities: wherePerson(root).cities, cv: history(root) });
  const sorted = jobs.map((job) => ({ job, fits: close(job.title) - (NOWHERE.test(job.place) ? 0.5 : 0), near: Number(isNear(job)) })).sort((a, b) => b.fits - a.fits || b.near - a.near || b.job.posted.localeCompare(a.job.posted));
  const keyOf = openingOf(root, jobs);
  const first = new Map();
  for (const { job } of sorted) if (!first.has(keyOf(job))) first.set(keyOf(job), job);
  return onePerCompanyFirst([...first.values()]);
}

/** Who and what, so that the same opening on two sites is one. */
function openingOf(root, jobs) {
  const employer = employerKey(loadNameBook(root, jobs.map(({ company }) => company)));
  return ({ company, title }) => `${employer(company)}|${titleKey(title)}`;
}

/** What the file holds. `passed`: whole jobs too, because a look takes them off the list and a no can still be taken back. */
function listsIn(root, read = readJson) {
  const { jobs, passed } = read(fileOf(root)) ?? {};
  return { jobs: [jobs ?? []].flat(), passed: [passed ?? []].flat() };
}
/** Saves what `step` makes of the two lists. False when that is nothing. */
const change = (root, step) => asOneStep(fileOf(root), () => {
  const now = listsIn(root);
  const next = step(now);
  if (next) writeWhole(fileOf(root), JSON.stringify({ ...now, ...next }));
  return Boolean(next);
});

/** The jobs that are still news to them: none that they said no to, here or on another site, that is on a list of theirs already, or that I left out by its title on another site. */
function stillNew(root, jobs, passed) {
  if (!jobs.length) return [];
  const rows = loadTrackerRows(root).rows.map(({ url, company, role }) => ({ id: jobId(extractCellUrl(url) || ''), company, title: role }));
  const reads = [...loadReads(root).values()];
  const known = new Set([...passedIds(readText(path.join(root, 'data', 'pipeline.md'))), ...[...passed, ...reads, ...rows].map(({ id }) => id)]);
  const keyOf = openingOf(root, [...jobs, ...passed]);
  const have = new Set([...passed, ...reads.filter(({ state }) => state === 'read' || state === 'dropped'), ...rows].map(keyOf));
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), loadNameBook(root, jobs.map(({ company }) => company)));
  return jobs.filter((job) => !known.has(job.id) && !have.has(keyOf(job)) && !avoids(job.company, job.url));
}

/** Reads the index once more. What it no longer has is gone from the list too, but only when I could read all of it. */
export async function lookForLinks({ root = getCallbackRoot(), read = stapply.fetch } = {}) {
  const portals = searchSettings(root, { search: true });
  const { off, rests, name } = openIndex(portals, root);
  if (off || noTitle(portals)) return change(root, () => ({ jobs: [] }));
  if (rests) return;
  const [titleWanted, isThere, agency] = [buildTitleFilter(portals.title_filter), buildLocationFilter(portals.location_filter), buildStaffingAgencyFilter(scanList(portals, []).staffing_agency_filter)];
  const from = Math.max(Date.now() - NEWEST_DAYS * DAY_MS, buildPostingAgeFilter(portals.max_posting_age_days).cutoff ?? 0);
  const links = openProviderIdCache(path.join(root, PROVIDER_ID_CACHE_DIR));
  const ctx = { ...makeHttpCtx(), sinceMs: from, titleWanted, placeWanted: (job) => isThere(job.location, '', job.title, job), idCache: links.forProvider(stapply.id) };
  // Most of these pieces are the ones the search has just saved.
  const found = await withHttpCache({ dir: path.join(root, 'data', 'cache', 'http'), ttlMs: resolveHttpCacheTtlMs(process.env.CALLBACK_HTTP_CACHE_TTL_MS) }, () => boardScope('links', 5 * 60_000, () => read({ systems: PARTS, seen: true }, ctx)))
    .catch((err) => { if (isRefusal(err)) restIndex(name, root); throw err; });
  await links.save().catch(() => {}); // without them, the next look only downloads more
  const { reason } = found.truncated ?? {};
  if (reason === 'rate-limited') restIndex(name, root);
  const { jobs: before, passed } = listsIn(root);
  const answered = new Set(found.map(({ url }) => jobId(url)));
  // An index that is some days old was still read whole. Whether an earlier job was remote is not kept, so it stays when either answer lets it.
  const missed = reason && reason !== 'old' ? before.filter(({ id, title, place }) => !answered.has(id) && ['', 'remote'].some((workplaceType) => ctx.placeWanted({ title, location: place, workplaceType }))) : [];
  const now = found.filter((job) => job.postedAt >= from && ctx.placeWanted(job))
    .map(({ url, title, company, location, postedAt, seenAt }) => ({ id: jobId(url), url, title, company, place: location, posted: dayOf(postedAt), seen: dayOf(seenAt) }));
  const jobs = [...now, ...missed].filter((job) => siteOf(job.url) && isSeen(job) && titleWanted(job.title) && agency(job)?.mode !== 'skip');
  // What they have seen is taken out before the list is cut, or a hundred noes would fill it for good.
  const best = bestFirst(stillNew(root, jobs, passed), root).slice(0, KEPT);
  change(root, () => ({ jobs: best }));
}

/** What can still be shown. The list of sites can have changed with an update since a job was written down. */
const stands = (job) => siteOf(job.url) && isSeen(job);

/** One for the page, with the day the index last saw it (`seen`) only when that is a while ago. In the evening the index can be a day ahead of the clock here. */
function shown(job) {
  const today = localToday();
  return { ...job, place: placeOf(null, job.place), site: siteOf(job.url), posted: job.posted > today ? today : job.posted, seen: Date.parse(today) - Date.parse(job.seen) >= LONG_AGO * DAY_MS ? job.seen : null };
}

/** The ones to show, the best first. */
export function linksNow(root = getCallbackRoot()) {
  const { jobs, passed } = listsIn(root, readShared);
  return stillNew(root, jobs.filter(stands), passed).slice(0, SHOWN).map(shown);
}

/** The whole page. `passed`: the ones they said no to, the last one first. `none`: why there is no link, `titles` when I know no title they look for, `off` when they switched the index off, and `yet` when I have not found one. */
export function linksPage(root = getCallbackRoot()) {
  const [links, portals] = [linksNow(root), searchSettings(root)];
  const passed = stillNew(root, listsIn(root, readShared).passed.filter(stands), []).reverse().slice(0, KEPT).map(shown);
  return { links, passed, none: links.length ? null : noTitle(portals) ? 'titles' : openIndex(portals, root).off ? 'off' : 'yet' };
}

/** "Not for me", or back from there. False when the job is on neither list. */
export const passLink = (id, isPassed, root = getCallbackRoot()) => change(root, ({ jobs, passed }) => {
  const job = [...jobs, ...passed].find((one) => one.id === id);
  const noes = passed.filter((one) => one.id !== id);
  if (isPassed && job) return { passed: [...noes, job].slice(-NOES_KEPT) };
  return job && { passed: noes, jobs: jobs.includes(job) ? jobs : [job, ...jobs] };
});

if (isMainModule(import.meta.url)) {
  validateFlags(process.argv.slice(2), ['--help'], 'Usage: node agent/links.mjs', { rejectPositionals: true });
  await lookForLinks().catch(sayWhy);
}
