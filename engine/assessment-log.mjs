#!/usr/bin/env node
/**
 * The log of tests that an employer sent (HackerRank, a task to do at home), in data/assessments.tsv. Rows are only ever added:
 * `submit` writes a second row for the same task, and the newest value that is not empty counts. It sends nothing to anybody.
 *
 * Run: node engine/assessment-log.mjs add --company <name> [--report <num>] \
 *        --platform <vendor> --subject <topic> [--threshold <pct>] \
 *        [--score <pct>] [--stale "<observed staleness note>"]
 *      node engine/assessment-log.mjs add --kind take-home --company <name> \
 *        --platform <channel> --subject <topic> --deadline <ISO with offset> \
 *        [--deliverable video|file|link] [--requirements-url <url>] \
 *        [--submitted-at <ISO>] [--proof "<text or path>"]
 *      node engine/assessment-log.mjs submit --company <name> --subject <topic> \
 *        [--report <num>] --submitted-at <ISO> [--proof "<text or path>"]
 *      node engine/assessment-log.mjs             (JSON)
 */

import { readFileSync, existsSync, appendFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { getCallbackRoot, getProfilePath } from './path-resolver.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { localToday } from './lib/local-today.mjs';
import { isMainModule } from './lib/is-main-module.mjs';

const CALLBACK = getCallbackRoot();
const LOG_PATH = join(CALLBACK, 'data/assessments.tsv');

const KNOWN_FLAGS = ['--help', '-h'];
const ADD_VALUE_FLAGS = ['--company', '--report', '--platform', '--subject', '--threshold', '--score', '--stale',
  '--kind', '--deadline', '--deliverable', '--requirements-url', '--submitted-at', '--proof'];
const KINDS = ['skills-test', 'take-home'];
const DELIVERABLES = ['video', 'file', 'link'];
const WARN_HOURS = 48;

const USAGE = `Usage:
  node engine/assessment-log.mjs add --company <name> [--report <num>] --platform <vendor> --subject <topic> [--threshold <pct>] [--score <pct>] [--stale "<note>"]
  node engine/assessment-log.mjs add --kind take-home --company <name> --platform <channel> --subject <topic> --deadline <ISO with offset> [--deliverable video|file|link] [--requirements-url <url>] [--submitted-at <ISO>] [--proof "<text|path>"]
  node engine/assessment-log.mjs submit --company <name> --subject <topic> [--report <num>] --submitted-at <ISO> [--proof "<text|path>"]   # records a submission you already made; submits nothing
  node engine/assessment-log.mjs                         # print the assessment log as JSON
  node engine/assessment-log.mjs --help                  # print this usage block and exit (-h is an alias)`;

const HEADER_COMMENT = [
  '# assessments.tsv — append-only skills-assessment log (user layer). Never rewrite rows.',
  '# {YYYY-MM-DD}\\t{company}\\t{report#|-}\\t{platform}\\t{subject}\\t{threshold%|-}\\t{score%|-}\\t{stale_note}',
  '# optional trailing cells: \\t{kind}\\t{deadline}\\t{deliverable}\\t{requirements_url}\\t{submitted_at}\\t{proof}  (kind: skills-test|take-home)',
].join('\n');

// Empty, "-" and "?" give null: not known is not zero.
export function parsePct(raw) {
  const s = String(raw ?? '').trim().replace(/%\s*$/, '').trim();
  if (!s || s === '-' || s === '?' || /^(n\/?a|null)$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// The columns are in HEADER_COMMENT. A row written by hand or an old one can end after the subject.
export function parseAssessments(content) {
  const rows = [];
  const malformed = [];
  for (const line of String(content || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const cells = t.split('\t').map(c => c.trim());
    const [date, company, reportNum = '', platform = '', subject = '', threshold = '', score = '', staleNote = '',
      kindRaw = '', deadline = '', deliverable = '', requirementsUrl = '', submittedAt = '', proof = ''] = cells;
    const kind = kindRaw === '' || kindRaw === '-' ? 'skills-test' : kindRaw;
    if (cells.length < 5 || !date || !company || !platform || !subject || !KINDS.includes(kind)) {
      malformed.push({ line: t.slice(0, 80) });
      continue;
    }
    const norm = (v) => (v === '' || v === '-' ? null : v);
    rows.push({
      date, company,
      reportNum: norm(reportNum),
      platform, subject,
      threshold: parsePct(threshold),
      score: parsePct(score),
      staleNote: norm(staleNote),
      kind,
      deadline: norm(deadline),
      deliverable: norm(deliverable),
      requirementsUrl: norm(requirementsUrl),
      submittedAt: norm(submittedAt),
      proof: norm(proof),
    });
  }
  return { rows, malformed };
}

export function summarize(rows, malformed = []) {
  const byPlatform = {};
  let staleFlagged = 0;
  for (const r of rows) {
    // A task to do at home has no score and would only count as "not known". openTakeHomes reads those.
    if (r.kind === 'take-home') continue;
    byPlatform[r.platform] ??= { count: 0, staleFlagged: 0, passed: 0, failed: 0, unknownOutcome: 0 };
    const agg = byPlatform[r.platform];
    agg.count += 1;
    if (r.staleNote) { agg.staleFlagged += 1; staleFlagged += 1; }
    // A score without its threshold says nothing: vendors often hide the threshold.
    if (r.threshold !== null && r.score !== null) {
      if (r.score >= r.threshold) agg.passed += 1; else agg.failed += 1;
    } else {
      agg.unknownOutcome += 1;
    }
  }
  return {
    assessments: rows,
    aggregates: { byPlatform },
    quality: {
      total: rows.length,
      staleFlagged,
      withoutScore: rows.filter(r => r.kind !== 'take-home' && r.score === null).length,
      withoutThreshold: rows.filter(r => r.kind !== 'take-home' && r.threshold === null).length,
      malformedLines: malformed,
    },
  };
}

export function buildRow(fields, today, { existingDeadline } = {}) {
  const req = (name) => {
    const v = String(fields[name] ?? '').trim();
    if (!v) throw new Error(`--${name} is required`);
    if (v.includes('\t') || v.includes('\n')) throw new Error(`--${name} must not contain tabs or newlines`);
    return v;
  };
  const opt = (name) => {
    const v = String(fields[name] ?? '').trim();
    if (v.includes('\t') || v.includes('\n')) throw new Error(`--${name} must not contain tabs or newlines`);
    return v || '-';
  };
  const optPct = (name) => {
    const v = String(fields[name] ?? '').trim();
    if (!v) return '-';
    if (parsePct(v) === null) throw new Error(`--${name} must be a percentage (e.g. 70 or 70%), got "${v}"`);
    return v;
  };
  const kind = String(fields.kind ?? '').trim() || 'skills-test';
  if (!KINDS.includes(kind)) throw new Error(`--kind must be one of ${KINDS.join(', ')}, got "${kind}"`);
  const base = [
    today, req('company'), opt('report'), req('platform'), req('subject'),
    optPct('threshold'), optPct('score'), opt('stale') === '-' ? '' : opt('stale'),
  ];
  const tail = ['deadline', 'deliverable', 'requirements-url', 'submitted-at', 'proof'].map(k => opt(k));
  if (kind === 'skills-test') {
    if (tail.some(v => v !== '-')) {
      throw new Error('--deadline/--deliverable/--requirements-url/--submitted-at/--proof need --kind take-home');
    }
    return base.join('\t');
  }
  // `submit` carries the deadline along, and an older version accepted other forms of it.
  if (tail[0] !== '-' && tail[0] !== existingDeadline && !isOffsetDateTime(tail[0])) {
    throw new Error(`--deadline must be an ISO date-time with the sender's UTC offset or Z (e.g. 2026-11-02T17:00:00-08:00), got "${tail[0]}"`);
  }
  if (tail[1] !== '-' && !DELIVERABLES.includes(tail[1])) {
    throw new Error(`--deliverable must be one of ${DELIVERABLES.join(', ')}, got "${tail[1]}"`);
  }
  if (tail[3] !== '-' && !isIsoDate(tail[3]) && !isLocalDateTime(tail[3]) && !isOffsetDateTime(tail[3])) {
    throw new Error(`--submitted-at must be an ISO date or date-time, got "${tail[3]}"`);
  }
  return [...base, kind, ...tail].join('\t');
}

// Each field is checked, because Date.parse takes 2026-02-30 and an offset of +99:99.
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const OFFSET_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))$/;
const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/;

function validCalendarDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function validClock(h, min, s) {
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 && (s === undefined || (s >= 0 && s <= 59));
}

export function isIsoDate(v) {
  const m = typeof v === 'string' ? DATE_RE.exec(v) : null;
  return !!m && validCalendarDate(+m[1], +m[2], +m[3]);
}

export function isLocalDateTime(v) {
  const m = typeof v === 'string' ? LOCAL_DATETIME_RE.exec(v) : null;
  return !!m && validCalendarDate(+m[1], +m[2], +m[3]) && validClock(+m[4], +m[5], m[6] === undefined ? undefined : +m[6]);
}

export function isOffsetDateTime(v) {
  const m = typeof v === 'string' ? OFFSET_DATETIME_RE.exec(v) : null;
  if (!m) return false;
  if (!validCalendarDate(+m[1], +m[2], +m[3])) return false;
  if (!validClock(+m[4], +m[5], m[6] === undefined ? undefined : +m[6])) return false;
  if (m[7] === 'Z') return true;
  const oh = +m[9], om = +m[10];
  return oh <= 14 && om <= 59;
}

function isValidTimeZone(tz) {
  if (!tz || typeof tz !== 'string') return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}

// The zone given, then the one in config/profile.yml, then the computer's. "PST" in the profile can mean several zones,
// so only a name like America/Toronto counts there.
export function resolveTimeZone(flagTz, profilePath = getProfilePath()) {
  if (flagTz) {
    if (!isValidTimeZone(flagTz)) throw new Error(`--tz "${flagTz}" is not a valid IANA timezone (e.g. America/Toronto)`);
    return { tz: flagTz, source: '--tz' };
  }
  try {
    if (profilePath && existsSync(profilePath)) {
      const cand = (loadYaml(readFileSync(profilePath, 'utf-8')) || {})?.location?.timezone;
      if (typeof cand === 'string' && cand.includes('/') && isValidTimeZone(cand)) return { tz: cand, source: 'config/profile.yml' };
    }
  } catch { /* unreadable profile -> fall through */ }
  return { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, source: 'machine' };
}

export function formatInZone(iso, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
    }).formatToParts(new Date(iso)).map(p => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

// Report 042 and report 42 are one report.
const takeHomeKey = (r) => [r.company, String(r.reportNum ?? '').replace(/^0+(?=\d+$)/, ''), r.subject].join('\u0000').toLowerCase();

function foldTakeHomes(rows) {
  const byKey = new Map();
  for (const r of rows) {
    if (r.kind !== 'take-home') continue;
    const key = takeHomeKey(r);
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...r }); continue; }
    for (const f of ['deadline', 'deliverable', 'requirementsUrl', 'submittedAt', 'proof', 'platform']) {
      if (r[f]) prev[f] = r[f];
    }
  }
  return [...byKey.values()];
}

