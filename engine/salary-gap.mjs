#!/usr/bin/env node
/**
 * salary-gap.mjs — Desired vs Advertised vs Actual compensation analyzer
 *
 * Salary facts are append-only observations, never mutated:
 *   { tracker#, date, type: desired|advertised|actual|stated, amount, currency, source, note, round, interviewer }
 *
 * Sources folded on read (one write path per fact):
 *   1. reports/{###}-*.md Machine Summary `advertised_comp`  -> advertised (source: jd)
 *   2. data/salary-observations.tsv (user-layer, append-only) -> desired/actual/stated (+ corrections)
 *   3. config/profile.yml compensation.target_range           -> desired default (source: profile)
 *
 * Fold: per (tracker#, type), highest trust tier wins, then latest date.
 *   actual:     contract > offer-letter > recruiter-verbal > user
 *   desired:    user > profile
 *   advertised: user > recruiter-verbal > jd > third-party (unverified estimate; flagged `unverified`)
 *
 * `stated` observations are a separate, narrower-purpose log: a specific number
 * the candidate verbally committed to, in a specific interview round, to a
 * specific interviewer — so a later round does not accidentally contradict it.
 * They carry no trust tier and never participate in the fold/gap math above;
 * look them up with getStatedObservations() or `--stated-for <tracker#>`.
 *
 * Relocation purchasing-power:
 * a transparent, bracket-tax-only comparison between a candidate's home
 * province/state and a posting's destination, keyed off
 * templates/jurisdiction-relocation-tax.yml. Every folded application also
 * gets a `relocation` field when a posting location, an advertised figure, a
 * resolvable home location, and the table are all available — absence of any
 * of those is "not evaluated," never a guessed penalty. NOT financial or tax
 * advice; see that table's own header for the full disclaimer.
 *
 * Run: node engine/salary-gap.mjs             (JSON)
 *      node engine/salary-gap.mjs --summary   (human-readable)
 *      node engine/salary-gap.mjs --stated-for <tracker#>   (prior stated-comp observations, JSON)
 *      node engine/salary-gap.mjs --relocation --gross <amount> --posting-location "<city, province>"
 *                          [--home-location "<city, province>"] [--currency <code>]
 *                                                (ad hoc relocation comparison, JSON)
 *      node engine/salary-gap.mjs --relocation --gross <amount> --posting-location-file <path>
 *                          [--home-location "<city, province>"] [--currency <code>]
 *                                                (same, but the posting location is read
 *                                                 from a file instead of a shell argument —
 *                                                 see CWE-78 note below)
 *      node engine/salary-gap.mjs --relocation --gross <amount> --posting-location-b64 <base64>
 *                          [--home-location "<city, province>"] [--currency <code>]
 *                                                (same, but the posting location arrives as
 *                                                 base64 the caller computed as text; the
 *                                                 only characters that reach argv are
 *                                                 A-Z a-z 0-9 + / = — see CWE-78 note below)
 *
 * `--posting-location` vs `--posting-location-file` (a review CWE-78
 * finding): the posting location is the JD's own verbatim text — untrusted,
 * external, JD-author-controlled. An agent can call this script from a Bash
 * command that it wrote itself. Interpolating that JD text directly into a
 * double-quoted `--posting-location "<JD location>"` argument lets a crafted
 * location containing `$(...)` or backticks execute as a shell command
 * substitution before this script ever sees the string. `--posting-location-file
 * <path>` sidesteps that only when the raw JD text never enters shell syntax:
 * the agent first base64-encodes the complete UTF-8 location as a pure text
 * transformation, then a fixed `node -e` decoder writes those bytes to a
 * temporary file. A quoted heredoc is not safe because JD text equal to its
 * fixed delimiter can close it early. The command line receives only the
 * base64 alphabet and the agent-chosen file PATH, never raw JD text.
 * `--posting-location`
 * itself is unchanged and still accepted (e.g. for trusted/short values typed
 * directly by a human), but the JD-controlled value goes in through the file
 * form.
 */

import { readFileSync, existsSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getCallbackRoot, getProfilePath, resolveTrackerPath } from './path-resolver.mjs';
import { resolveColumns, parseTrackerRow, extractTrackerReportLinks } from './tracker-parse.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { loadMachineSummary } from './lib/machine-summary.mjs';
import { summaryText } from './lib/machine-summary-section.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';
import { parseAnnualCompensation, compensationPeriod, compensationCurrency } from './providers/_salary-text.mjs';

const CALLBACK = getCallbackRoot();
/** The observation log of the workspace a tracker belongs to. */
export const observationsPath = (workspaceRoot) => join(workspaceRoot, 'data/salary-observations.tsv');
const OBS_PATH = observationsPath(CALLBACK);
const REPORTS_DIR = join(CALLBACK, 'reports');
// templates/ is SYSTEM layer (Data Contract) — resolved relative to this
// script's own directory, never the (possibly different) user data root.
const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const RELOCATION_TABLE_PATH = join(CODE_ROOT, 'templates/jurisdiction-relocation-tax.yml');

/**
 * Canonical form of a tracker#/report# so `29` and `029` are one key.
 *
 * Column 1 of the observation log is a tracker#, and the docs tell the user to
 * write it plainly (`29`), while report filenames are zero-padded to three
 * digits (`029-*.md`). Joining those as raw strings made padding load-bearing:
 * the same row wrote two different keys depending on how it was typed.
 *
 * Digits only, so `*` (the profile-desired pseudo-row) and anything unexpected
 * pass through untouched rather than collapsing into each other.
 *
 * @param {string|number} raw - An id as written by a human or a filename.
 * @returns {string} The id without leading zeros, or the input trimmed.
 */
export function normalizeId(raw) {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s;
}

// Sort ids the way a reader expects: 9 before 10. Once ids are unpadded,
// localeCompare would order them lexicographically ('10' < '9'), which the
// previous zero-padded keys had hidden.
const compareIds = (a, b) => {
  const na = /^\d+$/.test(a), nb = /^\d+$/.test(b);
  if (na && nb) return Number(a) - Number(b);
  if (na !== nb) return na ? -1 : 1;
  return a.localeCompare(b);
};

const args = process.argv.slice(2);
const summaryMode = args.includes('--summary');
// Relocation purchasing-power — ad hoc mode: compute a comparison
// directly from CLI inputs, without needing a tracker row or a saved report.
// This is for a FRESH evaluation,
// before anything has been written to reports/ or the tracker.
const relocationMode = args.includes('--relocation');
const relocGrossRaw = flagValue(args, '--gross');
const relocCurrency = flagValue(args, '--currency') ?? null;
const relocPostingLocation = flagValue(args, '--posting-location') ?? null;
// File form (a review CWE-78 finding): the posting location is
// JD-controlled, untrusted text. Reading it from a file the caller already
// wrote — rather than interpolating it into this process's own argv — means
// shell metacharacters in the JD text are never given to a shell to expand in
// the first place. See the file header comment for the full rationale.
const relocPostingLocationFile = flagValue(args, '--posting-location-file') ?? null;
// Base64 form: the caller encodes the location as a pure text
// transformation and passes only the resulting base64, so nothing but
// `A-Z a-z 0-9 + / =` ever reaches argv. That removes the temp file and the
// `node -e` decode step the prompt used to require, while keeping the location
// out of the shell entirely.
const relocPostingLocationB64 = flagValue(args, '--posting-location-b64') ?? null;
// `flagValue` alone cannot distinguish "flag absent" from "flag present but
// given a missing/invalid operand" — both collapse to `undefined`/`null`
// above. `hasFlag` sees the token itself, so the two cases can be told apart
// and a present-but-malformed flag can fail loudly instead of silently
// falling back to --posting-location or misreading the next flag as a path
// (review follow-up finding).
const relocPostingLocationFileFlagPresent = hasFlag(args, '--posting-location-file');
const relocPostingLocationB64FlagPresent = hasFlag(args, '--posting-location-b64');
const relocHomeLocationFlag = flagValue(args, '--home-location') ?? null;

