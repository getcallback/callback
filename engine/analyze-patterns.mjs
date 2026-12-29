#!/usr/bin/env node
/**
 * Reads the tracker and its reports, and says in JSON which kinds of job get an answer and which do not.
 *
 * Run: node engine/analyze-patterns.mjs
 *      node engine/analyze-patterns.mjs --min-threshold 3
 *      node engine/analyze-patterns.mjs --min-vendor-n 8
 *      node engine/analyze-patterns.mjs --min-family-n 20
 */

import { readFileSync, existsSync, realpathSync } from 'fs';
import { join, dirname, relative, isAbsolute, sep } from 'path';
import { fileURLToPath } from 'url';
import { isMainModule } from './lib/is-main-module.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { loadMachineSummary } from './lib/machine-summary.mjs';
import { resolveColumns, parseTrackerRow, normalizeVia, firstLinkTarget, parseScore } from './tracker-parse.mjs';
import { getCallbackRoot, resolveTrackerPath } from './path-resolver.mjs';
import { loadCanonicalStates, resolveCanonicalStateId, foldStatusInput, trackerLinkDirsFor, resolveWorkspaceRoot, resolveWorkspaceRootFor } from './tracker-utils.mjs';
import { atsVendorOf } from './ats-vendor.mjs';
import { parseStatusLogStages, recoverFunnelStages } from './funnel-stages.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';
import { localToday } from './lib/local-today.mjs';
import { whileSame } from './lib/while-same.mjs';

/** Where the files of `root` are. */
function placesOf(root) {
  const tracker = resolveTrackerPath(root);
  return {
    tracker,
    // The tracker or its folder can be a link to another place. A report is then named from either place, so both are tried.
    trackerDirs: trackerLinkDirsFor(root),
    // A tracker in another folder (CALLBACK_TRACKER) can have its reports there, or here.
    reportsRoots: [...new Set([
      join(root, 'reports'),
      join(resolveWorkspaceRootFor(root), 'reports'),
      join(resolveWorkspaceRoot(tracker), 'reports'),
    ])],
  };
}

// A field that is not here is dropped. Most are only passed on to who reads the report, and none may change a score.
const MACHINE_SUMMARY_FIELDS = new Set([
  'company',
  'role',
  'score',
  'legitimacy_tier',
  'archetype',
  'final_decision',
  'hard_stops',
  'soft_gaps',
  'top_strengths',
  'risk_level',
  'confidence',
  'score_evidence',
  'confidence_gaps',
  'next_action',
  'domain',
  'seniority',
  'remote',
  'team_size',
  'discard_reasons', // what the report expects, not what happened
  'advertised_comp',
  'posting_location',
  'via',
  'company_confidential',
  'risk_summary',
  'work_auth',
  'reports_to',
  'job_facts_cache',
  'requirement_importance',
  'positioning_band',
  'positioning_band_reason',
  'positioning_band_evidence',
]);

const args = process.argv.slice(2);

const KNOWN_FLAGS = ['--min-threshold', '--min-vendor-n', '--min-family-n', '--help', '-h'];
const VALUE_FLAGS = ['--min-threshold', '--min-vendor-n', '--min-family-n'];
const USAGE = `Usage:
  node engine/analyze-patterns.mjs                       # analyze application patterns as JSON
  node engine/analyze-patterns.mjs --min-threshold <n>   # minimum submitted applications required (default: 5)
  node engine/analyze-patterns.mjs --min-vendor-n <n>    # minimum sample per vendor/channel (default: 8)
  node engine/analyze-patterns.mjs --min-family-n <n>    # minimum applications per role family before a suggestion (default: 20)
  node engine/analyze-patterns.mjs --help                # show this message`;

let MIN_THRESHOLD = 5;
let MIN_VENDOR_N = 8;

// This list comes with the code, so it is read next to it and not from the person's folder.
const CANONICAL_STATES = loadCanonicalStates(
  join(dirname(dirname(fileURLToPath(import.meta.url))), 'templates', 'states.yml'));

function normalizeStatus(raw) {
  // An unknown status keeps its own name, so that it is still counted.
  return resolveCanonicalStateId(raw, CANONICAL_STATES)
    ?? foldStatusInput(String(raw ?? '').replace(/\s+\d{4}-\d{2}-\d{2}.*$/, ''));
}

export function classifyOutcome(status) {
  const s = normalizeStatus(status);
  if (['hired', 'interview', 'offer', 'responded', 'assessment'].includes(s)) return 'positive';
  if (s === 'applied') return 'awaiting'; // sent, but nobody answered yet
  if (s === 'rejected') return 'negative';
  // The person stopped or the post closed, so the employer decided nothing.
  if (s === 'discarded') return 'discarded';
  if (s === 'skip') return 'self_filtered';
  return 'pending'; // evaluated
}

// A share is taken only of the rows that can have a reason or a gap at all. Of all rows, every share would be too low.
function discardableBase(enriched) {
  return enriched.filter(e => REASON_BEARING.has(e.outcome)).length;
}

function gapBearingBase(enriched) {
  return enriched.filter(e => e.report?.gaps?.length > 0).length;
}

// Everything that classifyOutcome() can answer. One that is missing here would be counted as NaN.
export const OUTCOME_BUCKETS = ['positive', 'awaiting', 'negative', 'discarded', 'self_filtered', 'pending'];
const REASON_BEARING = new Set(['negative', 'discarded', 'self_filtered']);

// Too few to prove anything, but enough that no single row becomes an advice. No answer from an employer counts for nothing.
const MIN_DECIDED_FOR_RECOMMENDATION = 2;
const MIN_POSITIVE_SCORES_FOR_THRESHOLD = 3;

export function newOutcomeCounts() {
  const row = { total: 0 };
  for (const bucket of OUTCOME_BUCKETS) row[bucket] = 0;
  return row;
}

/** `conversionRate` is a share of what was sent, `decidedRate` of what was answered, and null while nothing is. */
export function withOutcomeRates(data) {
  const submitted = data.positive + data.negative + data.awaiting;
  const decided = data.positive + data.negative;
  return {
    ...data,
    submitted,
    decided,
    conversionRate: submitted > 0 ? Math.round((data.positive / submitted) * 100) : 0,
    decidedRate: decided > 0 ? Math.round((data.positive / decided) * 100) : null,
  };
}

function breakdownBy(enriched, labelKey, keyOf) {
  const map = new Map();
  for (const e of enriched) {
    const k = keyOf(e);
    if (!map.has(k)) map.set(k, newOutcomeCounts());
    const row = map.get(k);
    row.total++;
    row[e.outcome]++;
  }
  return [...map.entries()]
    .map(([label, data]) => ({ [labelKey]: label, ...withOutcomeRates(data) }))
    .sort((a, b) => b.total - a.total);
}

/** By `decidedRate`, because by `conversionRate` one yes and one open would stand above five yes and fifteen open. */
export function bestDecidedSegment(rows) {
  return rows
    .filter(r => r.decided >= MIN_DECIDED_FOR_RECOMMENDATION && r.decidedRate > 0)
    .sort((a, b) => b.decidedRate - a.decidedRate || b.decided - a.decided)[0] || null;
}

/** By the count and not the rate, because 1 yes of 201 is rounded to 0% and is still not none. */
export function worstDecidedSegment(rows) {
  return rows
    .filter(r => r.positive === 0 && r.decided >= MIN_DECIDED_FOR_RECOMMENDATION)
    .sort((a, b) => b.decided - a.decided)[0] || null;
}

/**
 * The lowest score that got an answer is advised as a limit only when a rejected one was below it. Otherwise nothing shows that
 * lower scores fail.
 */