// The tasks that are not handed in, the soonest first, and those without a readable deadline at the end.
export function openTakeHomes(rows, { tz, now = new Date() }) {
  const open = foldTakeHomes(rows).filter(r => !r.submittedAt).map(row => {
    const time = row.deadline ? Date.parse(row.deadline) : NaN;
    return { row, deadlineAt: Number.isNaN(time) ? Infinity : time };
  });
  open.sort((a, b) => a.deadlineAt === b.deadlineAt ? 0 : a.deadlineAt - b.deadlineAt);

  return open.map(({ row: r, deadlineAt }) => {
    const hasDeadline = Number.isFinite(deadlineAt);
    const hoursLeft = hasDeadline ? (deadlineAt - now.getTime()) / 3600000 : null;
    return {
      company: r.company, reportNum: r.reportNum, subject: r.subject, platform: r.platform,
      deliverable: r.deliverable, requirementsUrl: r.requirementsUrl,
      deadline: r.deadline,
      deadlineLocal: hasDeadline ? formatInZone(deadlineAt, tz) : null,
      hoursLeft: hoursLeft === null ? null : Math.round(hoursLeft * 10) / 10,
      overdue: hoursLeft !== null && hoursLeft < 0,
      warn: hoursLeft !== null && hoursLeft >= 0 && hoursLeft <= WARN_HOURS,
    };
  });
}

