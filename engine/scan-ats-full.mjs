#!/usr/bin/env node

/**
 * scan-ats-full.mjs — Reverse ATS discovery scanner.
 *
 * Where scan.mjs scans the companies you track in portals.yml, this script
 * inverts the direction: it walks public directories of companies per ATS
 * (Greenhouse, Lever, Ashby) and surfaces fresh postings that match your
 * portals.yml `title_filter` / `location_filter`, with no list of companies to
 * keep. The app runs it when the person asks to look wider (agent/wider.mjs).
 *
 * Optional `title_filter_full` in portals.yml overrides `title_filter` for
 * THIS scanner only, so the keywords tuned for scan.mjs's curated company
 * list do not have to double as the filter for every public board. Absent,
 * `title_filter` is used exactly as before.
 *
 * Optional `title_filter_overrides` broadens the title net further still,
 * but scoped to specific companies (matched by slug) rather than the whole
 * sweep. See scan.mjs's buildTitleFilterOverrides()/buildTitleFilterWithOverrides().
 *
 * Optional `domain_filter` in portals.yml gates whole BOARDS before any title
 * is tested: a board with no domain-bearing posting is not this user's
 * industry, and is skipped entirely. Absent — the default — every board is
 * swept exactly as before.
 *
 * Optional `employment_type_filter` in portals.yml is read the way scan.mjs reads
 * it. A posting that states no employment type passes unless
 * `include_unknown: false`.
 *
 * Company directories come from the public job-board-aggregator dataset
 * (github.com/Feashliaa/job-board-aggregator). Each is cached in data/cache/
 * for 24h.
 *
 * Zero LLM tokens — pure HTTP + JSON, same engine/providers/ modules as scan.mjs.
 * Postings without a usable publish date are skipped: a reverse scan is only
 * useful for fresh postings, and stale results would flood the pipeline.
 *
 * Usage: see USAGE below, or run it with --help.
 */

import { captureWorkplaceEvidence } from './providers/_country.mjs';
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
import { buildEmploymentTypeFilter, buildTitleFilterOverrides, buildTitleFilterWithOverrides, buildLocationFilter, buildContentFilterOrExit, matchedTitleKeywords, loadSeenUrls, scanHistoryPolicy, appendToPipeline, appendToScanHistory, refreshListingKey, isOfferSeen, markOfferSeen, findBlacklistEntry, loadBlacklist, PORTALS_PATH, PIPELINE_PATH, pipelineRunHint } from './scan.mjs';
import { localToday } from './lib/local-today.mjs';
import { normalizeEmploymentType } from './providers/_employment-type.mjs';
import { printScanSummaryHeader } from './lib/scan-summary-marker.mjs';
import { validateFlags, flagValue, hasFlag } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { boardKey, boardRestorer, loadDeadBoards, recordBoardResult, saveDeadBoards, shouldSkipDeadBoard } from './dead-boards.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { barePrefixDomainKeywords, buildDomainFilter } from './title-keywords.mjs';

// ── Config ──────────────────────────────────────────────────────────

// PORTALS_PATH and PIPELINE_PATH are imported from scan.mjs rather than
// re-derived here. This file appends results through scan.mjs's
// appendToPipeline, so its own bare-relative copy meant it could create an empty
// data/pipeline.md in the cwd and then write the actual matches somewhere else.
// Its portals fallback had the same split: it honored CALLBACK_PORTALS but
// otherwise looked in the cwd instead of the data root.
const DATA_ROOT = getCallbackRoot();
const CACHE_DIR = path.join(DATA_ROOT, 'data/cache/ats-companies');
const CACHE_TTL_HOURS = 24;
// Tracks `main` deliberately: the dataset's value is freshness (new boards
// appear weekly), so pinning a commit would defeat the purpose. Integrity rests
// on two layers instead: SLUG_RE validates every entry against a safe charset
// before interpolation, and entryOnHost (below) re-parses each finished
// careers_url and drops anything that does not resolve to the ATS's own host —
// so a tampered dataset can at worst name boards that do not exist.
const DATASET_BASE = 'https://raw.githubusercontent.com/Feashliaa/job-board-aggregator/main/data';

// Greenhouse, Lever and Ashby each serve their ENTIRE directory from a single
// hostname (boards-api.greenhouse.io, api.lever.co, api.ashbyhq.com), so a wide
// fan-out is many sustained connections to ONE API across thousands of boards.
// That earns an HTTP throttle, and a throttled sweep loses live boards rather
// than failing loudly: two full sweeps an hour apart saw lever's unreachable
// count go 2,436 -> 4,100 and ashby's 683 -> 1,675, then recover to 2,525 / 684
// after a cooldown with no change to the dataset. The boards were never dead —
// they were refused, and the matches on them were silently missed.
const SINGLE_HOST_CONCURRENCY = 6;
// boards-api.greenhouse.io limits each client by request rate, not by
// concurrency. The host pacing of the `greenhouse` family sets the rate
// (engine/providers/_host-pacing.mjs, 360 requests/min unless portals.yml
// `host_pacing` sets another) and holds every worker after a 429 or a
// rate-limit 403 until the limit has ended. Workers only hide a slow board's
// latency: with four, the sweep holds the paced rate while one board downloads
// a large body. With pacing turned off (CALLBACK_HOST_PACING=0) nothing caps
// the rate, so the sweep keeps two workers.
const GREENHOUSE_CONCURRENCY = process.env.CALLBACK_HOST_PACING === '0' ? 2 : 4;
// A refusing resolver fails every lookup in milliseconds, so a sweep that
// keeps going just feeds it. Stop after this many consecutive
// resolver-level failures — high enough that a handful of unlucky boards
// cannot trip it, low enough to stop within seconds of a real outage.
const RESOLVER_FAILURE_LIMIT = 50;

// Crash insurance for multi-hour directory sweeps: progress + matches are
// checkpointed every CHECKPOINT_EVERY companies so --resume-if-compatible can continue a
// dead run (with its ORIGINAL date window) instead of restarting from zero.
// Anchored too: a sweep resumed from a different directory found no
// checkpoint and silently restarted a multi-hour run from zero — the one failure
// mode a resume exists to prevent.
const CHECKPOINT_PATH = path.join(DATA_ROOT, 'data/cache/ats-full-checkpoint.json');
const CHECKPOINT_EVERY = 500;
const DEAD_BOARDS_PATH = path.join(DATA_ROOT, 'data/dead-boards.tsv');
// A source that refuses this many boards in a row is parked: its resume point
// goes into the checkpoint's `parked` map and the sweep moves on to the next
// source, because the throttle belongs to that vendor's host, not to this
// machine. --resume-if-compatible continues a parked source from where it stopped.
const SUSTAINED_429_LIMIT = 8;