export function scoreThresholdFrom(positiveScoresRaw, negativeScoresRaw) {
  const positive = positiveScoresRaw.filter(s => s > 0);
  const negative = negativeScoresRaw.filter(s => s > 0);
  const min = positive.length > 0 ? Math.min(...positive) : 0;
  const rejectedBelow = negative.filter(s => s < min).length;
  const sufficient = positive.length >= MIN_POSITIVE_SCORES_FOR_THRESHOLD;
  const prescribe = sufficient && rejectedBelow > 0;
  let reasoning;
  if (positive.length === 0) reasoning = 'No positive outcome carries a score yet.';
  else if (!sufficient) reasoning = `Lowest score among positive outcomes so far is ${min}, but only ${positive.length} positive outcome(s) carry a score (${MIN_POSITIVE_SCORES_FOR_THRESHOLD} needed before this is a threshold).`;
  else if (!prescribe) reasoning = `Lowest score among ${positive.length} positive outcomes is ${min}, but no rejected application scored below it — nothing shows that lower scores fail.`;
  else reasoning = `None of the ${positive.length} positive outcomes scored below ${min}, and ${rejectedBelow} rejected application(s) did.`;
  return {
    recommended: prescribe ? Math.floor(min * 10) / 10 : null,
    observedMinimum: min > 0 ? min : null,
    sampleSize: positive.length,
    sufficientSample: sufficient,
    rejectedBelow,
    reasoning,
    positiveRange: positive.length > 0 ? `${min} - ${Math.max(...positive)}` : 'N/A',
  };
}

// atsVendorOf() knows more systems. Only these five are compared here.
const VENDOR_ANALYSIS_SCOPE = Object.freeze(['greenhouse', 'lever', 'ashby', 'workday', 'icims']);

export function knownAtsVendorOf(rawUrl) {
  const vendor = atsVendorOf(rawUrl);
  return VENDOR_ANALYSIS_SCOPE.includes(vendor) ? vendor : null;
}

// Not 'discarded': that row does not say whether anything was sent.
const SUBMITTED_STATUSES = new Set(['applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected']);

const ADVANCED_STATUSES = new Set(['responded', 'assessment', 'interview', 'offer', 'hired']);

function normalizeList(value) {
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean);
  if (value === null || value === undefined || value === '') return [];
  if (typeof value === 'object') return [];
  return [String(value).trim()].filter(Boolean);
}

