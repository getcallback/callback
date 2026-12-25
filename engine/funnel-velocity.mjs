#!/usr/bin/env node
/**
 * funnel-velocity.mjs — Funnel calibration vs market benchmarks + stage velocity
 *
 * Three payloads, decreasing availability:
 *   1. calibration — own funnel rates (canonical ever* definition imported from
 *      stats.mjs) vs candidate-side market benchmark ranges. Works day one;
 *      folds status-log history when the ledger is present so a row rejected
 *      after an interview still counts as having reached Interview.
 *   2. waiting — in-flight Applied rows and elapsed days vs the typical
 *      first-response window. Per-row factual reporting, not an aggregate claim.
 *   3. velocity — median/p75 days per stage hop, folded from the append-only
 *      transition ledger data/status-log.tsv. Accrues value as the log grows.
 *
 * Transition ledger (written by set-status.mjs, never edited in place):
 *   {tracker#}\t{YYYY-MM-DD}\t{from}\t{to}\t{source}\t{note}
 *   - from may be "-" (unknown prior state)
 *   - to "-" retracts the row's latest observation
 *   - source "correction" replaces an earlier same-(num,to) observation
 *   - log path = sibling of the active tracker file (sandbox-safe for tests)
 *
 * Statistical honesty rules (council-reviewed, non-negotiable):
 *   - medians report right-censoring ("n still waiting, excluded") — with 61%
 *     ghosting, completed-only medians are survivorship-biased otherwise
 *   - 0-day hops (same-day catch-up entries) are excluded from medians, counted
 *   - no comparative multiplier claims below n=20 applied
 *   - above-range calibration always carries the selection-bias note
 *   - every benchmark mention carries its year and "directional"
 *
 * Benchmarks lookup order: --benchmarks <path> > config/benchmarks.yml (user
 * layer, survives updates) > templates/benchmarks.yml (shipped default).
 *
 * Run: node engine/funnel-velocity.mjs             (JSON)
 *      node engine/funnel-velocity.mjs --summary   (human-readable)
 *      node engine/funnel-velocity.mjs --benchmarks path/to/benchmarks.yml
 */

import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadYaml } from './lib/yaml-document.mjs';
import { computeFunnel, computeFunnelWithHistory, parseStatusLogStages, trackerStatusByNum, computeTrackerStats } from './stats.mjs';
import { resolveColumns, parseTrackerRow } from './tracker-parse.mjs';
import { resolveTrackerPath, loadCanonicalStates, resolveCanonicalState } from './tracker-utils.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { parseAppliedDate, normalizeStatus, loadFollowupsEnabled } from './followup-cadence.mjs';
import { flagValue, validateFlags } from './lib/cli-flags.mjs';
import { localToday } from './lib/local-today.mjs';
import { isMainModule } from './lib/is-main-module.mjs';

// Two roots, because this file reads both layers and they are not the same
// directory. CODE_ROOT is where the shipped templates live; DATA_ROOT is where
// the USER's tracker and overrides live, and getCallbackRoot() is what honours
// CALLBACK_ROOT / CALLBACK_DATA_DIR / the .callback-data marker.
//
// One name for both is how this went wrong: the constant was called CALLBACK
// and held __dirname, so it read correctly for templates and silently pointed
// the tracker lookup at the checkout. A user with a data root configured got
// "No tracker found ... nothing to calibrate yet" — indistinguishable from
// having no data.
const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA_ROOT = getCallbackRoot();
const STATES_FILE = join(CODE_ROOT, 'templates/states.yml');

const KNOWN_FLAGS = ['--summary', '--benchmarks', '--help', '-h'];
const VALUE_FLAGS = ['--benchmarks'];

const USAGE = `Usage:
  node engine/funnel-velocity.mjs                       # JSON report
  node engine/funnel-velocity.mjs --summary             # human-readable report
  node engine/funnel-velocity.mjs --benchmarks <path>   # override the benchmark YAML file
  node engine/funnel-velocity.mjs --help|-h              # show this message`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// `web` sits alongside `set-status` because it is the same class of event: a
