#!/usr/bin/env node
/**
 * company-history.mjs — Per-Company Evidence-Card Aggregator for Callback
 *
 * READ-ONLY. Never writes a file. Joins the tracker (data/applications.md),
 * follow-ups (data/follow-ups.md), and scan-history (data/scan-history.tsv)
 * per company, and renders an evidence card per company covering two
 * independent axes:
 *
 *   - responsiveness: has THIS company ever responded to you, or gone silent
 *     on an Applied row past the silence window? A rejection counts as a
 *     response — it is an answer, not silence.
 *   - postingChurn: does this company repost the same role repeatedly
 *     (evergreen requisition / re-opened search), per detect-reposts.mjs?
 *     "The same role, later" is the whole claim: a company running several
 *     openings side by side — one per city, country, language or segment — is
 *     not reposting, and detect-reposts.mjs enforces that with a minimum span
 *     and a title-identity rule. Before it did, this axis reported
 *     `reposts-detected` for companies that had never reposted anything.
 *
 * This script deliberately reports FACTS, not verdicts. It never uses the
 * words "ghost"/"ghosted" or "risk" — high-volume inboxes, evergreen
 * requisitions, re-opened searches, and the candidate's own unlogged
 * responses all produce the same raw signals as genuine silence, so the
 * card lists evidence and lets the human judge it.
 *
 * Sources (each optional; a missing file degrades gracefully, never crashes):
 *   - tracker:       resolveTrackerPath() -> data/applications.md
 *   - follow-ups:    data/follow-ups.md
 *   - scan-history:  data/scan-history.tsv (-> detectReposts clusters)
 *   - status-log:    status-log.tsv next to the tracker, for the date a row
 *                     became Applied
 *
 * Run: node engine/company-history.mjs                    (JSON to stdout)
 *      node engine/company-history.mjs --summary           (human-readable cards)
 *      node engine/company-history.mjs --company "Acme"    (single-card lookup)
 *      node engine/company-history.mjs --input company.json (same lookup, name from a JSON file)
 *      node engine/company-history.mjs --silence-window 21 (override default window)
 *      node engine/company-history.mjs --include-stale     (include >365d-old facts in labels)
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadYaml } from './lib/yaml-document.mjs';

import { parseScanHistory, detectReposts, companyKey, loadAggregatorCompanies, isKeyLookup } from './detect-reposts.mjs';
import { normalizeCompanyName, extractCjkLegalForms, hasConflictingCjkLegalForm } from './invite-match.mjs';
import { normalizeCompany, resolveTrackerPath, companiesMatchIgnoringCorporateForm } from './tracker-utils.mjs';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { localToday } from './lib/local-today.mjs';
import { validateFlags, flagValue, hasFlag } from './lib/cli-flags.mjs';
import {
  parseFollowups,
  parseAppliedDate,
  parseDate,
  daysBetween,
  normalizeStatus,
  statusLogAppliedDates,
} from './followup-cadence.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCallbackRoot } from './path-resolver.mjs';

const CALLBACK = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_ROOT = getCallbackRoot();

const DEFAULT_STALE_AFTER_DAYS = 365;
const DEFAULT_SILENCE_WINDOW_DAYS = 28;

// Statuses that count as "the company answered" — a rejection IS an answer, and
// a hire is the strongest answer of all (omitting it once labelled a company
// that hired you 'no-history', or 'silent-on-you' against other quiet rows).
const RESPONDED_STATUSES = new Set(['responded', 'assessment', 'interview', 'offer', 'hired', 'rejected']);
const OUTCOME_LABELS = { responded: 'Responded', assessment: 'Assessment', interview: 'Interview', offer: 'Offer', hired: 'Hired', rejected: 'Rejected' };

const EXPLANATION_LINE =
  'high-volume inboxes, evergreen requisitions, re-opened searches, and your own unlogged responses ' +
  'all produce these patterns — facts, not verdicts';

// Why the churn axis is empty here. Without this the card would look like a
// company that was checked and came back clean, which is a different claim.
const AGGREGATOR_LINE =
  'marked `aggregator: true` in portals.yml — a multi-employer board, so the same title is a ' +
  'different employer\'s job; posting churn was not evaluated for this company, not found absent';

// Locale-independent company ordering. A bare String.localeCompare() sorts by
// the host's default locale, so the ordering could differ between machines;
// pin the collator to 'en' so the output is byte-for-byte deterministic
// everywhere. Reused by both the JSON card ordering and the summary tiebreaker.
const companyCollator = new Intl.Collator('en');
const compareCompany = (a, b) => companyCollator.compare(String(a), String(b));

// --- CLI args ---
const KNOWN_FLAGS = ['--summary', '--company', '--input', '--silence-window', '--include-stale', '--scan-history', '--followups', '--help', '-h'];
const VALUE_FLAGS = ['--company', '--input', '--silence-window', '--scan-history', '--followups'];

const USAGE = `Usage:
  node engine/company-history.mjs                       # full JSON evidence cards to stdout
  node engine/company-history.mjs --summary              # human-readable cards
  node engine/company-history.mjs --company "Acme"       # single-card lookup
  node engine/company-history.mjs --input company.json   # single-card lookup, name read from {"company": "..."}; no shell
                                                   # ever sees it, so use this for a name taken from a job posting
  node engine/company-history.mjs --silence-window 21    # override the default silence window (days)
  node engine/company-history.mjs --include-stale        # include facts older than 365d in label computation
  node engine/company-history.mjs --help                 # print this usage block and exit`;

/**
 * The company name from a `--input` JSON file, `{"company": "..."}`.
 *
 * A name taken from a job posting is untrusted text: typed into a shell
 * command, even inside double quotes, `$(...)` and backticks in it still run.
 * Reading it from a file the agent wrote with its file tool keeps the name out
 * of every shell. The name is returned unchanged, so `--input` and `--company`
 * select the same card for the same name.
 *
 * @param {string} file - Path to the JSON file.
 * @returns {string} The company name.
 * @throws {Error} When the file is unreadable, is not JSON, or has no
 *   non-empty string `company`.
 */