function addEntry(args, mode = 'add') {
  const fields = {};
  for (let i = 0; i < args.length; i++) {
    const m = args[i].match(/^--(company|report|platform|subject|threshold|score|stale|kind|deadline|deliverable|requirements-url|submitted-at|proof)(?:=([\s\S]*))?$/);
    if (m) {
      if (m[2] !== undefined) fields[m[1]] = m[2];
      else {
        // `--stale --threshold 70` must not store "--threshold" as the note.
        if (args[i + 1] === undefined || args[i + 1].startsWith('--')) {
          console.error(`assessment-log: --${m[1]} requires a value.`);
          console.error(USAGE);
          process.exit(1);
        }
        fields[m[1]] = args[++i];
      }
    }
  }
  // The day where the person is: west of Greenwich the UTC day can be tomorrow.
  const today = localToday();
  let row;
  let existingDeadline;
  try {
    if (mode === 'submit') {
      // A new row, with what the earlier rows of the task say.
      if (!String(fields['submitted-at'] ?? '').trim()) throw new Error('--submitted-at is required');
      const existing = existsSync(LOG_PATH) ? parseAssessments(readFileSync(LOG_PATH, 'utf-8')).rows : [];
      const want = takeHomeKey({ company: String(fields.company ?? '').trim(), reportNum: String(fields.report ?? '').trim() || null, subject: String(fields.subject ?? '').trim() });
      const prior = foldTakeHomes(existing).find(r => takeHomeKey(r) === want);
      if (!prior) throw new Error('no logged take-home matches --company/--report/--subject (add it first with --kind take-home)');
      fields.kind = 'take-home';
      fields.platform = prior.platform;
      existingDeadline = prior.deadline ?? '';
      fields.deadline = existingDeadline;
      fields.deliverable = prior.deliverable ?? '';
      fields['requirements-url'] = prior.requirementsUrl ?? '';
    }
    row = buildRow(fields, today, { existingDeadline });
  } catch (e) {
    console.error(`assessment-log: ${e.message}`);
    console.error(USAGE);
    process.exit(1);
  }
  mkdirSync(dirname(LOG_PATH), { recursive: true });
  let prefix;
  let eol = '\n';
  if (existsSync(LOG_PATH)) {
    const existing = readFileSync(LOG_PATH, 'utf-8');
    // A file with Windows line ends keeps them in every row.
    if (existing.includes('\r\n')) eol = '\r\n';
    prefix = existing.endsWith('\n') || existing === '' ? '' : eol;
  } else {
    prefix = HEADER_COMMENT + '\n';
  }
  appendFileSync(LOG_PATH, prefix + row + eol);
  console.log(JSON.stringify({ added: true, row: row.split('\t') }, null, 2));
}