export function loadCheckpoint(file = CHECKPOINT_PATH) {
  if (!existsSync(file)) return null;
  try {
    const cp = JSON.parse(readFileSync(file, 'utf-8'));
    if (cp?.version !== 1) return null;
    // A version tag alone is not enough: `current` is consumed unchecked below
    // (`entriesAll.slice(resumeAt)`), so a truncated or hand-edited record with
    // a missing/non-numeric resumeAt would silently rescan from zero and then
    // persist `startAt + resumeAt === NaN` into every later checkpoint — a state
    // no subsequent resume can recover from. Reject the malformed record instead.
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

// `parked` maps a source name to the same record `current` holds, for each
// source the sweep left behind on a sustained throttle.
function validParkedSources(parked) {
  return parked !== null && typeof parked === 'object' && !Array.isArray(parked)
    && Object.entries(parked).every(([name, cur]) => validCheckpointCurrent(cur) && cur.name === name);
}

/**
 * The record a source resumes from: the checkpoint's `current` when the
 * interrupted run was inside that source, otherwise its entry in `parked`.
 * @param {{ current?: { name?: string } | null, parked?: Record<string, object> } | null | undefined} checkpoint
 * @param {string} name
 */
function checkpointResumeRecord(checkpoint, name) {
  if (checkpoint?.current?.name === name) return checkpoint.current;
  const parked = checkpoint?.parked;
  return parked && Object.hasOwn(parked, name) ? parked[name] : null;
}

// Explains specifically what settings differed between an existing checkpoint and
// the current run options. Returns null when the settings are compatible.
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

// Flags are not the only settings a resume can mix. The portals.yml filters
// decide which boards and postings the swept part kept, so a filter edited
// between a run and its resume leaves the checkpointed matches judged by one
// configuration and the rest by another. Each filter is fingerprinted under its
// own key, so the refusal can name what changed. title_filter_full replaces
// title_filter when present, so the pair is recorded under whichever key the
// sweep actually read. Keys are sorted before hashing: reordering a YAML
// mapping changes nothing the sweep does.
export function filterFingerprints(config) {
  const titleKey = config?.title_filter_full ? 'title_filter_full' : 'title_filter';
  const fp = (v) => datasetFingerprint(sortKeys(v ?? null));
  return {
    [titleKey]: fp(resolveTitleFilterConfig(config)),
    title_filter_overrides: fp(config?.title_filter_overrides),
    location_filter: fp(config?.location_filter),
    content_filter: fp(config?.content_filter),
    domain_filter: fp(config?.domain_filter),
    employment_type_filter: fp(config?.employment_type_filter),
  };
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  }
  return v;
}

// A checkpoint written before filters were recorded carries no fingerprints, so
// there is nothing to compare and it resumes as it did before.
//
// employment_type_filter joined the fingerprints after checkpoints already
// existed. A checkpoint that lacks the key was written with no such filter, so
// it matches a portals.yml that still has none and differs from one that added it.
export function changedFilterKeys(cp, fingerprints) {
  if (!cp?.filters) return [];
  const none = datasetFingerprint(null);
  return Object.keys(fingerprints).filter((k) => {
    const saved = k === 'employment_type_filter' ? (cp.filters[k] ?? none) : cp.filters[k];
    return saved !== fingerprints[k];
  });
}

function assertNotSymlink(targetPath) {
  const st = lstatSync(targetPath, { throwIfNoEntry: false });
  if (st?.isSymbolicLink()) {
    throw new Error(`refusing to write through symbolic link: ${targetPath}`);
  }
}

// Never throws: this runs from parallelEach's `finally`, so an escaping error
// (ENOSPC, EACCES, read-only volume) would reject the whole sweep and discard
// every in-memory match from a multi-hour run — the checkpoint killing the work
// it exists to protect. A failed write costs resumability, not the results.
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

// Dead-board memory is useful resumability metadata, but a cache write must
// never discard the matches from a long-running sweep. Keep it best-effort,
// just like the main checkpoint write above.
function saveDeadBoardsBestEffort(rows) {
  try {
    saveDeadBoards(DEAD_BOARDS_PATH, rows);
    return true;
  } catch (err) {
    console.error(`\n⚠ dead-board cache write failed (${err.message}) — sweep continues`);
    return false;
  }
}

// Cheap content fingerprint of a source's company list. A resume relies on the
// dataset order being byte-for-byte reproducible; a same-length regeneration
// with different members would pass a bare length check and silently resume at
// the wrong offset (companies skipped or re-scanned). Hashing the list detects
// that drift so we can fail loudly instead.
export function datasetFingerprint(list) {
  return createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 16);
}

/**
 * What a stop inside one source should report. The sweep total is bumped by
 * that source's whole list up front, so the boards skipped as retired and the
 * unfinished tail come off again, and its errors are added.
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
 * Where a source parked for a sustained throttle resumes, and what its counts
 * give back. The breaker trips on the SUSTAINED_429_LIMIT-th board in a row
 * that answered 429, and the resume point used to be
 * the lowest unfinished index at that moment, which lies past every board of
 * the streak. Those boards were counted unreachable and never fetched again
 * in that sweep: about 130 Greenhouse boards a sweep, the single largest
 * group of rate-limited boards. Resuming from the first board of the streak
 * fetches them again once the host has cooled down.
 *
 * Everything from that index on is fetched again, whatever it did this pass,
 * so all it added comes off this pass's counts. That includes boards outside
 * the streak: ones still in flight when the breaker tripped, ones skipped or
 * answered before the first 429 of the streak came back.
 *
 * @param {{ streak: Iterable<number>, tallies?: Map<number, Record<string, number>>, resumeAt: number }} state
 *   Local indices of the boards in the current 429 streak, what each board
 *   added to the counts keyed by its index, and parallelEach's resumeAt.
 * @returns {{ resumeAt: number, replayed: Record<string, number> }}
 *   The rewound resume index and how much to take off each count.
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

// Dataset entries are external input destined for URL interpolation — reject
// anything outside a conservative slug charset.
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

/** Whether a source's company list is another one than its checkpoint was written on. The hash is absent in older checkpoints. */
function datasetChanged(record, list) {
  return record.datasetLen !== list.length
    || (record.datasetHash != null && record.datasetHash !== datasetFingerprint(list));
}

// SSRF guard / defense in depth: confirm a constructed careers_url actually
// resolves to the expected ATS host before it reaches provider.fetch. Returns
// the synthetic entry, or null if the URL will not parse or the host is not canonical.
export function entryOnHost(name, careersUrl, isCanonicalHost) {
  let hostname;
  try {
    ({ hostname } = new URL(careersUrl));
  } catch {
    return null;
  }
  return isCanonicalHost(hostname) ? { name, careers_url: careersUrl } : null;
}

// Each source: the provider module that does the fetching, plus how to turn a
// dataset entry into a synthetic PortalEntry the provider can detect/fetch.
const SOURCES = {
  greenhouse: {
    provider: greenhouse,
    // Whole directory behind one host that throttles a long sweep — see
    // GREENHOUSE_CONCURRENCY.
    concurrency: GREENHOUSE_CONCURRENCY,
    stopOn429: true,
    dataset: `${DATASET_BASE}/greenhouse_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://job-boards.greenhouse.io/${slug}`, h => h === 'job-boards.greenhouse.io')
      : null,
  },
  lever: {
    provider: lever,
    // Whole directory behind one host — see SINGLE_HOST_CONCURRENCY.
    concurrency: SINGLE_HOST_CONCURRENCY,
    dataset: `${DATASET_BASE}/lever_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://jobs.lever.co/${slug}`, h => h === 'jobs.lever.co')
      : null,
  },
  ashby: {
    provider: ashby,
    // Whole directory behind one host — see SINGLE_HOST_CONCURRENCY.
    concurrency: SINGLE_HOST_CONCURRENCY,
    dataset: `${DATASET_BASE}/ashby_companies.json`,
    toEntry: (slug) => SLUG_RE.test(String(slug))
      ? entryOnHost(String(slug), `https://jobs.ashbyhq.com/${slug}`, h => h === 'jobs.ashbyhq.com')
      : null,
  },
};