export function readCompanyInput(file) {
  let text;
  try {
    text = readFileSync(file, 'utf-8');
  } catch (err) {
    throw new Error(`cannot read --input ${file}: ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON.parse's message quotes the start of the file; keep it out of stderr.
    throw new Error(`--input ${file} is not valid JSON`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)
    || typeof parsed.company !== 'string' || parsed.company.trim() === '') {
    throw new Error(`--input ${file} must hold a JSON object with a non-empty string "company"`);
  }
  return parsed.company;
}

function parseArgs(argv) {
  const args = argv.slice(2);

  // Unknown flags (and a missing operand) are rejected BEFORE --help is
  // answered, so `--help --bogus` still fails. See engine/lib/cli-flags.mjs.
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true });

  // A present-but-empty operand (`--company ""`, `--company=`) would filter to
  // a company that does not exist; the shared guard only covers a missing one.
  for (let idx = 0; idx < args.length; idx += 1) {
    const flag = args[idx];
    if (VALUE_FLAGS.includes(flag) && args[idx + 1] === '') {
      console.error(`Error: ${flag} expects a value.`);
      console.error(USAGE);
      process.exit(1);
    }
    if (VALUE_FLAGS.some(valueFlag => flag === `${valueFlag}=`)) {
      console.error(`Error: ${flag.slice(0, -1)} expects a non-empty value.`);
      console.error(USAGE);
      process.exit(1);
    }
  }

  // --silence-window must be a positive integer, validated before anything
  // runs: a NaN silently falling back to the default hides the user's typo,
  // and a zero/negative window would label every application silent.
  const silenceWindowArg = flagValue(args, '--silence-window');
  if (silenceWindowArg !== undefined
    && (!/^[1-9]\d*$/.test(silenceWindowArg) || !Number.isSafeInteger(Number(silenceWindowArg)))) {
    console.error(`Error: --silence-window expects a positive whole number of days no larger than ${Number.MAX_SAFE_INTEGER}, got "${silenceWindowArg}"`);
    console.error(USAGE);
    process.exit(1);
  }

  const summaryMode = args.includes('--summary');
  const inputFile = flagValue(args, '--input');
  if (inputFile !== undefined && hasFlag(args, '--company')) {
    console.error('Error: --input and --company both name the company; pass one.');
    console.error(USAGE);
    process.exit(1);
  }
  let company = flagValue(args, '--company');
  if (inputFile !== undefined) {
    try {
      company = readCompanyInput(inputFile);
    } catch (err) {
      console.error(`company-history: ${err.message}`);
      process.exit(1);
    }
  }
  return {
    summaryMode,
    company,
    silenceWindowArg,
    includeStale: args.includes('--include-stale'),
    scanHistoryOverride: flagValue(args, '--scan-history'),
    followupsOverride: flagValue(args, '--followups'),
  };
}

// --- Default silence-window resolution ---
//
// templates/benchmarks.yml ships on main and a user install may also carry it
// (days_first_response.range_days[1] * 2). Try it, fall back to the hardcoded
// default. A missing file or any parse failure degrades silently to the default
// — this is a nice-to-have default source, never a hard dependency.
export function resolveDefaultSilenceWindow(rootDir = CALLBACK) {
  try {
    const path = join(rootDir, 'templates/benchmarks.yml');
    if (!existsSync(path)) return DEFAULT_SILENCE_WINDOW_DAYS;
    const doc = loadYaml(readFileSync(path, 'utf-8'));
    const range = doc?.days_first_response?.range_days;
    const upper = Array.isArray(range) ? range[1] : undefined;
    if (typeof upper === 'number' && Number.isFinite(upper) && upper > 0) return upper * 2;
    return DEFAULT_SILENCE_WINDOW_DAYS;
  } catch {
    return DEFAULT_SILENCE_WINDOW_DAYS;
  }
}

// --- today() — injectable for deterministic tests ---
export function today() {
  // LOCAL calendar day, UTC midnight anchor. toISOString() gives the UTC DAY,
  // so west of Greenwich an evening run answered "today" with tomorrow and
  // every age in the report came out one day high. Only WHICH day
  // this is moves; parseDate() still anchors at UTC midnight, so the
  // arithmetic downstream is unchanged.
  return new Date(localToday());
}

function resolveNow(now) {
  if (now instanceof Date) return now;
  if (typeof now === 'string') return parseDate(now) || today();
  return today();
}

// --- Source loaders (each returns {rows|clusters, loaded}; missing file -> empty + loaded:false) ---

export function loadTrackerRows(rootDir = DATA_ROOT) {
  const path = resolveTrackerPath(rootDir);
  if (!existsSync(path)) return { rows: [], loaded: false };
  const content = readFileSync(path, 'utf-8');
  const lines = content.split('\n');
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push(row);
  }
  return { rows, loaded: true };
}

export function loadFollowupRows(rootDir = DATA_ROOT, overridePath) {
  const path = overridePath || join(rootDir, 'data/follow-ups.md');
  if (!existsSync(path)) return { rows: [], loaded: false };
  return { rows: parseFollowups(readFileSync(path, 'utf-8')), loaded: true };
}

function rowsFromCompanyKeysTouchingCard(rows, companyName) {
  const cardKey = normalizeCompany(String(companyName || ''));
  if (!cardKey) return rows;
  // The card key below keeps characters like 株 that companyKey strips, so an
  // abbreviated row (アカネ（株）) fails both textual matches against a bare
  // card name while unscoped detection groups them together. Accept the row
  // when the stripped keys agree and the explicit forms do not conflict —
  // a missing form on either side is compatible, KK vs GK is not.
  const cardStrippedKey = companyKey({ company: String(companyName || '') });
  const groups = new Map();
  for (const row of rows) {
    // companyKey strips CJK legal forms, so keep the explicit form in the
    // grouping: a KK's card must not inherit a GK's rows (or its clusters).
    const key = `${companyKey(row)}\u0000${extractCjkLegalForms(row.company) || ''}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const kept = [];
  for (const group of groups.values()) {
    let onCard = false;
    for (const row of group) {
      // The same variants getCompanyCard() accepts, or the card it falls back
      // to would lose its clusters.
      if (normalizeCompany(row.company) === cardKey
        || companiesMatchIgnoringCorporateForm(row.company, companyName)
        || (cardStrippedKey && companyKey(row) === cardStrippedKey && !hasConflictingCjkLegalForm(row.company, companyName))) {
        onCard = true;
        break;
      }
    }
    if (onCard) kept.push(...group);
  }
  return kept;
}

// Returns the clusters plus the aggregator key Set, because the card needs both:
// the clusters to report, and the Set to explain why a given company has none.
// Without the Set an aggregator would render as `none-detected`, which claims a
// negative result from a check that never ran.
export function loadRepostClusters(rootDir = DATA_ROOT, overridePath, portalsPath, companyName) {
  const path = overridePath || join(rootDir, 'data/scan-history.tsv');
  // Same override scan.mjs and detect-reposts.mjs honour, so a sandboxed run
  // points all three at one config instead of silently reading the real one.
  const aggregators = loadAggregatorCompanies(
    portalsPath || process.env.CALLBACK_PORTALS || join(rootDir, 'portals.yml'),
  );
  if (!existsSync(path)) return { clusters: [], aggregators, loaded: false };
  const rows = parseScanHistory(readFileSync(path, 'utf-8'));
  const scoped = companyName ? rowsFromCompanyKeysTouchingCard(rows, companyName) : rows;
  return { clusters: detectReposts(scoped, undefined, undefined, aggregators), aggregators, loaded: true };
}

// The day each row became Applied, from the ledger next to the tracker.
export function loadStatusLogSource(rootDir = DATA_ROOT) {
  const path = join(dirname(resolveTrackerPath(rootDir)), 'status-log.tsv');
  if (!existsSync(path)) return { loaded: false, appliedDateByNum: new Map() };
  return { loaded: true, appliedDateByNum: statusLogAppliedDates(readFileSync(path, 'utf-8')) };
}

// --- Follow-up counts joined by appNum ---
export function buildFollowupCountsByAppNum(followupRows) {
  const counts = new Map();
  for (const fu of Array.isArray(followupRows) ? followupRows : []) {
    if (!fu || !Number.isFinite(fu.appNum)) continue;
    counts.set(fu.appNum, (counts.get(fu.appNum) || 0) + 1);
  }
  return counts;
}

// --- Applied-date resolution (priority: notes -> status-log -> tracker date column) ---
//
// Notes rank above the ledger, as in followup-cadence.mjs: a transition logged
// without --on carries the day it was logged, not the day it was sent.
export function resolveAppliedDate(row, statusLogAppliedByNum) {
  const fromNotes = parseAppliedDate(row.notes, { requireValidCalendarDate: true });
  if (fromNotes) return { dateStr: fromNotes, dateBasis: 'notes' };

  const fromLog = statusLogAppliedByNum instanceof Map ? statusLogAppliedByNum.get(row.num) : undefined;
  if (fromLog && parseDate(fromLog)) return { dateStr: fromLog, dateBasis: 'status-log' };

  return { dateStr: row.date, dateBasis: 'evaluation-date' };
}

// --- Responsiveness axis (pure) ---
//
// rows: tracker rows already scoped to one company.
// followupCountsByAppNum: Map<appNum, count> (global — join key is appNum, not company).
// opts: { now, silenceWindowDays, staleAfterDays, includeStale, statusLogAppliedByNum }
export function computeResponsiveness(rows, followupCountsByAppNum, opts = {}) {
  const now = resolveNow(opts.now);
  const silenceWindowDays = Number.isFinite(opts.silenceWindowDays) ? opts.silenceWindowDays : DEFAULT_SILENCE_WINDOW_DAYS;
  const staleAfterDays = Number.isFinite(opts.staleAfterDays) ? opts.staleAfterDays : DEFAULT_STALE_AFTER_DAYS;
  const includeStale = !!opts.includeStale;
  const counts = followupCountsByAppNum instanceof Map ? followupCountsByAppNum : new Map();
  const statusLogAppliedByNum = opts.statusLogAppliedByNum instanceof Map ? opts.statusLogAppliedByNum : null;

  const facts = [];

  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    const normalized = normalizeStatus(String(row.status || ''));

    if (normalized === 'applied') {
      const { dateStr, dateBasis } = resolveAppliedDate(row, statusLogAppliedByNum);
      const appliedDate = parseDate(dateStr);
      if (!appliedDate) continue; // unusable date — no fact, no crash

      const silentDays = daysBetween(appliedDate, now);
      if (silentDays < silenceWindowDays) continue; // right-censored: pending, not silent

      const followupsSent = counts.get(row.num) || 0;
      facts.push({
        num: row.num,
        appliedDate: dateStr,
        status: row.status,
        silentDays,
        followupsSent,
        confidence: followupsSent >= 1 ? 'confirmed-by-followups' : 'unconfirmed',
        stale: silentDays > staleAfterDays,
        dateBasis,
        // Real set-status.mjs syntax (it rejects unknown flags, so the
        // instruction must only use flags that exist): --on records the real
        // response date in the status ledger — the file funnel-velocity.mjs
        // reads dates back from. A *response* date buried in --note free text
        // is parsed by nothing. (Applied dates are a different story: this same
        // file falls back to parseAppliedDate(row.notes) forty lines up, which
        // is why the qualifier matters — dropping it reads as "dates in notes
        // are dead", and that fallback is load-bearing.)
        clearInstruction: `if they actually responded, node engine/set-status.mjs --row ${row.num} <state> --on <response-date> clears this`,
      });
    } else if (RESPONDED_STATUSES.has(normalized)) {
      // row.date is the EVALUATION date, not the date the company replied. Use
      // it only to age the fact for staleness, and expose it through the same
      // dateBasis convention the silent branch uses — never as a claimed
      // response/contact date.
      const evalDate = parseDate(row.date) ? row.date : undefined;
      const ageBasisDate = evalDate ? parseDate(evalDate) : null;
      const fact = {
        num: row.num,
        outcome: OUTCOME_LABELS[normalized] || row.status,
        stale: ageBasisDate ? daysBetween(ageBasisDate, now) > staleAfterDays : false,
      };
      if (evalDate) {
        fact.date = evalDate;
        fact.dateBasis = 'evaluation-date';
      }
      if (normalized === 'rejected') fact.note = 'a rejection is an answer';
      facts.push(fact);
    }
  }

  facts.sort((a, b) => a.num - b.num);

  const isSilent = f => 'silentDays' in f;
  const isResponded = f => 'outcome' in f;
  const activeFacts = includeStale ? facts : facts.filter(f => !f.stale);
  const hasSilent = activeFacts.some(isSilent);
  const hasResponded = activeFacts.some(isResponded);

  let label;
  if (hasSilent && hasResponded) label = 'mixed';
  else if (hasSilent) label = 'silent-on-you';
  else if (hasResponded) label = 'responded-before';
  else label = 'no-history';

  return {
    label,
    facts,
    medianResponseDays: Number.isFinite(opts.medianResponseDays) ? opts.medianResponseDays : null,
  };
}

// --- Posting-churn axis (pure) ---
//
// `isAggregator` gets its own label rather than folding into `none-detected`.
// The distinction already exists in this enum — `no-scan-data` means the check
// could not run, `none-detected` means it ran and found nothing — and an
// aggregator belongs on the first side: the detector deliberately skipped it,
// so reporting "no reposts" would assert a negative result from a check that
// never happened. That is the same conflation of silence with evidence this
// whole axis was fixed for.
export function computePostingChurn(clusters, scanHistoryLoaded, isAggregator = false) {
  if (!scanHistoryLoaded) return { label: 'no-scan-data', clusters: [] };
  if (isAggregator) return { label: 'aggregator-not-evaluated', clusters: [] };
  const mapped = (Array.isArray(clusters) ? clusters : []).map(c => ({
    role: c.role,
    repostCount: c.repostCount,
    daysSpan: c.daysSpan,
    lastSeen: c.lastSeen,
  }));
  return { label: mapped.length > 0 ? 'reposts-detected' : 'none-detected', clusters: mapped };
}

// --- Full aggregation (pure — takes already-loaded sources) ---
//
// sources: {
//   trackerRows, followupRows, repostClusters,
//   sourcesLoaded: { tracker, followups, scanHistory, statusLog },
//   statusLogAppliedByNum, medianResponseDays,
// }
// opts: { now, silenceWindowDays, staleAfterDays, includeStale }
export function buildCompanyCards(sources, opts = {}) {
  const trackerRows = Array.isArray(sources.trackerRows) ? sources.trackerRows : [];
  const followupRows = Array.isArray(sources.followupRows) ? sources.followupRows : [];
  const repostClusters = Array.isArray(sources.repostClusters) ? sources.repostClusters : [];
  const sourcesLoaded = sources.sourcesLoaded || { tracker: false, followups: false, scanHistory: false, statusLog: false };

  const silenceWindowDays = Number.isFinite(opts.silenceWindowDays) ? opts.silenceWindowDays : DEFAULT_SILENCE_WINDOW_DAYS;
  const staleAfterDays = Number.isFinite(opts.staleAfterDays) ? opts.staleAfterDays : DEFAULT_STALE_AFTER_DAYS;

  let unjoinable = 0;

  // Group tracker rows by normalized company key.
  const trackerByKey = new Map();
  for (const row of trackerRows) {
    const key = normalizeCompany(String(row?.company || ''));
    if (!key) { unjoinable += 1; continue; }
    if (!trackerByKey.has(key)) trackerByKey.set(key, { company: row.company, rows: [] });
    trackerByKey.get(key).rows.push(row);
  }

  // Follow-ups without a resolvable company key still count towards
  // dataQuality (they contribute to the join universe even though counts are
  // joined by appNum, not company).
  for (const fu of followupRows) {
    const key = normalizeCompany(String(fu?.company || ''));
    if (!key) unjoinable += 1;
  }

  // Group repost clusters by normalized company key (re-key raw cluster strings).
  const clustersByKey = new Map();
  for (const cluster of repostClusters) {
    const key = normalizeCompany(String(cluster?.company || ''));
    if (!key) { unjoinable += 1; continue; }
    if (!clustersByKey.has(key)) clustersByKey.set(key, { company: cluster.company, clusters: [] });
    clustersByKey.get(key).clusters.push(cluster);
  }

  const followupCountsByAppNum = buildFollowupCountsByAppNum(followupRows);

  const keys = new Set([...trackerByKey.keys(), ...clustersByKey.keys()]);

  // A flagged aggregator normally has neither tracker rows nor clusters — the
  // detector skipped it, and you rarely apply to a board — so it would fall out
  // of the union above and vanish from --summary entirely. That is the exact
  // failure the aggregator-not-evaluated label exists to prevent: a company
  // that is missing from the report reads as "nothing to say about it", which
  // is indistinguishable from a clean result. Worse, it is a REGRESSION —
  // before the flag the company appeared, with (wrong) clusters.
  //
  // So seed the key set from the flagged companies too, keyed the way the cards
  // are keyed (normalizeCompany), while membership is still tested with the
  // function that built the lookup (see isAggregatorCompany).
  const aggregatorNameByCardKey = new Map();
  if (sources.aggregators instanceof Map) {
    for (const value of sources.aggregators.values()) {
      for (const rawName of Array.isArray(value) ? value : [value]) {
        const cardKey = normalizeCompany(String(rawName || ''));
        if (!cardKey) continue;
        aggregatorNameByCardKey.set(cardKey, rawName);
        keys.add(cardKey);
      }
    }
  }

  const cards = [];
  const hygieneAgedApplied = [];

  for (const key of keys) {
    const trackerGroup = trackerByKey.get(key);
    const clusterGroup = clustersByKey.get(key);
    const companyName = trackerGroup?.company || clusterGroup?.company || aggregatorNameByCardKey.get(key) || key;

    const responsiveness = computeResponsiveness(trackerGroup?.rows || [], followupCountsByAppNum, {
      now: opts.now,
      silenceWindowDays,
      staleAfterDays,
      includeStale: opts.includeStale,
      statusLogAppliedByNum: sources.statusLogAppliedByNum,
      medianResponseDays: sources.medianResponseDays,
    });

    const isAggregator = isAggregatorCompany(companyName, sources.aggregators);
    const postingChurn = computePostingChurn(clusterGroup?.clusters || [], sourcesLoaded.scanHistory, isAggregator);

    const hasAnySilent = responsiveness.facts.some(f => 'silentDays' in f);
    const explanations = hasAnySilent ? [EXPLANATION_LINE] : [];
    if (isAggregator && sourcesLoaded.scanHistory) explanations.push(AGGREGATOR_LINE);

    for (const f of responsiveness.facts) {
      if ('silentDays' in f) {
        hygieneAgedApplied.push({ num: f.num, company: companyName, silentDays: f.silentDays });
      }
    }

    cards.push({ company: companyName, key, responsiveness, postingChurn, explanations });
  }

  cards.sort((a, b) => compareCompany(a.company, b.company));
  hygieneAgedApplied.sort((a, b) => b.silentDays - a.silentDays);

  return {
    metadata: {
      silenceWindowDays,
      staleAfterDays,
      companies: cards.length,
      // Surfaced so "no aggregators configured" is distinguishable from
      // "configured and applied" — a flag that matches nothing otherwise looks
      // exactly like a working one.
      aggregatorCompanies: isKeyLookup(sources.aggregators) ? sources.aggregators.size : 0,
      sources: sourcesLoaded,
    },
    hygiene: { agedApplied: hygieneAgedApplied },
    companies: cards,
    // Carried on the result so getCompanyCard can answer for a company that has
    // no card at all (an aggregator never applied to).
    aggregators: isKeyLookup(sources.aggregators) ? sources.aggregators : new Map(),
    dataQuality: { unjoinable },
  };
}

// Is this company one the user marked `aggregator: true`?
//
// The Set is keyed with normalizeCompanyName (invite-match), while the cards are
// keyed with normalizeCompany (tracker-utils). Those are DIFFERENT functions and
// they disagree on most real names — "joinup.ch" becomes "joinupch" under one
// and "joinup ch" under the other. Testing a card key against this Set would
// therefore match almost nothing, silently: the detector would skip the company
// correctly while the card still claimed `none-detected`. So re-derive the key
// from the raw display name with the SAME function that built the Set.
export function isAggregatorCompany(companyName, aggregators) {
  if (!isKeyLookup(aggregators) || aggregators.size === 0) return false;
  const raw = String(companyName || '').trim();
  if (!raw) return false;
  const key = normalizeCompanyName(raw) || raw.toLowerCase();
  if (!aggregators.has(key)) return false;
  // The key alone merges a KK with a GK (normalizeCompanyName strips the CJK
  // legal form). When the lookup carries the flagged name as written — the Map
  // loadAggregatorCompanies returns — an explicit-form conflict on both sides
  // names two different legal entities, and the flag for one is not the other's.
  const listed = aggregators instanceof Map ? aggregators.get(key) : undefined;
  const names = Array.isArray(listed) ? listed : (typeof listed === 'string' ? [listed] : []);
  // Every flagged name under the key counts: a company flagged in its own
  // right is covered even when another entity shares the stripped key.
  if (names.length > 0 && !names.some((n) => !hasConflictingCjkLegalForm(raw, n))) return false;
  return true;
}

// --- Single-company lookup ---
export function getCompanyCard(result, companyName, aggregators) {
  const key = normalizeCompany(String(companyName || ''));
  const found = result.companies.find(c => c.key === key);
  if (found) return found;
  // Exact first, then the corporate-form variant, the order set-status and
  // outcome resolve a company in: `--company Acme` finds the row stored as
  // "Acme Inc.". Only a single variant is taken; two ("Acme Inc." and
  // "Acme GmbH") are not one employer this lookup can choose between.
  const variants = result.companies.filter(c => companiesMatchIgnoringCorporateForm(c.company, companyName));
  if (variants.length === 1) return variants[0];

  // An aggregator the user never applied to has no tracker rows and no
  // clusters, so it lands here. It must still not claim `none-detected` — the
  // check was skipped for it, exactly as on the full card.
  const scanHistoryLoaded = !!result.metadata?.sources?.scanHistory;
  const isAggregator = isAggregatorCompany(companyName, aggregators ?? result.aggregators);
  const churnLabel = !scanHistoryLoaded
    ? 'no-scan-data'
    : (isAggregator ? 'aggregator-not-evaluated' : 'none-detected');
  return {
    company: companyName,
    key,
    responsiveness: { label: 'no-history', facts: [] },
    postingChurn: { label: churnLabel, clusters: [] },
    explanations: isAggregator && scanHistoryLoaded ? [AGGREGATOR_LINE] : [],
  };
}

// --- Summary rendering (pure) ---
const LABEL_ORDER = { 'silent-on-you': 0, mixed: 1, 'responded-before': 2, 'no-history': 3 };

export function renderSummary(result) {
  const lines = [];
  lines.push('');
  lines.push('='.repeat(78));
  lines.push('  Company History — Callback');
  lines.push(`  companies: ${result.companies.length} | silence window: ${result.metadata.silenceWindowDays}d`);
  lines.push('='.repeat(78));
  lines.push('');

  const aged = result.hygiene?.agedApplied || [];
  if (aged.length > 0) {
    lines.push(`  ${aged.length} aged-Applied row(s) look silent — confirm real or update (node engine/set-status.mjs --row <num> <state> --on <response-date>).`);
    lines.push('');
  }

  lines.push('  silence window: ' + result.metadata.silenceWindowDays + 'd — slow to reply is common; silence within the window is expected.');
  lines.push('');

  const sorted = [...result.companies].sort((a, b) => {
    const rank = (LABEL_ORDER[a.responsiveness.label] ?? 9) - (LABEL_ORDER[b.responsiveness.label] ?? 9);
    return rank !== 0 ? rank : compareCompany(a.company, b.company);
  });

  if (sorted.length === 0) {
    lines.push('  No company evidence available (no tracker, follow-up, or scan-history data found).');
    lines.push('');
  }

  for (const card of sorted) {
    lines.push(`  ${card.company} [${card.responsiveness.label}] — postings: ${card.postingChurn.label}`);
    for (const f of card.responsiveness.facts) {
      if ('silentDays' in f) {
        const staleTag = f.stale ? ' (stale)' : '';
        lines.push(`      #${f.num} silent ${f.silentDays}d since ${f.appliedDate} — ${f.followupsSent} follow-up(s), ${f.confidence}${staleTag}`);
      } else {
        const note = f.note ? ` (${f.note})` : '';
        lines.push(`      #${f.num} ${f.outcome}${f.date ? ` (evaluated ${f.date})` : ''}${note}`);
      }
    }
    for (const c of card.postingChurn.clusters) {
      lines.push(`      repost: "${c.role}" seen ${c.repostCount}x over ${c.daysSpan}d, last ${c.lastSeen}`);
    }
    // Every explanation, not just the first: a company can be both silent on
    // you AND an aggregator, and printing only [0] would drop the second.
    for (const explanation of card.explanations) {
      lines.push(`      note: ${explanation}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

// --- Run (CLI only; guarded so the module is safely importable for tests) ---
if (isMainModule(import.meta.url)) {
  const { summaryMode, company, silenceWindowArg, includeStale, scanHistoryOverride, followupsOverride } = parseArgs(process.argv);

  // An explicit --scan-history or --followups names the data to report on, so
  // a path that does not exist is an error, not "no history": the card would
  // otherwise read no-history / no-scan-data for a file that was never read.
  // Only the default paths may be absent. Same rule as process-quality.
  for (const [flag, value] of [['--scan-history', scanHistoryOverride], ['--followups', followupsOverride]]) {
    if (value && !existsSync(value)) {
      console.error(`company-history: ${flag} not found: ${value}`);
      process.exit(1);
    }
  }
  const run = async () => {
    // DATA_ROOT, not CALLBACK: these three read data/applications.md,
    // data/follow-ups.md and data/scan-history.tsv, which are USER layer and
    // move with CALLBACK_ROOT / CALLBACK_DATA_DIR / .callback-data.
    // resolveDefaultSilenceWindow() below stays on CALLBACK on purpose —
    // templates/benchmarks.yml is SYSTEM layer and ships with the code.
    const tracker = loadTrackerRows(DATA_ROOT);
    const followups = loadFollowupRows(DATA_ROOT, followupsOverride);
    const scanHistory = loadRepostClusters(DATA_ROOT, scanHistoryOverride, undefined, company);
    const statusLog = loadStatusLogSource(DATA_ROOT);

    // parseArgs already validated the flag as a positive integer.
    const silenceWindowDays = silenceWindowArg !== undefined
      ? parseInt(silenceWindowArg, 10)
      : resolveDefaultSilenceWindow(CALLBACK);

    const result = buildCompanyCards(
      {
        trackerRows: tracker.rows,
        followupRows: followups.rows,
        repostClusters: scanHistory.clusters,
        aggregators: scanHistory.aggregators,
        sourcesLoaded: {
          tracker: tracker.loaded,
          followups: followups.loaded,
          scanHistory: scanHistory.loaded,
          statusLog: statusLog.loaded,
        },
        statusLogAppliedByNum: statusLog.appliedDateByNum,
      },
      { silenceWindowDays, includeStale },
    );

    if (company) {
      console.log(JSON.stringify({ ...getCompanyCard(result, company), metadata: { sources: result.metadata.sources } }, null, 2));
    } else if (summaryMode) {
      console.log(renderSummary(result));
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  };

  run().catch(err => {
    console.error(`company-history.mjs: unexpected error: ${err?.message || err}`);
    process.exit(1);
  });
}