// status change made in the web app is recorded as the user makes it, not
// reconstructed afterwards. Only the door differs.
// `reply-watch` is the same class, and only older logs carry it: the user
// confirmed the update at that moment.
// `dedup-tracker`, which an older version wrote, is the opposite class: the kept row of a duplicate pair takes
// over the removed row's more advanced status, and that transition was found
// at dedup time, not observed then.
// `close-stale` is the same class: close-stale.mjs moves a long-silent Applied
// row to Discarded in bulk, dated the day it ran. That is when the silence was
// declared, not when anything happened, so it must not read as a hop.
const VALID_SOURCES = new Set(['set-status', 'web', 'correction', 'backfill', 'manual', 'reply-watch', 'dedup-tracker', 'close-stale']);
// Sources whose dates are trusted for day-math. backfill/manual/dedup-tracker/close-stale
// are parsed and counted but excluded: they are reconstructed after the fact,
// not observed.
const DAY_MATH_SOURCES = new Set(['set-status', 'web', 'correction', 'reply-watch']);

// The hops a candidate can measure from their own tracker. Applied→Rejected is
// tracked separately from the forward hops — a "days to terminal" number that
// mixes offers and rejections reads grim and means nothing.
const HOPS = [
  { key: 'appliedToResponded', from: 'Applied', to: 'Responded' },
  { key: 'respondedToAssessment', from: 'Responded', to: 'Assessment' },
  { key: 'assessmentToInterview', from: 'Assessment', to: 'Interview' },
  // Keep the direct hop for legacy rows that moved from Responded straight to
  // Interview before Assessment became a first-class lifecycle stage.
  { key: 'respondedToInterview', from: 'Responded', to: 'Interview', excludeIntermediate: 'Assessment' },
  { key: 'interviewToOffer', from: 'Interview', to: 'Offer' },
  { key: 'appliedToRejected', from: 'Applied', to: 'Rejected' },
];

// Verbatim strings the tone contract pins (also asserted by mode-doc checks).
const SELECTION_BIAS_NOTE = 'targeted applications are expected to beat mass-platform averages — this confirms your filtering works';
const BELOW_RANGE_ACTION = '→ check follow-up compliance (followup mode) or review your score threshold (patterns mode)';
const BELOW_RANGE_ACTION_NO_FOLLOWUPS = '→ review your score threshold (patterns mode)';
const CLAIM_MIN_N = 20;
const HOP_MIN_N = 3;

// --- Date helpers ---
export function parseISODate(s) {
  if (!DATE_RE.test(String(s ?? '').trim())) return null;
  const d = new Date(`${String(s).trim()}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function daysBetween(fromStr, toStr) {
  const a = parseISODate(fromStr), b = parseISODate(toStr);
  if (!a || !b) return null;
  return Math.round((b - a) / 86400000);
}

// --- Ledger parsing ---
// line: {tracker#}\t{YYYY-MM-DD}\t{from}\t{to}\t{source}\t{note}
export function parseStatusLog(content, states) {
  const observations = [];
  const unparseable = [];
  const unknownSources = [];
  const lines = String(content || '').replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('#')) continue;
    const cells = t.split('\t').map(c => c.trim());
    if (cells.length < 5) { unparseable.push({ line: i + 1, raw: t, reason: 'expected 5+ tab-separated columns' }); continue; }
    const [numRaw, date, fromRaw, toRaw, source, note = ''] = cells;
    const num = parseInt(numRaw, 10);
    if (!Number.isInteger(num) || String(num) !== numRaw) { unparseable.push({ line: i + 1, raw: t, reason: `bad tracker# "${numRaw}"` }); continue; }
    if (!parseISODate(date)) { unparseable.push({ line: i + 1, raw: t, reason: `bad date "${date}"` }); continue; }
    const from = fromRaw === '-' ? null : resolveCanonicalState(fromRaw, states);
    if (fromRaw !== '-' && !from) { unparseable.push({ line: i + 1, raw: t, reason: `unknown from-state "${fromRaw}"` }); continue; }
    const to = toRaw === '-' ? '-' : resolveCanonicalState(toRaw, states);
    if (toRaw !== '-' && !to) { unparseable.push({ line: i + 1, raw: t, reason: `unknown to-state "${toRaw}"` }); continue; }
    if (!VALID_SOURCES.has(source)) {
      unknownSources.push({ line: i + 1, num, source });
      // Parsed but never fed to day-math; still visible in dataQuality.
      observations.push({ num, date, from, to, source, note, dayMath: false });
      continue;
    }
    observations.push({ num, date, from, to, source, note, dayMath: DAY_MATH_SOURCES.has(source) });
  }
  return { observations, unparseable, unknownSources };
}