// ── CLI args ────────────────────────────────────────────────────────

const KNOWN_FLAGS = ['--since', '--limit', '--ats', '--dry-run', '--json', '--resume-if-compatible', '--help', '-h'];

// Flags that consume the next argv token as a value (space-separated form —
// the `--flag=value` form is self-contained and never needs this).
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
 * Parse and validate `--since <days>`. A malformed operand is an error and never
 * a silent default: the person would believe they searched the days they typed.
 *
 * @param {string[]} args - argv slice.
 * @returns {{days: number|null, error: string|null}} `days` is null when the flag is absent.
 */
export function parseSinceDays(args) {
  // Every occurrence is collected, not just the first match of either form:
  // picking one and ignoring the rest means `--since=7 --since` succeeds while
  // an occurrence with no value goes unread.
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
  // Number.isFinite also rejects Infinity and 1e309, which pass a bare `> 0`
  // test and would yield an -Infinity cutoff (i.e. silently no window).
  if (!Number.isFinite(n) || n <= 0) {
    return { days: null, error: `--since expects a positive number of days, got ${raw == null || raw === '' ? '(no value)' : `"${raw}"`}` };
  }
  // Finite and positive is not enough: 1e300 days lands outside the ±8.64e15ms
  // range a Date can represent, so the derived cutoff is an Invalid Date and
  // toISOString() throws. Reject it here rather than let it surface as an
  // unhandled "Invalid time value" mid-scan.
  if (Number.isNaN(new Date(Date.now() - n * 86_400_000).getTime())) {
    return { days: null, error: `--since ${raw} is too large to express as a date` };
  }
  return { days: n, error: null };
}

export function parseArgs(argv) {
  const args = argv.slice(2);

  // Shared with scan.mjs via
  // engine/lib/cli-flags.mjs. This also fixes a latent ordering bug this
  // script had before the pattern was consolidated: the unrecognized-flag
  // check now runs BEFORE --help, so `--help --bogus` still errors instead
  // of exiting 0 having never looked at `--bogus` (the same ordering
  // a review flagged).
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS });

  const consumed = new Set();
  args.forEach((token, idx) => {
    if (!VALUE_FLAGS.includes(token)) return;
    const next = args[idx + 1];
    if (typeof next === 'string' && !next.startsWith('-')) consumed.add(idx + 1);
  });
  const unexpected = args.find((token, idx) => !consumed.has(idx) && typeof token === 'string' && !token.startsWith('-'));
  // "" is a present argument. A truthiness check treated it as absent and the
  // run selected every source.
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
  // The same rule --since follows: a malformed operand is an error,
  // never a silent default. `Number(...) || Infinity` turned `--limit abc`,
  // `--limit 0`, a typo like `--limit 1O`, and a bare `--limit` into an
  // UNBOUNDED sweep, the slowest and most network-hungry run this script has,
  // while the user believed they had capped it. The pattern alone is not
  // enough: a long enough run of digits passes it and converts to Infinity,
  // the same sweep, so the value must also be a safe integer.
  let limit = Infinity;
  if (hasFlag(args, '--limit')) {
    // Two caps are refused, as two --since windows are: which one applied
    // depended on how each was spelled, not on the order typed.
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

// ── Company list cache (24h TTL) ────────────────────────────────────

// Returns { list, status } where status is:
//   'ok'    — fresh fetch, or a cache entry still within TTL
//   'stale' — network fetch failed; falling back to an expired cache
//   'empty' — no data at all (no cache, fetch failed/non-array)
// The status lets callers (and --json) distinguish a degraded scan from an empty one.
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
        // Cache persistence is best-effort; keep the fresh fetched list.
      }
      return { list: data, status: 'ok' };
    }
  } catch (err) {
    console.error(`⚠️  ${name}: could not download company list — ${err.message}`);
  }
  // Stale cache beats nothing.
  if (existsSync(cacheFile)) {
    try { return { list: JSON.parse(readFileSync(cacheFile, 'utf-8')), status: 'stale' }; } catch { /* fall through */ }
  }
  return { list: [], status: 'empty' };
}

// Date gate for one posting in a reverse (fresh-first) scan:
//   'stale'   — dated, but older than the cutoff → always dropped
//   'undated' — no usable publish date → dropped, and counted
//   'keep'    — dated and within the window
export function classifyPostingDate(job, cutoff) {
  if (job.postedAt && job.postedAt < cutoff) return 'stale';
  if (!job.postedAt) return 'undated';
  return 'keep';
}

// content_filter.rescue_title_misses is not applied here.
// listingMayMatch() below skips a whole board when no title on it matches,
// before any posting body is downloaded; that precheck is what makes a sweep of
// a full public directory affordable, and rescuing title misses would mean
// downloading every board. Say so instead of ignoring the key silently.
export const RESCUE_TITLE_MISSES_IGNORED_WARNING = '⚠️  content_filter.rescue_title_misses is ignored by scan-ats-full.mjs: it skips boards by title before downloading descriptions. Title misses are dropped here as without the key; scan.mjs applies it.';
export function warnRescueTitleMissesIgnored(contentFilter, warn = console.error) {
  if (contentFilter?.rescueTitleMisses === true) warn(RESCUE_TITLE_MISSES_IGNORED_WARNING);
}

// Can this board hold a match? Asked of a provider's cheap listing (titles and
// dates, no posting bodies) before its full fetch. Only the two checks that
// need no body run here, the same ones processJobs() starts with, so a board
// that might match still goes through fetch() and processJobs() unchanged.
// Undated postings count as possible: processJobs() decides them.
export function listingMayMatch(listing, { cutoff, titleFilter, companySlug }) {
  return listing.some(job => job.url && job.title
    && classifyPostingDate(job, cutoff) !== 'stale'
    && titleFilter(job.title, companySlug));
}

// The fetch context for one board: the sweep's own title decision, for a
// provider that pays extra per posting (Greenhouse's detail reads) and can skip a
// title processJobs() drops anyway.
export function entryFetchCtx(sourceCtx, entry, titleFilter) {
  return { ...sourceCtx, titleWanted: (title) => titleFilter(title, entry.name) };
}

// Undated postings on a board the listing ruled out. processJobs() counts
// these into "Undated dropped" before its title filter, so a skipped board
// must report them too, or the pre-check would hide the degraded-scan signal.
export function undatedInListing(listing, cutoff) {
  return listing.filter(job => job.url && job.title
    && classifyPostingDate(job, cutoff) === 'undated').length;
}

// Apply the same user-owned do-not-apply gate as scan.mjs to reverse-scan
// results. Absent/empty blacklist is a no-op. Skips are counted, never silent.
export function filterBlacklistedOffers(offers, blacklist) {
  if (!blacklist || blacklist.size === 0) return { offers, filteredBlacklist: 0 };

  const kept = offers.filter((offer) => !findBlacklistEntry(blacklist, offer.company || '', offer.url));
  return { offers: kept, filteredBlacklist: offers.length - kept.length };
}

