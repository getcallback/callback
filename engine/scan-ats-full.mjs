#!/usr/bin/env node

/**
 * The wide search: goes through every company on Greenhouse, Lever and Ashby, not only those in portals.yml, and keeps
 * fresh postings that match `title_filter` and `location_filter`. The app runs it when the person asks to look wider (agent/wider.mjs).
 *
 * Two optional settings of portals.yml are for this scan alone: `title_filter_full` takes the place of `title_filter`,
 * and `domain_filter` leaves out whole boards where no title names the person's field.
 *
 * The company lists come from github.com/Feashliaa/job-board-aggregator and stay in data/cache/ for 24 hours.
 * A posting without a usable date is dropped, because this search is for fresh ones.
 *
 * Usage: see USAGE below, or run it with --help.
 */

import { readFileSync, existsSync, lstatSync, mkdirSync, statSync, unlinkSync } from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { loadYaml } from './lib/yaml-document.mjs';
import { ignoredSettings, warnIgnoredSettings } from './lib/scan-settings.mjs';
import { writeFileAtomic } from './tracker-utils.mjs';

import { makeHttpCtx, fetchJson } from './providers/_http.mjs';
import { createPaceMeter, paceMeterWaitedMs, withAbortScope } from './providers/_connection-scope.mjs';
import { isResolverFailure, dnsPacingStats } from './providers/_dns-cache.mjs';
import { configureHostPacing, hostPacingStats } from './providers/_host-pacing.mjs';
import greenhouse from './providers/greenhouse.mjs';
import lever from './providers/lever.mjs';
import ashby from './providers/ashby.mjs';
import { buildLocationFilter, loadSeenUrls, appendToPipeline, appendToScanHistory, refreshListingKey, isOfferSeen, markOfferSeen, findBlacklistEntry, loadBlacklist, PORTALS_PATH, PIPELINE_PATH, pipelineRunHint } from './scan.mjs';
import { localToday } from './lib/local-today.mjs';
import { printScanSummaryHeader } from './lib/scan-summary-marker.mjs';
import { validateFlags, flagValue, hasFlag } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { boardKey, boardRestorer, loadDeadBoards, recordBoardResult, saveDeadBoards, shouldSkipDeadBoard } from './dead-boards.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { barePrefixDomainKeywords, buildDomainFilter, buildTitleFilter } from './title-keywords.mjs';

const DATA_ROOT = getCallbackRoot();
const CACHE_DIR = path.join(DATA_ROOT, 'data/cache/ats-companies');
const CACHE_TTL_HOURS = 24;
// Not pinned to a commit, because new boards appear every week. A tampered list can at worst name boards that do not
// exist: SLUG_RE checks each entry, and entryOnHost checks the host of each finished URL.
const DATASET_BASE = 'https://raw.githubusercontent.com/Feashliaa/job-board-aggregator/main/data';

// Greenhouse, Lever and Ashby each serve their whole directory from one host. Too many connections at once get
// refused, and a refused board looks like a dead one: its matches are lost without a word.
const SINGLE_HOST_CONCURRENCY = 6;
// Greenhouse limits by request rate, and the host pacing sets that rate (engine/providers/_host-pacing.mjs). More workers only
// hide one slow board. Without pacing nothing caps the rate, so then two.
const GREENHOUSE_CONCURRENCY = process.env.CALLBACK_HOST_PACING === '0' ? 2 : 4;
// A resolver that refuses fails every lookup in milliseconds, and going on only feeds it. So many in a row are no longer a few dead boards.
const RESOLVER_FAILURE_LIMIT = 50;

// A sweep takes hours, so its progress and its matches are saved every CHECKPOINT_EVERY companies.
// --resume-if-compatible goes on from there, with the first run's date window.
const CHECKPOINT_PATH = path.join(DATA_ROOT, 'data/cache/ats-full-checkpoint.json');
const CHECKPOINT_EVERY = 500;
const DEAD_BOARDS_PATH = path.join(DATA_ROOT, 'data/dead-boards.tsv');
// A source that refuses this many boards in a row is parked with its resume point, and the sweep goes on with the next:
// the limit belongs to the host of that source.
const SUSTAINED_429_LIMIT = 8;

export function loadCheckpoint(file = CHECKPOINT_PATH) {
  if (!existsSync(file)) return null;
  try {
    const cp = JSON.parse(readFileSync(file, 'utf-8'));
    if (cp?.version !== 1) return null;
    // A broken `resumeAt` would scan again from zero and then write NaN into every later checkpoint.
    if (cp.current !== null && cp.current !== undefined && !validCheckpointCurrent(cp.current)) return null;
    if (cp.parked !== undefined && !validParkedSources(cp.parked)) return null;
    return cp;
  } catch {
    return null;
  }
}

function validCheckpointCurrent(cur) {
  return typeof cur === 'object'
    && typeof cur.name === 'string'
    && Number.isInteger(cur.resumeAt) && cur.resumeAt >= 0
    && Number.isInteger(cur.datasetLen) && cur.datasetLen >= 0;
}

// `parked` maps the name of a source to the same record that `current` holds.
function validParkedSources(parked) {
  return parked !== null && typeof parked === 'object' && !Array.isArray(parked)
    && Object.entries(parked).every(([name, cur]) => validCheckpointCurrent(cur) && cur.name === name);
}

/**
 * Where a source resumes: `current` when the run stopped inside it, or else its entry in `parked`.
 * @param {{ current?: { name?: string } | null, parked?: Record<string, object> } | null | undefined} checkpoint
 * @param {string} name
 */
function checkpointResumeRecord(checkpoint, name) {
  if (checkpoint?.current?.name === name) return checkpoint.current;
  const parked = checkpoint?.parked;
  return parked && Object.hasOwn(parked, name) ? parked[name] : null;
}

// Which settings differ between a checkpoint and this run, in words, or null when none does.
export function checkpointMismatch(cp, opts) {
  if (!cp) return 'missing checkpoint';
  const reasons = [];

  const cpAts = Array.isArray(cp.ats) ? cp.ats : [];
  const optAts = Array.isArray(opts?.ats) ? opts.ats : [];
  const added = optAts.filter((s) => !cpAts.includes(s));
  const removed = cpAts.filter((s) => !optAts.includes(s));
  if (added.length > 0 && removed.length > 0) {
    reasons.push(`ATS sources differ (added: ${added.join(', ')}, removed: ${removed.join(', ')})`);
  } else if (added.length > 0) {
    reasons.push(`ATS sources differ (added: ${added.join(', ')})`);
  } else if (removed.length > 0) {
    reasons.push(`ATS sources differ (removed: ${removed.join(', ')})`);
  } else if (JSON.stringify(cpAts) !== JSON.stringify(optAts)) {
    reasons.push(`ATS sources order differed (was [${cpAts.join(', ')}], now [${optAts.join(', ')}])`);
  }

  const cpLimit = cp.limit ?? null;
  const optLimit = (opts?.limit === Infinity || opts?.limit === undefined) ? null : opts.limit;
  if (cpLimit !== optLimit) {
    reasons.push(`limit changed (was ${cpLimit ?? 'none'}, now ${optLimit ?? 'none'})`);
  }

  return reasons.length > 0 ? reasons.join('; ') : null;
}