/**
 * Decode a base64 posting location.
 *
 * The caller computes this value as a pure text transformation on the JD text it
 * already has, so the only characters that ever reach argv are `A-Z a-z 0-9 + / =`
 * — none of them shell-special. `Buffer.from(..., 'base64')` is lenient (it skips
 * junk and stops at the first bad byte), so validate the alphabet and the padding
 * first, and treat a decode that produced U+FFFD as a failure: silently accepting
 * it would hand the tax table a corrupted location.
 *
 * @param {string} value
 * @returns {{ ok: true, text: string } | { ok: false, error: string }}
 */
export function decodePostingLocationB64(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: false, error: 'empty value' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) {
    return {
      ok: false,
      error: 'not base64 (expected A-Z a-z 0-9 + / = only, padded to a multiple of 4)',
    };
  }
  const text = Buffer.from(raw, 'base64').toString('utf8');
  if (!text || text.includes('\uFFFD')) {
    return { ok: false, error: 'decoded bytes are not valid UTF-8' };
  }
  return { ok: true, text: text.trim() };
}

const TRUST = {
  actual: { contract: 3, 'offer-letter': 2, 'recruiter-verbal': 1, user: 0 },
  desired: { user: 1, profile: 0 },
  // `third-party` = an unverified pay estimate from an aggregator / salary-estimate
  // site (not the employer, not a recruiter). Lowest tier, advertised-only, so any
  // jd / recruiter-verbal / user row for the same tracker# supersedes it.
  advertised: { user: 2, 'recruiter-verbal': 1, jd: 0, 'third-party': -1 },
};

const VALID_TYPES = new Set(['desired', 'advertised', 'actual', 'stated']);