/**
 * Replay observations in file order, one timeline per tracker#, applying the
 * ledger's edit rules:
 *   - later `correction` with same (num, to) replaces the earlier observation's
 *     date (the fix for "agent logged the wrong day")
 *   - `to: "-"` retracts the row's latest surviving observation (the fix for
 *     "that transition never happened")
 *   - otherwise observations accumulate in file order
 *
 * File order is what a retraction pops, so the last entry is the change a new
 * retraction line would remove (set-status.mjs --undo reads it).
 *
 * @returns Map num -> [{from, to, date, source, dayMath}]
 */
export function replayObservations(observations) {
  const byNum = new Map();
  for (const obs of observations) {
    if (!byNum.has(obs.num)) byNum.set(obs.num, []);
    const timeline = byNum.get(obs.num);
    if (obs.to === '-') { timeline.pop(); continue; }
    if (obs.source === 'correction') {
      const idx = timeline.map(o => o.to).lastIndexOf(obs.to);
      if (idx !== -1) { timeline[idx] = { from: timeline[idx].from, to: obs.to, date: obs.date, source: obs.source, dayMath: obs.dayMath }; continue; }
    }
    timeline.push({ from: obs.from, to: obs.to, date: obs.date, source: obs.source, dayMath: obs.dayMath });
  }
  return byNum;
}

/**
 * Fold observations into one timeline per tracker#: replayObservations(), then
 * sorted by date so hop math sees event order, not entry order (--on
 * backdating makes file order unreliable, so dates may be non-monotonic in the
 * log). Stable sort keeps same-day catch-up entries in entry order.
 *
 * @returns Map num -> [{from, to, date, source, dayMath}]
 */