// The filters decide what the swept part kept, so a resume under other filters would mix two searches. One fingerprint for
// each, so that the message can name what changed. Keys are sorted: their order in the YAML changes nothing.
export function filterFingerprints(config) {
  const titleKey = config?.title_filter_full ? 'title_filter_full' : 'title_filter';
  const fp = (v) => datasetFingerprint(sortKeys(v ?? null));
  return {
    [titleKey]: fp(resolveTitleFilterConfig(config)),
    location_filter: fp(config?.location_filter),
    domain_filter: fp(config?.domain_filter),
  };
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  }
  return v;
}

// An older checkpoint has no fingerprints, so there is nothing to compare and it resumes.
export function changedFilterKeys(cp, fingerprints) {
  if (!cp?.filters) return [];
  return Object.keys(fingerprints).filter((k) => cp.filters[k] !== fingerprints[k]);
}

function assertNotSymlink(targetPath) {
  const st = lstatSync(targetPath, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) {
    throw new Error(`refusing to write through symbolic link: ${targetPath}`);
  }
}

// Never throws: it runs in the `finally` of parallelEach, where an error (a full disk) would end the sweep and lose every match in memory.
function writeCheckpoint(cp) {
  try {
    const checkpointDir = path.dirname(CHECKPOINT_PATH);
    mkdirSync(checkpointDir, { recursive: true });
    assertNotSymlink(checkpointDir);
    assertNotSymlink(CHECKPOINT_PATH);
    writeFileAtomic(CHECKPOINT_PATH, JSON.stringify(cp)); // PID+UUID temp file + flush + retry rename
    return true;
  } catch (err) {
    console.error(`\n⚠ checkpoint write failed (${err.message}) — sweep continues, but it cannot be resumed`);
    return false;
  }
}

// Never throws either: a list of dead boards is not worth the matches of a long sweep.
function saveDeadBoardsBestEffort(rows) {
  try {
    saveDeadBoards(DEAD_BOARDS_PATH, rows);
    return true;
  } catch (err) {
    console.error(`\n⚠ dead-board cache write failed (${err.message}) — sweep continues`);
    return false;
  }
}

// A resume counts positions, so the list must be the same one. Its length alone is not enough: a new list of the same
// length would skip some companies and scan others twice.
export function datasetFingerprint(list) {
  return createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 16);
}

/**
 * The counts when a run stops inside a source. The total holds the whole list of that source from the start, so its
 * unfinished part and its retired boards come off again.
 *
 * @param {{ totalCompaniesScanned: number, totalErrors: number, totalRateLimitedBoards: number, entries: number, lastDone: number, deadBoardsSkipped: number, errors: number, rateLimitedBoards: number }} state
 */
export function stoppedScanCounts(state) {
  const unfinished = Math.max(0, state.entries - state.lastDone);
  return {
    totalCompaniesScanned: Math.max(0, state.totalCompaniesScanned - unfinished - state.deadBoardsSkipped),
    totalErrors: state.totalErrors + state.errors,
    totalRateLimitedBoards: state.totalRateLimitedBoards + state.rateLimitedBoards,
  };
}

/** A requests-per-minute rate for the summary: whole above 10, two significant digits below. */
export function formatRate(perMinute) {
  return perMinute >= 10 ? String(Math.round(perMinute)) : String(Number(perMinute.toPrecision(2)));
}

function isRateLimitedBoardError(err) {
  return err?.status === 429 || err?.rateLimited === true;
}

/**
 * Where a parked source resumes: at the first board of its run of 429s. The lowest unfinished index lies behind all of them,
 * and they would never be read. Everything from there on is read again, so what it added to the counts comes off.
 *
 * @param {{ streak: Iterable<number>, tallies?: Map<number, Record<string, number>>, resumeAt: number }} state
 *   The indexes of the boards in the run of 429s, what each board added to the counts, and the resumeAt of parallelEach.
 * @returns {{ resumeAt: number, replayed: Record<string, number> }}
 *   `replayed` is what to take off each count.
 */
export function rateLimitRewind({ streak, tallies = new Map(), resumeAt }) {
  const indices = [...streak];
  const replayed = {};
  if (indices.length === 0) return { resumeAt, replayed };
  const from = Math.min(resumeAt, ...indices);
  for (const [index, tally] of tallies) {
    if (index < from) continue;
    for (const [key, n] of Object.entries(tally)) replayed[key] = (replayed[key] || 0) + n;
  }
  return { resumeAt: from, replayed };
}

// The list comes from outside and its entries go into URLs, so only these characters pass.
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

/** Is the company list another one than the checkpoint was written on? An older checkpoint has no hash. */
function datasetChanged(record, list) {
  return record.datasetLen !== list.length
    || (record.datasetHash != null && record.datasetHash !== datasetFingerprint(list));
}

// The finished URL must be on the host of the job system before anything is fetched. Null when it is not.
export function entryOnHost(name, careersUrl, isCanonicalHost) {
  let hostname;
  try {
    ({ hostname } = new URL(careersUrl));
  } catch {
    return null;
  }
  return isCanonicalHost(hostname) ? { name, careers_url: careersUrl } : null;
}

const SOURCES = {
  greenhouse: {
    provider: greenhouse,
    concurrency: GREENHOUSE_CONCURRENCY,
    stopOn429: true,
    dataset: `${DATASET_BASE}/greenhouse_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://job-boards.greenhouse.io/${slug}`, h => h === 'job-boards.greenhouse.io')
      : null,
  },
  lever: {
    provider: lever,
    concurrency: SINGLE_HOST_CONCURRENCY,
    dataset: `${DATASET_BASE}/lever_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://jobs.lever.co/${slug}`, h => h === 'jobs.lever.co')
      : null,
  },
  ashby: {
    provider: ashby,
    concurrency: SINGLE_HOST_CONCURRENCY,
    dataset: `${DATASET_BASE}/ashby_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://jobs.ashbyhq.com/${slug}`, h => h === 'jobs.ashbyhq.com')
      : null,
  },
};

const KNOWN_FLAGS = ['--since', '--limit', '--ats', '--dry-run', '--json', '--resume-if-compatible', '--help', '-h'];

// Their value can be the next word of the command line.
const VALUE_FLAGS = ['--since', '--limit', '--ats'];

const USAGE = `Usage:
  node engine/scan-ats-full.mjs                      # every company on Greenhouse, Lever and Ashby, last 3 days
  node engine/scan-ats-full.mjs --since 7            # postings from the last 7 days
  node engine/scan-ats-full.mjs --ats greenhouse,ashby  # only these systems
  node engine/scan-ats-full.mjs --limit 200          # at most this many companies on each system
  node engine/scan-ats-full.mjs --dry-run            # preview without writing files
  node engine/scan-ats-full.mjs --json               # one JSON result on stdout, progress on stderr
  node engine/scan-ats-full.mjs --resume-if-compatible # continue an interrupted sweep when it matches; otherwise start fresh
  node engine/scan-ats-full.mjs --help               # print this usage block and exit`;

/**
 * A broken `--since` is an error and never the default: the person would believe they searched the days they typed.
 *
 * @param {string[]} args - argv slice.
 * @returns {{days: number|null, error: string|null}} `days` is null when the flag is absent.
 */