// `title_filter` is written for scan.mjs, whose corpus is the curated
// tracked_companies list. That corpus is what makes a broad keyword safe:
// "Backend" at a company you already vetted is a real lead, and dropping it
// costs real roles — so tightening the shared key to protect this sweep is a
// regression for the scanner that actually produces applications.
//
// This sweep removes the corpus and leaves the same keywords carrying the
// whole burden against every public board. Broad keywords then match on a
// scale they were never chosen for, and ordinary English words land as
// unrelated product names: one 38,854-board sweep wrote 426 postings, of
// which 142 passed on "Backend" alone and the rest on Fuel Associate,
// Traffic Anchor, ICP Mass Spec, Principal Mechanical Canister Eng. Across
// 194 distinct companies, one matched a crypto name — a gas-station chain.
//
// Optional `title_filter_full` lets one portals.yml carry a strict profile
// for this sweep and a broad one for scan.mjs. Absent — the default — this
// returns `title_filter` and behaviour is byte-identical to before.
export function resolveTitleFilterConfig(config) {
  return config?.title_filter_full ?? config?.title_filter;
}

// The company-level gate. `title_filter` runs on the wrong axis for a
// reverse sweep: it asks the TITLE to answer both "is this the right role" and
// "is this employer in my industry", and a title cannot answer the second one —
// "Senior Backend Engineer" is character-for-character identical at a Solana
// infrastructure company and at a supermarket chain. scan.mjs never had that
// problem because tracked_companies settles the employer before a title is
// read; the sweep deletes that premise and hands the whole burden to keywords
// that were never chosen for it.
//
// So ask the cheaper question of the board as a whole first, using data already
// paid for — the board is fully in memory before filtering starts, so this
// costs one extra pass over an array and no HTTP request at all.
//
// THRESHOLD IS ONE, and that is measured rather than cautious. Over 546
// postings on 249 boards, raising it does not trade recall for precision, it
// inverts the gate: at two, twelve boards survive and every genuine crypto
// employer is gone, because ten of the twelve qualify on `defi` appearing
// repeatedly inside a Portuguese "Deficiência" or an Ohio "Defiance". A
// repeated false-positive substring is a property of large boards; the real
// finds are single openings at small companies — conduit, ethereum-foundation,
// mesh and ing each had exactly one domain-bearing posting, which is precisely
// the find the sweep exists for.
//
// KNOWN LIMIT: the gate assumes one board is one employer, and an aggregator
// breaks that premise. `jobgether` carried 25 domain-bearing postings among 93
// and so passes at every threshold under every matcher, admitting 68 unrelated
// ones on the strength of its crypto listings. No threshold fixes it — the
// board is simply not an employer. There the gate degrades to today's
// behaviour, which is a bounded failure and one of the reasons the whole
// feature is opt-in.
export function boardInDomain(jobs, domainFilter) {
  return jobs.some(job => job?.title && domainFilter(job.title));
}

// employment_type_filter for scan:full, built from the same predicate scan.mjs
// uses so both scanners read the type one way. `dropped` counts every posting
// the filter removed; `droppedUnknown` is the part of it whose type was missing,
// unrecognized or unreadable by Callback (only possible with include_unknown: false). A malformed
// block throws, as buildEmploymentTypeFilter does.
export function buildEmploymentTypeGate(block, saved = {}) {
  const predicate = buildEmploymentTypeFilter(block);
  const gate = {
    active: block !== undefined && block !== null,
    includeUnknown: block?.include_unknown !== false,
    dropped: Number.isInteger(saved.dropped) ? saved.dropped : 0,
    droppedUnknown: Number.isInteger(saved.droppedUnknown) ? saved.droppedUnknown : 0,
    keeps(job) {
      if (predicate(job.employmentType)) return true;
      gate.dropped++;
      if (!normalizeEmploymentType(job.employmentType)) gate.droppedUnknown++;
      return false;
    },
  };
  return gate;
}

// Sources whose provider reads an employment type from the board. Greenhouse
// leaves it unstated, so include_unknown: false drops everything it returns.
const EMPLOYMENT_TYPE_SOURCES = new Set(['ashby', 'lever']);

// What in this run would lose every posting to include_unknown: false.
export function sourcesWithoutEmploymentType(gate, sources) {
  if (!gate?.active || gate.includeUnknown) return [];
  return sources.filter((n) => !EMPLOYMENT_TYPE_SOURCES.has(n));
}

/**
 * Whether a match may claim its listing identity now. Not when the blacklist
 * drops it at the end of the run: scan.mjs rejects such a posting before its
 * dedup check, so it never claims the identity and an allowed URL of the same
 * posting is saved.
 */
function identityClaimable(offer, blacklist) {
  return !findBlacklistEntry(blacklist, offer.company || '', offer.url);
}

/**
 * The sweep's dedup check for one match, under the rule scan.mjs applies
 * (isOfferSeen / markOfferSeen). A seen URL or listing identity is a
 * duplicate; a seen URL whose history row may hold this listing (no
 * listing_key, or the same one; never a skipped_expired row) also claims the
 * listing identity, so a later alias stays a duplicate.
 *
 * @returns {boolean} true when the match is new and was marked seen
 */
export function claimSweepOffer(job, seenUrls, { identityPromotableUrls = null, claimIdentity = true } = {}) {
  refreshListingKey(job);
  if (isOfferSeen(job, seenUrls, identityPromotableUrls)) return false;
  markOfferSeen(job, seenUrls, { includeIdentity: claimIdentity });
  return true;
}

/** Keep one posting, with where it came from and what later checks need to know. */
function keepOffer(job, source, sink, workplacePolicy) {
  sink.push({ ...job, ...(workplacePolicy ? { geographyEvidence: captureWorkplaceEvidence(job) } : {}), source, dateStatus: job.postedAt ? 'dated' : 'unknown' });
}

// ── Parallel fetch with concurrency limit ───────────────────────────

// One company's whole fetch may not exceed this — even with per-request
// timeouts in _http.mjs, an unforeseen hang (DNS, a provider bug) must cost
// one company, not freeze a worker slot for the rest of a 12k-company sweep.
const COMPANY_TIMEOUT_MS = 5 * 60_000;

// Run one board's unit of work.
// The watchdog races the board's work against a timer, and on timeout it
// aborts the board's AbortController. That signal rides in the abort
// scope, so every request the board issues folds it into its own timeout: a
// timed-out board stops issuing requests and retries at once, instead
// of paginating on in the background until it finishes on its own — which kept
// the process alive minutes past its own summary and burned a 4-attempt retry
// on every abandoned request.
// Time the board spends waiting for a host-pacing slot does not count against
// timeoutMs: the scope carries a pace meter, and the watchdog moves its
// deadline by what the meter holds. Under a sustained throttle a queued board
// therefore still sends its requests, gets its own 429 and extends the streak
// that parks the source, instead of timing out first as an ordinary failure.
// The deadline stays finite: every hold ends and lets at least one queued
// request through (engine/providers/_host-pacing.mjs), and a board makes a bounded
// number of attempts.
export function boardScope(label, timeoutMs, fn) {
  const controller = new AbortController();
  const paceMeter = createPaceMeter();
  const run = () => withTimeout(fn(), timeoutMs, label, () => controller.abort(), () => paceMeterWaitedMs(paceMeter));
  return withAbortScope(controller.signal, run, paceMeter);
}