export function foldObservations(observations) {
  const byNum = replayObservations(observations);
  for (const timeline of byNum.values()) {
    timeline.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  return byNum;
}

// --- Percentiles ---
export function median(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// p75 by linear interpolation between closest ranks (R-7, the numpy default).
// [3,6,20] -> 13.
export function p75(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  if (s.length === 1) return s[0];
  const rank = 0.75 * (s.length - 1);
  const lo = Math.floor(rank), hi = Math.ceil(rank);
  return s[lo] + (s[hi] - s[lo]) * (rank - lo);
}

// --- Velocity ---
/**
 * Per-hop day stats from folded timelines.
 *
 * A hop measurement = days between a row's dated `from` observation and its
 * next dated `to` observation (both day-math-trusted). Honesty rules:
 *   - 0-day hops excluded from the math, counted (same-day catch-up entries)
 *   - right-censoring: a row sitting in `from` with no later observation
 *     counts as censored for that hop (still waiting — median excludes it and
 *     must say so)
 *   - < HOP_MIN_N completed measurements -> insufficientData, no median
 */
export function computeVelocity(timelines, todayStr) {
  const result = {};
  for (const hop of HOPS) {
    const days = [];
    let sameDayExcluded = 0;
    let censored = 0;
    for (const timeline of timelines.values()) {
      // A row can re-enter the from-state (re-applied after a rejection), so
      // each entry starts its own measurement instead of the row's first one.
      let start = null;
      let left = false;
      let viaIntermediate = false;
      for (const o of timeline) {
        if (o.to === hop.from) {
          if (!start || left) { start = o.dayMath ? o : null; left = false; viaIntermediate = false; }
          continue;
        }
        if (!start) continue;
        if (o.to === hop.to && o.dayMath) {
          const d = daysBetween(start.date, o.date);
          start = null;
          if (viaIntermediate || d === null || d < 0) continue;
          if (d === 0) { sameDayExcluded++; continue; }
          days.push(d);
          continue;
        }
        left = true;
        if (o.to === hop.excludeIntermediate) viaIntermediate = true;
      }
      // Row's latest state is the hop's from-state: still waiting = censored.
      // Only forward hops censor; Applied→Rejected shares Applied rows with
      // Applied→Responded, so count censoring once (on the forward hop).
      if (start && timeline.at(-1).to === hop.from && hop.to !== 'Rejected') censored++;
    }
    result[hop.key] = {
      from: hop.from,
      to: hop.to,
      n: days.length,
      median: days.length >= HOP_MIN_N ? median(days) : null,
      p75: days.length >= HOP_MIN_N ? p75(days) : null,
      insufficientData: days.length < HOP_MIN_N,
      sameDayExcluded,
      censored,
    };
  }
  return result;
}

// --- Benchmarks ---
export function loadBenchmarks(explicitPath) {
  const path = explicitPath
    || (existsSync(join(DATA_ROOT, 'config/benchmarks.yml')) ? join(DATA_ROOT, 'config/benchmarks.yml') : join(CODE_ROOT, 'templates/benchmarks.yml'));
  let doc;
  try {
    doc = loadYaml(readFileSync(path, 'utf-8'));
  } catch (err) {
    throw new Error(`Cannot read benchmarks at ${path}: ${err.message}`);
  }
  if (!doc || typeof doc.benchmarks !== 'object' || doc.benchmarks === null) {
    throw new Error(`Malformed benchmarks file at ${path}: expected a top-level "benchmarks" map`);
  }
  return { benchmarks: doc.benchmarks, path };
}

/** Classify an own-rate percentage against a benchmark's range (inclusive). */
export function classify(ownPct, metric) {
  if (ownPct === null || ownPct === undefined || !metric || !Array.isArray(metric.range_pct)) return null;
  const [lo, hi] = metric.range_pct;
  const band = ownPct < lo ? 'below-range' : ownPct > hi ? 'above-range' : 'within-range';
  const typical = metric.typical_pct;
  return {
    band,
    ownPct,
    rangePct: [lo, hi],
    typicalPct: typical ?? null,
    vsTypical: typical ? Math.round((ownPct / typical) * 10) / 10 : null,
    source: metric.source ?? null,
    year: metric.year ?? null,
    caveat: metric.caveat ?? null,
  };
}

// --- Calibration (flagship: works day one, no ledger needed) ---
export function computeCalibration(funnel, benchmarks) {
  const smallSample = funnel.everApplied < CLAIM_MIN_N;
  return {
    everApplied: funnel.everApplied,
    smallSample,
    claimMinN: CLAIM_MIN_N,
    // 'ledger' when the ever* counts fold status-log history (rejected-after-
    // interview rows counted at the stage they reached), 'snapshot' otherwise.
    basis: funnel.basis === 'ledger' ? 'ledger' : 'snapshot',
    responseRate: classify(funnel.everApplied > 0 ? funnel.responseRate : null, benchmarks.response_rate),
    interviewRate: classify(funnel.everApplied > 0 ? funnel.interviewRate : null, benchmarks.application_to_interview),
  };
}

// --- Waiting (flagship #2: in-flight Applied rows vs first-response window) ---
/**
 * Applied-date priority per row:
 *   1. ledger Applied observation (event-dated via --on, or logged same day)
 *   2. "Applied YYYY-MM-DD" in the tracker notes (followup-cadence convention;
 *      followup-seed/apply modes write it — same helper, same regex)
 *   3. unknown (listed, never guessed — the tracker date column is the
 *      EVALUATION date and must not stand in for the submission date)
 */
export function computeWaiting(rows, timelines, benchmarks, todayStr) {
  const windowDays = benchmarks.days_first_response?.range_days ?? [5, 14];
  const items = [];
  let unknownDates = 0;
  for (const row of rows) {
    // Canonicalize before comparing — the funnel counts everApplied through
    // normalizeStatus, so non-canonical Applied rows (lowercase "applied", a
    // status carrying a date, localized "Aplicado", markdown-bold "**Applied**")
    // must surface here too, or the follow-up backlog is under-reported.
    if (normalizeStatus(row.status) !== 'applied') continue;
    const timeline = timelines.get(row.num) || [];
    const ledgerApplied = timeline.filter(o => o.to === 'Applied' && o.dayMath).pop();
    const appliedDate = ledgerApplied?.date ?? parseAppliedDate(row.notes) ?? null;
    if (!appliedDate) { unknownDates++; items.push({ num: row.num, company: row.company, appliedDate: null, elapsedDays: null, beyondTypicalWindow: false, dateSource: 'unknown' }); continue; }
    const elapsed = daysBetween(appliedDate, todayStr);
    items.push({
      num: row.num,
      company: row.company,
      appliedDate,
      elapsedDays: elapsed,
      beyondTypicalWindow: elapsed !== null && elapsed > windowDays[1],
      dateSource: ledgerApplied ? 'status-log' : 'tracker-notes',
    });
  }
  return {
    windowDays,
    windowSource: benchmarks.days_first_response ? { source: benchmarks.days_first_response.source, year: benchmarks.days_first_response.year } : null,
    inFlight: items.length,
    unknownDates,
    items: items.sort((a, b) => (b.elapsedDays ?? -1) - (a.elapsedDays ?? -1)),
  };
}

// --- Tracker rows ---
export function parseTrackerRows(content) {
  const lines = String(content ?? '').replace(/\r/g, '').split('\n');
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push(row);
  }
  return rows;
}

// --- Assembly ---
export function analyze({ trackerContent, logContent, benchmarks, states, todayStr }) {
  const rows = parseTrackerRows(trackerContent);
  const stats = computeTrackerStats(trackerContent);
  // Ledger-aware funnel when the transition log carries usable history: a row now
  // sitting in a terminal snapshot (Rejected/Discarded) still counts for the
  // middle stages it passed through, so interviewRate/responseRate stop
  // undercounting rejected-after-interview rows. Same canonical
  // definition `node engine/stats.mjs` uses. Branch on the parsed stages, not the raw
  // file: a header-only, comment-only, or all-malformed log has no history to
  // fold, and taking the ledger path anyway would stamp basis:'ledger' on a
  // funnel identical to the snapshot and print the "rates fold history" note.
  const ledgerStages = parseStatusLogStages(logContent);
  const funnel = ledgerStages.length > 0
    ? computeFunnelWithHistory(trackerStatusByNum(trackerContent), ledgerStages)
    : computeFunnel(stats.byStatus);
  const { observations, unparseable, unknownSources } = parseStatusLog(logContent, states);
  const timelines = foldObservations(observations);

  const trackerNums = new Set(rows.map(r => r.num));
  const orphans = [...timelines.keys()].filter(n => !trackerNums.has(n));
  const coveredRows = [...timelines.keys()].filter(n => trackerNums.has(n)).length;
  const newestObs = observations.reduce((max, o) => (o.date > max ? o.date : max), '');

  // Only rows in the tracker. A deleted row's lines stay in the ledger, and a
  // merged row's history is also copied under the row that kept its place, so
  // counting orphans would count a deleted application, or a merged one twice.
  const velocity = computeVelocity(new Map([...timelines].filter(([n]) => trackerNums.has(n))), todayStr);
  // The one hop with a candidate-side day benchmark gets it attached, so the
  // renderer can show market context next to the own-median (same denominator:
  // per-successful-process). Gated on an existing median: with insufficientData
  // the JSON output would otherwise leak a benchmark next to a null median.
  const io = benchmarks.days_interview_to_offer;
  if (io && Array.isArray(io.range_days) && velocity.interviewToOffer.median !== null) {
    velocity.interviewToOffer.benchmark = {
      rangeDays: io.range_days,
      typicalDays: io.typical_days ?? null,
      source: io.source ?? null,
      year: io.year ?? null,
    };
  }

  return {
    calibration: computeCalibration(funnel, benchmarks),
    waiting: computeWaiting(rows, timelines, benchmarks, todayStr),
    velocity,
    dataQuality: {
      trackerRows: rows.length,
      coveredRows,
      observations: observations.length,
      orphans,
      unparseable,
      unknownSources,
      newestObservation: newestObs || null,
    },
  };
}

// --- Summary rendering (tone contract lives here — see header) ---
function fmtCalibrationLine(label, c, smallSample, n, belowRangeAction) {
  if (!c || c.ownPct === null) return `  ${label}: no data yet`;
  const range = `${c.rangePct[0]}–${c.rangePct[1]}% typical band (${c.year ?? 'n/a'}, directional)`;
  let line = `  ${label}: ${c.ownPct}% vs ${range}`;
  if (smallSample) {
    line += ` — small sample (n=${n}) — directional only`;
    return line;
  }
  if (c.band === 'above-range') {
    line += ` — above the typical band${c.vsTypical ? `, ${c.vsTypical}× typical` : ''} (${SELECTION_BIAS_NOTE})`;
  } else if (c.band === 'below-range') {
    line += ` — below the typical band ${belowRangeAction}`;
  } else {
    line += ' — within the typical band';
  }
  return line;
}

export function renderSummary(result, todayStr, { followupsEnabled = true } = {}) {
  const out = [];
  const belowRangeAction = followupsEnabled ? BELOW_RANGE_ACTION : BELOW_RANGE_ACTION_NO_FOLLOWUPS;
  const { calibration: cal, waiting, velocity, dataQuality: dq } = result;
  out.push('━'.repeat(46));
  out.push(`Funnel Calibration — ${todayStr}`);
  out.push('━'.repeat(46));

  out.push('\nCalibration (your funnel vs market):');
  if (cal.everApplied === 0) {
    out.push('  no applications sent yet — calibration starts at your first Applied row');
  } else {
    out.push(fmtCalibrationLine('Response rate', cal.responseRate, cal.smallSample, cal.everApplied, belowRangeAction));
    out.push(fmtCalibrationLine('Interview rate', cal.interviewRate, cal.smallSample, cal.everApplied, belowRangeAction));
    if (cal.basis === 'ledger') out.push('  (rates fold status-log history — a row rejected after an interview still counts as reaching Interview)');
    if (cal.smallSample) out.push(`  (comparative claims need n≥${cal.claimMinN} applied; you have ${cal.everApplied})`);
  }

  out.push('\nWaiting (in-flight applications):');
  if (!waiting.inFlight) {
    out.push('  none in Applied right now');
  } else {
    out.push(`  ${waiting.inFlight} in flight. Typical first-response window: ${waiting.windowDays[0]}–${waiting.windowDays[1]} days (${waiting.windowSource?.year ?? 'n/a'}, directional; many applications never get a response — silence is common, not a verdict).`);
    for (const item of waiting.items) {
      if (item.appliedDate === null) { out.push(`  #${item.num} ${item.company} — applied date unknown (no dated Applied observation; add "Applied YYYY-MM-DD" to its notes or use set-status)`); continue; }
      const flag = item.beyondTypicalWindow ? `, beyond typical ${waiting.windowDays[0]}–${waiting.windowDays[1]}d window${followupsEnabled ? ' → consider followup mode' : ''}` : '';
      out.push(`  #${item.num} ${item.company} — applied ${item.appliedDate} (${item.elapsedDays}d${flag})`);
    }
  }

  out.push('\nVelocity (days per stage, from the transition ledger):');
  const hopsWithData = Object.values(velocity).filter(h => !h.insufficientData);
  for (const h of Object.values(velocity)) {
    const extras = [];
    if (h.censored) extras.push(`${h.censored} still waiting, excluded`);
    if (h.sameDayExcluded) extras.push(`${h.sameDayExcluded} same-day catch-up entr${h.sameDayExcluded === 1 ? 'y' : 'ies'} excluded`);
    const extraStr = extras.length ? `; ${extras.join('; ')}` : '';
    if (h.insufficientData) {
      out.push(`  ${h.from}→${h.to}: insufficient data (n=${h.n}${extraStr})`);
    } else {
      const bm = h.benchmark ? ` vs ${h.benchmark.rangeDays[0]}–${h.benchmark.rangeDays[1]}d typical (${h.benchmark.year ?? 'n/a'}, directional)` : '';
      out.push(`  ${h.from}→${h.to}: median ${h.median}d, p75 ${h.p75}d${bm} (n=${h.n} completed${extraStr} — median reflects answered applications only)`);
    }
  }
  if (!hopsWithData.length && dq.observations === 0) {
    out.push('  ledger is empty — velocity accrues as statuses change through set-status.mjs');
  }

  out.push('\nData quality:');
  out.push(`  velocity data for ${dq.coveredRows} of ${dq.trackerRows} tracker rows (rows predating the log or edited outside set-status have no dated transitions)`);
  if (dq.unparseable.length) {
    out.push(`  ⚠ ${dq.unparseable.length} unparseable ledger line${dq.unparseable.length === 1 ? '' : 's'}:`);
    for (const u of dq.unparseable) out.push(`      line ${u.line}: ${u.reason}`);
  } else out.push('  unparseable ledger lines: none');
  if (dq.unknownSources.length) {
    out.push(`  ⚠ ${dq.unknownSources.length} observation${dq.unknownSources.length === 1 ? '' : 's'} with unrecognized source (excluded from day-math):`);
    for (const s of dq.unknownSources) out.push(`      line ${s.line}: #${s.num} source "${s.source}"`);
  } else out.push('  unrecognized sources: none');
  if (dq.orphans.length) {
    out.push(`  ⚠ ${dq.orphans.length} orphaned tracker#${dq.orphans.length === 1 ? '' : 's'} in the ledger (renumbering/dedup can strand them): ${dq.orphans.map(n => `#${n}`).join(', ')}`);
  } else out.push('  orphaned ledger entries: none');
  if (dq.newestObservation) out.push(`  newest observation: ${dq.newestObservation}`);
  out.push('');
  return out.join('\n');
}

// --- Main ---
function main() {
  const args = process.argv.slice(2);
  // requireOperand refuses `--benchmarks=` and a swallowed flag, but not an
  // empty string after the flag (a shell variable that expanded to nothing).
  // Read as absent, `--benchmarks ""` calibrated against the default
  // benchmarks instead of the file asked for. Checked before validateFlags,
  // which exits 0 on --help, so `--benchmarks "" --help` fails as
  // `--benchmarks= --help` does.
  if (flagValue(args, '--benchmarks')?.trim() === '') {
    console.error('Error: --benchmarks requires a value');
    process.exit(1);
  }
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true, rejectPositionals: true });

  const summaryMode = args.includes('--summary');

  let benchmarks;
  try {
    benchmarks = loadBenchmarks(flagValue(args, '--benchmarks')).benchmarks;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  const states = loadCanonicalStates(STATES_FILE);
  const trackerPath = resolveTrackerPath(DATA_ROOT);
  const logPath = join(dirname(trackerPath), 'status-log.tsv');
  const trackerContent = existsSync(trackerPath) ? readFileSync(trackerPath, 'utf-8') : '';
  const logContent = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  // LOCAL day: the UTC day is tomorrow for a west-of-Greenwich evening run, so
  // every "waiting" figure read one day high.
  const todayStr = localToday();

  if (!trackerContent) {
    if (summaryMode) console.log(`No tracker found at ${trackerPath} — nothing to calibrate yet.`);
    else console.log(JSON.stringify({ calibration: null, waiting: null, velocity: null, dataQuality: { trackerRows: 0, note: `no tracker at ${trackerPath}` } }, null, 2));
    return;
  }

  const result = analyze({ trackerContent, logContent, benchmarks, states, todayStr });
  if (summaryMode) console.log(renderSummary(result, todayStr, { followupsEnabled: loadFollowupsEnabled() }));
  else console.log(JSON.stringify({ ...result, generatedAt: todayStr }, null, 2));
}

if (isMainModule(import.meta.url)) {
  main();
}