// --- Observation log parsing (TSV) ---
// line: {tracker#}\t{YYYY-MM-DD}\t{type}\t{amount}\t{currency}\t{source}\t{note}\t{round}\t{interviewer}
// `round`/`interviewer` are two OPTIONAL trailing columns, meaningful only for
// type `stated` (which round, and to whom, the number was said). Appended after
// `note` rather than reordering the existing 7 columns, so every pre-existing
// row in the append-only log — which has no idea these columns exist — keeps
// parsing exactly as before (round/interviewer both default to '').
export function parseObservations(content) {
  const out = [];
  for (const line of String(content || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const cells = t.split('\t');
    if (cells.length < 6) continue;
    const [num, date, type, amount, currency, source, note = '', round = '', interviewer = ''] = cells.map(c => c.trim());
    if (!VALID_TYPES.has(type)) continue;
    // blank currency cell -> UNKNOWN, so the fold's currency guard excludes it from
    // gap math ('' === '' would otherwise pass the strict-equality comparability check)
    out.push({ num, date, type, amount, currency: currency ? currency.toUpperCase() : 'UNKNOWN', source, note, round, interviewer, parsed: parseAnnualCompensation(amount) });
  }
  return out;
}

// --- Stated-comp lookup ---
// Returns prior `stated` observations for a tracker#, oldest first, so a later
// round can be reminded of exactly what was already said and to whom. Deliberately
// NOT folded/trust-ranked like desired/advertised/actual — every prior statement
// stays visible (a candidate needs the full trail, not just the "best" one).
export function getStatedObservations(observations, num) {
  const want = normalizeId(num);
  return observations
    .filter(o => o.type === 'stated' && normalizeId(o.num) === want)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// --- Report-derived advertised observations ---
// Extracts advertised_comp + company + role from one report's Machine Summary.
// num/date come from the filename ({###}-{slug}-{YYYY-MM-DD}.md).
export function reportToObservation(content, num, date) {
  const summary = loadMachineSummary(content);
  if (!summary) return null;
  const company = summaryText(summary.company);
  const role = summaryText(summary.role);
  const adv = summaryText(summary.advertised_comp);
  // posting_location: the JD's own stated work location, verbatim,
  // when it requires relocation — feeds the relocation purchasing-power
  // comparison (see computeRelocationAdjustment below). null when the JD
  // states no location, same no-invented-data posture as advertised_comp.
  const postingLocation = summaryText(summary.posting_location);
  // Currency = the one ISO-4217 code the value names, upper-case only on
  // purpose: lowercase 3-letter English words in sloppy values ("per", "and")
  // must not register as currencies. Tradeoff: a lowercase "100k eur" yields
  // UNKNOWN (excluded from gap math, surfaced in currencyMismatches) — acceptable;
  // a corrective TSV observation with an explicit currency overrides it.
  // Only real codes count, so a label in front ("OTE: 100k USD") is not one.
  // 人民币 and RMB both name CNY. A bare 元 or ¥ names no single currency
  // (CNY, TWD, HKD, JPY), so it stays UNKNOWN like a bare $. Two different
  // codes ("USD equivalent: 100k CAD", "USD 60-80 万人民币") are UNKNOWN too:
  // which one the parsed amount is in cannot be told from the text.
  const currencyGuess = adv ? (compensationCurrency(adv) || 'UNKNOWN') : null;
  return {
    company, role, postingLocation,
    observation: adv === null ? null : {
      num, date, type: 'advertised', amount: adv, currency: currencyGuess,
      source: 'jd', note: 'from report Machine Summary', parsed: parseAnnualCompensation(adv),
      period: compensationPeriod(adv), postingLocation,
    },
  };
}

// --- Relocation purchasing-power ---
//
// Generic engine + jurisdiction-keyed table, same pattern as every other
// umbrella member: the math below never hardcodes a country, a province, or a
// rate — those live entirely in templates/jurisdiction-relocation-tax.yml.
// Deliberately simplified (see that file's NEVER-ASSERT note): federal +
// sub-national MARGINAL BRACKETS ONLY — no basic personal amount, credits,
// CPP/EI, surtaxes, or cost-of-living adjustment. Every input is returned
// alongside the output (inspectable, never opaque), and the `limitations`
// string is part of the result, not an afterthought left to the caller.

/**
 * Load the relocation tax-bands table. Missing/unreadable file is a non-event
 * here (same posture as loadProfileDesired below) — callers treat a null
 * table as "no jurisdiction data available," never a crash.
 *
 * @param {string} [tablePath] - Override for tests.
 * @returns {object|null} The `jurisdictions` map, or null.
 */
export function loadRelocationTable(tablePath = RELOCATION_TABLE_PATH) {
  if (!existsSync(tablePath)) return null;
  try {
    const doc = loadYaml(readFileSync(tablePath, 'utf-8').replace(/\r\n/g, '\n'));
    return doc?.jurisdictions && typeof doc.jurisdictions === 'object' ? doc.jurisdictions : null;
  } catch {
    return null;
  }
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Blocking context markers (review findings #2 and the follow-up
// unseeded-province gap). A bare city-name alias ("Waterloo", "Hamilton",
// "Surrey") collides with a same-named city outside the table's country, OR
// with a same-named city in a Canadian province/territory the table simply
// has not seeded yet ("Hamilton, Quebec" sharing its name with CA-ON's
// Hamilton). Rather than try to enumerate every colliding city, block a
// city-only match whenever the text ALSO names an unambiguous place the weak
// match cannot be — a US state, the UK, New Zealand, … — OR one of the
// Canadian provinces/territories not yet seeded in
// templates/jurisdiction-relocation-tax.yml — real signal the city-name
// alias alone cannot see.
const BLOCKING_CONTEXT_MARKERS = [
  'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut',
  'Delaware', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa',
  'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan',
  'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada',
  'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina',
  'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island',
  'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont',
  'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming',
  'United States', 'USA',
  'United Kingdom', 'UK', 'England', 'Scotland', 'Wales',
  'New Zealand', 'Australia',
  // Unseeded Canadian jurisdictions: a city alias must not override them.
  'Quebec', 'Québec', 'QC', 'Manitoba', 'MB', 'Saskatchewan', 'SK',
  'New Brunswick', 'NB', 'Prince Edward Island', 'PE',
  'Newfoundland and Labrador', 'NL', 'Yukon', 'YT',
  'Northwest Territories', 'NT', 'Nunavut', 'NU',
];
const hasBlockingContext = (text) => BLOCKING_CONTEXT_MARKERS.some(
  (m) => new RegExp(`\\b${escapeRegExp(m)}\\b`, 'i').test(text),
);

// An alias is a "strong" signal (a province/state's own name or its short
// abbreviation) when it either IS the jurisdiction's own name, or reduces to
// a bare 2-letter uppercase code once leading punctuation is stripped (", ON"
// / " ON" -> "ON"). Everything else (a city name) is a "weak" signal: on its
// own it can be a same-named city in another country entirely.
function isStrongAlias(alias, row) {
  const bare = alias.replace(/^[,\s]+/, '').trim();
  if (/^[A-Z]{2}$/.test(bare)) return true;
  const provinceName = String(row?.jurisdiction_name ?? '').split(',')[0].trim();
  return !!provinceName && bare.toLowerCase() === provinceName.toLowerCase();
}

// Whole-word match for a name/city alias; a short (2-letter) abbreviation
// alias is matched case-SENSITIVELY with its own boundary set so "ON" never
// fires on the "on" in "on-site" or "in office on Fridays".
function textContainsAlias(text, alias) {
  const bare = alias.replace(/^[,\s]+/, '').trim();
  if (!bare) return false;
  if (/^[A-Z]{2}$/.test(bare)) {
    const re = new RegExp(`(^|[\\s,(])${escapeRegExp(bare)}(?=$|[\\s,).])`);
    return re.test(text);
  }
  const re = new RegExp(`\\b${escapeRegExp(bare)}\\b`, 'i');
  return re.test(text);
}

/**
 * Match a free-text location string (the candidate's own config/profile.yml
 * location, or a posting's stated work location) against the table's
 * jurisdiction `aliases`.
 *
 * Evidence-strength honesty (umbrella rule #5): no match, or an ambiguous
 * match against more than one DIFFERENT jurisdiction, returns null — never a
 * guess. A federal-level row is never matched directly; it carries no aliases
 * and is combined with whichever sub-national row matched instead.
 *
 * Matching is whole-word and (for short abbreviation aliases) case-sensitive
 * (review finding #2) — a naive substring match previously turned
 * "Austin, TX (on-site)" into CA-ON via the "on" in "on-site". A province/
 * state name or abbreviation ("NS", "Ontario") is a STRONG signal and wins
 * outright over a bare city name, which disambiguates "Halifax, NS (in
 * office on Fridays)" to CA-NS only. When the only match is a bare city-name
 * alias (no strong signal in the text at all), the text is also checked for
 * an unambiguous blocking context marker — a US state, "UK", "New Zealand",
 * … or an unseeded Canadian province/territory ("Quebec", "QC", …) — "Waterloo,
 * Iowa", "Hamilton, New Zealand", "Surrey, UK" and "Hamilton, Quebec" all
 * share city names with CA-ON/CA-BC towns but are not those towns, and a
 * bare city name alone is not strong enough evidence to override that.
 *
 * @param {string} text - Free-text location.
 * @param {object} jurisdictions - Table from loadRelocationTable().
 * @returns {string|null} The matched jurisdiction code, or null.
 */
export function matchJurisdiction(text, jurisdictions) {
  const s = String(text ?? '').trim();
  if (!s || !jurisdictions) return null;

  const strongMatches = new Set();
  const weakMatches = new Set();
  for (const [code, row] of Object.entries(jurisdictions)) {
    if (row?.level === 'federal') continue;
    let strongHit = false;
    let weakHit = false;
    for (const alias of row?.aliases ?? []) {
      const a = String(alias ?? '').trim();
      if (!a || !textContainsAlias(s, a)) continue;
      if (isStrongAlias(a, row)) strongHit = true;
      else weakHit = true;
    }
    if (strongHit) strongMatches.add(code);
    else if (weakHit) weakMatches.add(code);
  }

  // A province/state name or abbreviation always wins over a bare city name,
  // and resolves ambiguity between two jurisdictions that happen to share a
  // city name's text (the weak match is simply discarded in that case).
  if (strongMatches.size > 0) return strongMatches.size === 1 ? [...strongMatches][0] : null;
  if (weakMatches.size !== 1) return null;

  const onlyCode = [...weakMatches][0];
  if (hasBlockingContext(s)) return null; // bare city name only, blocking context present -> no guess
  return onlyCode;
}

/**
 * Progressive bracket tax: each band's rate applies only to the slice of
 * income inside it. `brackets` must be ascending by `up_to`, with the top
 * (unbounded) bracket carrying `up_to: null`.
 *
 * @param {Array<{up_to: number|null, rate: number}>} brackets
 * @param {number} income - Non-negative gross amount.
 * @returns {number|null} Total tax, or null on malformed input.
 */
export function bracketTax(brackets, income) {
  if (!Array.isArray(brackets) || brackets.length === 0 || !(income >= 0)) return null;
  let tax = 0;
  let floor = 0;
  for (const b of brackets) {
    const cap = b?.up_to === null || b?.up_to === undefined ? Infinity : Number(b.up_to);
    const rate = Number(b?.rate);
    if (!Number.isFinite(rate) || (Number.isFinite(cap) && cap <= floor)) return null; // malformed table, never silently mis-tax
    const slice = Math.max(0, Math.min(income, cap) - floor);
    tax += slice * rate;
    floor = cap;
    if (income <= cap) break;
  }
  return tax;
}

/**
 * Transparent, bracket-only relocation purchasing-power comparison between
 * the candidate's home jurisdiction and a posting's destination jurisdiction.
 *
 * NOT FINANCIAL OR TAX ADVICE — a corroborating data point only, per the
 * umbrella's warn-only, human-in-the-loop rule. Never a verdict on whether the
 * posting is a "good" or "bad" offer.
 *
 * @param {object} params
 * @param {number} params.grossAnnual - Gross annual compensation, in `currency`.
 * @param {string} params.homeCode - Jurisdiction code of the candidate's home province/state.
 * @param {string} params.destCode - Jurisdiction code of the posting's work location.
 * @param {object} params.jurisdictions - Table from loadRelocationTable().
 * @param {string} [params.currency] - The currency `grossAnnual` is actually denominated
 *   in (e.g. the advertised comp's own currency, or the ad hoc `--currency` flag).
 *   A table row's `currency` field (all seeded rows carry one) must match this,
 *   case-insensitively, or the comparison is refused rather than silently taxed
 *   under the wrong jurisdiction's brackets (review finding #3).
 * @returns {object} `{ ok: true, ... }` or `{ ok: false, reason }`.
 */
export function computeRelocationAdjustment({ grossAnnual, homeCode, destCode, jurisdictions, currency }) {
  if (!jurisdictions) return { ok: false, reason: 'no-table' };
  if (!(grossAnnual > 0)) return { ok: false, reason: 'no-gross-amount' };
  if (!homeCode || !destCode) return { ok: false, reason: 'no-jurisdiction-match' };
  if (homeCode === destCode) return { ok: false, reason: 'same-jurisdiction' };
  const home = jurisdictions[homeCode];
  const dest = jurisdictions[destCode];
  if (!home || !dest) return { ok: false, reason: 'no-jurisdiction-match' };
  if (home.country !== dest.country) return { ok: false, reason: 'cross-country-not-supported' };

  // The brackets below are only meaningful in the table's own currency. Rows
  // that declare one (every seeded CA-* row does) require a known, matching
  // advertised/--currency value — an UNKNOWN or mismatched currency (e.g. a
  // "150k USD" posting) must never be silently run through CAD brackets.
  // Rows carrying no `currency` field (legacy/fixture tables) skip this check
  // entirely, so existing non-CA fixtures keep behaving as before.
  const tableCurrency = dest.currency ?? home.currency ?? null;
  if (tableCurrency) {
    const stated = currency ? String(currency).toUpperCase() : 'UNKNOWN';
    if (stated === 'UNKNOWN' || stated !== String(tableCurrency).toUpperCase()) {
      return { ok: false, reason: 'currency-mismatch' };
    }
  }

  const federalCode = Object.keys(jurisdictions).find(
    (c) => jurisdictions[c]?.level === 'federal' && jurisdictions[c]?.country === home.country,
  );
  const federal = federalCode ? jurisdictions[federalCode] : null;
  if (!federal) return { ok: false, reason: 'no-federal-table' };

  const sideFor = (row) => {
    const federalTax = bracketTax(federal.brackets, grossAnnual);
    const subnationalTax = bracketTax(row.brackets, grossAnnual);
    if (federalTax === null || subnationalTax === null) return null;
    const totalTax = federalTax + subnationalTax;
    return {
      jurisdiction: row.jurisdiction_name, federalTax, subnationalTax, totalTax,
      takeHome: grossAnnual - totalTax, effectiveRate: totalTax / grossAnnual,
    };
  };
  const homeSide = sideFor(home);
  const destSide = sideFor(dest);
  if (!homeSide || !destSide) return { ok: false, reason: 'malformed-brackets' };

  return {
    ok: true,
    grossAnnual,
    taxYear: dest.tax_year ?? home.tax_year ?? null,
    home: homeSide,
    dest: destSide,
    takeHomeDeltaAbs: destSide.takeHome - homeSide.takeHome,
    takeHomeDeltaPct: ((destSide.takeHome - homeSide.takeHome) / homeSide.takeHome) * 100,
    limitations: 'Marginal tax brackets only (federal + provincial/state) — basic personal amount, credits, CPP/EI, surtaxes and cost-of-living are NOT modeled. Not financial or tax advice; a corroborating data point only.',
  };
}

/**
 * Convenience wrapper for a folded application object (see `fold` below):
 * resolves both jurisdictions from free text and delegates to
 * computeRelocationAdjustment, or returns null when the inputs needed to
 * even attempt a match are not available (no posting location, no advertised
 * figure, no home location, or no table) — absence of data is "not
 * evaluated," never a guess.
 *
 * @param {object} a - An application from fold()'s `applications` array.
 * @param {{jurisdictions: object|null, homeLocation: string|null}} ctx
 * @returns {object|null}
 */
export function relocationForApplication(a, { jurisdictions, homeLocation }) {
  const postingLocation = a?.advertised?.postingLocation;
  if (!jurisdictions || !homeLocation || !postingLocation || !a?.advertised) return null;
  // parseAmount() already refuses every explicitly non-annual period. A
  // periodless figure is annual only at annual-scale magnitude, so an
  // unlabelled hourly rate cannot silently become a gross salary.
  if (a.advertised.period && a.advertised.period !== 'annual') return null;
  if (a.advertised.period === null && !(a.advertised.value >= 10000)) return null;
  const homeCode = matchJurisdiction(homeLocation, jurisdictions);
  const destCode = matchJurisdiction(postingLocation, jurisdictions);
  return computeRelocationAdjustment({
    grossAnnual: a.advertised.value, homeCode, destCode, jurisdictions,
    currency: a.advertised.currency,
  });
}

const pctDelta = (from, to) => ((to - from) / from) * 100;
const median = (nums) => {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function pickEffective(type, candidates) {
  const tiers = TRUST[type];
  // Object.hasOwn, not `in`: a TSV source like "toString" would pass an `in`
  // check via Object.prototype and poison the trust sort with a function value.
  const usable = candidates.filter(o => o.type === type && o.parsed !== null && Object.hasOwn(tiers, o.source));
  if (!usable.length) return null;
  const ranked = usable.map((o, i) => ({ o, i }));
  ranked.sort((a, b) => (tiers[b.o.source] - tiers[a.o.source]) || (a.o.date < b.o.date ? 1 : a.o.date > b.o.date ? -1 : 0) || (b.i - a.i));
  const top = ranked[0].o;
  return {
    value: top.parsed.mid, source: top.source, date: top.date,
    currency: top.currency, raw: top.amount,
    period: top.period ?? compensationPeriod(top.amount),
    postingLocation: top.postingLocation ?? null,
    // only present when true, so output for data without third-party rows is unchanged
    ...(top.source === 'third-party' ? { unverified: true } : {}),
  };
}

// --- Fold + aggregates ---
export function fold(observations, apps, profileDesired) {
  // Both sides of the join are canonicalised, so a row written `29` and a row
  // written `029` fold into one application instead of two keys, one of which
  // silently matched a different row's report.
  const appsByNum = new Map(Object.entries(apps ?? {}).map(([k, v]) => [normalizeId(k), v]));
  const byNum = new Map();
  for (const o of observations) {
    const key = normalizeId(o.num);
    if (!byNum.has(key)) byNum.set(key, []);
    byNum.get(key).push(o);
  }

  const applications = [];
  const orphans = [];
  const currencyMismatches = [];
  const unparseable = observations
    .filter(o => o.parsed === null && o.amount && o.amount !== '?')
    .map(o => ({ num: normalizeId(o.num), type: o.type, raw: o.amount }));
  // pickEffective only trusts sources in TRUST[type]'s vocabulary — anything else
  // (e.g. the `recruiter_verbal` underscore typo) must be reported, not silently
  // dropped. Report-derived obs are always `jd` and profile obs `profile`, so in
  // practice only TSV lines can land here.
  const invalidSources = observations
    .filter(o => TRUST[o.type] && !Object.hasOwn(TRUST[o.type], o.source))
    .map(o => ({ num: normalizeId(o.num), type: o.type, source: o.source }));

  const explicitProfileCurrency = String(profileDesired?.currency ?? '').trim();
  const profileObs = profileDesired?.amount ? {
    num: '*', date: '0000-00-00', type: 'desired', amount: profileDesired.amount,
    currency: explicitProfileCurrency
      ? explicitProfileCurrency.toUpperCase()
      : (compensationCurrency(profileDesired.amount) || 'UNKNOWN'),
    source: 'profile', note: '', parsed: parseAnnualCompensation(profileDesired.amount),
  } : null;
  // a garbage profile target (e.g. "competitive") would otherwise vanish silently:
  // quality.unparseable above is built from TSV/report observations only
  if (profileObs && profileObs.parsed === null && profileObs.amount !== '?') {
    unparseable.push({ num: '*', type: 'desired', raw: profileObs.amount, source: 'profile' });
  }

  for (const [num, obs] of byNum) {
    const meta = appsByNum.get(num);
    if (!meta) { orphans.push({ num, count: obs.length }); continue; }
    const trail = [...obs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const desired = pickEffective('desired', profileObs ? [...obs, profileObs] : obs);
    const advertised = pickEffective('advertised', obs);
    const actual = pickEffective('actual', obs);
    // Gap pcts only compare like currencies — no FX conversion, so a cross-currency
    // pct would be meaningless. Gap math requires a PROVEN shared currency: strict
    // string equality AND neither side UNKNOWN (two UNKNOWNs could be different real
    // currencies, so UNKNOWN is never comparable — not even with itself). Skips are
    // reported in quality.currencyMismatches, never dropped silently.
    const advComparable = advertised && actual && advertised.currency === actual.currency && advertised.currency !== 'UNKNOWN';
    const desComparable = desired && actual && desired.currency === actual.currency && desired.currency !== 'UNKNOWN';
    if (advertised && actual && !advComparable) currencyMismatches.push({ num, comparison: 'advertised-vs-actual', currencies: [advertised.currency, actual.currency] });
    if (desired && actual && !desComparable) currencyMismatches.push({ num, comparison: 'desired-vs-actual', currencies: [desired.currency, actual.currency] });
    applications.push({
      num, company: meta.company, role: meta.role, postingLocation: meta.postingLocation ?? null,
      desired, advertised, actual, trail,
      advToActPct: advComparable ? pctDelta(advertised.value, actual.value) : null,
      desiredToActPct: desComparable ? pctDelta(desired.value, actual.value) : null,
    });
  }
  // apps with no observations at all but a profile desired still get the default
  for (const [num, meta] of appsByNum) {
    if (!byNum.has(num) && profileObs) {
      applications.push({
        num, company: meta.company, role: meta.role, postingLocation: meta.postingLocation ?? null,
        desired: pickEffective('desired', [profileObs]), advertised: null, actual: null,
        trail: [], advToActPct: null, desiredToActPct: null,
      });
    }
  }
  applications.sort((a, b) => compareIds(a.num, b.num));

  const byCurrency = {};
  const byCompanyRole = {};
  const today = applications.flatMap(a => a.trail.map(t => t.date)).sort().pop() ?? null;
  for (const a of applications) {
    if (!a.actual) continue;
    const cur = a.actual.currency || 'UNKNOWN';
    byCurrency[cur] ??= { confirmed: 0, advGaps: [], atOrAboveAdvertised: 0, desiredCompared: 0, atOrAboveDesired: 0, newestActual: null };
    const agg = byCurrency[cur];
    agg.confirmed += 1;
    agg.newestActual = [agg.newestActual, a.actual.date].filter(Boolean).sort().pop();
    // pct !== null implies both sides exist AND currencies match (see fold above),
    // so cross-currency pairs are excluded from gap lists and at/above counts alike.
    if (a.advToActPct !== null) {
      agg.advGaps.push(a.advToActPct);
      if (a.actual.value >= a.advertised.value) agg.atOrAboveAdvertised += 1;
    }
    if (a.desiredToActPct !== null) {
      agg.desiredCompared += 1;
      if (a.actual.value >= a.desired.value) agg.atOrAboveDesired += 1;
    }

    // Legacy reports (no Machine Summary) fold with null company/role — without
    // a fallback every legacy row would collapse into one shared "null|null"
    // bucket. Key those per application instead, with display fields that render
    // meaningfully in printSummary.
    const legacy = !a.company && !a.role;
    const key = legacy ? `#${a.num}` : `${a.company}|${a.role}`;
    byCompanyRole[key] ??= legacy
      ? { company: `report #${a.num}`, role: '(no Machine Summary)', confirmed: 0, advToActPcts: [] }
      : { company: a.company, role: a.role, confirmed: 0, advToActPcts: [] };
    byCompanyRole[key].confirmed += 1;
    if (a.advToActPct !== null) byCompanyRole[key].advToActPcts.push(a.advToActPct);
  }
  for (const agg of Object.values(byCurrency)) {
    // The mean, the median and atOrAboveAdvertised cover only the actuals that
    // also have an advertised figure in the same currency, usually a minority
    // (most reports carry no advertised_comp), so their n is kept beside them.
    // `confirmed` counts every actual and is not their denominator; with the
    // list deleted it was the only count left, and a mean over one offer read
    // as a mean over all of them. desiredCompared does the same for
    // atOrAboveDesired.
    agg.advertisedCompared = agg.advGaps.length;
    agg.meanAdvToActPct = agg.advGaps.length ? agg.advGaps.reduce((s, v) => s + v, 0) / agg.advGaps.length : null;
    agg.medianAdvToActPct = agg.advGaps.length ? median(agg.advGaps) : null;
    delete agg.advGaps;
  }

  return {
    applications,
    aggregates: { byCurrency, byCompanyRole },
    quality: {
      orphans, unparseable, invalidSources,
      currencyMismatches: currencyMismatches.sort((a, b) => compareIds(a.num, b.num)),
      withoutActual: applications.filter(a => !a.actual).length, latestObservation: today,
    },
  };
}

// --- Real sources ---
const REPORT_FILE_RE = /^(\d+)-.*-(\d{4}-\d{2}-\d{2})\.md$/;

/**
 * Resolve applications from tracker rows, reaching each row's report through
 * its Report link — the same way `set-status.mjs`, `outcome.mjs` and
 * `check-jd-archive.mjs` already do it.
 *
 * Column 1 of `salary-observations.tsv` is documented as a tracker#, but this
 * file used to build its application map from `reports/NNN-*.md` filenames, so
 * it was really joining on report#. Those are two independent counters that
 * "diverge permanently once any row exists without a report" (set-status.mjs),
 * which had three consequences: a report-less row could never match and
 * every observation on it was called an orphan; and once an id was padded to
 * silence that orphan, the figure attached to whichever report happened to carry
 * the same number — a different company, with no warning.
 *
 * Identity rules, in order:
 *   1. A tracker row owns its own id. Company and role come from the row, so a
 *      recruiter-sourced or backfilled row with no report folds like any other.
 *   2. A report the tracker does not link still registers under its own number,
 *      but only if no tracker row already claims that id. This keeps working for
 *      logs written before the tracker carried Report links, without letting a
 *      report re-take an id that belongs to a row.
 *   3. A collision — report R exists, a tracker row is also numbered R, and
 *      that report belongs to a different row — resolves to the tracker row and
 *      is reported in `quality.ambiguousIds`, because a log written under the old
 *      report#-join semantics means something different now and that should be
 *      visible rather than silent.
 *   4. A report linked from more than one tracker row (a repost, a duplicate
 *      row) belongs to the first row in tracker order. Only that row receives its
 *      advertised figure, so one posting is never counted as two applications;
 *      every other linking row is named in `quality.sharedReports`.
 *   5. A Report link whose numeric label disagrees with its target
 *      (`[5](../reports/006-globex-….md)`) names one report, the target — the
 *      file this row will actually be joined against. Attaching both numbers
 *      put two companies' advertised figures on one row, and the fold then kept
 *      whichever arrived last. The label is reported in
 *      `quality.mislabeledReports` instead, because it is a tracker typo the
 *      user should fix, not a second application.
 *
 * @param {object[]} rows - Parsed tracker rows from `parseTrackerRow`.
 * @param {Map<string,object>} reportsByNum - Normalised report# -> `reportToObservation` result.
 * @returns {{apps: object, observations: object[], ambiguousIds: object[], sharedReports: object[], mislabeledReports: object[]}}
 */
export function mapTrackerToApps(rows, reportsByNum) {
  const apps = {};
  const observations = [];
  const linkedBy = new Map(); // report# -> tracker# that links it FIRST (its owner)
  const alsoLinkedBy = new Map(); // report# -> later tracker#s that link the same report
  const mislabeled = []; // Report links whose label names a different report than the target

  for (const row of rows ?? []) {
    const id = normalizeId(row?.num);
    if (!/^\d+$/.test(id)) continue;
    let company = row.company || null;
    let role = row.role || null;
    let postingLocation = null; // No tracker-row equivalent — fills only from a linked report
    const seenReports = new Set();
    for (const link of extractTrackerReportLinks(row.report, row.notes)) {
      // Rule 5: the target is the report identity; a disagreeing label is
      // reported and then dropped, never joined as a second report.
      const rep = normalizeId(link.target);
      const label = link.label == null ? null : normalizeId(link.label);
      if (label !== null && label !== rep
        && !mislabeled.some(m => m.num === id && m.label === label && m.report === rep)) {
        mislabeled.push({ num: id, label, report: rep });
      }
      // Two links to the same report in one cell are one link's worth of figure.
      if (seenReports.has(rep)) continue;
      seenReports.add(rep);
      const report = reportsByNum.get(rep);
      if (!linkedBy.has(rep)) linkedBy.set(rep, id);
      // A report belongs to one application. When a later row links a report an
      // earlier row already owns (a repost, or a duplicate row), attaching its
      // figure again would count one posting as two applications in every
      // aggregate. The first row in tracker order keeps it; the rest are reported.
      const owner = linkedBy.get(rep);
      if (owner !== id) {
        if (!alsoLinkedBy.has(rep)) alsoLinkedBy.set(rep, []);
        if (!alsoLinkedBy.get(rep).includes(id)) alsoLinkedBy.get(rep).push(id);
      }
      if (!report) continue;
      // A legacy report (no Machine Summary) yields null company/role; only fill
      // a gap the tracker row left, never overwrite what the row states.
      if (!company) company = report.company || null;
      if (!role) role = report.role || null;
      if (!postingLocation && owner === id) postingLocation = report.postingLocation || null;
      if (report.observation && owner === id) observations.push({ ...report.observation, num: id });
    }
    apps[id] = { company: company || null, role: role || null, postingLocation: postingLocation || null };
  }

  // Rule 2: reports no row links keep their own id, unless a row owns it.
  for (const [rep, report] of reportsByNum) {
    if (linkedBy.has(rep) || Object.hasOwn(apps, rep)) continue;
    apps[rep] = { company: report.company || null, role: report.role || null, postingLocation: report.postingLocation || null };
    if (report.observation) observations.push({ ...report.observation, num: rep });
  }

  // Rule 3: surface ids whose meaning changes between the two join semantics.
  const ambiguousIds = [];
  for (const [rep, owner] of linkedBy) {
    if (owner !== rep && Object.hasOwn(apps, rep)) ambiguousIds.push({ num: rep, linkedBy: owner });
  }

  // Rule 4: a report linked from more than one row. Its figure went to the owner
  // only; name every other row so the duplicate is visible, not silently dropped.
  const sharedReports = [...alsoLinkedBy]
    .map(([report, others]) => ({ report, owner: linkedBy.get(report), alsoLinkedBy: others.sort(compareIds) }))
    .sort((a, b) => compareIds(a.report, b.report));

  return {
    apps, observations,
    ambiguousIds: ambiguousIds.sort((a, b) => compareIds(a.num, b.num)),
    sharedReports,
    mislabeledReports: mislabeled.sort((a, b) => compareIds(a.num, b.num) || compareIds(a.label, b.label)),
  };
}

function readReportsByNum() {
  const reportsByNum = new Map();
  if (!existsSync(REPORTS_DIR)) return reportsByNum;
  for (const file of readdirSync(REPORTS_DIR)) {
    const m = file.match(REPORT_FILE_RE);
    if (!m) continue;
    const [, num, date] = m;
    let content;
    try { content = readFileSync(join(REPORTS_DIR, file), 'utf-8'); } catch { continue; }
    const r = reportToObservation(content, num, date);
    // A report with no Machine Summary is still a real application, so it
    // registers with null company/role rather than being dropped.
    reportsByNum.set(normalizeId(num), r ?? { company: null, role: null, observation: null });
  }
  return reportsByNum;
}

function readTrackerRows() {
  let trackerPath;
  try { trackerPath = resolveTrackerPath(CALLBACK); } catch { return null; }
  if (!trackerPath || !existsSync(trackerPath)) return null;
  let lines;
  try { lines = readFileSync(trackerPath, 'utf-8').split('\n'); } catch { return null; }
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push(row);
  }
  return rows;
}

function collectSources() {
  const reportsByNum = readReportsByNum();
  const rows = readTrackerRows();
  const observations = [];
  let apps = {};
  let ambiguousIds = [];
  let sharedReports = [];
  let mislabeledReports = [];

  if (rows) {
    const mapped = mapTrackerToApps(rows, reportsByNum);
    apps = mapped.apps;
    observations.push(...mapped.observations);
    ambiguousIds = mapped.ambiguousIds;
    sharedReports = mapped.sharedReports;
    mislabeledReports = mapped.mislabeledReports;
  } else {
    // No readable tracker: fall back to report filenames, which is what this
    // file did before this was fixed. An install without applications.md keeps working.
    for (const [num, report] of reportsByNum) {
      apps[num] = { company: report.company || null, role: report.role || null, postingLocation: report.postingLocation || null };
      if (report.observation) observations.push({ ...report.observation, num });
    }
  }

  if (existsSync(OBS_PATH)) {
    observations.push(...parseObservations(readFileSync(OBS_PATH, 'utf-8')));
  }

  return { apps, observations, ambiguousIds, sharedReports, mislabeledReports };
}

function loadProfileDesired() {
  const profilePath = getProfilePath();
  if (!existsSync(profilePath)) return null;
  try {
    const profile = loadYaml(readFileSync(profilePath, 'utf-8'));
    const comp = profile?.compensation;
    if (!comp?.target_range) return null;
    return { amount: String(comp.target_range), currency: comp.currency ? String(comp.currency) : null };
  } catch {
    return null; // unreadable profile is a non-event here; doctor.mjs owns that complaint
  }
}

// The candidate's own home location, as free text, for jurisdiction
// matching. `candidate.location` (e.g. "Toronto, ON") is preferred — it
// already follows the "city, province/state abbreviation" convention used
// throughout config/profile.example.yml; `location.city` is the fallback for
// a profile that only fills in the structured `location:` block.
function loadProfileLocation() {
  const profilePath = getProfilePath();
  if (!existsSync(profilePath)) return null;
  try {
    const profile = loadYaml(readFileSync(profilePath, 'utf-8'));
    const candidateLoc = profile?.candidate?.location;
    if (typeof candidateLoc === 'string' && candidateLoc.trim()) return candidateLoc.trim();
    const city = profile?.location?.city;
    return typeof city === 'string' && city.trim() ? city.trim() : null;
  } catch {
    return null; // unreadable profile is a non-event here; doctor.mjs owns that complaint
  }
}

// --- Output ---
const fmtVal = (v) => (v >= 1000 && v % 500 === 0 ? `${v / 1000}k` : String(v));
const fmtEff = (e) => (e ? `${e.unverified ? '~ ' : ''}${fmtVal(e.value)} ${e.currency || ''} (${e.source}, ${e.date})${e.unverified ? ' [unverified estimate]' : ''}`.replace('  ', ' ') : '—');
const fmtPct = (p) => (p === null || p === undefined ? '—' : `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`);
const daysOld = (date) => Math.max(0, Math.round((Date.now() - Date.parse(date)) / 86400000));
// Rounded to the nearest $100 — this is a bracket-only estimate, never claim
// cents-level precision on it.
const fmtMoney = (v) => (Math.round(v / 100) * 100).toLocaleString('en-US');

function printSummary(result) {
  const { applications, aggregates, quality } = result;

  console.log('\nSALARY GAP — desired / advertised / actual\n');

  if (!applications.length) {
    console.log('  No compensation observations yet.');
    console.log('  Sources: reports/*.md Machine Summary `advertised_comp`,');
    console.log('  data/salary-observations.tsv, config/profile.yml compensation.target_range.');
  } else {
    console.log('  Per application:');
    for (const a of applications) {
      const who = [a.company, a.role].filter(Boolean).join(' — ') || '(unknown company/role)';
      console.log(`  #${a.num} ${who}`);
      console.log(`      desired    ${fmtEff(a.desired)}`);
      console.log(`      advertised ${fmtEff(a.advertised)}`);
      console.log(`      actual     ${fmtEff(a.actual)}`);
      if (a.advToActPct !== null || a.desiredToActPct !== null) {
        console.log(`      gap: advertised→actual ${fmtPct(a.advToActPct)}, desired→actual ${fmtPct(a.desiredToActPct)}`);
      }
      if (a.relocation?.ok) {
        const r = a.relocation;
        const cur = a.advertised?.currency && a.advertised.currency !== 'UNKNOWN' ? ` ${a.advertised.currency}` : '';
        const prefix = cur ? '' : '$';
        console.log(`      relocation: ~${prefix}${fmtMoney(r.home.takeHome)}${cur} take-home in ${r.home.jurisdiction} vs ~${prefix}${fmtMoney(r.dest.takeHome)}${cur} in ${r.dest.jurisdiction} (bracket-tax estimate only, not financial/tax advice)`);
      }
    }

    const currencies = Object.entries(aggregates.byCurrency);
    if (currencies.length) {
      console.log('\n  Aggregates (per currency — no FX conversion):');
      for (const [cur, agg] of currencies) {
        console.log(`  ${cur}: ${agg.confirmed} confirmed actual${agg.confirmed === 1 ? '' : 's'} | advertised→actual over ${agg.advertisedCompared}: mean ${fmtPct(agg.meanAdvToActPct)}, median ${fmtPct(agg.medianAdvToActPct)}, at/above advertised ${agg.atOrAboveAdvertised} of ${agg.advertisedCompared} | at/above desired ${agg.atOrAboveDesired} of ${agg.desiredCompared}`);
      }
    }
    const companyRoles = Object.entries(aggregates.byCompanyRole);
    if (companyRoles.length) {
      console.log('\n  By (company, role):');
      for (const [, agg] of companyRoles) {
        const gaps = agg.advToActPcts.length ? `, advertised→actual ${agg.advToActPcts.map(fmtPct).join(' / ')}` : '';
        console.log(`  ${agg.company} — ${agg.role}: ${agg.confirmed} confirmed actual${agg.confirmed === 1 ? '' : 's'}${gaps}`);
      }
    }
  }

  // Data quality — always printed, never smoothed over
  console.log('\n  Data quality:');
  if (quality.unparseable.length) {
    console.log(`  ⚠ ${quality.unparseable.length} unparseable amount${quality.unparseable.length === 1 ? '' : 's'} (excluded from all math):`);
    for (const u of quality.unparseable) console.log(`      #${u.num} ${u.type}: "${u.raw}"`);
  } else {
    console.log('  unparseable amounts: none');
  }
  if (quality.invalidSources.length) {
    console.log(`  ⚠ ${quality.invalidSources.length} observation${quality.invalidSources.length === 1 ? '' : 's'} with unrecognized source (excluded from effective values — check for typos, e.g. recruiter_verbal vs recruiter-verbal):`);
    for (const s of quality.invalidSources) console.log(`      #${s.num} ${s.type}: source "${s.source}"`);
  } else {
    console.log('  unrecognized sources: none');
  }
  if (quality.orphans.length) {
    console.log(`  ⚠ ${quality.orphans.length} orphaned tracker#${quality.orphans.length === 1 ? '' : 's'} (no tracker row carries that number — renumbering/dedup can strand them):`);
    for (const o of quality.orphans) console.log(`      #${o.num} (${o.count} observation${o.count === 1 ? '' : 's'})`);
  } else {
    console.log('  orphaned observations: none');
  }
  if (quality.ambiguousIds?.length) {
    console.log(`  ⚠ ${quality.ambiguousIds.length} id${quality.ambiguousIds.length === 1 ? '' : 's'} mean${quality.ambiguousIds.length === 1 ? 's' : ''} two different applications (column 1 is a tracker#, so these resolve to the tracker row):`);
    // Remediation is per entry: each ambiguous id can belong to a different row,
    // so one shared "re-point it at row N" line would send users to the wrong row.
    for (const a of quality.ambiguousIds) {
      console.log(`      #${a.num}: tracker row #${a.num}, but report ${a.num} belongs to tracker row #${a.linkedBy} — if an older observation on #${a.num} meant the report, re-point it to #${a.linkedBy}`);
    }
  }
  if (quality.sharedReports?.length) {
    console.log(`  ⚠ ${quality.sharedReports.length} report${quality.sharedReports.length === 1 ? ' is' : 's are'} linked from more than one tracker row (its advertised figure is counted once, on the first row):`);
    for (const s of quality.sharedReports) {
      console.log(`      report ${s.report}: counted on #${s.owner}, also linked from ${s.alsoLinkedBy.map(n => `#${n}`).join(', ')}`);
    }
  }
  if (quality.mislabeledReports?.length) {
    const n = quality.mislabeledReports.length;
    console.log(`  ⚠ ${n} Report link${n === 1 ? '' : 's'} name${n === 1 ? 's' : ''} a different report than ${n === 1 ? 'it points' : 'they point'} at (the link target is the report that was joined; the label was not):`);
    // Per entry, like ambiguousIds: each row's label and target are its own, so
    // one shared line would name the wrong pair of numbers for every other row.
    for (const m of quality.mislabeledReports) {
      console.log(`      #${m.num}: label says report ${m.label}, link points at report ${m.report} — joined report ${m.report}; fix the label or re-point the link`);
    }
  }
  if (quality.currencyMismatches.length) {
    console.log(`  ⚠ ${quality.currencyMismatches.length} cross-currency comparison${quality.currencyMismatches.length === 1 ? '' : 's'} skipped (no FX conversion — excluded from all gap math):`);
    for (const m of quality.currencyMismatches) console.log(`      #${m.num} ${m.comparison}: ${m.currencies[0]} vs ${m.currencies[1]}`);
  } else {
    console.log('  cross-currency comparisons skipped: none');
  }
  const currencies = Object.entries(result.aggregates.byCurrency);
  if (currencies.length) {
    for (const [cur, agg] of currencies) {
      console.log(`  ${cur}: n=${agg.confirmed} confirmed actual${agg.confirmed === 1 ? '' : 's'}, newest ${agg.newestActual} (${daysOld(agg.newestActual)} days old)`);
    }
  } else {
    console.log('  confirmed actuals: none in any currency');
  }
  console.log(`  applications without a confirmed actual: ${quality.withoutActual} of ${applications.length}`);
  console.log('');
}

function main() {

  if (hasFlag(args, '--stated-for')) {
    const statedForNum = flagValue(args, '--stated-for');
    if (!statedForNum || !/^\d+$/.test(statedForNum)) {
      console.error('Usage: node engine/salary-gap.mjs --stated-for <tracker#>');
      process.exit(1);
    }
    const { observations } = collectSources();
    const stated = getStatedObservations(observations, statedForNum);
    console.log(JSON.stringify({ num: statedForNum, stated }, null, 2));
    return;
  }

  if (relocationMode) {
    // Ad hoc mode: compute a relocation purchasing-power comparison
    // directly from CLI inputs. This is what a FRESH evaluation uses —
    // before anything has been written to reports/ or the tracker, there is
    // no tracker# to fold against yet.
    const gross = relocGrossRaw !== undefined ? parseAnnualCompensation(relocGrossRaw)?.mid ?? null : null;
    const grossPeriod = relocGrossRaw !== undefined ? compensationPeriod(relocGrossRaw) : null;
    // --posting-location-file wins when both forms are given (CWE-78
    // fix): the file is the safe, non-shell-interpolated path, so prefer it
    // over the inline flag rather than silently falling back to the one a
    // caller may have meant to replace.
    let postingLocation = relocPostingLocation;
    // Base64 form — the safe path the prompts now use. The
    // file form still wins when both are present, because it is the older
    // documented escape hatch and silently preferring a different operand
    // would be a surprise.
    if (relocPostingLocationB64FlagPresent && !relocPostingLocationFileFlagPresent) {
      if (!relocPostingLocationB64 || relocPostingLocationB64.startsWith('-')) {
        console.error(
          `Usage: --posting-location-b64 requires a base64 operand (got ${
            relocPostingLocationB64 ? `'${relocPostingLocationB64}', which looks like another flag` : 'none'
          })`
        );
        process.exit(1);
      }
      const decoded = decodePostingLocationB64(relocPostingLocationB64);
      if (!decoded.ok) {
        console.error(`Invalid --posting-location-b64: ${decoded.error}`);
        process.exit(1);
      }
      postingLocation = decoded.text;
    }
    if (relocPostingLocationFileFlagPresent) {
      // The flag is present — require a real operand before ever touching
      // the filesystem. validateFlags (requireOperand) has already rejected a
      // missing operand, `--posting-location-file=`, and a following long
      // flag; this catches a single-dash operand (`-x`) it leaves through, so
      // a flag-shaped token is never read as a path.
      if (!relocPostingLocationFile || relocPostingLocationFile.startsWith('-')) {
        console.error(
          `Usage: --posting-location-file requires a file path operand (got ${
            relocPostingLocationFile ? `'${relocPostingLocationFile}', which looks like another flag` : 'none'
          })`
        );
        process.exit(1);
      }
      try {
        postingLocation = readFileSync(relocPostingLocationFile, 'utf-8').trim();
      } catch (err) {
        console.error(`Could not read --posting-location-file '${relocPostingLocationFile}': ${err.message}`);
        process.exit(1);
      }
    }
    if (gross === null || !postingLocation) {
      console.error('Usage: node engine/salary-gap.mjs --relocation --gross <amount> (--posting-location "<city, province>" | --posting-location-file <path> | --posting-location-b64 <base64>) [--home-location "<city, province>"] [--currency <code>]');
      process.exit(1);
    }
    const jurisdictions = loadRelocationTable();
    const homeLocation = relocHomeLocationFlag ?? loadProfileLocation();
    const homeCode = matchJurisdiction(homeLocation, jurisdictions);
    const destCode = matchJurisdiction(postingLocation, jurisdictions);
    const inferredRelocCurrency = compensationCurrency(relocGrossRaw);
    const effectiveRelocCurrency = relocCurrency || (inferredRelocCurrency || null);
    const result = grossPeriod === null && !(gross >= 10000)
      ? { ok: false, reason: 'below-annual-scale' }
      : computeRelocationAdjustment({
        grossAnnual: gross, homeCode, destCode, jurisdictions, currency: effectiveRelocCurrency,
      });
    console.log(JSON.stringify({
      inputs: {
        grossAnnual: gross, currency: effectiveRelocCurrency,
        homeLocation, postingLocation, homeCode, destCode,
      },
      ...result,
    }, null, 2));
    return;
  }

  const { apps, observations, ambiguousIds, sharedReports, mislabeledReports } = collectSources();
  const result = fold(observations, apps, loadProfileDesired());
  result.quality.ambiguousIds = ambiguousIds ?? [];
  result.quality.sharedReports = sharedReports ?? [];
  result.quality.mislabeledReports = mislabeledReports ?? [];

  // Annotate each folded application with its relocation comparison,
  // when there is enough data to even attempt one (posting location, an
  // advertised figure, a resolvable home location, and the table). Absence
  // of any of those is "not evaluated" (a.relocation stays null), never a
  // guessed penalty.
  {
    const jurisdictions = loadRelocationTable();
    const homeLocation = loadProfileLocation();
    for (const a of result.applications) {
      a.relocation = relocationForApplication(a, { jurisdictions, homeLocation });
    }
  }

  if (summaryMode) {
    printSummary(result);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}

// Derived from the flags this file actually accepts, so `--help` cannot
// describe an option that does not exist.
const USAGE = `Usage:
  node engine/salary-gap.mjs [--summary] [--stated-for <tracker#>]
  node engine/salary-gap.mjs --relocation --gross <amount>
      (--posting-location "<city, province>" | --posting-location-file <path> | --posting-location-b64 <base64>)
      [--home-location "<city, province>"] [--currency <code>]

  --summary                human-readable table instead of JSON
  --stated-for <tracker#>  prior stated-comp observations for one tracked row
  --relocation             purchasing-power comparison from the flags below
  --gross <amount>         annual gross to compare
  --posting-location <loc> posting location, inline
  --posting-location-file <path>  posting location, read from a file
  --posting-location-b64 <base64> posting location, base64-encoded
  --home-location <loc>    home location (default: config/profile.yml)
  --currency <code>        currency of --gross
  --help, -h               print this and exit`;

const VALUE_FLAGS = [
  '--currency', '--gross', '--home-location', '--posting-location',
  '--posting-location-b64', '--posting-location-file', '--stated-for',
];
const KNOWN_FLAGS = [...VALUE_FLAGS, '--help', '--relocation', '--summary', '-h'];

if (isMainModule(import.meta.url)) {
  // BEFORE any work. An unrecognised flag used to be discarded, so a typo
  // (`--sumary`) printed the full JSON report at exit 0, and a value flag with
  // no operand took the next flag as its value (`--posting-location
  // --home-location X` compared against a city named "--home-location").
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true, rejectPositionals: true });
  main();
}