/**
 * Race `promise` against `ms`. `extraMs`, if given, is read each time the timer
 * fires: while it has grown, the deadline moves out by it and the timer waits
 * again (boardScope passes the board's host-pacing wait this way).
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
      // Checked before claiming an index, so a stopped run leaves `next` where
      // the unclaimed work starts and onItemDone's resumeAt stays truthful.
      if (shouldStop && shouldStop()) return;
      const idx = next++;
      inFlight.add(idx);
      try {
        await fn(items[idx], idx);
      } finally {
        inFlight.delete(idx);
        done++;
        // Lowest not-yet-finished index: everything below it is complete, so
        // a resumed run can restart exactly here without skipping work.
        const resumeAt = inFlight.size ? Math.min(...inFlight) : next;
        if (onItemDone) onItemDone({ done, resumeAt });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
}

// ── Main ────────────────────────────────────────────────────────────

// A provider can hand back an unparseable postedAt; new Date(bad).toISOString()
// throws on an invalid Date, which in the SIGTERM partial path would abort the
// whole dump and lose every collected offer. Degrade one bad value to null.
function isoDay(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** Whether a checkpoint cannot be continued under this run's settings. Says so, since the sweep then starts fresh. */
function resumeRejected(cp, opts, filters) {
  const changed = changedFilterKeys(cp, filters);
  const why = [checkpointMismatch(cp, opts), changed.length > 0 && `portals.yml ${changed.join(', ')}`].filter(Boolean).join('; ');
  if (!why) return false;
  console.error(`⚠️  Checkpoint at ${CHECKPOINT_PATH} does not match this run (${why}). Starting a fresh sweep. The checkpoint will be overwritten.`);
  return true;
}

// Set when main() settles (see exitWhenDrained at the end of this file). From
// then on, the --json SIGTERM handler in main() leaves the result as it is.
let mainSettled = false;