function normalizeScalar(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export function parseMachineSummary(content) {
  const parsed = loadMachineSummary(content);
  if (!parsed) return null;
  return Object.fromEntries(
    Object.entries(parsed).filter(([key]) => MACHINE_SUMMARY_FIELDS.has(key))
  );
}

// How often an application moved on, for each agency and for those sent directly. In the tracker a dash means directly, and an empty
// cell means that nobody knows, so it is counted apart.
function buildViaChannelAnalysis(submitted, isAdvanced, minSample = MIN_VENDOR_N) {
  const viaOf = (e) => String(e.via ?? '').trim();
  const isDirect = (v) => v === '—' || v === '-';
  const agencySubmitted = submitted.filter(e => { const v = viaOf(e); return v !== '' && !isDirect(v); });
  const directSubmitted = submitted.filter(e => isDirect(viaOf(e)));
  // null for a way nobody used, because 0% would read as tried and failed.
  const rate = (arr) => (arr.length > 0 ? Math.round((arr.filter(isAdvanced).length / arr.length) * 100) : null);

  const byAgency = new Map();
  for (const e of agencySubmitted) {
    const raw = viaOf(e);
    // normalizeVia() leaves nothing of a name like "***", and all such names would then be one agency.
    const key = normalizeVia(raw) || raw.normalize('NFKC').toLowerCase();
    if (!byAgency.has(key)) byAgency.set(key, { agency: raw, total: 0, advanced: 0 });
    const entry = byAgency.get(key);
    entry.total++;
    if (isAdvanced(e)) entry.advanced++;
  }
  const breakdown = [...byAgency.values()]
    .map(d => ({
      agency: d.agency,
      total: d.total,
      advanced: d.advanced,
      advanceRate: d.total > 0 ? Math.round((d.advanced / d.total) * 100) : 0,
      sufficientSample: d.total >= minSample,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    minSampleForClaim: minSample,
    agencySubmitted: agencySubmitted.length,
    directSubmitted: directSubmitted.length,
    unknownVia: submitted.length - agencySubmitted.length - directSubmitted.length,
    agencyAdvanceRate: rate(agencySubmitted),
    directAdvanceRate: rate(directSubmitted),
    breakdown,
  };
}

// How each technology is written, by its name in small letters, so that "NODEJS" and "node.js" are one.
const TECH_CANONICAL = new Map([
  'JavaScript', 'TypeScript', 'Python', 'Ruby', 'Java', 'Rust',
  'React Native', 'React', 'Angular', 'Next.js', 'Django', 'Flask', 'FastAPI',
  'Rails', 'PHP', 'Laravel', 'Symfony', 'Kotlin', 'Swift',
  'C++', 'C#', '.NET', 'MongoDB', 'MySQL', 'PostgreSQL', 'Elasticsearch', 'Redis',
  'Snowflake', 'BigQuery', 'Databricks', 'Airflow', 'dbt', 'gRPC',
  'GraphQL', 'REST', 'AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform',
  'CI/CD', 'PyTorch', 'TensorFlow', 'Supabase', 'Inngest',
].map(t => [t.toLowerCase(), t]));
TECH_CANONICAL.set('node.js', 'Node.js').set('nodejs', 'Node.js');
TECH_CANONICAL.set('vue.js', 'Vue.js').set('vuejs', 'Vue.js');
TECH_CANONICAL.set('next.js', 'Next.js').set('nextjs', 'Next.js');
TECH_CANONICAL.set('reactjs', 'React').set('react.js', 'React');
TECH_CANONICAL.set('golang', 'Go');
TECH_CANONICAL.set('k8s', 'Kubernetes');
TECH_CANONICAL.set('postgres', 'PostgreSQL');
TECH_CANONICAL.set('mongo', 'MongoDB');
TECH_CANONICAL.set('c sharp', 'C#');
TECH_CANONICAL.set('dotnet', '.NET');
TECH_CANONICAL.set('cicd', 'CI/CD').set('ci cd', 'CI/CD');

// No \b here, because it never fits after a sign, and "C++", "C#" and ".NET" would be missed. "Go" has its own pattern below,
// because in small letters it is an ordinary word.
const TECH_MENTION_RE = /(?<!\w)(JavaScript|TypeScript|Python|Ruby|Java|Golang|Rust|Node\.?js|React Native|ReactJS|React\.js|React|Angular|Vue\.?js|Next\.?js|NextJS|Django|Flask|FastAPI|Rails|PHP|Laravel|Symfony|Kotlin|Swift|C\+\+|C#|C Sharp|\.NET|dotnet|MongoDB|Mongo|MySQL|PostgreSQL|Postgres|Elasticsearch|Redis|Snowflake|BigQuery|Databricks|Airflow|dbt|gRPC|GraphQL|REST|AWS|GCP|Azure|Docker|Kubernetes|k8s|Terraform|CI\/CD|CICD|PyTorch|TensorFlow|Supabase|Inngest)(?!\w)/gi;
// A word in small or capital letters, for a pattern in which "Go" itself must be written just so.
const ci = (w) => w.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
// "Go-based" is the language, "Go-to-market" is not.
const GO_COMPOUND_PROSE = `(?!-(?:${ci('to')}-|${['getter', 'between', 'live', 'ahead', 'around', 'kart'].map(ci).join('|')})\\b)`;
// Before these words "Go" is a verb: "Go live".
const GO_PROSE_NEXT = ['live', 'ahead', 'above', 'beyond', 'deeper', 'back', 'forward', 'through', 'on-?site'].map(ci).join('|');
const GO_MENTION_RE = new RegExp(String.raw`(?<!\w)Go(?!\w)${GO_COMPOUND_PROSE}(?!\s+(?:${ci('to')}|${GO_PROSE_NEXT})\b)`, 'g');
// "using Go to build ..." is the language, although "Go to" alone is not.
const GO_USE_WORDS = [['using'], ['in'], ['with'], ['of'], ['writing'], ['write'], ['knowing'], ['know'], ['proficient', 'in'], ['experience', 'in'], ['experience', 'with']]
  .map(ws => ws.map(ci).join('\\s+')).join('|');
const GO_USE_RE = new RegExp(String.raw`(?<=\b(?:${GO_USE_WORDS})\s+)Go(?!\w)${GO_COMPOUND_PROSE}(?!\s+(?:${GO_PROSE_NEXT})\b)(?!\s+${ci('to')}\s+${ci('market')}\b)`, 'g');
// These are ordinary words too ("the rest of the week", "react quickly", "guard rails"). They count when they are written as the
// technology is, or when the words around them say so.
const AMBIGUOUS_TECH = new Map([['rest', 'REST'], ['swift', 'Swift'], ['rails', 'Rails'], ['ruby', 'Ruby'], ['java', 'Java'], ['react', 'React']]);
// What comes after the word when it is the technology.
const AMBIGUOUS_TECH_CONTEXT = {
  rest: /^\s+(?:apis?|services?|endpoints?|architecture|backends?|clients?|framework|interfaces?)\b/i,
  rails: /^\s+(?:framework|developers?|development|engineers?|engineering|apps?|applications?|code|api|backends?|web|projects?|experience|\d+)\b/i,
  ruby: /^\s+(?:on\s+rails\b|developers?|development|engineers?|engineering|programming|gems?|code|backends?|experience)/i,
  java: /^\s+(?:developers?|development|engineers?|engineering|programming|code|backends?|spring(?:boot)?|jdk|jvm|ee|se|experience|\d+)\b/i,
  react: /^(?:-native|(?:\s+|[/-])(?:js|developers?|development|engineers?|engineering|components?|hooks?|apps?|applications?|code|front-?ends?|experience|\d+))\b/i,
  // "swift development" is the language, "swift development cycles" is not.
  swift: new RegExp(
    String.raw`^\s+(?:(?:programming|ios|language|codebase|swiftui)\b|(?:development|developers?|engineers?|engineering|apps?|code)\b(?!\s+(?:of(?!\s+(?:ios|ipados|macos|watchos|swiftui|mobile|apps?|applications?|software|iphone)\b)|cycles?|turnaround|delivery|iterations?|reviews?|sprints?|loops?|pace|releases?|response|feedback|process|strateg(?:y|ies)|plans?)\b))`,
    'i'),
};
// Nothing after "rails" says so here, only the "ruby on" before it.
const RUBY_ON_RAILS_RE = /(?<=\bruby\s+on\s+)rails(?!\w)/gi;
// "Ruby red" is a colour, but a "red-black tree" is a way to keep data.
const RUBY_PROSE_NEXT = /^\s+red\b(?!-black(?:-tree)?\b)/i;
// "Python and react promptly" looks like a list of technologies.
const REACT_PROSE_NEXT = /^(?:[/-]to|(?:\s+|[/-])(?:quickly|calmly|appropriately|effectively|promptly|rapidly|immediately|accordingly|as\s+needed|and\s+remain))\b/i;
// Written all in capitals, these are the technology too.
const SHOUTED_TECH = new Set(['java', 'ruby', 'rails', 'react']);
// The words before it can say so too ("lack of java"), or a technology next to it ("python, java").
const STACK_LEAD_IN = /(?:\b(?:lack\s+of|knowledge\s+of|experience\s+(?:with|in)|proficien(?:t|cy)\s+(?:in|with)|skills?\s+(?:in|with)|expertise\s+(?:in|with)|familiar(?:ity)?\s+with|background\s+in|strong|missing|without))\s+(?:(?:and|or)\s+)?$/i;
const LIST_SEP = String.raw`\s*(?:,|/|&|\+|\band\b|\bor\b)\s*(?:(?:and|or)\s+)?`;
const LIST_AFTER = new RegExp(`^${LIST_SEP}(${TECH_MENTION_RE.source}|spring(?:\\s*boot)?)`, 'i');
const LIST_BEFORE = new RegExp(`(${TECH_MENTION_RE.source})${LIST_SEP}$`, 'i');
function isPlainTech(word) {
  const lower = word.toLowerCase();
  // "ruby/rails" stand for each other. "rest" and "swift" are mostly ordinary words, so they stand for nothing.
  return !AMBIGUOUS_TECH.has(lower) || word === AMBIGUOUS_TECH.get(lower) || SHOUTED_TECH.has(lower);
}
function inStackList(text, start, end) {
  if (STACK_LEAD_IN.test(text.slice(0, start))) return true;
  const after = LIST_AFTER.exec(text.slice(end));
  if (after && isPlainTech(after[1])) return true;
  const before = LIST_BEFORE.exec(text.slice(0, start));
  return Boolean(before && isPlainTech(before[1]));
}
const SWIFT_PROSE_NEXT = /^\s+(?:turnaround|response|reply|delivery|action|decision|resolution|execution|onboarding|hiring|feedback|progress|growth|learner|learners|mover|movers|pace|paced|moving)\b/i;

// DBT is a therapy too, not only the data tool.
const DBT_THERAPY_NAME = String.raw`dialectical\s+behaviou?r(?:al)?\s+therapy`;
const DBT_THERAPY_PREFIX = new RegExp(String.raw`\b${DBT_THERAPY_NAME}\s*\(\s*$`, 'i');
const DBT_THERAPY_EXPANSION = new RegExp(String.raw`^\s*\(\s*${DBT_THERAPY_NAME}\s*\)`, 'i');
const DBT_THERAPY_NEXT = /^(?:\s+and\s+CBT)?\s+(?:therapy|therapists?|clinicians?|interventions?)\b/i;
// "build dbt therapy outcome models" is the data tool again.
const DBT_MODEL_VERB = /\b(?:build(?:s|ing)?|develop(?:s|ing)?|maintain(?:s|ing)?)\s+$/i;
// But "interventions based on models of ..." is about the therapy.
const DBT_MODEL_NEXT = /^(?:\s+(?!(?:and|or|based|on|of|for|from|with|in|by|to|using|about)\b)[\w-]+){1,3}\s+models?\b/i;

/**
 * @param {string} description
 * @returns {string[]} The technologies in the order of the text. One that is named twice is there twice.
 */
export function extractTechMentions(description) {
  const text = String(description ?? '');
  const hits = [];
  for (const m of text.matchAll(TECH_MENTION_RE)) {
    const lower = m[0].toLowerCase();
    if (lower === 'dbt') {
      const head = text.slice(0, m.index);
      const tail = text.slice(m.index + m[0].length);
      if (DBT_THERAPY_EXPANSION.test(tail)
        || (/^\s*\)/.test(tail) && DBT_THERAPY_PREFIX.test(head))) continue;
      if (DBT_THERAPY_NEXT.test(tail)
        && !(DBT_MODEL_VERB.test(head) && DBT_MODEL_NEXT.test(tail))) continue;
    }
    const exact = AMBIGUOUS_TECH.get(lower);
    if (exact) {
      const tail = text.slice(m.index + m[0].length);
      const shouted = SHOUTED_TECH.has(lower) && m[0] === m[0].toUpperCase();
      if (m[0] !== exact && !shouted) {
        if (lower === 'react' && REACT_PROSE_NEXT.test(tail)) continue;
        if (!AMBIGUOUS_TECH_CONTEXT[lower]?.test(tail)
          && !(SHOUTED_TECH.has(lower) && inStackList(text, m.index, m.index + m[0].length))) continue;
      }
      if (exact === 'Swift' && SWIFT_PROSE_NEXT.test(text.slice(m.index + m[0].length))) continue;
      if (exact === 'Ruby' && RUBY_PROSE_NEXT.test(text.slice(m.index + m[0].length))) continue;
    }
    hits.push({ index: m.index, tech: TECH_CANONICAL.get(lower) || m[0] });
  }
  const goAt = new Set();
  for (const m of text.matchAll(RUBY_ON_RAILS_RE)) {
    if (hits.some((h) => h.index === m.index)) continue;
    hits.push({ index: m.index, tech: 'Rails' });
  }
  for (const re of [GO_MENTION_RE, GO_USE_RE]) {
    for (const m of text.matchAll(re)) {
      if (goAt.has(m.index)) continue;
      goAt.add(m.index);
      hits.push({ index: m.index, tech: 'Go' });
    }
  }
  if (hits.length === 0) return [];
  return hits.sort((a, b) => a.index - b.index).map(h => h.tech);
}

// It is next to the tracker, where set-status.mjs writes it.
function readStatusLog(tracker) {
  const file = join(dirname(tracker), 'status-log.tsv');
  return existsSync(file) ? readFileSync(file, 'utf-8') : '';
}

function parseTracker(tracker) {
  if (!existsSync(tracker)) return [];
  const content = readFileSync(tracker, 'utf-8');
  const lines = content.split('\n');
  const colmap = resolveColumns(lines);
  const entries = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) entries.push(row);
  }
  return entries;
}

/** Where a folder of reports really is, or null when it is not there. */
function realFolder(folder) {
  try {
    return realpathSync(folder);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

// Keeps a link in the tracker from leading to any other file: one like reports/../../etc/passwd by its path, and a symbolic link by
// where it ends. A file that is not there passes, because reading it gives nothing.
function withinReports(candidate, reportsRoot, realRoot) {
  const rootRelative = relative(reportsRoot, candidate);
  if (!rootRelative || isAbsolute(rootRelative) || rootRelative.includes('..')) return false;
  if (realRoot === null) return false;
  let realCandidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return true;
    throw err;
  }
  const rootWithSep = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
  return realCandidate === realRoot || realCandidate.startsWith(rootWithSep);
}

function readTextIfExists(path) {
  try {
    return readFileSync(path, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

// A report is in the person's language, and French has a space before the colon, often one that does not break (\u00a0).
// Not \s, which would also take the value from the next line.
const REPORT_URL_RE = /^URL[ \t\u00a0]*:[ \t\u00a0]*(https?:\/\/\S+)/im;
const ARCHETYPE_LABELS = [
  'Arquétipo',  // Portuguese
  'Arquetipo',  // Spanish
  'Archétype',  // French
  'Archetype',  // English, Dutch and Chinese, and French without the accent
  'Archetipo',  // Italian
  'Archetyp',   // German and Polish
  'Arketipe',   // Indonesian
  'Arketype',   // Danish and Norwegian
  'Arketip',    // Turkish
  'Архетип',    // Russian and Ukrainian
];

const HEADER_HSPACE = '[ \\t\\u00a0]*';
const REPORT_ARCHETYPE_RE = new RegExp(
  `^(?:${ARCHETYPE_LABELS.join('|')})${HEADER_HSPACE}:${HEADER_HSPACE}(.+?)$`,
  'im',
);

/** The app asks for all of them each time somebody opens You, and almost none has changed since. */
const keptReports = new Map();
function parseReport(reportPath) {
  const raw = readTextIfExists(reportPath);
  if (raw === null) return null;
  // The pattern for the table of gaps cannot read Windows line ends.
  const content = raw.replace(/\r\n?/g, '\n');
  const report = {
    company: null,
    role: null,
    url: null,
    archetype: null,
    legitimacyTier: null,
    finalDecision: null,
    seniority: null,
    remote: null,
    teamSize: null,
    comp: null,
    domain: null,
    riskLevel: null,
    confidence: null,
    nextAction: null,
    topStrengths: [],
    discardReasons: [],
    scores: {},
    gaps: [],
  };

  const machineSummary = parseMachineSummary(content);
  if (machineSummary) {
    report.machineSummary = machineSummary;
    report.company = normalizeScalar(machineSummary.company) || report.company;
    report.role = normalizeScalar(machineSummary.role) || report.role;
    report.archetype = normalizeScalar(machineSummary.archetype) || report.archetype;
    report.legitimacyTier = normalizeScalar(machineSummary.legitimacy_tier) || report.legitimacyTier;
    report.finalDecision = normalizeScalar(machineSummary.final_decision) || report.finalDecision;
    report.domain = normalizeScalar(machineSummary.domain) || report.domain;
    report.seniority = normalizeScalar(machineSummary.seniority) || report.seniority;
    report.remote = normalizeScalar(machineSummary.remote) || report.remote;
    report.teamSize = normalizeScalar(machineSummary.team_size) || report.teamSize;
    report.riskLevel = normalizeScalar(machineSummary.risk_level) || report.riskLevel;
    report.confidence = normalizeScalar(machineSummary.confidence) || report.confidence;
    report.nextAction = normalizeScalar(machineSummary.next_action) || report.nextAction;
    report.topStrengths = normalizeList(machineSummary.top_strengths);
    report.discardReasons = normalizeList(machineSummary.discard_reasons);

    if (typeof machineSummary.score === 'number') {
      report.scores.global = machineSummary.score;
    }

    for (const hardStop of normalizeList(machineSummary.hard_stops)) {
      report.gaps.push({ description: hardStop, severity: 'hard stop', mitigation: '' });
    }
    for (const softGap of normalizeList(machineSummary.soft_gaps)) {
      report.gaps.push({ description: softGap, severity: 'soft gap', mitigation: '' });
    }
  }

  const plain = content.replace(/\*\*/g, '');

  // Reports can be in English, Spanish and Chinese.
  const blockARegex = /\|\s*(?:Detected\s+)?(?:Archetype|Arquetipo)\s*\|\s*(.*?)\s*\|/i;
  const seniorityRegex = /\|\s*(?:Seniority|Nivel|Level|资深程度|資深程度)\s*\|\s*(.*?)\s*\|/i;
  const remoteRegex = /\|\s*(?:Remote|Remoto|Location|工作模式)\s*\|\s*(.*?)\s*\|/i;
  const teamRegex = /\|\s*(?:Team|Team size|Equipo|团队规模|團隊規模)\s*\|\s*(.*?)\s*\|/i;
  const compRegex = /\|\s*(?:Comp|Salary|Salario|Listed salary)\s*\|\s*(.*?)\s*\|/i;
  const domainRegex = /\|\s*(?:Domain|Dominio|Industry|(?:技术)?领域|(?:技術)?領域)\s*\|\s*(.*?)\s*\|/i;

  // Newer reports have it as a line at the top.
  const headerArchRegex = REPORT_ARCHETYPE_RE;

  const urlMatch = plain.match(REPORT_URL_RE);
  if (urlMatch && !report.url) report.url = urlMatch[1].trim().replace(/[)>\].,]+$/, '');

  const archMatch = plain.match(blockARegex) || plain.match(headerArchRegex);
  if (archMatch && !report.archetype) report.archetype = archMatch[1].trim();

  const senMatch = plain.match(seniorityRegex);
  if (senMatch && !report.seniority) report.seniority = senMatch[1].trim();

  const remMatch = plain.match(remoteRegex);
  if (remMatch && !report.remote) report.remote = remMatch[1].trim();

  const teamMatch = plain.match(teamRegex);
  if (teamMatch && !report.teamSize) report.teamSize = teamMatch[1].trim();

  const compMatch = plain.match(compRegex);
  if (compMatch && !report.comp) report.comp = compMatch[1].trim();

  const domainMatch = plain.match(domainRegex);
  if (domainMatch && !report.domain) report.domain = domainMatch[1].trim();

  const scoreRegex = /\|\s*(?:CV Match|Match con CV)\s*\|\s*([\d.]+)\/5\s*\|/i;
  const northStarRegex = /\|\s*(?:North Star)\s*\|\s*([\d.]+)\/5\s*\|/i;
  const compScoreRegex = /\|\s*(?:Comp)\s*\|\s*([\d.]+)\/5\s*\|/i;
  const culturalRegex = /\|\s*(?:Cultural signals|Cultural)\s*\|\s*([\d.]+)\/5\s*\|/i;
  const redFlagsRegex = /\|\s*(?:Red flags)\s*\|\s*([-+]?[\d.]+)\s*\|/i;
  const globalRegex = /\|\s*(?:Global)\s*\|\s*([\d.]+)\/5\s*\|/i;

  const cvScoreMatch = plain.match(scoreRegex);
  if (cvScoreMatch && report.scores.cvMatch === undefined) report.scores.cvMatch = parseFloat(cvScoreMatch[1]);

  const nsMatch = plain.match(northStarRegex);
  if (nsMatch && report.scores.northStar === undefined) report.scores.northStar = parseFloat(nsMatch[1]);

  const csMatch = plain.match(compScoreRegex);
  if (csMatch && report.scores.comp === undefined) report.scores.comp = parseFloat(csMatch[1]);

  const culMatch = plain.match(culturalRegex);
  if (culMatch && report.scores.cultural === undefined) report.scores.cultural = parseFloat(culMatch[1]);

  const rfMatch = plain.match(redFlagsRegex);
  if (rfMatch && report.scores.redFlags === undefined) report.scores.redFlags = parseFloat(rfMatch[1]);

  const glMatch = plain.match(globalRegex);
  if (glMatch && report.scores.global === undefined) report.scores.global = parseFloat(glMatch[1]);

  const gapTableRegex = /\|\s*Gap\s*\|\s*Severity\s*\|.*?\n\|[-|\s]+\n([\s\S]*?)(?:\n\n|\n##|\n\*\*|$)/i;
  const gapTableMatch = content.match(gapTableRegex);
  if (gapTableMatch) {
    const gapRows = gapTableMatch[1].split('\n').filter(r => r.startsWith('|'));
    for (const row of gapRows) {
      const cols = row.split('|').map(s => s.trim()).filter(Boolean);
      if (cols.length >= 2) {
        const duplicate = report.gaps.some(g => g.description.toLowerCase() === cols[0].toLowerCase());
        if (!duplicate) {
          report.gaps.push({
            description: cols[0],
            severity: cols[1].toLowerCase(),
            mitigation: cols[2] || '',
          });
        }
      }
    }
  }

  return report;
}

function classifyRemote(raw) {
  if (!raw) return 'unknown';
  const lower = raw.toLowerCase();
  // The narrow rules come first, because "US only" and "global" posts say "remote" too.
  if (/\b(us[- ]?only|canada[- ]?only|residents only|usa only|us residents|canada residents)\b/.test(lower)) return 'geo-restricted';
  if (/\bargentina\s+remote\s+only\b/.test(lower)) return 'geo-restricted';
  if (/\b(hybrid|on-?site|office|columbus|cape town|relocat)\b/.test(lower)) return 'hybrid/onsite';
  // "不支持远程" (no remote work) has "远程" (remote) in it, so it is asked first. "无需到岗" (no need to come in) is not the office.
  if (/(?<!(?:无|無|不)(?:需|須|须|必|用)要?)(?:混合|现场|現場|到岗|到崗|坐班|进办公室|進辦公室)|不支持(?:纯|純)?(?:远程|遠端|遠程)/.test(lower)) return 'hybrid/onsite';
  // No \b here, because it never fits after the "+" of "70+".
  if (/(?<!\w)(global|anywhere|worldwide|no restrict|70\+|work from anywhere)(?!\w)/.test(lower)) return 'global remote';
  if (/全球(?:远程|遠端|遠程)|不限地[点點區区]/.test(lower)) return 'global remote';
  if (/\b(remote|latam|americas|brazil|fully remote)\b/.test(lower)) return 'regional remote';
  if (/远程|遠端|遠程|居家办公|居家辦公/.test(lower)) return 'regional remote';
  return 'unknown';
}

function classifyCompanySize(teamSize) {
  if (!teamSize) return 'unknown';
  const lower = teamSize.toLowerCase();
  const nums = lower.match(/\d[\d,]*/g);
  if (nums) {
    const max = Math.max(...nums.map(n => parseInt(n.replace(/,/g, ''))));
    if (max <= 50) return 'startup';
    if (max <= 500) return 'scaleup';
    return 'enterprise';
  }
  if (/\b(small|elite|tiny|founding)\b/.test(lower)) return 'startup';
  if (/\b(large|enterprise|global)\b/.test(lower)) return 'enterprise';
  return 'unknown';
}

export function extractBlockerType(gap) {
  const rawDesc = String(gap?.description ?? '');
  const desc = rawDesc.toLowerCase();
  const sev = String(gap?.severity ?? '').toLowerCase();
  if (sev.includes('nice') || sev.includes('soft')) return null;
  if (/\b(residency|us[- ]only|canada|location|visa|geo|country|region)\b/.test(desc)) return 'geo-restriction';
  // As it was written, because the capital in "Go" counts.
  if (extractTechMentions(rawDesc).length > 0) return 'stack-mismatch';
  // "Point de vue" is French for "point of view".
  if (/\b(node|vue)\b/.test(desc.replace(/\bpoints?\s+de\s+vue\b/g, ' '))) return 'stack-mismatch';
  if (/\b(senior|staff|lead|principal|director|manager|head)\b/.test(desc)) return 'seniority-mismatch';
  if (/\b(hybrid|on-?site|office|relocat)\b/.test(desc)) return 'onsite-requirement';
  // The same in Chinese.
  if (/签证|簽證|工作许可|工作許可|地点|地點|地域|国家|國家|迁居|遷居|搬迁|搬遷/.test(desc)) return 'geo-restriction';
  if (/年限|资深|資深|职级|職級|级别|級別/.test(desc)) return 'seniority-mismatch';
  if (/混合|到岗|到崗|坐班|现场|現場|不支持(?:纯|純)?(?:远程|遠端|遠程)/.test(desc)) return 'onsite-requirement';
  return 'other';
}

// Older rows have quotes around the reason. The last one can be missing, because a reason is read only up to a comma.
function unquoteReason(label) {
  const quoted = /^"([^"]*)"?$|^'([^']*)'?$/.exec(label);
  return quoted ? (quoted[1] ?? quoted[2]).trim() : label;
}

/** The reasons in the notes of a row. One that is not on the list keeps its own words. */
function recordedDiscardReasons(entry, vocabulary = null) {
  if (!REASON_BEARING.has(entry.outcome)) return new Set();
  const matches = (entry.notes || '').match(/(?:DISCARD|SKIP):\s*([^,;\n]+)/gi) || [];
  return new Set(matches
    .map(match => unquoteReason(match.replace(/^(?:DISCARD|SKIP):\s*/i, '').trim()).toLowerCase())
    .filter(Boolean)
    .map(label => canonicalDiscardReason(label, vocabulary) ?? label));
}

const DISCARD_REASONS_FILE = join(dirname(dirname(fileURLToPath(import.meta.url))), 'templates/discard-reasons.yml');

/** null when the list cannot be read. Every reason then counts as `other`. */
export function loadDiscardReasonVocabulary(file = DISCARD_REASONS_FILE) {
  try {
    const parsed = loadYaml(readFileSync(file, 'utf8'));
    const reasons = Array.isArray(parsed?.reasons) ? parsed.reasons : [];
    const ids = reasons.map(reason => reason?.id).filter(id => typeof id === 'string' && id);
    return ids.length > 0 ? new Set(ids) : null;
  } catch {
    return null;
  }
}

// Only another spelling is the same reason. A word that means the same is never guessed.
function discardReasonKey(label) {
  return label.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

// "geo_restriction: relocation to Singapore" is the reason before the colon.
function canonicalDiscardReason(label, vocabulary) {
  if (!vocabulary) return null;
  const key = discardReasonKey(label);
  if (vocabulary.has(key)) return key;
  const colon = label.search(/[:：]/);
  if (colon < 1) return null;
  const head = discardReasonKey(label.slice(0, colon));
  return vocabulary.has(head) ? head : null;
}

/**
 * What the reports expected, apart from what happened. An empty list in a report says "no reason expected" and counts, and a missing
 * one says nothing. Reasons that are not on the list are shown, but in no share.
 */
export function buildPredictedDiscardReasonSignals(enriched, vocabulary = loadDiscardReasonVocabulary()) {
  const counts = new Map();
  const otherCounts = new Map();
  let entriesWithOther = 0;
  const coverage = {
    entriesWithReports: 0,
    entriesWithPredictionData: 0,
    entriesWithPredictions: 0,
    entriesWithRecordedReasons: 0,
    // Those that can be compared, not those that agree.
    entriesWithBothSources: 0,
  };
  for (const entry of enriched) {
    const hasRecordedReasons = recordedDiscardReasons(entry).size > 0;
    if (hasRecordedReasons) coverage.entriesWithRecordedReasons++;
    if (!entry.report) continue;
    coverage.entriesWithReports++;
    const raw = entry.report.machineSummary?.discard_reasons;
    // normalizeList() makes a text of an object in a list, which is no reason. Older reports have one text and no list.
    if (typeof raw !== 'string'
        && !(Array.isArray(raw) && raw.every(reason => typeof reason === 'string'))) continue;
    coverage.entriesWithPredictionData++;
    if (hasRecordedReasons) coverage.entriesWithBothSources++;
    const reasons = new Set((entry.report.discardReasons || [])
      .map(reason => reason.trim().toLowerCase()).filter(Boolean));
    if (reasons.size > 0) coverage.entriesWithPredictions++;
    const canonical = new Set();
    const other = new Set();
    for (const reason of reasons) {
      const key = canonicalDiscardReason(reason, vocabulary);
      if (key) canonical.add(key);
      else other.add(reason);
    }
    for (const reason of canonical) counts.set(reason, (counts.get(reason) || 0) + 1);
    for (const reason of other) otherCounts.set(reason, (otherCounts.get(reason) || 0) + 1);
    if (other.size > 0) entriesWithOther++;
  }
  const base = coverage.entriesWithPredictionData;
  const byFrequency = (a, b) => b.frequency - a.frequency || a.reason.localeCompare(b.reason);
  return {
    predictedDiscardReasonStats: [...counts.entries()]
      .map(([reason, frequency]) => ({ reason, frequency, percentage: Math.round(frequency / base * 100) }))
      .sort(byFrequency),
    // When these grow, the list needs a new reason.
    predictedDiscardReasonOther: {
      vocabularyLoaded: vocabulary !== null,
      entries: entriesWithOther,
      percentage: base ? Math.round(entriesWithOther / base * 100) : 0,
      reasons: [...otherCounts.entries()]
        .map(([reason, frequency]) => ({ reason, frequency }))
        .sort(byFrequency),
    },
    predictedDiscardReasonBase: base,
    discardReasonCoverage: coverage,
  };
}

/**
 * @param {Array<object>} enriched - The rows with their outcome and report.
 * @param {Set<string>|null} vocabulary - From loadDiscardReasonVocabulary().
 * @returns {object}
 */
function buildPatternSignals(enriched, vocabulary = loadDiscardReasonVocabulary()) {
  const blockerCounts = new Map();
  const blockerBase = gapBearingBase(enriched);
  for (const e of enriched) {
    if (!e.report?.gaps) continue;
    const entryBlockers = new Set();
    for (const gap of e.report.gaps) {
      const type = extractBlockerType(gap);
      if (type) entryBlockers.add(type);
    }
    for (const type of entryBlockers) {
      blockerCounts.set(type, (blockerCounts.get(type) || 0) + 1);
    }
  }
  const blockerAnalysis = [...blockerCounts.entries()]
    .map(([blocker, frequency]) => ({
      blocker,
      frequency,
      percentage: blockerBase ? Math.round((frequency / blockerBase) * 100) : 0,
    }))
    .sort((a, b) => b.frequency - a.frequency);

  const discardReasonCounts = new Map();
  for (const e of enriched) {
    for (const key of recordedDiscardReasons(e, vocabulary)) {
      discardReasonCounts.set(key, (discardReasonCounts.get(key) || 0) + 1);
    }
  }
  const discardReasonBase = discardableBase(enriched);
  const discardReasonStats = [...discardReasonCounts.entries()]
    .map(([reason, frequency]) => ({
      reason,
      frequency,
      percentage: discardReasonBase ? Math.round((frequency / discardReasonBase) * 100) : 0,
    }))
    .sort((a, b) => b.frequency - a.frequency);

  const stackGapCounts = new Map();
  for (const e of enriched) {
    if (!REASON_BEARING.has(e.outcome)) continue;
    if (!e.report?.gaps) continue;
    const entryTechs = new Set();
    for (const gap of e.report.gaps) {
      for (const tech of extractTechMentions(gap.description)) entryTechs.add(tech);
    }
    for (const tech of entryTechs) {
      stackGapCounts.set(tech, (stackGapCounts.get(tech) || 0) + 1);
    }
  }
  const techStackGaps = [...stackGapCounts.entries()]
    .map(([skill, frequency]) => ({ skill, frequency }))
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 15);

  const topDiscardReason = discardReasonStats[0];
  const discardReasonRecommendation = topDiscardReason
    && topDiscardReason.frequency >= Math.max(3, Math.ceil(discardReasonBase * 0.15))
    ? {
      action: `Add "${topDiscardReason.reason}" filter to modes/_custom.md to avoid wasting evaluation effort`,
      reasoning: `"${topDiscardReason.reason}" is the most frequent discard reason (${topDiscardReason.frequency}x, ${topDiscardReason.percentage}% of ${discardReasonBase} eligible entries with self-filtered or negative outcomes).`,
      impact: 'high',
    }
    : null;

  return {
    blockerBase,
    blockerAnalysis,
    discardReasonBase,
    discardReasonStats,
    techStackGaps,
    discardReasonRecommendation,
  };
}

// Only for rows whose report names no kind of job, and the first that fits counts. A person's own kinds of job belong in the reports.
const ROLE_FAMILY_KEYWORDS = Object.freeze([
  ['HR / people operations', /\b(hr|human resources|talent|recruit\w*|payroll|people (ops|operations|partner|coordinator))\b/i],
  ['Learning and development', /\b(instruction\w*|learning|training|curriculum|l&d|e-?learning|educator|teacher)\b/i],
  ['Administrative', /\b(administrat\w*|office|receptionist|secretary|executive assistant|clerk)\b/i],
  ['Data and reporting', /\b(data|analyst|analytics|reporting|bi)\b/i],
  ['Software engineering', /\b(software|engineer\w*|developer|devops|programmer)\b/i],
]);
const UNCLASSIFIED_FAMILY = 'Unclassified';
const familyKey = (name) => name.normalize('NFKC').toLowerCase();
const UNCLASSIFIED_KEY = familyKey(UNCLASSIFIED_FAMILY);
// Advice needs this many applications of one kind, and a rate this many times the overall one.
let MIN_FAMILY_N = 20;
const MIN_FAMILY_LIFT = 2;
const NOT_ENOUGH_DATA = 'not enough data';

export function roleFamilyOf(entry) {
  const archetype = String(entry?.report?.archetype ?? '').trim();
  if (archetype) return archetype;
  const role = String(entry?.role ?? '');
  for (const [family, re] of ROLE_FAMILY_KEYWORDS) {
    if (re.test(role)) return family;
  }
  return UNCLASSIFIED_FAMILY;
}

/** Between which two percentages the real rate lies, for k of n (the Wilson interval at 95%). */
function wilson95(k, n) {
  if (n === 0) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  const r1 = (x) => Math.round(x * 1000) / 10;
  return [r1(Math.max(0, centre - half)), r1(Math.min(1, centre + half))];
}

/**
 * The log of statuses is read too, so that a job rejected after an interview still counts as an interview.
 *
 * @param {Array} enriched
 * @param {string} [statusLogContent] - The text of data/status-log.tsv.
 */
export function buildRoleFamilyInterviewRate(enriched, statusLogContent = '', { minFamilyN = MIN_FAMILY_N } = {}) {
  const ledger = parseStatusLogStages(statusLogContent);
  const statusByNum = new Map(enriched.map(e => [e.num, e.normalizedStatus]));
  const reached = recoverFunnelStages(statusByNum, ledger);
  const r1 = (x) => Math.round(x * 10) / 10;

  const groups = new Map();
  const seen = new Set();
  let applied = 0, interviews = 0;
  for (const e of enriched) {
    if (seen.has(e.num)) continue;
    seen.add(e.num);
    const rank = reached.get(e.num) || 0;
    if (rank < 1) continue;
    const family = roleFamilyOf(e);
    const key = familyKey(family);
    if (!groups.has(key)) groups.set(key, { family, applied: 0, interviews: 0 });
    const g = groups.get(key);
    g.applied++;
    applied++;
    if (rank >= 4) { g.interviews++; interviews++; }
  }

  const families = [...groups.entries()].map(([key, g]) => {
    const sufficientSample = g.applied >= minFamilyN;
    const lifts = interviews > 0 && g.interviews > 0
      && g.interviews * applied >= MIN_FAMILY_LIFT * interviews * g.applied;
    const suggest = key !== UNCLASSIFIED_KEY && sufficientSample && lifts;
    return {
      family: g.family,
      applied: g.applied,
      interviews: g.interviews,
      ratePct: r1((g.interviews / g.applied) * 100),
      ci95Pct: sufficientSample ? wilson95(g.interviews, g.applied) : null,
      sufficientSample,
      verdict: suggest ? 'suggest' : (sufficientSample ? 'no clear lift' : NOT_ENOUGH_DATA),
    };
  }).sort((a, b) => b.applied - a.applied || a.family.localeCompare(b.family));

  const overallRatePct = applied > 0 ? r1((interviews / applied) * 100) : null;
  const suggestions = families.filter(f => f.verdict === 'suggest').map(f =>
    `${f.family}: ${f.interviews}/${f.applied} reached interview (${f.ratePct}%) vs ${overallRatePct}% overall -- consider weighting more applications here. Advisory only; location, pay and visa fit may still outweigh it.`);

  return {
    basis: ledger.length > 0 ? 'ledger' : 'snapshot',
    minFamilyN,
    minLiftRatio: MIN_FAMILY_LIFT,
    overall: { applied, interviews, ratePct: overallRatePct },
    families,
    suggestions,
  };
}

/** What the applications of `root` show, from its files as they are now. `given`: the rows, when they are read already. */
export function analyze(given, { statusLogContent, root = getCallbackRoot() } = {}) {
  const { tracker, trackerDirs, reportsRoots } = placesOf(root);
  const folders = reportsRoots.map((folder) => [folder, realFolder(folder)]);
  const entries = given ?? parseTracker(tracker);
  if (entries.length === 0) {
    return { error: 'No applications found in tracker.', noData: true };
  }

  const enriched = entries.map(e => {
    const reportTarget = firstLinkTarget(e.report);
    // A link starts at the tracker's folder, and in old rows at the main folder.
    let reportData = null;
    if (reportTarget != null) {
      const candidates = new Set([
        ...trackerDirs.map((dir) => join(dir, reportTarget)),
        join(root, reportTarget),
      ]);
      for (const candidate of candidates) {
        if (!folders.some(([folder, real]) => withinReports(candidate, folder, real))) continue;
        reportData = whileSame(keptReports, candidate, parseReport);
        if (reportData) break;
      }
    }
    const outcome = classifyOutcome(e.status);
    // 0 means that there is no number in the cell, and then the score of the report counts.
    const trackerScore = parseScore(e.score);
    const score = trackerScore > 0
      ? trackerScore
      : (Number.isFinite(reportData?.scores?.global) ? reportData.scores.global : 0);

    const remoteSource = reportData?.remote || e.notes || '';
    const teamSource = reportData?.teamSize || '';

    return {
      ...e,
      normalizedStatus: normalizeStatus(e.status),
      outcome,
      score,
      report: reportData,
      remoteBucket: classifyRemote(remoteSource),
      companySize: classifyCompanySize(teamSource),
      vendor: knownAtsVendorOf(reportData?.url),
    };
  });

  // Only what was sent can teach anything.
  const sent = enriched.filter(e => SUBMITTED_STATUSES.has(e.normalizedStatus));
  if (sent.length < MIN_THRESHOLD) {
    return {
      error: `Not enough data: ${sent.length}/${MIN_THRESHOLD} applications sent. Keep applying and come back later.`,
      current: sent.length,
      threshold: MIN_THRESHOLD,
    };
  }

  const funnel = {};
  for (const e of enriched) {
    const s = e.normalizedStatus;
    funnel[s] = (funnel[s] || 0) + 1;
  }

  const scoresByOutcome = Object.fromEntries(OUTCOME_BUCKETS.map((b) => [b, []]));
  for (const e of enriched) {
    if (e.score > 0) scoresByOutcome[e.outcome].push(e.score);
  }

  const scoreStats = (arr) => {
    if (arr.length === 0) return { avg: 0, min: 0, max: 0, count: 0 };
    const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
    return {
      avg: Math.round(avg * 100) / 100,
      min: Math.min(...arr),
      max: Math.max(...arr),
      count: arr.length,
    };
  };

  const scoreComparison = Object.fromEntries(
    OUTCOME_BUCKETS.map((bucket) => [bucket, scoreStats(scoresByOutcome[bucket])])
  );

  const archetypeBreakdown = breakdownBy(enriched, 'archetype', e => e.report?.archetype || 'Unknown');

  const discardVocabulary = loadDiscardReasonVocabulary();
  const {
    blockerBase,
    blockerAnalysis,
    discardReasonBase,
    discardReasonStats,
    techStackGaps,
    discardReasonRecommendation,
  } = buildPatternSignals(enriched, discardVocabulary);

  const remotePolicy = breakdownBy(enriched, 'policy', e => e.remoteBucket);

  const companySizeBreakdown = breakdownBy(enriched, 'size', e => e.companySize);

  // When many employers screen with the same system, one no often means the next (the study is named in `citation` below). It only
  // shows which way gets answers. Whether the system or the kind of job is the cause, a tracker cannot say.
  const isAdvanced = (e) => ADVANCED_STATUSES.has(e.normalizedStatus);

  const submitted = enriched.filter(e => SUBMITTED_STATUSES.has(e.normalizedStatus));
  const overallAdvanced = submitted.filter(isAdvanced).length;
  const overallAdvanceRate = submitted.length > 0
    ? Math.round((overallAdvanced / submitted.length) * 100) : 0;

  const vendorMap = new Map();
  for (const e of submitted) {
    const v = e.vendor || 'unknown';
    if (!vendorMap.has(v)) vendorMap.set(v, { total: 0, advanced: 0 });
    const entry = vendorMap.get(v);
    entry.total++;
    if (isAdvanced(e)) entry.advanced++;
  }

  // All are shown, but only those with enough applications lead to advice.
  const vendorBreakdown = [...vendorMap.entries()]
    .filter(([v]) => v !== 'unknown')
    .map(([vendor, data]) => ({
      vendor,
      total: data.total,
      advanced: data.advanced,
      advanceRate: data.total > 0 ? Math.round((data.advanced / data.total) * 100) : 0,
      sharePct: submitted.length > 0 ? Math.round((data.total / submitted.length) * 100) : 0,
      sufficientSample: data.total >= MIN_VENDOR_N,
    }))
    .sort((a, b) => b.total - a.total);

  const identifiedCount = submitted.length - (vendorMap.get('unknown')?.total || 0);
  const vendorAnalysis = {
    scope: [...VENDOR_ANALYSIS_SCOPE],
    minSampleForClaim: MIN_VENDOR_N,
    submitted: submitted.length,
    identified: identifiedCount,
    coveragePct: submitted.length > 0 ? Math.round((identifiedCount / submitted.length) * 100) : 0,
    overallAdvanceRate,
    breakdown: vendorBreakdown,
    citation: 'Bommasani et al., Algorithmic Monocultures in Hiring, FAccT 2026 (arXiv:2605.27371)',
  };

  const viaChannelAnalysis = buildViaChannelAnalysis(submitted, isAdvanced);

  const scoreThreshold = scoreThresholdFrom(scoresByOutcome.positive, scoresByOutcome.negative);

  const recommendations = [];

  if (discardReasonRecommendation) recommendations.push(discardReasonRecommendation);

  const geoBlocker = blockerAnalysis.find(b => b.blocker === 'geo-restriction');
  if (geoBlocker && geoBlocker.percentage >= 20) {
    recommendations.push({
      action: `Review location and work-authorization filters in portals.yml -- ${geoBlocker.frequency}/${blockerBase} entries carrying gaps (${geoBlocker.percentage}%) hit a geo-restriction blocker`,
      reasoning: `${geoBlocker.frequency} of ${blockerBase} entries carrying gaps are affected by a location or work-authorization restriction. Review these filters before applying to similar roles.`,
      impact: 'high',
    });
  }

  const stackBlocker = blockerAnalysis.find(b => b.blocker === 'stack-mismatch');
  if (stackBlocker && stackBlocker.percentage >= 15) {
    const topGaps = techStackGaps.slice(0, 3).map(g => g.skill).join(', ');
    recommendations.push({
      action: `Filter out roles requiring ${topGaps} as primary stack -- ${stackBlocker.percentage}% hit stack mismatch`,
      reasoning: `Core stack gaps (${topGaps}) are the most common technical blockers in negative outcomes.`,
      impact: 'high',
    });
  }

  if (scoreThreshold.recommended !== null && scoreThreshold.recommended > 3.0) {
    recommendations.push({
      action: `Set minimum score threshold at ${scoreThreshold.recommended}/5 before generating PDFs`,
      reasoning: scoreThreshold.reasoning,
      impact: 'medium',
    });
  }

  const bestArchetype = bestDecidedSegment(archetypeBreakdown);
  if (bestArchetype) {
    recommendations.push({
      action: `Double down on "${bestArchetype.archetype}" roles (${bestArchetype.decidedRate}% of decided outcomes advanced, ${bestArchetype.conversionRate}% of all sent)`,
      reasoning: `${bestArchetype.positive} of ${bestArchetype.decided} decided applications in this archetype advanced (${bestArchetype.awaiting} still awaiting a reply).`,
      impact: 'medium',
    });
  }

  const worstRemote = worstDecidedSegment(remotePolicy);
  if (worstRemote) {
    recommendations.push({
      action: `Avoid "${worstRemote.policy}" roles (0 of ${worstRemote.decided} decided outcomes advanced, ${worstRemote.submitted} sent)`,
      reasoning: `None of the ${worstRemote.decided} decided applications with "${worstRemote.policy}" policy led to progress.`,
      impact: 'medium',
    });
  }

  // Compared with all others and not with the overall rate, which a system with many applications would pull down to its own.
  let deadChannel = null;
  for (const v of vendorBreakdown) {
    if (!v.sufficientSample || v.sharePct < 25) continue;
    const others = submitted.filter(e => (e.vendor || 'unknown') !== v.vendor);
    if (others.length === 0) continue;
    const othersRate = Math.round((others.filter(isAdvanced).length / others.length) * 100);
    // Only when the others do clearly better. When nobody answers, no system is to blame.
    if (v.advanceRate < othersRate && othersRate - v.advanceRate >= 10) {
      if (!deadChannel || v.advanceRate < deadChannel.advanceRate) deadChannel = { ...v, othersRate };
    }
  }
  if (deadChannel) {
    recommendations.push({
      action: `Route ${deadChannel.vendor} companies through referral / direct contact -- ${deadChannel.sharePct}% of your applications flow through it at a ${deadChannel.advanceRate}% advance rate (vs ${deadChannel.othersRate}% through other channels)`,
      reasoning: `${deadChannel.advanced}/${deadChannel.total} ${deadChannel.vendor} applications advanced past screening, well below your other channels. Under algorithmic monoculture (Bommasani et al., FAccT 2026) a shared screener's rejections are correlated -- re-applying the same profile through the same engine has diminishing returns; a human channel bypasses it. Channel yield, not a discrimination claim.`,
      impact: 'high',
    });
  }

  const topAgency = viaChannelAnalysis.breakdown
    .filter(a => a.sufficientSample && a.advanced > 0 && a.advanceRate >= overallAdvanceRate + 10)
    .sort((a, b) => b.advanceRate - a.advanceRate)[0];
  if (topAgency) {
    recommendations.push({
      action: `Prioritize roles via ${topAgency.agency} -- ${topAgency.advanceRate}% advance rate across ${topAgency.total} submissions (overall: ${overallAdvanceRate}%)`,
      reasoning: `${topAgency.advanced}/${topAgency.total} applications through ${topAgency.agency} advanced past screening, well above your overall rate. In an agency-mediated search the highest-leverage decision is which recruiter relationships to invest in -- this one converts. Channel yield, not a causal claim.`,
      impact: 'medium',
    });
  }

  const dates = enriched.map(e => e.date).filter(Boolean).sort();

  const byOutcome = Object.fromEntries(
    OUTCOME_BUCKETS.map((bucket) => [bucket, enriched.filter(e => e.outcome === bucket).length])
  );

  return {
    metadata: {
      total: enriched.length,
      dateRange: { from: dates[0], to: dates[dates.length - 1] },
      analysisDate: localToday(),
      byOutcome,
      outcomeRates: withOutcomeRates({ total: enriched.length, ...byOutcome }),
    },
    funnel,
    scoreComparison,
    archetypeBreakdown,
    roleFamilyInterviewRate: buildRoleFamilyInterviewRate(enriched, statusLogContent ?? readStatusLog(tracker)),
    blockerAnalysis,
    remotePolicy,
    companySizeBreakdown,
    vendorAnalysis,
    viaChannelAnalysis,
    scoreThreshold,
    techStackGaps,
    discardReasonStats,
    ...buildPredictedDiscardReasonSignals(enriched, discardVocabulary),
    // What the percentages above are a share of, so that they can be checked.
    discardReasonBase,
    blockerBase,
    recommendations,
  };
}

if (isMainModule(import.meta.url)) {
  validateFlags(args, KNOWN_FLAGS, USAGE, {
    valueFlags: VALUE_FLAGS,
    requireOperand: true,
    rejectPositionals: true,
  });

  const rawMinThreshold = flagValue(args, '--min-threshold');
  const rawMinVendorN = flagValue(args, '--min-vendor-n');

  if (hasFlag(args, '--min-threshold')) {
    if (rawMinThreshold === undefined || !/^\d+$/.test(String(rawMinThreshold)) ||
        !Number.isSafeInteger(Number(rawMinThreshold))) {
      console.error(`Error: --min-threshold requires a non-negative integer, got "${rawMinThreshold ?? ''}"`);
      process.exit(1);
    }
    MIN_THRESHOLD = Number(rawMinThreshold);
  }

  if (hasFlag(args, '--min-family-n')) {
    const rawMinFamilyN = flagValue(args, '--min-family-n');
    if (rawMinFamilyN === undefined || !/^\d+$/.test(String(rawMinFamilyN)) ||
        !Number.isSafeInteger(Number(rawMinFamilyN)) || Number(rawMinFamilyN) < 1) {
      console.error(`Error: --min-family-n requires a positive integer, got "${rawMinFamilyN ?? ''}"`);
      process.exit(1);
    }
    MIN_FAMILY_N = Number(rawMinFamilyN);
  }

  if (hasFlag(args, '--min-vendor-n')) {
    if (rawMinVendorN === undefined || !/^\d+$/.test(String(rawMinVendorN)) ||
        !Number.isSafeInteger(Number(rawMinVendorN)) || Number(rawMinVendorN) < 1) {
      console.error(`Error: --min-vendor-n requires a positive integer, got "${rawMinVendorN ?? ''}"`);
      process.exit(1);
    }
    MIN_VENDOR_N = Number(rawMinVendorN);
  }

  const result = analyze();

  console.log(JSON.stringify(result, null, 2));

  // An empty tracker is what a new person has, and no failure.
  if (result.error && !result.noData) process.exit(1);
}