export function parseSinceDays(args) {
  // All of them, or `--since=7 --since` would pass with the empty one unread.
  const occurrences = args.filter((a) => a === '--since' || a.startsWith('--since='));
  if (occurrences.length > 1) {
    return { days: null, error: `--since given ${occurrences.length} times; pass it once` };
  }
  if (occurrences.length === 0) return { days: null, error: null };
  const occ = occurrences[0];
  const next = args[args.indexOf('--since') + 1];
  const raw = occ.startsWith('--since=')
    ? occ.slice('--since='.length)
    : (next != null && !next.startsWith('--') ? next : null);
  const n = raw == null || raw === '' ? NaN : Number(raw);
  // Not Infinity or 1e309 either: they pass `> 0` and mean no window at all.
  if (!Number.isFinite(n) || n <= 0) {
    return { days: null, error: `--since expects a positive number of days, got ${raw == null || raw === '' ? '(no value)' : `"${raw}"`}` };
  }
  // 1e300 days is finite but outside what a Date can hold, and toISOString() would throw in the middle of the scan.
  if (Number.isNaN(new Date(Date.now() - n * 86_400_000).getTime())) {
    return { days: null, error: `--since ${raw} is too large to express as a date` };
  }
  return { days: n, error: null };
}

export function parseArgs(argv) {
  const args = argv.slice(2);

  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS });

  const consumed = new Set();
  args.forEach((token, idx) => {
    if (!VALUE_FLAGS.includes(token)) return;
    const next = args[idx + 1];
    if (typeof next === 'string' && !next.startsWith('-')) consumed.add(idx + 1);
  });
  const unexpected = args.find((token, idx) => !consumed.has(idx) && typeof token === 'string' && !token.startsWith('-'));
  // "" counts as given: taken as absent, the run would scan every source.
  if (unexpected !== undefined) {
    console.error(`Error: unexpected argument "${unexpected}". Pass a source with --ats, for example --ats ${unexpected}.`);
    process.exit(1);
  }

  const valueOf = (flag) => {
    const idx = args.indexOf(flag);
    if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1];
    const kv = args.find(a => a.startsWith(flag + '='));
    return kv ? kv.split('=').slice(1).join('=') : null;
  };
  const sinceArg = parseSinceDays(args);
  if (sinceArg.error) {
    console.error(`Error: ${sinceArg.error}`);
    process.exit(1);
  }
  const sinceDays = sinceArg.days ?? 3;
  // As with --since: a broken value is an error. Taken as "no limit", a typo would start the longest run there is.
  // Digits alone are not enough, because a long row of them becomes Infinity.
  let limit = Infinity;
  if (hasFlag(args, '--limit')) {
    // Two limits are refused: which one counted would depend on how each is written.
    const occurrences = args.filter((a) => a === '--limit' || a.startsWith('--limit='));
    if (occurrences.length > 1) {
      console.error(`Error: --limit given ${occurrences.length} times; pass it once`);
      process.exit(1);
    }
    const raw = String(flagValue(args, '--limit') ?? '').trim();
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      console.error(`Error: --limit expects a positive whole number of companies, got ${raw ? `"${raw}"` : 'no value'}`);
      process.exit(1);
    }
    limit = Number(raw);
  }
  const atsArg = valueOf('--ats');
  const ats = atsArg
    ? atsArg.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    : Object.keys(SOURCES);
  if (hasFlag(args, '--ats') && (!atsArg || ats.length === 0)) {
    console.error(`Error: --ats needs a source, for example --ats greenhouse. Valid: ${Object.keys(SOURCES).join(', ')}`);
    process.exit(1);
  }
  const unknown = ats.filter(a => !Object.hasOwn(SOURCES, a));
  if (unknown.length) {
    console.error(`Error: unknown ATS source(s): ${unknown.join(', ')}. Valid: ${Object.keys(SOURCES).join(', ')}`);
    process.exit(1);
  }
  return {
    sinceDays,
    limit,
    ats,
    dryRun: args.includes('--dry-run'),
    json: args.includes('--json'),
    resumeIfCompatible: args.includes('--resume-if-compatible'),
  };
}