async function main() {
  const opts = parseArgs(process.argv);
  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found. Run onboarding first — the reverse scan reuses its title_filter/location_filter.');
    process.exit(1);
  }
  const config = loadYaml(readFileSync(PORTALS_PATH, 'utf-8'));
  const filters = filterFingerprints(config);
  // A portals.yml key this sweep does not read would otherwise vanish without a
  // word: the user set a filter and the run behaves as if it were not
  // there. filterFingerprints() above is what this path actually applies.
  const ignoredScanSettings = ignoredSettings(config, 'scan-ats-full.mjs');
  warnIgnoredSettings(ignoredScanSettings, 'scan-ats-full.mjs');
  let checkpoint = loadCheckpoint();
  if (checkpoint && !opts.resumeIfCompatible) {
    if (!opts.dryRun) console.error(`⚠️  Unfinished sweep checkpoint found at ${CHECKPOINT_PATH} — pass --resume-if-compatible to continue it; this fresh run will overwrite it.`);
    checkpoint = null;
  } else if (checkpoint && resumeRejected(checkpoint, opts, filters)) {
    checkpoint = null;
  }
  // Resume reuses the ORIGINAL cutoff so the date window stays consistent
  // across the interruption instead of silently sliding forward. A discarded
  // checkpoint resets this below to the current --since window.
  let cutoff = checkpoint ? checkpoint.cutoffMs : Date.now() - opts.sinceDays * 86_400_000;
  // In --json mode, stdout is reserved for the single machine-readable result,
  // so every human-facing line goes to stderr instead.
  const log = opts.json ? (...a) => console.error(...a) : (...a) => console.log(...a);
  // Same rule as `log` above: under --json the counter goes to stderr rather
  // than being dropped. Suppressing it left a sweep with no progress signal on
  // either stream, and `--dry-run --json` has no checkpoint to fall back on
  // (dry runs write no state), so a long run was indistinguishable from a hung
  // one.
  // `--json` consumers parse stderr as newline-delimited lines. The human
  // path overwrites one TTY row with `\r`; converting that to `\n` on stderr
  // puts each progress tick on a line of its own.
  const progress = (s) => {
    if (opts.json) process.stderr.write(String(s).replace(/\r$/, '\n'));
    else process.stdout.write(s);
  };

  // One request budget for every Greenhouse board, which are all read from one
  // API host (see GREENHOUSE_CONCURRENCY); portals.yml `host_pacing.greenhouse`
  // can change its rate, as in scan.mjs. CALLBACK_HOST_PACING=0 turns pacing off.
  if (process.env.CALLBACK_HOST_PACING !== '0') {
    configureHostPacing(config?.host_pacing, { warn: (m) => console.error(`⚠️  ${m}`), only: ['greenhouse'] });
  }

  const fullTitleFilterConfig = resolveTitleFilterConfig(config);
  // title_filter_overrides is independent of title_filter_full: it broadens
  // the net for specific companies on top of whichever title filter config
  // (title_filter or title_filter_full) this run is already using.
  const titleFilterOverrides = buildTitleFilterOverrides(config?.title_filter_overrides);
  const titleFilter = buildTitleFilterWithOverrides(fullTitleFilterConfig, titleFilterOverrides);
  const locationFilter = buildLocationFilter(config?.location_filter);
  // Same content_filter (incl. by_title_keyword scoping) scan.mjs applies. Built once here from the same portals.yml config.
  const contentFilter = buildContentFilterOrExit(config?.content_filter);
  warnRescueTitleMissesIgnored(contentFilter);
  // Opt-in, and the opt-in IS the key: `domain_filter` does not exist in any
  // portals.yml written before this feature, so every existing install keeps
  // its exact behaviour and nobody loses a board without having asked for the
  // gate. buildDomainFilter returns null for an absent or empty list, which is
  // why the summary can tell "off" from "on and nothing was skipped".
  // A bare `word:`/`stem:` would build a gate that matches nothing and drops
  // every complete board, so refuse to start rather than sweep blind.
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
  // Same block scan.mjs reads. A malformed one stops the sweep before any
  // request: a typo in `allow` would otherwise drop every posting of the
  // type it meant to keep.
  let employmentTypeGate;
  try {
    employmentTypeGate = buildEmploymentTypeGate(config?.employment_type_filter, {
      dropped: checkpoint?.counters?.droppedEmploymentType,
      droppedUnknown: checkpoint?.counters?.droppedEmploymentTypeUnknown,
    });
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  {
    const blind = sourcesWithoutEmploymentType(employmentTypeGate, opts.ats);
    if (blind.length > 0) {
      console.error(`⚠️  employment_type_filter.include_unknown is false, and ${blind.join(', ')} state${blind.length === 1 ? 's' : ''} no employment type: every posting from ${blind.length === 1 ? 'that source' : 'those sources'} will be dropped.`);
    }
  }
  log(`Reverse ATS scan — ats: ${opts.ats.join(', ')} | since ${opts.sinceDays}d${opts.limit < Infinity ? ` | limit ${opts.limit}/ats` : ''}${domainFilter ? ' | domain gate' : ''}${opts.dryRun ? ' | DRY RUN' : ''}`);

  // extraTokensFor: `listingKey` is a history row's provider listing identity,
  // the token scan.mjs matches a posting on when its URL changed; scan.mjs and
  // this sweep share the history, so each needs the other's identities.
  // scanHistoryPolicy: the recheck window scan.mjs applies to the same history.
  const { seen: seenUrls, identityPromotableUrls } = loadSeenUrls(scanHistoryPolicy(config), {
    extraTokensFor: (_url, _portal, listingKey) => (listingKey ? `listing:${listingKey}` : null),
  });
  const blacklist = loadBlacklist();
  const ctx = {
    ...makeHttpCtx(),
    // A provider's per-board notes (providerInfo) are not printed: a full sweep
    // produced thousands of them, burying the lines that need a look. Warnings
    // are not routed here and always print.
    info: () => {},
  };
  // The LOCAL calendar day, not the UTC one. This value lands in
  // scan-history.tsv's first_seen, which shouldDedupScanHistoryRow measures the
  // recheck window against using the local day. Stamping it in UTC put
  // the two sides of that comparison on different clocks.
  const date = localToday();

  // Same defensive default as completedSources/counters below: a version-1
  // checkpoint that lost its offers array degrades to an empty resume instead
  // of throwing.
  //
  // Minus the matches this data root already holds. A sweep the resolver
  // breaker stopped saves its matches AND keeps its checkpoint (so a resume can
  // finish the source), so by the time the next run reads them they are already in
  // pipeline.md and scan-history: seeding them again appended every one a
  // second time at this run's persist step. A match from a run that died
  // before persisting is in neither file, so it is not in seenUrls and stays.
  // Each kept match is marked seen, so the overlap a resume scans again does
  // not add it twice.
  //
  // The company list is not known when settings and filters are checked. A
  // resume has to drop the checkpoint before its offers and counters are
  // copied. The list compared here is the list the sweep uses for that source.
  /** @type {{ name: string, loaded: { list: any[], status: string } } | null} */
  let comparedList = null;
  const currentSource = checkpoint?.current?.name;
  if (currentSource && Object.hasOwn(SOURCES, currentSource)) {
    const loaded = await loadCompanyList(currentSource, SOURCES[currentSource].dataset);
    comparedList = { name: currentSource, loaded };
    // A failed download with no cache is an empty list. That is not a new
    // dataset. Comparing it discards the checkpoint, and the empty sweep
    // then deletes the file and its unsaved offers.
    if (loaded.status === 'empty' && checkpoint.current.datasetLen > 0) {
      console.error(`⚠️  ${currentSource}: company list unavailable, so the checkpoint at ${CHECKPOINT_PATH} is unchanged.`);
      process.exit(1);
    }
    if (datasetChanged(checkpoint.current, loaded.list)) {
      console.error(`⚠️  Checkpoint at ${CHECKPOINT_PATH} does not match this run (${currentSource} company list). Starting a fresh sweep. The checkpoint will be overwritten.`);
      checkpoint = null;
      // Nor are its employment-type drop counts: they belong to a sweep that is gone.
      employmentTypeGate.dropped = 0;
      employmentTypeGate.droppedUnknown = 0;
      // The discarded sweep's cutoff is not this run's --since window.
      cutoff = Date.now() - opts.sinceDays * 86_400_000;
    }
  }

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
  let droppedContent = cc.droppedContent || 0;
  let capHit = false;
  // Skipped boards are COUNTED, never silent. The gate's real failure mode is a
  // term missing from the domain list, and a missing term costs a whole board —
  // so the run has to say how much it declined to look at.
  let domainGatedBoards = cc.domainGatedBoards || 0;
  let domainGatedPostings = cc.domainGatedPostings || 0;
  const datasetStatus = {};

  // Graceful stop for a caller that SIGTERMs us when its scan budget elapses.
  // A full sweep only prints its result
  // at the very end, so a plain kill loses everything found so far. In --json mode
  // we instead flush the matches collected up to this point as a well-formed but
  // PARTIAL result (`stoppedEarly: true`) so the caller can still surface those
  // roles. A plain run gets its own handler below.
  // spawnSync with a timeout drops the JSON this handler writes to stdout.
  // Live deltas for the partial (stoppedEarly) report, so a mid-source SIGTERM
  // reports the work ACTUALLY done. totalCompaniesScanned is bumped by a whole
  // source's planned entries up front, and its errors fold into totalErrors only
  // once it finishes. The handler and the checkpoint both read stoppedScanCounts.
  let writeStopCheckpoint = () => false;
  let flushBoardStores = () => {};
  const restingCounters = () => ({ totalCompaniesScanned, totalErrors, totalRateLimitedBoards });
  let liveCounters = restingCounters;
  if (opts.json) {
    let flushed = false;
    process.on('SIGTERM', () => {
      // Once main() has settled, its complete result or its error is already
      // out, the exit code is set, and the process is only waiting for its
      // event loop to drain. A partial result then would be a second JSON
      // document after the complete one and, without --dry-run, would save the
      // same roles again. The handler returns instead of being removed: with no
      // listener, the signal would kill the process, and the web's scheduled
      // runner counts only exit 0 as a finished sweep.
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
          // The stop write is the resume point. If it fails, a checkpoint
          // already on disk still lets the next run continue. With neither,
          // the report must not promise a resume.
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
            ...(o.geographyEvidence ? { geographyEvidence: o.geographyEvidence } : {}),
            postedAt: isoDay(o.postedAt),
            dateStatus: o.dateStatus || (o.postedAt ? 'dated' : 'unknown'),
            source: o.source,
          }));
          const live = liveCounters();
          // What a pending rewind will fetch again is not part of this result.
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
            postingsDroppedEmploymentType: employmentTypeGate.dropped - back('droppedEmploymentType'),
            postingsDroppedEmploymentTypeUnknown: employmentTypeGate.droppedUnknown - back('droppedEmploymentTypeUnknown'),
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
    // A plain run (a terminal, cron, or a systemd unit with a time limit) had no
    // handler, so SIGTERM or Ctrl-C lost every match since the last periodic
    // checkpoint. Write the resume point and the dead-board memory, save the
    // matches found so far, and exit nonzero so the run reads as interrupted.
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
    droppedNoDate, droppedContent,
    droppedEmploymentType: employmentTypeGate.dropped,
    droppedEmploymentTypeUnknown: employmentTypeGate.droppedUnknown,
    domainGatedBoards, domainGatedPostings,
  });
  // Sources stopped by a sustained throttle, each with its resume record (see
  // SUSTAINED_429_LIMIT). A resumed checkpoint's entries stay here until their
  // source runs again, so a stop in an earlier source does not lose them.
  const parkedSources = new Map(Object.entries(checkpoint?.parked || {}));
  // The resumed checkpoint's `current` belongs to a source that has not run
  // again yet. A parked source earlier in the order runs first and writes its
  // own `current`, so the record is carried in `parked` until its source runs;
  // an interrupted run then still resumes that source from its offset.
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

  // Per-job filter chain for one board. `count` keeps the board's own share of
  // each counter, which a rewind takes off again.
  const processJobs = (jobs, sourceName, companySlug, count) => {
    for (const job of jobs) {
      if (!job.url || !job.title) continue;
      // Confirmed-stale postings are always dropped. Undated postings are
      // dropped (a reverse scan targets *fresh* roles) but COUNTED so
      // callers see the gap.
      const dateClass = classifyPostingDate(job, cutoff);
      if (dateClass === 'stale') continue;
      if (dateClass === 'undated') { droppedNoDate++; count('droppedNoDate'); continue; }
      if (!titleFilter(job.title, companySlug)) continue;
      // job.url is passed so the location filter can fall back to the URL's own
      // location segment when the provider reports a rolled-up "N Locations" string;
      // job.title so a title-stated remote role survives a city-only location.
      if (!locationFilter(job.location, job.url, job.title, job)) continue;
      if (!contentFilter(job.description, matchedTitleKeywords(job.title, fullTitleFilterConfig))) { droppedContent++; count('droppedContent'); continue; }
      if (!employmentTypeGate.keeps(job)) {
        count('droppedEmploymentType');
        if (!normalizeEmploymentType(job.employmentType)) count('droppedEmploymentTypeUnknown');
        continue;
      }
      if (!claimSweepOffer(job, seenUrls, { // intra-scan dedup too
        identityPromotableUrls, claimIdentity: identityClaimable(job, blacklist),
      })) continue;
      keepOffer(job, `${sourceName}-full`, newOffers, config?.location_filter?.workplace_policy);
    }
  };

  // Run-level, because resolverOutage below is per-source and long out of
  // scope by the time the checkpoint's fate is decided at the end of main().
  let stoppedByOutage = false;
  // True only when the outage branch's own write succeeded. A failed write
  // must not be reported as a resume point.
  let outageCheckpointWritten = false;

  for (const name of opts.ats) {
    const source = SOURCES[name];
    // Stats are accumulated BEFORE the completed-source
    // skip: on a resume a source finished before the checkpoint was written
    // still contributed its companies to the sweep, so it must still count
    // toward the availability / cap figures the final report and --json output
    // show. Reading its list again is cheap, since the list comes from the 24h
    // directory cache.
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
    // This source runs now; whatever it leaves behind is written afresh below.
    parkedSources.delete(name);
    carriedCurrent.delete(name);
    if (resumeRecord && datasetChanged(resumeRecord, list)) {
      // Only a parked source gets here: `current` was compared before the
      // sweep. A failed download with no cache is an empty list, not a new
      // dataset: the source stays parked for a later run instead of finishing
      // on nothing.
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
    // Local indices of the boards in the current run of 429s, and what each
    // board added to the counts; see rateLimitRewind().
    const rateLimitStreak = new Set();
    const boardTallies = new Map();
    // Undo for every write to the dead-board list of this pass, oldest first:
    // the board's local index and the restorer.
    const boardUndos = [];
    let rewound = false;
    const endRateLimitStreak = () => {
      consecutive429 = 0;
      // Once the breaker has tripped, the streak is what the rewind needs: a
      // board still in flight that succeeds must not erase it.
      if (!resolverOutage) rateLimitStreak.clear();
    };
    let stopReason = 'dns';
    // The rewind a tripped breaker still owes. It is applied once the boards in
    // flight return, so a stop or a periodic write before then works it out
    // here and writes the rewound state without touching the live one.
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
    // The board whose failure tripped the breaker. `name` is only the ATS
    // vendor, and the resume offset is only a position — neither tells the user
    // which board to try by hand once the resolver is back.
    let resolverOutageCompany = null;
    // Latest progress reported by parallelEach. It computes both on every item
    // but keeps neither, and a run stopped mid-source needs them after the
    // call returns to checkpoint where it actually stopped.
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
      // The other counts are named as their tallies are.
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
      // Only a source that can park is ever rewound, so only it keeps tallies.
      const tally = {};
      if (source.stopOn429) boardTallies.set(idx, tally);
      const count = (key, n = 1) => { tally[key] = (tally[key] || 0) + n; };
      if (shouldSkipDeadBoard(deadBoards, name, deadBoard)) {
        deadBoardsSkipped++;
        count('deadSkipped');
        return;
      }
      // Taken right before each write, not before the fetch: a board listed
      // twice may be recorded by the other copy while this one is in flight.
      const undoDeadBoard = () => {
        if (source.stopOn429) boardUndos.push([idx, boardRestorer(deadBoards, name, deadBoard)]);
      };
      try {
        // The whole per-company unit runs inside one watchdog.
        await boardScope(`${name}/${entry.name}`, COMPANY_TIMEOUT_MS, async () => {
          // Most boards in a public directory hold nothing the title filter
          // wants; where the provider can list a board cheaply, find that out
          // before downloading every posting body.
          if (typeof source.provider.fetchListing === 'function') {
            const listing = await source.provider.fetchListing(entry, ctx);
            if (!listingMayMatch(listing, { cutoff, titleFilter, companySlug: entry.name })) {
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
          const jobs = await source.provider.fetch(entry, entryFetchCtx(ctx, entry, titleFilter));
          undoDeadBoard();
          recordBoardResult(deadBoards, name, deadBoard, 200);
          endRateLimitStreak();
          consecutiveResolverFailures = 0;
          // Ahead of processJobs: the board as a whole is asked first.
          if (domainFilter && !boardInDomain(jobs, domainFilter)) {
            domainGatedBoards++;
            domainGatedPostings += jobs.length;
            count('domainGatedBoards');
            count('domainGatedPostings', jobs.length);
            return;
          }
          processJobs(jobs, name, entry.name, count);
        });
      } catch (err) {
        // Mostly defunct boards in the public dataset: expected noise, so they
        // are counted, not named.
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
        // A dead board and a dead resolver look identical one at a time; only
        // the *consecutive* run tells them apart, so any non-resolver outcome
        // resets the count.
        if (isResolverFailure(err)) {
          // Record only the first board past the limit: in-flight boards keep
          // failing after the flag is set, and the last of them is not the one
          // that tripped it.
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
    // A source parked for a throttle resumes from the first board of the 429
    // streak, not past it; see rateLimitRewind().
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
      droppedContent -= back('droppedContent');
      employmentTypeGate.dropped -= back('droppedEmploymentType');
      employmentTypeGate.droppedUnknown -= back('droppedEmploymentTypeUnknown');
      domainGatedBoards -= back('domainGatedBoards');
      domainGatedPostings -= back('domainGatedPostings');
      // Newest first: a board listed twice has two records, and the older one
      // holds the row from before this pass, so it has to run last.
      for (const [index, restore] of boardUndos.reverse()) if (index >= resumeAt) restore();
      rewound = true;
      lastResumeAt = resumeAt;
      lastDone = Math.min(lastDone, resumeAt);
    }
    // parallelEach reports a completed callback even when a retired board was
    // skipped, so remove those entries from the live scan total after the
    // source pass. The retired count remains visible separately.
    totalCompaniesScanned -= deadBoardsSkipped;
    // An outage leaves a tail nobody contacted; it was counted up front.
    if (resolverOutage) totalCompaniesScanned -= entries.length - lastDone;
    totalErrors += errors;
    totalRateLimitedBoards += rateLimitedBoards;
    totalRetiredBoardsSkipped += deadBoardsSkipped;
    if (!opts.dryRun) flushBoardStores();
    if (resolverOutage) {
      // Deliberately before completedSources/checkpoint: this source did NOT
      // finish, and marking it done would make a resume skip the rest of it.
      // Pin the resume point here rather than leaving the last periodic write
      // to stand for it. That one fires every CHECKPOINT_EVERY companies, so
      // it can be up to 500 boards behind where the breaker actually stopped —
      // and a resume would replay all of them against the host that just
      // refused.
      const resumePoint = { name, resumeAt: startAt + lastResumeAt, datasetLen: list.length, datasetHash };
      const parking = stopReason === 'rate-limit';
      // A throttle belongs to this source's host, so the sweep parks the
      // source and goes on with the next one. A refusing resolver fails every
      // host alike, so it still stops the run.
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
        // Only claim resumability when a checkpoint actually exists: --dry-run
        // writes none, and a failed write (ENOSPC, read-only volume) leaves at
        // best the last periodic checkpoint — nothing at the offset named here.
        if (checkpointWritten) log(`     Rerun with --resume-if-compatible later to continue ${name} from company ${resumePoint.resumeAt}.`);
        continue;
      }
      log(`\n  ⛔ stopped ${name}/${resolverOutageCompany}: ${RESOLVER_FAILURE_LIMIT} consecutive DNS failures.`);
      log(`     Your resolver is refusing queries — it may be rate-limiting this host.`);
      log(`     Lower CONCURRENCY, raise the resolver's per-client limit, or set`);
      log(`     CALLBACK_NO_DNS_CACHE=1 only if you know the cache is at fault.`);
      if (checkpointWritten) log(`     Rerun with --resume-if-compatible once the resolver recovers — checkpointed at company ${resumePoint.resumeAt} of ${name}.`);
      break;
    }
    completedSources.add(name);
    // Source finished and folded into the totals. A stop between sources
    // reports those totals, not this source's slice a second time.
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
  // Reported whenever the gate RAN, including when it skipped nothing: a zero
  // there is the useful reading that the domain list admitted every board, and
  // silence would be indistinguishable from the gate being off.
  if (domainFilter) {
    log(`Domain-gated boards: ${domainGatedBoards} skipped, ${domainGatedPostings} posting${domainGatedPostings === 1 ? '' : 's'} never filtered`);
  }
  // A paced sweep is slower on purpose. Say so, or the operator reads the
  // wall-clock time as a hang.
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
  if (droppedContent) log(`Content-filtered:   ${droppedContent}`);
  if (employmentTypeGate.dropped) {
    log(`Employment-type filtered: ${employmentTypeGate.dropped}${employmentTypeGate.droppedUnknown ? ` (${employmentTypeGate.droppedUnknown} with an unrecognized or unreadable employment type)` : ''}`);
  }
  log(`New matches:        ${offers.length}`);

  if (offers.length) {
    log('\nNew offers:');
    for (const o of offers) {
      const posted = o.postedAt ? new Date(o.postedAt).toISOString().slice(0, 10) : 'n/a';
      log(`  + [${o.source}] ${posted} | ${o.company} | ${o.title} | ${o.location || 'N/A'}\n    ${o.url}`);
    }
  }

  // Persist (unless dry-run, or nothing to save).
  let saved = false;
  if (offers.length && !opts.dryRun) {
    await appendToPipeline(offers);
    await appendToScanHistory(offers, date);
    saved = true;
    log(`\nResults saved to ${PIPELINE_PATH} and data/scan-history.tsv`);
  }

  // Sweep completed — the checkpoint's job is done. A run the breaker stopped, or
  // one with a parked source, did NOT complete: deleting here would destroy its
  // resume point.
  if (!opts.dryRun && !stoppedByOutage && !parkedNames.length) {
    const cpStat = lstatSync(CHECKPOINT_PATH, { throwIfNoEntry: false });
    if (cpStat && !cpStat.isSymbolicLink()) unlinkSync(CHECKPOINT_PATH);
  }

  // The authoritative machine-readable result: lets a caller (e.g. the web)
  // tell a *degraded* scan (capped / stale dataset / undated dropped) apart
  // from a genuinely *empty* one. In --json mode stdout carries ONLY this.
  if (opts.json) {
    process.stdout.write(JSON.stringify({
      date,
      sources: opts.ats,
      resumed: Boolean(checkpoint),
      sinceDays: opts.sinceDays,
      companiesAvailable: totalCompaniesAvailable,
      companiesScanned: totalCompaniesScanned,
      capHit,
      // Nothing could be reached any more, so the sweep did not finish its
      // sources, and a checkpoint is waiting for the next run.
      stoppedByOutage,
      outageCheckpointWritten,
      // Sources a sustained throttle parked; the sweep went on with the rest, and
      // a checkpoint is waiting for these.
      parkedSources: parkedNames,
      datasetStatus,
      postingsKept: offers.length,
      postingsDroppedNoDate: droppedNoDate,
      postingsFilteredBlacklist: filteredBlacklist,
      postingsDroppedContent: droppedContent,
      postingsDroppedEmploymentType: employmentTypeGate.dropped,
      postingsDroppedEmploymentTypeUnknown: employmentTypeGate.droppedUnknown,
      unreachableBoards: totalErrors,
      rateLimitedBoards: totalRateLimitedBoards,
      retiredBoardsSkipped: totalRetiredBoardsSkipped,
      // `domainFilterActive` is not derivable from the two counts: zero skipped
      // boards is equally what an absent domain_filter and a permissive one
      // produce, and a caller comparing two sweeps needs to know which.
      domainFilterActive: Boolean(domainFilter),
      domainGatedBoards,
      domainGatedPostings,
      dnsPacing: { delayed: pacing.delayed, waitedMs: Math.round(pacing.waitedMs) },
      // portals.yml settings this sweep ignored because it does not read them
      // while another scan path does. Absent when nothing is ignored,
      // so a payload for a plain portals.yml stays what it was.
      ...(ignoredScanSettings.length ? { ignoredSettings: ignoredScanSettings } : {}),
      saved,
      offers: offers.map(o => ({
        company: o.company,
        title: o.title,
        url: o.url,
        location: o.location || null,
        ...(o.geographyEvidence ? { geographyEvidence: o.geographyEvidence } : {}),
        postedAt: o.postedAt ? new Date(o.postedAt).toISOString().slice(0, 10) : null,
        dateStatus: o.dateStatus || (o.postedAt ? 'dated' : 'unknown'),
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

// Only run main() when invoked directly, not when imported by tests.
if (isMainModule(import.meta.url)) {
  // Once main() settles, set the exit code and let the process end on its own
  // when the event loop drains. On Windows, calling process.exit() right away
  // made the run abort: Node 23 and later assert in libuv when process.exit()
  // runs right after a request, until the fix in 24.20.0 and 26.7.0
  // (nodejs/node#56645), and the run ends with a crash code instead of 0 or 1.
  // Measured 2026-11-13 on Node 24.14.1 with --limit 3 --dry-run: a Greenhouse
  // sweep aborted 4 times out of 4, and so did one that failed after the sweep;
  // an Ashby sweep aborted 3 times out of 4.
  //
  // The timer keeps an earlier change's guarantee: if something still holds the loop open
  // after the summary (a keep-alive socket, or a request aborting just as the
  // summary prints), the process exits anyway after EXIT_BACKSTOP_MS. unref()
  // keeps the timer itself from holding the process open, so a run whose loop
  // drains never waits for it.
  const EXIT_BACKSTOP_MS = 5_000;
  const exitWhenDrained = (code) => {
    mainSettled = true;
    process.exitCode = code;
    setTimeout(() => {
      // Exit from a write-completion callback, queued after whatever is already
      // buffered, so a piped summary flushes first. `writableLength > 0` is not a
      // reliable "wait for drain" signal — `drain` only fires for a write that
      // returned false (past the high-water mark), so bytes queued below it would
      // never drain and the process would hang (the opposite of the intent).
      process.stdout.write('', () => process.exit(code));
    }, EXIT_BACKSTOP_MS).unref();
  };
  main()
    .then(() => exitWhenDrained(0))
    .catch(err => {
      console.error('Fatal:', err.message);
      exitWhenDrained(1);
    });
}