function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }

  // A value can start with a dash ("-" for a percentage that is not known), and is then no flag.
  const valueFlags = args[0] === 'add' || args[0] === 'submit' ? ADD_VALUE_FLAGS : [];
  const consumedValueIndices = new Set();
  if (valueFlags.length) {
    args.forEach((arg, index) => {
      if (valueFlags.includes(arg) && args[index + 1] !== undefined && !args[index + 1].startsWith('--')) {
        consumedValueIndices.add(index + 1);
      }
    });
  }

  const validFlags = [...KNOWN_FLAGS, ...valueFlags];
  // `--flag=value` is right only for a flag that takes a value, as in validateFlags() of engine/lib/cli-flags.mjs.
  const unknownFlags = args.filter((arg, index) => {
    if (!arg.startsWith('-') || consumedValueIndices.has(index)) return false;
    const flag = arg.split('=')[0];
    return !validFlags.includes(flag) || (arg.includes('=') && !valueFlags.includes(flag));
  });
  if (unknownFlags.length) {
    console.error(`assessment-log: unrecognized flag(s): ${unknownFlags.join(', ')}. Valid flags: ${validFlags.join(', ')}`);
    console.error(USAGE);
    process.exit(1);
  }

  if (args[0] === 'add' || args[0] === 'submit') { addEntry(args.slice(1), args[0]); return; }

  const content = existsSync(LOG_PATH) ? readFileSync(LOG_PATH, 'utf-8') : '';
  const { rows, malformed } = parseAssessments(content);
  console.log(JSON.stringify(summarize(rows, malformed), null, 2));
}

if (isMainModule(import.meta.url)) {
  main();
}