// status: 'ok' is fresh or still valid, 'stale' an old copy after a failed download, 'empty' nothing at all.
// It lets the caller tell a scan on poor data from one that found nothing.
export async function loadCompanyList(name, url, { cacheDir = CACHE_DIR, fetchJsonFn = fetchJson } = {}) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\/\\]/.test(name)) {
    throw new Error(`invalid company cache source name: ${JSON.stringify(name)}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, `${name}.json`);
  if (existsSync(cacheFile)) {
    const ageHours = (Date.now() - statSync(cacheFile).mtimeMs) / 3_600_000;
    if (ageHours < CACHE_TTL_HOURS) {
      try { return { list: JSON.parse(readFileSync(cacheFile, 'utf-8')), status: 'ok' }; } catch { /* refetch below */ }
    }
  }
  try {
    const data = await fetchJsonFn(url, { timeoutMs: 30_000 });
    if (Array.isArray(data)) {
      try {
        assertNotSymlink(cacheDir);
        assertNotSymlink(cacheFile);
        writeFileAtomic(cacheFile, JSON.stringify(data));
      } catch {
        // Without a saved copy the fresh list still works.
      }
      return { list: data, status: 'ok' };
    }
  } catch (err) {
    console.error(`⚠️  ${name}: could not download company list — ${err.message}`);
  }
  // An old list is better than none.
  if (existsSync(cacheFile)) {
    try { return { list: JSON.parse(readFileSync(cacheFile, 'utf-8')), status: 'stale' }; } catch { /* fall through */ }
  }
  return { list: [], status: 'empty' };
}

// 'stale' is older than the cutoff, 'undated' has no usable date. Both are dropped, and the second is counted.
export function classifyPostingDate(job, cutoff) {
  if (job.postedAt && job.postedAt < cutoff) return 'stale';
  if (!job.postedAt) return 'undated';
  return 'keep';
}

// Can this board hold a match? Asked of a cheap list of titles and dates, before the full fetch. It runs only the first
// checks of processJobs() and lets undated postings through, so it never rules out what processJobs() would keep.
export function listingMayMatch(listing, { cutoff, titleFilter }) {
  return listing.some(job => job.url && job.title
    && classifyPostingDate(job, cutoff) !== 'stale'
    && titleFilter(job.title));
}

// processJobs() counts undated postings before its title filter, so a board that was ruled out has to report its own too.
export function undatedInListing(listing, cutoff) {
  return listing.filter(job => job.url && job.title
    && classifyPostingDate(job, cutoff) === 'undated').length;
}

// The person's own blacklist, as in scan.mjs. What it drops is counted.
export function filterBlacklistedOffers(offers, blacklist) {
  if (!blacklist || blacklist.size === 0) return { offers, filteredBlacklist: 0 };

  const kept = offers.filter((offer) => !findBlacklistEntry(blacklist, offer.company || '', offer.url));
  return { offers: kept, filteredBlacklist: offers.length - kept.length };
}

// `title_filter` is made for companies the person chose, where a broad word like "Backend" is safe. Over every public
// board it matches "Fuel Associate" and worse, so `title_filter_full` can be stricter for this sweep.
export function resolveTitleFilterConfig(config) {
  return config?.title_filter_full ?? config?.title_filter;
}

// A title cannot say what field an employer is in: "Senior Backend Engineer" reads the same at a bank and at a supermarket.
// So the whole board is asked first, from data that is already here. One title is enough: small companies have one opening,
// and a part of a word that matches by accident repeats on big boards ("defi" in "Deficiência").
// Known limit: a board that holds many employers passes with all of them.
export function boardInDomain(jobs, domainFilter) {
  return jobs.some(job => job?.title && domainFilter(job.title));
}

/** A match that the blacklist drops at the end must not claim its identity: an allowed URL of the same posting is still to be saved. */
function identityClaimable(offer, blacklist) {
  return !findBlacklistEntry(blacklist, offer.company || '', offer.url);
}

/**
 * The dedup check of one match, by the rule of scan.mjs (isOfferSeen and markOfferSeen).
 *
 * @returns {boolean} true when the match is new, and is now marked as seen
 */
export function claimSweepOffer(job, seenUrls, { identityPromotableUrls = null, claimIdentity = true } = {}) {
  refreshListingKey(job);
  if (isOfferSeen(job, seenUrls, identityPromotableUrls)) return false;
  markOfferSeen(job, seenUrls, { includeIdentity: claimIdentity });
  return true;
}

// For one company, all requests together: a hang that no single timeout catches must not hold a worker for the rest of the sweep.
const COMPANY_TIMEOUT_MS = 5 * 60_000;

// On a timeout the signal stops every request of the board. Without it the board would go on in the background, retry, and keep the process alive.
// Waiting for a slot of the host pacing does not count: a queued board must still get its own 429, which is what parks the source.
// Each hold ends and lets a request through, so the deadline stays finite.
export function boardScope(label, timeoutMs, fn) {
  const controller = new AbortController();
  const paceMeter = createPaceMeter();
  const run = () => withTimeout(fn(), timeoutMs, label, () => controller.abort(), () => paceMeterWaitedMs(paceMeter));
  return withAbortScope(controller.signal, run, paceMeter);
}

/**
 * `extraMs` is read each time the timer fires, and the deadline moves by it (boardScope: the time spent waiting for pacing).
 *
 * @param {Promise<any>} promise
 * @param {number} ms
 * @param {string} label
 * @param {(() => void)|null} [onTimeout]
 * @param {(() => number)|null} [extraMs]
 */
export function withTimeout(promise, ms, label, onTimeout = null, extraMs = null) {
  let timer;
  const startedAt = Date.now();
  const timeout = new Promise((_, reject) => {
    const check = () => {
      const remaining = startedAt + ms + (extraMs?.() ?? 0) - Date.now();
      if (remaining > 0) {
        timer = setTimeout(check, remaining);
        return;
      }
      onTimeout?.();
      reject(new Error(`${label}: timed out after ${Math.round(ms / 1000)}s`));
    };
    timer = setTimeout(check, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function parallelEach(items, limit, fn, onItemDone = null, shouldStop = null) {
  let next = 0;
  let done = 0;
  const inFlight = new Set();
  async function worker() {
    while (next < items.length) {
      // Before an index is taken, so that `next` stays where the untouched work begins.
      if (shouldStop && shouldStop()) return;
      const idx = next++;
      inFlight.add(idx);
      try {
        await fn(items[idx], idx);
      } finally {
        inFlight.delete(idx);
        done++;
        // The lowest unfinished index: all below it is done, so a resumed run can start here.
        const resumeAt = inFlight.size ? Math.min(...inFlight) : next;
        if (onItemDone) onItemDone({ done, resumeAt });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

// toISOString() throws on a broken date, and in the SIGTERM path that would lose every match.
function isoDay(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

// What was read days ago is no search of today, and the boards it finished would not be asked again.
const CHECKPOINT_MAX_AGE_MS = 2 * 86_400_000;

/** Can this checkpoint not be continued by this run? Says so, because the sweep then starts again. */
function resumeRejected(cp, opts, filters) {
  const changed = changedFilterKeys(cp, filters);
  const old = Date.now() - Date.parse(cp.savedAt) > CHECKPOINT_MAX_AGE_MS;
  const why = [old && `it is from ${isoDay(cp.savedAt)}`, checkpointMismatch(cp, opts), changed.length > 0 && `portals.yml ${changed.join(', ')}`].filter(Boolean).join('; ');
  if (!why) return false;
  console.error(`⚠️  Checkpoint at ${CHECKPOINT_PATH} does not match this run (${why}). Starting a fresh sweep. The checkpoint will be overwritten.`);
  return true;
}

// Set when main() has settled: from then on SIGTERM leaves the result as it is.
let mainSettled = false;

async function main() {
  const opts = parseArgs(process.argv);
  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found. Run onboarding first — the reverse scan reuses its title_filter/location_filter.');
    process.exit(1);
  }
  const config = loadYaml(readFileSync(PORTALS_PATH, 'utf-8'));
  const filters = filterFingerprints(config);
  // A setting that this sweep does not read would else be ignored without a word.
  const ignoredScanSettings = ignoredSettings(config, 'scan-ats-full.mjs');
  warnIgnoredSettings(ignoredScanSettings, 'scan-ats-full.mjs');
  let checkpoint = loadCheckpoint();
  if (checkpoint && !opts.resumeIfCompatible) {
    if (!opts.dryRun) console.error(`⚠️  Unfinished sweep checkpoint found at ${CHECKPOINT_PATH} — pass --resume-if-compatible to continue it; this fresh run will overwrite it.`);
    checkpoint = null;
  } else if (checkpoint && resumeRejected(checkpoint, opts, filters)) {
    checkpoint = null;
  }
  // A resume keeps the first run's cutoff, so its date window does not move.
  let cutoff = checkpoint ? checkpoint.cutoffMs : Date.now() - opts.sinceDays * 86_400_000;
  // With --json, stdout holds the one result, so every line for a person goes to stderr.
  const log = opts.json ? (...a) => console.error(...a) : (...a) => console.log(...a);
  // To stderr as well, not dropped: a long run without any sign looks like one that hangs. There each tick is a line of its
  // own, because the readers of stderr split it at line breaks.
  const progress = (s) => {
    if (opts.json) process.stderr.write(String(s).replace(/\r$/, '\n'));
    else process.stdout.write(s);
  };

  // One budget of requests for all Greenhouse boards. CALLBACK_HOST_PACING=0 turns it off.
  if (process.env.CALLBACK_HOST_PACING !== '0') {
    configureHostPacing(config?.host_pacing, { warn: (m) => console.error(`⚠️  ${m}`), only: ['greenhouse'] });
  }

  const fullTitleFilterConfig = resolveTitleFilterConfig(config);
  const titleFilter = buildTitleFilter(fullTitleFilterConfig);
  const locationFilter = buildLocationFilter(config?.location_filter);
  // A bare `word:` or `stem:` matches nothing and would drop every board, so the sweep does not start.
  const bareDomain = barePrefixDomainKeywords(config?.domain_filter);
  if (bareDomain.length) {
    console.error(`Error: portals.yml domain_filter[${bareDomain.join(', ')}]: a word:/stem: prefix needs a term after it.`);
    process.exit(1);
  }
  const domainFilter = buildDomainFilter(config?.domain_filter);
  if (!fullTitleFilterConfig?.positive?.length) {
    const key = config?.title_filter_full ? 'title_filter_full' : 'title_filter';
    console.error(`⚠️  portals.yml has no ${key}.positive — every fresh posting on every board will match. Consider adding keywords.`);
  }
  log(`Reverse ATS scan — ats: ${opts.ats.join(', ')} | since ${opts.sinceDays}d${opts.limit < Infinity ? ` | limit ${opts.limit}/ats` : ''}${domainFilter ? ' | domain gate' : ''}${opts.dryRun ? ' | DRY RUN' : ''}`);

  // Both scans share the history, so each needs the listing identities the other one wrote.
  const { seen: seenUrls, identityPromotableUrls } = loadSeenUrls({
    extraTokensFor: (_url, _portal, listingKey) => (listingKey ? `listing:${listingKey}` : null),
  });
  const blacklist = loadBlacklist();
  const ctx = {
    ...makeHttpCtx(),
    // A sweep would print thousands of notes about single boards. Warnings do not come this way and are always printed.
    info: () => {},
  };
  // The local day, as in scan.mjs: first_seen is compared with it.
  const date = localToday();

  // The list of the source that was interrupted is compared before the checkpoint's offers and counts are taken over.
  /** @type {{ name: string, loaded: { list: any[], status: string } } | null} */
  let comparedList = null;
  const currentSource = checkpoint?.current?.name;
  if (currentSource && Object.hasOwn(SOURCES, currentSource)) {
    const loaded = await loadCompanyList(currentSource, SOURCES[currentSource].dataset);
    comparedList = { name: currentSource, loaded };
    // A failed download without a copy is an empty list, not another one. As another one it would discard the checkpoint and its unsaved matches.
    if (loaded.status === 'empty' && checkpoint.current.datasetLen > 0) {
      console.error(`⚠️  ${currentSource}: company list unavailable, so the checkpoint at ${CHECKPOINT_PATH} is unchanged.`);
      process.exit(1);
    }
    if (datasetChanged(checkpoint.current, loaded.list)) {
      console.error(`⚠️  Checkpoint at ${CHECKPOINT_PATH} does not match this run (${currentSource} company list). Starting a fresh sweep. The checkpoint will be overwritten.`);
      checkpoint = null;
      // The cutoff of the old sweep is not the window of this one.
      cutoff = Date.now() - opts.sinceDays * 86_400_000;
    }
  }

  // Matches that are saved already are left out: a sweep that the resolver stopped saves them and also keeps its checkpoint.
  // Those of a run that died before saving are in no file, so they stay.
  const newOffers = (checkpoint?.offers || []).filter((o) => claimSweepOffer(o, seenUrls, {
    identityPromotableUrls, claimIdentity: identityClaimable(o, blacklist),
  }));
  const completedSources = new Set(checkpoint?.completedSources || []);
  const cc = checkpoint?.counters || {};
  let totalCompaniesScanned = cc.totalCompaniesScanned || 0;
  let totalCompaniesAvailable = 0;
  let totalErrors = cc.totalErrors || 0;
  let totalRateLimitedBoards = cc.totalRateLimitedBoards || 0;
  let totalRetiredBoardsSkipped = cc.totalRetiredBoardsSkipped || 0;
  let droppedNoDate = cc.droppedNoDate || 0;
  let capHit = false;
  // Counted and shown: one word missing in `domain_filter` costs whole boards.
  let domainGatedBoards = cc.domainGatedBoards || 0;
  let domainGatedPostings = cc.domainGatedPostings || 0;
  const datasetStatus = {};

  // A caller sends SIGTERM when its time is over. The matches so far then go out as a partial result (`stoppedEarly: true`),
  // because the full one is only written at the end. A plain run has its own handler below.
  // The counts come from stoppedScanCounts, so the report and the checkpoint say what was really done.
  let writeStopCheckpoint = () => false;
  let flushBoardStores = () => {};
  const restingCounters = () => ({ totalCompaniesScanned, totalErrors, totalRateLimitedBoards });
  let liveCounters = restingCounters;
  if (opts.json) {
    let flushed = false;
    process.on('SIGTERM', () => {
      // The result is out and the process only waits for its last events. A second one would break the JSON and save the matches
      // again. The handler stays, because without one the signal would end the process with an error.
      if (flushed || mainSettled) return;
      flushed = true;
      void (async () => {
        let saved = false;
        let kept = [];
        try {
          kept = filterBlacklistedOffers(newOffers.slice(), blacklist).offers;
          if (!opts.dryRun && kept.length) {
            await appendToPipeline(kept);
            saved = true;
          }
        } catch {
          saved = false;
        }
        if (saved) {
          try {
            await appendToScanHistory(kept, date);
          } catch {
            // pipeline.md already has the roles
          }
        }
        try {
          // When this write fails, an older checkpoint still lets the next run go on. Without either, the report must not promise it.
          let checkpointAvailable = false;
          if (!opts.dryRun) {
            flushBoardStores();
            checkpointAvailable = writeStopCheckpoint() === true;
            if (!checkpointAvailable) {
              const existing = loadCheckpoint();
              checkpointAvailable = Boolean(existing?.current || existing?.parked);
            }
          }
          const partial = kept.map((o) => ({
            company: o.company,
            title: o.title,
            url: o.url,
            location: o.location || null,
            postedAt: isoDay(o.postedAt),
            dateStatus: o.postedAt ? 'dated' : 'unknown',
            source: o.source,
          }));
          const live = liveCounters();
          // What will be read again is not part of this result.
          const back = (key) => live.replayed?.[key] || 0;
          process.stdout.write(JSON.stringify({
            date,
            sources: opts.ats,
            stoppedEarly: true,
            checkpointAvailable,
            companiesAvailable: totalCompaniesAvailable,
            companiesScanned: live.totalCompaniesScanned,
            capHit,
            datasetStatus,
            postingsKept: partial.length,
            postingsDroppedNoDate: droppedNoDate - back('droppedNoDate'),
            unreachableBoards: live.totalErrors,
            rateLimitedBoards: live.totalRateLimitedBoards,
            domainFilterActive: Boolean(domainFilter),
            domainGatedBoards: domainGatedBoards - back('domainGatedBoards'),
            domainGatedPostings: domainGatedPostings - back('domainGatedPostings'),
            ...(ignoredScanSettings.length ? { ignoredSettings: ignoredScanSettings } : {}),
            saved,
            offers: partial,
          }) + '\n', () => process.exit(0));
        } catch {
          process.exit(0);
        }
      })();
    });
  } else {
    // A plain run saves its resume point, its dead boards and its matches, and ends with an error code so that it reads as interrupted.
    let stopping = false;
    const stopOn = (signal, code) => {
      if (stopping || mainSettled) return;
      stopping = true;
      void (async () => {
        let saved = false;
        let checkpointed = false;
        try {
          if (!opts.dryRun) {
            flushBoardStores();
            checkpointed = writeStopCheckpoint() === true;
          }
          const kept = filterBlacklistedOffers(newOffers.slice(), blacklist).offers;
          if (!opts.dryRun && kept.length) {
            await appendToPipeline(kept);
            await appendToScanHistory(kept, date);
            saved = true;
          }
          console.error(`\n⛔ ${signal}: sweep stopped — ${newOffers.length} matches so far, ${saved ? 'saved to pipeline' : 'not saved'}, ${checkpointed ? 'checkpoint written (continue with --resume-if-compatible)' : 'no checkpoint written'}.`);
        } catch (err) {
          console.error(`\n⛔ ${signal}: sweep stopped; saving failed (${err.message}).`);
        }
        process.exit(code);
      })();
    };
    process.on('SIGTERM', () => stopOn('SIGTERM', 143));
    process.on('SIGINT', () => stopOn('SIGINT', 130));
  }

  const snapshotCounters = () => ({
    totalCompaniesScanned, totalErrors, totalRateLimitedBoards, totalRetiredBoardsSkipped,
    droppedNoDate, domainGatedBoards, domainGatedPostings,
  });
  // The parked sources with their resume records. Those of a resumed checkpoint stay until their source runs, so that a
  // stop in an earlier source does not lose them.
  const parkedSources = new Map(Object.entries(checkpoint?.parked || {}));
  // The same for the resumed `current`: a parked source that comes first writes its own `current` over it.
  const carriedCurrent = new Map(checkpoint?.current?.name ? [[checkpoint.current.name, checkpoint.current]] : []);
  const checkpointBase = () => ({
    version: 1,
    cutoffMs: cutoff,
    ats: opts.ats,
    limit: opts.limit === Infinity ? null : opts.limit,
    filters,
    completedSources: [...completedSources],
    ...(parkedSources.size || carriedCurrent.size
      ? { parked: Object.fromEntries([...carriedCurrent, ...parkedSources]) }
      : {}),
    offers: newOffers,
    savedAt: new Date().toISOString(),
  });

  // `count` keeps what this board added to each counter, because a rewind takes it off again.
  const processJobs = (jobs, sourceName, count) => {
    for (const job of jobs) {
      if (!job.url || !job.title) continue;
      const dateClass = classifyPostingDate(job, cutoff);
      if (dateClass === 'stale') continue;
      if (dateClass === 'undated') { droppedNoDate++; count('droppedNoDate'); continue; }
      if (!titleFilter(job.title)) continue;
      if (!locationFilter(job.location, job.url, job.title, job)) continue;
      if (!claimSweepOffer(job, seenUrls, { // intra-scan dedup too
        identityPromotableUrls, claimIdentity: identityClaimable(job, blacklist),
      })) continue;
      newOffers.push({ ...job, source: `${sourceName}-full` });
    }
  };

  let stoppedByOutage = false;
  // True only when the write of the outage succeeded: a failed one is no resume point.
  let outageCheckpointWritten = false;

  for (const name of opts.ats) {
    const source = SOURCES[name];
    // Before the check for finished sources: on a resume, their companies still count in the report.
    const { list, status } = comparedList?.name === name
      ? comparedList.loaded
      : await loadCompanyList(name, source.dataset);
    datasetStatus[name] = status;
    totalCompaniesAvailable += list.length;
    if (opts.limit < list.length) capHit = true;
    if (completedSources.has(name)) {
      log(`\n⚙  ${name} — already complete in resumed checkpoint, skipping`);
      continue;
    }
    const datasetHash = datasetFingerprint(list);
    const entriesAll = list.slice(0, opts.limit).map(source.toEntry).filter(Boolean);

    let startAt = 0;
    const resumeRecord = checkpointResumeRecord(checkpoint, name);
    // This source runs now, so what it leaves behind is written new below.
    parkedSources.delete(name);
    carriedCurrent.delete(name);
    if (resumeRecord && datasetChanged(resumeRecord, list)) {
      // Only a parked source gets here, because `current` was compared above. An empty list after a failed download is not another
      // one: the source stays parked and does not finish on nothing.
      if (status === 'empty' && resumeRecord.datasetLen > 0) {
        log(`\n  ⏸ ${name} — company list unavailable, so it stays parked`);
        parkedSources.set(name, resumeRecord);
        continue;
      }
      log(`  ${name} — company list changed since it was parked, so the pass starts again`);
    } else if (resumeRecord) {
      startAt = resumeRecord.resumeAt;
    }
    const entries = entriesAll.slice(startAt);
    totalCompaniesScanned += entries.length;
    log(`\n⚙  ${name} — ${entriesAll.length} companies${status !== 'ok' ? ` (dataset: ${status})` : ''}${startAt ? ` — resuming at ${startAt}` : ''}`);

    let errors = 0;
    let rateLimitedBoards = 0;
    let deadBoardsSkipped = 0;
    const deadBoards = loadDeadBoards(DEAD_BOARDS_PATH);
    let consecutive429 = 0;
    // See rateLimitRewind().
    const rateLimitStreak = new Set();
    const boardTallies = new Map();
    // How to undo each write to the dead boards in this pass, oldest first.
    const boardUndos = [];
    let rewound = false;
    const endRateLimitStreak = () => {
      consecutive429 = 0;
      // Once the source stops, the rewind needs this run of 429s: a board still in flight that succeeds must not erase it.
      if (!resolverOutage) rateLimitStreak.clear();
    };
    let stopReason = 'dns';
    // The rewind is applied when the boards in flight are back. A stop or a write before that works it out here and leaves
    // the live counts alone.
    const pendingRewind = () => (!rewound && resolverOutage && stopReason === 'rate-limit'
      ? rateLimitRewind({ streak: rateLimitStreak, tallies: boardTallies, resumeAt: lastResumeAt })
      : null);
    flushBoardStores = () => {
      const rewind = pendingRewind();
      const rows = rewind ? new Map(deadBoards) : deadBoards;
      if (rewind) for (const [index, restore] of [...boardUndos].reverse()) if (index >= rewind.resumeAt) restore(rows);
      saveDeadBoardsBestEffort(rows);
    };
    let consecutiveResolverFailures = 0;
    let resolverOutage = false;
    // The board that stopped the source, so that the person can try it by hand.
    let resolverOutageCompany = null;
    // parallelEach reports these and keeps neither, but a stop inside a source needs them.
    let lastDone = 0;
    let lastResumeAt = 0;
    liveCounters = () => {
      const rewind = pendingRewind();
      const back = (key) => rewind?.replayed[key] || 0;
      const counts = stoppedScanCounts({
        totalCompaniesScanned,
        totalErrors,
        totalRateLimitedBoards,
        entries: entries.length,
        lastDone: rewind ? Math.min(lastDone, rewind.resumeAt) : lastDone,
        deadBoardsSkipped: deadBoardsSkipped - back('deadSkipped'),
        errors: errors - back('errors'),
        rateLimitedBoards: rateLimitedBoards - back('rateLimited'),
      });
      return { ...counts, replayed: rewind?.replayed || {} };
    };
    writeStopCheckpoint = () => {
      if (opts.dryRun) return false;
      const live = liveCounters();
      const rewind = pendingRewind();
      const counters = {
        ...snapshotCounters(),
        totalRetiredBoardsSkipped: totalRetiredBoardsSkipped + deadBoardsSkipped,
        totalCompaniesScanned: live.totalCompaniesScanned,
        totalErrors: live.totalErrors,
        totalRateLimitedBoards: live.totalRateLimitedBoards,
      };
      for (const [key, n] of Object.entries(rewind?.replayed || {})) {
        if (key in counters) counters[key] -= n;
      }
      if (rewind) counters.totalRetiredBoardsSkipped -= rewind.replayed.deadSkipped || 0;
      const offset = rewind ? rewind.resumeAt : lastResumeAt;
      return writeCheckpoint({
        ...checkpointBase(),
        current: { name, resumeAt: startAt + offset, datasetLen: list.length, datasetHash },
        counters,
      });
    };
    await parallelEach(entries, source.concurrency, async (entry, idx) => {
      const deadBoard = boardKey(entry);
      // Only a source that can park is ever rewound.
      const tally = {};
      if (source.stopOn429) boardTallies.set(idx, tally);
      const count = (key, n = 1) => { tally[key] = (tally[key] || 0) + n; };
      if (shouldSkipDeadBoard(deadBoards, name, deadBoard)) {
        deadBoardsSkipped++;
        count('deadSkipped');
        return;
      }
      // Right before each write: a board that is listed twice can be recorded by its other copy meanwhile.
      const undoDeadBoard = () => {
        if (source.stopOn429) boardUndos.push([idx, boardRestorer(deadBoards, name, deadBoard)]);
      };
      try {
        await boardScope(`${name}/${entry.name}`, COMPANY_TIMEOUT_MS, async () => {
          // Most boards hold nothing the title filter wants. Where a cheap list exists, it says so first.
          if (typeof source.provider.fetchListing === 'function') {
            const listing = await source.provider.fetchListing(entry, ctx);
            if (!listingMayMatch(listing, { cutoff, titleFilter })) {
              const undated = undatedInListing(listing, cutoff);
              droppedNoDate += undated;
              count('droppedNoDate', undated);
              undoDeadBoard();
              recordBoardResult(deadBoards, name, deadBoard, 200);
              endRateLimitStreak();
              consecutiveResolverFailures = 0;
              return;
            }
          }
          const jobs = await source.provider.fetch(entry, { ...ctx, titleWanted: titleFilter, textsUnused: true });
          undoDeadBoard();
          recordBoardResult(deadBoards, name, deadBoard, 200);
          endRateLimitStreak();
          consecutiveResolverFailures = 0;
          if (domainFilter && !boardInDomain(jobs, domainFilter)) {
            domainGatedBoards++;
            domainGatedPostings += jobs.length;
            count('domainGatedBoards');
            count('domainGatedPostings', jobs.length);
            return;
          }
          processJobs(jobs, name, count);
        });
      } catch (err) {
        // Mostly dead boards of the public list, so they are counted and not named.
        errors++;
        count('errors');
        if (isRateLimitedBoardError(err)) {
          rateLimitedBoards++;
          count('rateLimited');
        }
        undoDeadBoard();
        recordBoardResult(deadBoards, name, deadBoard, err?.status);
        if (source.stopOn429) {
          if (isRateLimitedBoardError(err)) {
            rateLimitStreak.add(idx);
            if (++consecutive429 >= SUSTAINED_429_LIMIT && !resolverOutage) {
              resolverOutage = true;
              stopReason = 'rate-limit';
              resolverOutageCompany = entry.name;
            }
          } else {
            endRateLimitStreak();
          }
        }
        // One dead board and a dead resolver look the same. Only a row of failures tells them apart, so any other outcome starts the count again.
        if (isResolverFailure(err)) {
          // Only the first board past the limit: those in flight fail after it.
          if (++consecutiveResolverFailures >= RESOLVER_FAILURE_LIMIT && !resolverOutage) {
            resolverOutage = true;
            resolverOutageCompany = entry.name;
          }
        } else {
          consecutiveResolverFailures = 0;
        }
      }
    }, ({ done, resumeAt }) => {
      lastDone = done;
      lastResumeAt = resumeAt;
      if (done % 200 === 0 || done === entries.length) {
        progress(`  ${done}/${entries.length} scanned, ${newOffers.length} total matches\r`);
      }
      if (done % CHECKPOINT_EVERY === 0 && !opts.dryRun) {
        flushBoardStores();
        writeStopCheckpoint();
      }
    }, () => resolverOutage);
    if (resolverOutage && stopReason === 'rate-limit') {
      const { resumeAt, replayed } = rateLimitRewind({
        streak: rateLimitStreak,
        tallies: boardTallies,
        resumeAt: lastResumeAt,
      });
      const back = (key) => replayed[key] || 0;
      errors -= back('errors');
      rateLimitedBoards -= back('rateLimited');
      deadBoardsSkipped -= back('deadSkipped');
      droppedNoDate -= back('droppedNoDate');
      domainGatedBoards -= back('domainGatedBoards');
      domainGatedPostings -= back('domainGatedPostings');
      // Newest first: of a board that is listed twice, the older record holds the row from before this pass and must be restored last.
      for (const [index, restore] of boardUndos.reverse()) if (index >= resumeAt) restore();
      rewound = true;
      lastResumeAt = resumeAt;
      lastDone = Math.min(lastDone, resumeAt);
    }
    // parallelEach counts a retired board that was skipped as done.
    totalCompaniesScanned -= deadBoardsSkipped;
    // Nobody asked the rest of the list.
    if (resolverOutage) totalCompaniesScanned -= entries.length - lastDone;
    totalErrors += errors;
    totalRateLimitedBoards += rateLimitedBoards;
    totalRetiredBoardsSkipped += deadBoardsSkipped;
    if (!opts.dryRun) flushBoardStores();
    if (resolverOutage) {
      // This source did not finish, so it is not in completedSources. The resume point is written here, because the last
      // periodic one can be hundreds of boards behind, and a resume would ask them all again.
      const resumePoint = { name, resumeAt: startAt + lastResumeAt, datasetLen: list.length, datasetHash };
      const parking = stopReason === 'rate-limit';
      // A throttle belongs to one host, so the sweep goes on with the next source. A resolver that refuses fails every host, so it stops the run.
      if (parking) parkedSources.set(name, resumePoint);
      else stoppedByOutage = true;
      let checkpointWritten = false;
      if (!opts.dryRun) {
        checkpointWritten = writeCheckpoint({
          ...checkpointBase(),
          current: parking ? null : resumePoint,
          counters: snapshotCounters(),
        });
        if (checkpointWritten) outageCheckpointWritten = true;
      }
      writeStopCheckpoint = () => false;
      liveCounters = restingCounters;
      if (parking) {
        log(`\n  ⏸ parked ${name}/${resolverOutageCompany}: ${SUSTAINED_429_LIMIT} boards in a row answered HTTP 429 or a rate-limit 403.`);
        log(`     The host is throttling this client, so the sweep moves on to the next source.`);
        // Promise a resume only when the checkpoint is there: a dry run and a failed write leave none.
        if (checkpointWritten) log(`     Rerun with --resume-if-compatible later to continue ${name} from company ${resumePoint.resumeAt}.`);
        continue;
      }
      log(`\n  ⛔ stopped ${name}/${resolverOutageCompany}: ${RESOLVER_FAILURE_LIMIT} consecutive DNS failures.`);
      log(`     Your resolver is refusing queries — it may be rate-limiting this host.`);
      log(`     Raise the resolver's per-client limit, or set`);
      log(`     CALLBACK_NO_DNS_CACHE=1 only if you know the cache is at fault.`);
      if (checkpointWritten) log(`     Rerun with --resume-if-compatible once the resolver recovers — checkpointed at company ${resumePoint.resumeAt} of ${name}.`);
      break;
    }
    completedSources.add(name);
    // A stop between two sources reports the totals, not this source a second time.
    if (!opts.dryRun) {
      writeCheckpoint({ ...checkpointBase(), current: null, counters: snapshotCounters() });
    }
    writeStopCheckpoint = () => false;
    liveCounters = restingCounters;
    log(`\n  done (${errors} unreachable boards, ${deadBoardsSkipped} retired boards skipped)`);
  }
  const parkedNames = [...parkedSources.keys()];

  const { offers, filteredBlacklist } = filterBlacklistedOffers(newOffers, blacklist);
  offers.sort((a, b) => (b.postedAt || 0) - (a.postedAt || 0));

  printScanSummaryHeader('Reverse ATS Scan', date, log);
  log(`Companies scanned:  ${totalCompaniesScanned}${capHit ? ` of ${totalCompaniesAvailable} (capped)` : ''}`);
  log(`Unreachable boards: ${totalErrors}${totalRateLimitedBoards ? ` (${totalRateLimitedBoards} rate-limited)` : ''}`);
  if (parkedNames.length) log(`Parked (throttled): ${parkedNames.join(', ')} — continue with --resume-if-compatible`);
  // Also when it skipped nothing: no line would read as if the filter were off.
  if (domainFilter) {
    log(`Domain-gated boards: ${domainGatedBoards} skipped, ${domainGatedPostings} posting${domainGatedPostings === 1 ? '' : 's'} never filtered`);
  }
  // Pacing makes a sweep slow on purpose. Said here, so that it does not look like a hang.
  const pacing = dnsPacingStats();
  if (pacing.delayed > 0) {
    log(`DNS pacing:         ${pacing.delayed} lookup${pacing.delayed === 1 ? '' : 's'} delayed, ${Math.round(pacing.waitedMs / 1000)}s total wait (CALLBACK_DNS_LOOKUPS_PER_MIN to tune, 0 disables)`);
  }
  for (const [family, st] of Object.entries(hostPacingStats())) {
    if (st.requests === 0) continue;
    log(`Host pacing:        ${family}: ${st.requests} request(s) at ${formatRate(60_000 / st.intervalMs)}/min${st.rateLimited ? `, ${st.rateLimited} rate-limited (slowed to ${formatRate(60_000 / st.maxIntervalMs)}/min at worst)` : ''}, ${Math.round(st.waitedMs / 1000)}s queued in total (portals.yml host_pacing to tune, CALLBACK_HOST_PACING=0 disables)`);
  }
  if (droppedNoDate) log(`Undated dropped: ${droppedNoDate}`);
  if (blacklist.size > 0) log(`Blacklisted:      ${filteredBlacklist} skipped (blacklist)`);
  log(`New matches:        ${offers.length}`);

  if (offers.length) {
    log('\nNew offers:');
    for (const o of offers) {
      const posted = isoDay(o.postedAt) ?? 'n/a';
      log(`  + [${o.source}] ${posted} | ${o.company} | ${o.title} | ${o.location || 'N/A'}\n    ${o.url}`);
    }
  }

  let saved = false;
  if (offers.length && !opts.dryRun) {
    await appendToPipeline(offers);
    await appendToScanHistory(offers, date);
    saved = true;
    log(`\nResults saved to ${PIPELINE_PATH} and data/scan-history.tsv`);
  }

  // Finished, so the checkpoint goes. A run that was stopped or has a parked source still needs it.
  if (!opts.dryRun && !stoppedByOutage && !parkedNames.length) {
    const cpStat = lstatSync(CHECKPOINT_PATH, { throwIfNoEntry: false });
    if (cpStat && !cpStat.isSymbolicLink()) unlinkSync(CHECKPOINT_PATH);
  }

  // The result for a program. It lets a caller tell a scan on poor data from one that found nothing.
  if (opts.json) {
    process.stdout.write(JSON.stringify({
      date,
      sources: opts.ats,
      resumed: Boolean(checkpoint),
      sinceDays: opts.sinceDays,
      companiesAvailable: totalCompaniesAvailable,
      companiesScanned: totalCompaniesScanned,
      capHit,
      // No host could be reached any more, and a checkpoint waits for the next run.
      stoppedByOutage,
      outageCheckpointWritten,
      // The sweep went on without these, and a checkpoint waits for them.
      parkedSources: parkedNames,
      datasetStatus,
      postingsKept: offers.length,
      postingsDroppedNoDate: droppedNoDate,
      postingsFilteredBlacklist: filteredBlacklist,
      unreachableBoards: totalErrors,
      rateLimitedBoards: totalRateLimitedBoards,
      retiredBoardsSkipped: totalRetiredBoardsSkipped,
      // Two zeros below can mean no filter or one that let every board pass.
      domainFilterActive: Boolean(domainFilter),
      domainGatedBoards,
      domainGatedPostings,
      dnsPacing: { delayed: pacing.delayed, waitedMs: Math.round(pacing.waitedMs) },
      ...(ignoredScanSettings.length ? { ignoredSettings: ignoredScanSettings } : {}),
      saved,
      offers: offers.map(o => ({
        company: o.company,
        title: o.title,
        url: o.url,
        location: o.location || null,
        postedAt: isoDay(o.postedAt),
        dateStatus: o.postedAt ? 'dated' : 'unknown',
        source: o.source,
      })),
    }) + '\n');
    return;
  }

  if (!offers.length) {
    log('\nNothing new.');
    return;
  }
  if (opts.dryRun) {
    log('\n(dry run — run without --dry-run to save results)');
    return;
  }
  log(`\n${pipelineRunHint()}`);
}

if (isMainModule(import.meta.url)) {
  // The process ends by itself when its last events are done. On Windows, process.exit() right after a request ends some
  // Node versions with a crash code (nodejs/node#56645). The timer is for a socket that stays open after the summary, and
  // unref() keeps the timer itself from holding the process.
  const EXIT_BACKSTOP_MS = 5_000;
  const exitWhenDrained = (code) => {
    mainSettled = true;
    process.exitCode = code;
    setTimeout(() => {
      // In the callback of a write, so that a piped summary is out first. Waiting for `drain` could wait forever: it comes only
      // after a write that returned false.
      process.stdout.write('', () => process.exit(code));
    }, EXIT_BACKSTOP_MS).unref();
  };
  import('../agent/keep-out.mjs') // for whoever starts it by hand, as in scan.mjs
    .then(() => main())
    .then(() => exitWhenDrained(0))
    .catch(err => {
      console.error('Fatal:', err.message);
      exitWhenDrained(1);
    });
}
