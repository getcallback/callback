#!/usr/bin/env node

/**
 * scan.mjs — Zero-token portal scanner with a plugin-based provider layer.
 *
 * Providers live in engine/providers/*.mjs and are loaded at startup. Each provider
 * exports a default object with:
 *   - id: string — matched against `provider:` in portals.yml
 *   - detect(entry): {url}|null — optional auto-detection from careers_url
 *   - fetch(entry, ctx): [{title,url,company,location}] — required
 *
 * Files prefixed with _ are shared helpers (e.g. _http.mjs) and are never
 * loaded as providers. Adding a new HTTP/API source = drop a *.mjs into
 * engine/providers/. Local executable parsers use `engine/providers/local-parser.mjs` when
 * `parser.command` + `parser.script` are set in portals.yml.
 *
 * A tracked_companies entry can set `provider:` explicitly to bypass
 * URL-based auto-detection. The `transport:` field is reserved for future
 * transports — Phase A only ships the http transport.
 *
 * Zero Claude API tokens — pure HTTP + JSON.
 *
 * Usage:
 *   node engine/scan.mjs                  # scan all enabled companies
 *   node engine/scan.mjs --dry-run        # preview without writing files
 *   node engine/scan.mjs --company Cohere # scan a single company
 *   node engine/scan.mjs --quiet                      # accepted for scripts that pass it; the output is the same
 *   node engine/scan.mjs --help                       # print this usage block and exit
 */

import { countryKeywordCodes, countryName, countrySlot, homeCountryCodes, isCountryKeyword, isRemoteAtHome, knownCity, namesHome, namesPlaceOutsideHome, placeCountryCodes, withUsStateComma, withoutCityCountryCode, withoutForeignRegionCode } from './providers/_country.mjs';
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import path from 'path';
import { loadYaml } from './lib/yaml-document.mjs';

import { makeHttpCtx } from './providers/_http.mjs';
import { isCloudflareChallenge, isRefusal } from './lib/refusal.mjs';
import { configureHostPacing } from './providers/_host-pacing.mjs';
import { formatHttpCacheWindow, httpCacheStats, resolveHttpCacheTtlMs, withHttpCache } from './providers/_http-cache.mjs';
import { loadProviders, resolveProvider } from './providers/_registry.mjs';
import { normalizeWorkplaceType } from './providers/_workplace-type.mjs';
import { openProviderIdCache, PROVIDER_ID_CACHE_DIR } from './provider-id-cache.mjs';
import { classifyFetchError } from './verify-portals.mjs';
import { portalTopLevelTypos } from './validate-portals.mjs';
import { listingKeyOf } from './listing-fingerprint.mjs';
import { resolveColumns, parseTrackerRow, normalizeTextKey, extractReqNumber, REQ_NUMBER_RE } from './tracker-parse.mjs';
import { workdayDedupKey, stripWorkdayRepostSuffix, isWorkdayJobUrl } from './providers/workday.mjs';
import { normalizeCompany, appendLedgerRows, companiesMatchIgnoringCorporateForm, LEGAL_SUFFIXES, loadCanonicalStates, resolveCanonicalState, stripStatusDecoration } from './tracker-utils.mjs';
import { renameSyncWithRetry } from './lib/rename-retry.mjs';
import { normalizeCompanyName } from './invite-match.mjs';
import { withPipelineLock } from './pipeline-lock.mjs';
import { buildTitleFilter } from './title-keywords.mjs';
import { flagValue, hasFlag, validateFlags } from './lib/cli-flags.mjs';
import { localToday } from './lib/local-today.mjs';
import { printScanSummaryHeader } from './lib/scan-summary-marker.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { fromTheirFiles, ignoredSettings, retiredSettings, warnIgnoredSettings } from './lib/scan-settings.mjs';
import { OBSERVATIONAL_SCAN_HISTORY_STATUSES, SCAN_HISTORY_COLUMNS, forEachScanHistoryLine, parseScanHistoryLine, parsedScanHistory, scanHistoryCell, scanHistoryRawCell } from './lib/scan-history-columns.mjs';
import { closesAtIso } from './lib/posting-close.mjs';
import { normalizeLocation, USPS_STATES } from './lib/location-normalize.mjs';
import { escapeFormulaCell } from './lib/tsv-formula-escape.mjs';
import { sectionKind } from './lib/pipeline-sections.mjs';
import { canonicalJobKey, stripTrackingParams, LANGUAGE_PARAMS, promoteKnownFragmentIdentity, canonicalizeKnownPostingUrl, googleCareersJobId } from './url-key.mjs';
import { getCallbackRoot, getProfilePath, hasProfileOverride, resolvePipelinePath } from './path-resolver.mjs';
import { normalizeEmploymentType } from './providers/_employment-type.mjs';
import { buildStaffingAgencyFilter, AGENCY_FLAG_NOTE } from './lib/staffing-agency-filter.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA_ROOT = getCallbackRoot();

// .env is the person's own file, so it is read beside their data and not from
// the folder the scan was started in. A value that is already set stays.
try {
  process.loadEnvFile(path.join(DATA_ROOT, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') console.error(`⚠️  I could not read .env, so its settings are not used: ${err.message}`);
}

const parseYaml = loadYaml;

// ── Config ──────────────────────────────────────────────────────────
import { resolveTrackerPath } from './path-resolver.mjs';
import { applyEntryResponseCap } from './lib/entry-response-cap.mjs';
import { locationNameVariants, localizedTitleSignalsRemote, placeName } from './providers/_location-names.mjs';
import { applyEntryTimeout } from './lib/entry-timeout.mjs';
import { boardTruncation } from './lib/board-truncation.mjs';
import { LOCAL_JD_REF, entryLocalRef, entryPosting, entryUrl, pipelineEntries } from './lib/pipeline-md.mjs';

export const PORTALS_PATH = process.env.CALLBACK_PORTALS || path.join(DATA_ROOT, 'portals.yml');
// Overridable for the same reason the input above is. A second
// search lane - a bridge/income track, a career-change track, a partner sharing
// the checkout - already gets its own portals.yml and profile, but without these
// two it still writes into the one inbox and the one dedup history. That is not
// just untidy: scan-history.tsv IS the dedup source, so a posting surfaced in
// lane A is silently counted as a duplicate in lane B and never shown at all.
// Exported because scan-ats-full.mjs writes to
// these same files through appendToPipeline/appendToScanHistory. It used
// to carry its own bare-relative copy, so a sibling could check existence and
// create data/pipeline.md in the cwd, then append the actual results to the
// anchored one. One resolution, imported, cannot drift.
export const SCAN_HISTORY_PATH = process.env.CALLBACK_SCAN_HISTORY || path.join(DATA_ROOT, 'data/scan-history.tsv');
export const PIPELINE_PATH = resolvePipelinePath(DATA_ROOT);

// The closing line names the inbox the new postings went to: CALLBACK_PIPELINE
// moves a search lane's inbox to its own file.
export const pipelineRunHint = (lane = process.env.CALLBACK_PIPELINE) =>
  `→ The new offers wait in ${lane?.trim() || 'data/pipeline.md'} until they are read.`;

export const APPLICATIONS_PATH = resolveTrackerPath(DATA_ROOT);
const PROVIDERS_DIR = path.resolve(CODE_ROOT, 'engine', 'providers');

// No directory creation at import time. Every writer below creates its
// own parent before its first write — scan-history (appendToScanHistory) — and
// pipeline.md goes through pipeline-lock.mjs, which creates data/ for the same
// reason. applications.md and blacklist.md are read-only here. Importing this
// module must stay side-effect free: a sibling that only reads a constant used
// to leave a stray data/ in whatever cwd it ran from.

// A board response can be tens of megabytes, and a request's timer also covers
// reading the body. More requests in flight can therefore make a healthy board
// miss its timeout on a slower connection. CALLBACK_SCAN_CONCURRENCY caps the
// whole company scan, and CALLBACK_SCAN_HOST_CONCURRENCY caps one hostname
// inside it.
export const DEFAULT_CONCURRENCY = 10;

/**
 * A concurrency limit from an env value. Anything but a positive integer falls
 * back to the default: a typo should not stop a scan, and parallelFetch never
 * starts a task under a limit of 0.
 *
 * @param {unknown} raw - Raw env value.
 * @param {number} [fallback=DEFAULT_CONCURRENCY] - Value used when `raw` is unusable.
 * @returns {number}
 */
export function resolveConcurrency(raw, fallback = DEFAULT_CONCURRENCY) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const SCAN_CONCURRENCY = resolveConcurrency(process.env.CALLBACK_SCAN_CONCURRENCY);
export const HOST_CONCURRENCY = resolveConcurrency(process.env.CALLBACK_SCAN_HOST_CONCURRENCY);

export function companyFetchHost(company) {
  try {
    const group = company?._provider?.fetchConcurrencyGroup;
    if (group) return `provider:${company._provider.id}`;
    const detected = company?._provider?.detect?.(company);
    const raw = (detected && typeof detected.url === 'string' && detected.url)
      || (typeof company?.api === 'string' && company.api)
      || (typeof company?.careers_url === 'string' && company.careers_url)
      || '';
    if (!raw) return '';
    return new URL(raw).hostname;
  } catch {
    return '';
  }
}

export function companyFetchPoolOptions(targets, hostLimit = HOST_CONCURRENCY) {
  const limits = new Map();
  const hosts = targets.map((target) => {
    const host = companyFetchHost(target);
    const groupLimit = target?._provider?.fetchConcurrencyGroup?.limit;
    if (Number.isSafeInteger(groupLimit) && groupLimit > 0) {
      limits.set(host, Math.min(hostLimit, groupLimit));
    }
    return host;
  });
  return {
    hostOf: (_task, index) => hosts[index],
    hostLimit: (host) => limits.get(host) ?? hostLimit,
  };
}
const PROGRESS_EVERY = 25;

export function isIgnorableDirectoryFsyncError(err, platform = process.platform) {
  return ['EINVAL', 'ENOTSUP', 'ENOSYS'].includes(err?.code)
    || (platform === 'win32' && ['EACCES', 'EPERM'].includes(err?.code));
}

export function atomicWriteFile(filePath, text) {
  const fileStat = lstatSync(filePath, { throwIfNoEntry: false });
  const targetPath = fileStat?.isSymbolicLink() ? realpathSync(filePath) : filePath;
  const tempPath = `${targetPath}.tmp-${process.pid}-${randomUUID()}`;
  let fd = null;
  let directoryFd = null;
  try {
    const existingMode = existsSync(targetPath) ? statSync(targetPath).mode & 0o7777 : null;
    fd = openSync(tempPath, 'wx', 0o600);
    if (existingMode !== null) fchmodSync(fd, existingMode);
    writeFileSync(fd, text, 'utf-8');
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSyncWithRetry(tempPath, targetPath);
    try {
      directoryFd = openSync(path.dirname(targetPath), 'r');
      fsyncSync(directoryFd);
    } catch (err) {
      if (!isIgnorableDirectoryFsyncError(err)) throw err;
    } finally {
      if (directoryFd !== null) closeSync(directoryFd);
      directoryFd = null;
    }
  } catch (err) {
    if (fd !== null) closeSync(fd);
    if (directoryFd !== null) closeSync(directoryFd);
    try { unlinkSync(tempPath); } catch { /* best effort */ }
    throw err;
  }
}

export function emitJsonReceipt(receipt, exitCode) {
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
  process.exitCode = exitCode;
}

// Provider loading + routing live in engine/providers/_registry.mjs so the portal
// health check (verify-portals.mjs) can reuse the exact same layer without
// importing this module.

// ── Title filter ────────────────────────────────────────────────────

// How a keyword matches text lives in title-keywords.mjs, because
// other code needs it too and cannot import this file (scan.mjs
// creates data/ at import time).

// ── Location filter ─────────────────────────────────────────────────
// Optional. If `location_filter` is absent from portals.yml, all locations pass.
// Semantics (case-insensitive substring, in this order):
//   - Empty / whitespace-only / non-string location AND no URL hint → pass
//     (do not penalize missing or malformed provider data), UNLESS
//     `location_filter.strict: true` and a restricting tier (`allow`, `block`,
//     or `block_hard`) is configured — then reject, because a location-
//     restricted sweep against a provider that does not return locations
//     (iCIMS) otherwise silently inverts into "everything, plus matches from
//     everywhere else". Opt-in and default-unchanged.
//   - `block_hard` matches → reject (the only tier `always_allow` cannot
//     override; for country-level terms that are never a false rejection)
//   - `always_allow` matches → pass (takes precedence over `block` — lets a
//     multi-location string like "Remote, Belgium or France" through because
//     the home region is an option, even though "france" is blocked). When
//     always_allow names the US as a country (united states / usa / u.s. /
//     u.s.a.), USPS state names and 2-letter codes are additional always_allow
//     matches, so block: [Dublin] does not drop "Dublin, OH".
//   - `block` matches → reject
//   - `allow` empty → pass (already cleared block)
//   - an `always_allow` or `allow` keyword matches the METRO of a US suburb
//     ("Round Rock, TX" is in "Austin, TX") → pass. Checked after both block
//     tiers, which never read the metro, and a keyword that also names the
//     metro's state ("TX", "New York") gains nothing here.
//   - `allow` non-empty → must match a keyword, an exact worldwide label when
//     non-strict and both allow-lists contain only countries, OR the
//     TITLE carries an explicit remote marker (see titleSignalsRemote below),
//     unless `remote_title_fallback: false` disables that final title rescue.

// Normalize a keyword list from portals.yml: tolerates a bare string
// (wrapped to a 1-item array), null/undefined (→ []), and non-string
// entries (filtered out). Survivors are lowercased, trimmed, and any
// resulting empty strings are dropped — an empty keyword would otherwise
// match every location via String.includes(''), silently bypassing the
// other tiers.
function normalizeKeywordList(value) {
  if (value == null) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr
    .filter(k => typeof k === 'string')
    .map(k => k.toLowerCase().trim())
    .filter(Boolean);
}

// Compile a location keyword into a word-boundary matcher.
//
// Plain String.includes() is wrong for location keywords because country and
// city names are prefixes of unrelated US place names. The motivating bug:
// blocking "india" also rejected "Indian Head, MD", "Indiana", and
// "Indianapolis" — real US locations, silently dropped from every scan.
// Likewise "china" would swallow "Chinatown" and "uk -" would swallow "Truck -".
//
// Lookarounds rather than \b so keywords that begin or end with punctuation
// (", IND", "UK -") still anchor correctly — \b is defined relative to word
// characters and behaves surprisingly at a punctuation edge.
// Letters, combining marks and numbers form words in every script; ASCII-only
// boundaries let "al," match inside "Montréal," (including decomposed accents).
// Note: distinct from compileKeyword() above, which serves the *title* filter and
// only boundary-anchors 2-3 letter acronyms. Location keywords need boundaries on
// every keyword, so they get their own compiler rather than changing title-matching
// behaviour. Returns a predicate, mirroring compileKeyword()'s shape.
// Edges are tested one code point at a time against a fully anchored class:
// V8 in Node 26 returns false for /[\p{L}]$/u against an astral letter at
// end-of-string, so "𐐀" lost its trailing boundary and matched "𐐀x".
const LOCATION_WORD_CP = /^[\p{L}\p{M}\p{N}]$/u;
// Chinese and Japanese put no space or punctuation between words, so a letter
// next to a Han or kana keyword does not mean the keyword sits inside a longer
// word: "北京市海淀区" is 北京 + 市 + 海淀区, and "中国北京" is 中国 + 北京. With a
// boundary on those edges, `allow: [北京]` rejected "北京市" (what the Meituan
// provider returns) and "北京市 海淀区" (MokaHR), and `block: [上海]` let "上海市"
// through. An edge in one of these scripts therefore takes no boundary and the
// keyword matches as a substring, the way it did before the boundaries became
// Unicode-aware. Hangul is left out: Korean separates words with spaces.
// Kana are tested by Script_Extensions: the long-vowel mark ー (U+30FC) has
// Script=Common, so `ニュージャージー` would otherwise keep a trailing boundary
// and reject "ニュージャージー州".
const UNSPACED_SCRIPT_CP = /^[\p{Script=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]$/u;
const needsLocationBoundary = (cp) => LOCATION_WORD_CP.test(cp ?? '') && !UNSPACED_SCRIPT_CP.test(cp ?? '');

// Boards ship locations with no-break spaces and doubled spaces: joinup.ch
// returns "St.\u00a0Gallen", and `&#160;` decodes to a raw U+00A0. A
// multi-word keyword is a literal sequence, so "st. gallen" missed it, allow
// rejected the posting, and block let "New\u00a0York" through. Keywords and
// locations both collapse every whitespace run to one ASCII space, as
// foldTitle does for the title filter. Case is left alone, because ISO codes
// are matched against the original-case location.
const foldLocationWhitespace = (s) => s.replace(/\s+/g, ' ');

function compileLocationKeyword(keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const codePoints = [...keyword];
  const startsWord = needsLocationBoundary(codePoints[0]);
  const endsWord = needsLocationBoundary(codePoints.at(-1));
  const prefix = startsWord ? '(?<![\\p{L}\\p{M}\\p{N}])' : '';
  const suffix = endsWord ? '(?![\\p{L}\\p{M}\\p{N}])' : '';
  const re = new RegExp(`${prefix}${escaped}${suffix}`, 'u');
  return (lower) => re.test(lower);
}

// Washington, DC is written "DC", "D.C." and "District of Columbia", and its
// city part is the name of a US state. Two consequences:
//   - `block: ["DC"]` missed "Washington, D.C.": the entry "DC" was matched as
//     an ISO code, so "D.C." never matched it. An entry spelled DC or D.C. (any
//     case) now matches either spelling, in every tier.
//   - `allow: ["Washington"]`, written for the state, admitted every DC
//     posting through the city name. In `allow` and `always_allow` the state
//     name "Washington" no longer matches the city of Washington, DC, so
//     "Seattle, Washington" passes and "Washington, DC" (also written
//     "Washington (DC)" or "Washington - DC") does not, while
//     "Seattle, Washington; Washington, DC" still passes on its Seattle part.
//     The abbreviation "WA" is not read as the state, before or after this
//     change, so list "WA" separately to admit "Seattle, WA". `block`
//     and `block_hard` keep matching both, so a block written as "Washington"
//     never gets weaker. The built-in US-state expansion is untouched:
//     with "United States" in always_allow, DC still passes as a US place.
const DC_TOKEN = String.raw`d\.?\s?c(?:\.|(?![\p{L}\p{M}\p{N}]))`;
const DC_ENTRY_RE = /^d\.?\s?c\.?$/i;
const DC_LOCATION_RE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${DC_TOKEN}`, 'u');
const DC_CITY_RE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])washington\\s*[,(\\-\u2013\u2014]?\\s*(?:district of columbia|${DC_TOKEN})`, 'gu');
const withoutDcCity = (lower) => lower.replace(DC_CITY_RE, 'district of columbia');
// A Workday URL hint puts the city first ("Washington", "Washington-United-States").
// When the display location names Washington, DC, a hint that starts with a
// bare "Washington" is that city, not the state. "Seattle-Washington" and
// "Washington-State" keep naming the state, and with no DC in the display the
// hint is read as before. The hint arrives with its dashes turned into spaces.
const DC_CITY_TEST_RE = new RegExp(DC_CITY_RE.source, 'u');
const LEADING_WASHINGTON_RE = /^washington(?![\p{L}\p{M}\p{N}])(?!\s+state(?![\p{L}\p{M}\p{N}]))/u;
const hintWithoutDcCity = (hint, display) => (typeof display === 'string' && DC_CITY_TEST_RE.test(display)
  ? hint.replace(LEADING_WASHINGTON_RE, 'district of columbia')
  : hint);

// `exact:` matches the WHOLE location string, not a word inside it. A plain
// keyword cannot tell a bare country apart from a city in that country:
// `allow: ["United States"]` admits "United States" and also
// "San Francisco, CA, United States", so a config that wants remote and home
// metro roles only has no way to accept an employer that writes just the
// country. `allow: ["exact:United States"]` accepts the bare country and
// nothing more. Case, surrounding whitespace and trailing punctuation are
// ignored. Only the posting's own location is compared: the URL hint is a
// fragment of a path, so it is never an exact location.
const EXACT_LOCATION_PREFIX = /^exact:\s*(.*)$/i;
const exactLocationValue = (s) => foldLocationWhitespace(s).toLowerCase().trim().replace(/[\s.,;:!-]+$/u, '');

function compileExactLocation(value) {
  const target = exactLocationValue(value);
  // A bare `exact:` names nothing. Matching '' would admit every posting whose
  // location trims to nothing, so it matches nothing instead.
  if (!target) return () => false;
  const matcher = (_lower, original) => typeof original === 'string' && exactLocationValue(original) === target;
  // Metro expansion hands a matcher the metro's name ("Austin, TX") in place of
  // the posting's location ("Round Rock, TX"). That is a widening, so it skips
  // exact matchers: see the `isExact` filter where matchesMetro is called.
  matcher.isExact = true;
  return matcher;
}

function compileLocationKeywordList(value, { stateNameSkipsDc = false } = {}) {
  // An entry written as two uppercase letters ("IN", "DE") is an ISO country
  // code. Lowercased like every other keyword it would match the plain word
  // "in" in "Anywhere in the World", so it is matched against the
  // original-case location instead. Lowercase and mixed-case entries keep the
  // case-insensitive behavior. The lowercased URL hint carries no case, so a
  // code never matches it.
  // Each entry is judged on its own spelling, so ['IN', 'in'] compiles one
  // case-sensitive code and one case-insensitive word.
  const raw = value == null ? [] : (Array.isArray(value) ? value : [value]);
  return raw
    .filter(k => typeof k === 'string' && k.trim())
    .map((entry) => {
      const trimmed = foldLocationWhitespace(entry).trim();
      const exact = EXACT_LOCATION_PREFIX.exec(trimmed);
      if (exact) return compileExactLocation(exact[1]);
      if (DC_ENTRY_RE.test(trimmed)) return (lower) => DC_LOCATION_RE.test(lower);
      if (stateNameSkipsDc && trimmed.toLowerCase() === 'washington') {
        const state = compileLocationKeyword('washington');
        // `display` is passed only when `lower` is the URL hint.
        return (lower, _original, display) => state(withoutDcCity(hintWithoutDcCity(lower, display)));
      }
      if (!/^[A-Z]{2}$/.test(trimmed)) {
        // "Germany" also names "Deutschland", "remote" also names "Homeoffice":
        // one matcher per spelling, any of them counts (engine/providers/_location-names.mjs).
        const names = locationNameVariants(trimmed.toLowerCase());
        const matchers = names.map(compileLocationKeyword);
        // The countries the entry names, for a place that ends in a code ("Ottawa, ON, CAN").
        return Object.assign((...args) => matchers.some(m => m(...args)), { countries: countryKeywordCodes(names) });
      }
      const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${trimmed}(?![\\p{L}\\p{M}\\p{N}])`, 'u');
      return (lower, original) => typeof original === 'string' && re.test(original);
    });
}

// USPS_STATES is a state-name + abbreviation table. Not a world gazetteer: only
// consulted when always_allow already names the United States as a country,
// so EU-targeted configs (no US token) keep their previous semantics.
const US_COUNTRY_ALWAYS_ALLOW = new Set(['united states', 'usa', 'u.s.', 'u.s.a.']);

// 2-letter codes: comma-state (", OH" / ",OH, USA") or a trailing token
// ("Dublin OH", Workday URL hint "dublin oh"). Not a generic word-boundary —
// English "in"/"or"/"me" in "Remote, Belgium or France" must not impersonate
// Indiana/Oregon/Maine. State *names* still use compileLocationKeyword.
// Unicode letters and marks are part of the token: "Montréal" is not "AL".
function compileUsStateAbbrev(abbr) {
  const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:,\\s*${escaped}(?![\\p{L}\\p{M}\\p{N}])|(?:^|[^\\p{L}\\p{M}\\p{N}])${escaped}[^\\p{L}\\p{M}\\p{N}]*$)`, 'u');
  // "Pune, IN" names an Indian city, so its IN is India, not Indiana. "Perth, WA,
  // Australia" names another country, so its WA is not Washington.
  return (lower) => lower.includes(abbr)
    && placesWithoutCountryCode(withoutCityCountryCode(lower, abbr)).some((place) => re.test(withoutForeignRegionCode(place)));
}

// A place that ends in a country code other than US has no US state at all
// (countrySlot in engine/providers/_country.mjs): "Bengaluru, Karnataka, IN" is not
// Indiana and "Perth WA, AU" is not Washington, so always_allow cannot beat
// the user's own block entry with them. Providers join several places with
// "; " (Lever) or " · " (Jobvite), and each place gets its own check, so the TX
// in "Austin TX · Toronto, ON, CA" counts even though it is not at the end. "/"
// and "|" separate places too ("San Francisco, CA | Seattle, WA"), but before one
// a code counts only after a comma. Without it the code can be a country or a
// foreign region: "DE/FR", "Perth WA / Australia". So the TX in "Austin TX /
// Toronto, Canada" does not count.
const splitPlaces = (text) => text.split(/[|/]/).filter((piece, i, all) => i === all.length - 1 || /,\s*\p{L}{2}(?!\p{L})/u.test(piece));

function placesWithoutCountryCode(lower) {
  return lower.split(/[;·]/).flatMap(splitPlaces).flatMap((place) => {
    const slot = countrySlot(place);
    if (!slot) return [place];
    return slot.code === 'us' ? [slot.head] : [];
  });
}

// A state name that is also a country cannot beat the user's own `block`:
// "Tbilisi, Georgia" is the country, and reading "Georgia" as always_allow let
// it through a filter that blocked "Tbilisi". Such a name counts at the `allow`
// tier instead, so "Atlanta, Georgia" still passes and a blocked Georgian city
// does not. The 2-letter code is unambiguous and stays in always_allow, so
// "Dublin, GA" still beats a blocked "Dublin".
const US_STATE_NAMES_ALSO_COUNTRIES = new Set(['georgia']);

const US_STATE_ALWAYS_ALLOW_MATCHERS = USPS_STATES.flatMap(([name, abbr]) => [
  ...(US_STATE_NAMES_ALSO_COUNTRIES.has(name) ? [] : [compileLocationKeyword(name)]),
  compileUsStateAbbrev(abbr),
]);

const US_STATE_ALLOW_MATCHERS = [...US_STATE_NAMES_ALSO_COUNTRIES].map(compileLocationKeyword);

// Some providers report a rolled-up display string ("5 Locations", "2 Locations")
// while the canonical URL still names the real primary location. Workday is the
// common case: .../job/Hyderabad-Telangana-India/Network-Engineer_R-65193-1 shows
// up as "5 Locations", so no `block` keyword can ever match the location field.
// Recover that signal by reading the path segment right after `/job/`.
//
// Deliberately narrow: only the post-`/job/` segment is inspected, never the whole
// URL. Scanning the full URL would match company slugs and ATS subdomains by
// accident (a "china" or "india" substring inside an unrelated path). Providers
// without the Workday hostname convention yield no hint and keep their previous
// behaviour exactly, even if their own routes also contain `/job/{id}`.
export function locationHintFromUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  const host = parsed.hostname.toLowerCase();
  // myworkdaysite.com uses the same /job/{Location}/{Title} path. The display
  // line is still "5 Locations", so a blocked country in that path was kept.
  if (!host.endsWith('.myworkdayjobs.com') && !host.endsWith('.myworkdaysite.com')) return '';
  const segments = parsed.pathname.split('/').filter(Boolean);
  const jobIdx = segments.lastIndexOf('job');
  // Workday also emits /job/{Title}_{ReqId}; a location needs a title after it.
  if (jobIdx === -1 || segments.length - jobIdx - 1 < 2) return '';
  let segment = segments[jobIdx + 1];
  try {
    segment = decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding — fall back to the raw segment.
  }
  // "Hyderabad-Telangana-India" → "hyderabad telangana india" so multi-word
  // block keywords like "united arab emirates" can still match.
  return segment.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Some ATSs report the hiring office as the location even when the role is
// remote, and state the remoteness in the TITLE instead: Radancy/TalentBrew
// tenants return bare "City, State" strings, so
//   "Program Manager - Remote"  ->  location "Las Vegas, Nevada"
// An `allow` list written in country/region terms ("united states", "remote")
// then rejects a genuinely remote US role. Live measurement on
// careers.unitedhealthgroup.com: 14 PM-family postings, 0 passed `allow`,
// 5 of them said "Remote" outright in the title.
//
// Only an unambiguous work-arrangement marker counts. A bare /remote/ test
// would admit domain compounds — "Remote Sensing Program Manager" is an
// on-site GIS role, and Esri (a tracked company) posts exactly those. So
// "remote" must be followed by end-of-string, a non-letter (")", ",", "-"),
// or " in …" as in "Remote in MO" — never by another word, which is what makes
// "remote sensing" / "remote monitoring" compounds.
const REMOTE_TITLE_RE = /(?<![a-z])remote(?=$|\s*[^a-z\s]|\s+in\b)/;

// …and a negation before the word has to lose, which the marker regex alone
// cannot see: in "Non-Remote" / "Not Remote" the delimiter clears the lookbehind
// and the trailing position clears the lookahead, so an explicitly on-site role
// would bypass a non-empty `allow` list — the exact opposite of the intent.
// The separator class must be at least as broad as the marker's own delimiter
// lookahead, or the guard is trivially sidestepped. An ASCII-only `[\s-]*` let
// every non-ASCII dash through — "Non–Remote" (en dash), "Non‑Remote"
// (non-breaking hyphen), em dash, figure dash and minus all still read as
// remote. `[^a-z]*` matches the marker's breadth: it spans any run of
// non-letters, so no punctuation variant can slip between the negation and the
// word.
// It cannot over-reach, because it never crosses a letter: in "Nonprofit
// Program Manager - Remote" the run after "non" starts with "profit", so the
// negation cannot reach "remote". Same for "Not-for-Profit … - Remote",
// "Nordic … - Remote", "Notary … - Remote".
// A negation anywhere in the title disqualifies it. Over-rejecting here is the
// safe direction: this tier only ever *rescues* a posting, so a false negative
// restores the previous behavior while a false positive admits an on-site role.
const REMOTE_NEGATED_RE = /\b(?:non|not|no|nicht|kein|keine|ohne|sin|sans|senza|niet|geen|zonder|inte|utan|nie|bez)[^a-z]*remote/;

/** @param {unknown} title @returns {boolean} whether the title marks the role remote. */
export function titleSignalsRemote(title) {
  if (typeof title !== 'string' || title.trim() === '') return false;
  const lower = title.toLowerCase();
  if (REMOTE_NEGATED_RE.test(lower)) return false;
  return REMOTE_TITLE_RE.test(lower) || localizedTitleSignalsRemote(title);
}

// Whole labels only: a substring must not promote qualified or negated
// geography ("Worldwide except Canada", "Not worldwide") to worldwide.
const WORLDWIDE_LOCATION_LABELS = new Set([
  'worldwide',
  'anywhere in the world',
  'remote (worldwide)',
]);

// A location that is only the home country says nothing about where in it the
// role sits, so it admits a role only when the provider marks it remote.
const BARE_US_LABELS = new Set(['united states', 'united states of america', 'usa', 'us', 'u.s.', 'u.s', 'u.s.a.', 'u.s.a']);

// "Remote - US", "Remote-US", "Remote (US)", "US; Remote": the same label with the
// word remote in it, so it says on its own that the role is remote.
const REMOTE_LABEL_WORDS = /(?<![\p{L}\p{N}])(?:(?:fully|100%)[\s-]+)?remote(?:ly)?(?![\p{L}\p{N}])/gu;
const withoutRemoteWords = (lower) => lower.replace(REMOTE_LABEL_WORDS, ' ').replace(/\b(?:only|in|within|the|based)\b/g, ' ').replace(/[()[\],;:|/·–—-]+/g, ' ').replace(/\s+/g, ' ').trim();
const isRemoteUsLabel = (lower) => lower.search(REMOTE_LABEL_WORDS) >= 0 && BARE_US_LABELS.has(withoutRemoteWords(lower));

// Cities that boards write without a state, as the whole label. A city of the same name elsewhere is much smaller, or is written with its country.
const US_CITY_LABELS = new Set(['san francisco', 'san francisco bay area', 'sf bay area', 'bay area', 'los angeles', 'seattle', 'chicago', 'boston', 'austin', 'denver', 'atlanta', 'miami', 'dallas', 'houston', 'philadelphia', 'san diego', 'palo alto', 'mountain view', 'menlo park', 'nyc', 'new york city', 'washington dc']);

// "Los Angeles, USA": a place in the country, and not only "Remote, USA".
const CITY_IN_US = /^(?!.*\bremote)[\p{L}\p{M}.' ]+,\s*(?:usa|us|u\.s\.a?\.?)$/u;

const WORLDWIDE_KEYWORD = /^(?:worldwide|global)$/;
const GENERIC_REMOTE_ALLOW = new Set(['remote', 'remote work', 'work from home', 'anywhere', 'distributed', ...locationNameVariants('remote')]);
const US_STATE_NAMES = new Set(USPS_STATES.map(([name]) => name).filter(name => !US_STATE_NAMES_ALSO_COUNTRIES.has(name)));
const US_STATE_NAME_MATCHERS = [...US_STATE_NAMES].map(compileLocationKeyword);

// Does any keyword name the metro of one of the posting's US places? A keyword
// that matches the metro's state on its own is a state entry, and a metro can
// cross a state line ("Overland Park, KS" is in "Kansas City, MO"), so it does
// not count.
function matchesMetro(original, matchers) {
  const { metro } = normalizeLocation(original);
  if (!metro) return false;
  return metro.split('; ').some((name) => {
    const code = name.slice(-2);
    const stateName = USPS_STATES.find(([, abbr]) => abbr === code.toLowerCase())?.[0] ?? '';
    return matchers.some((m) => m(name.toLowerCase(), name)
      && !m(code.toLowerCase(), code)
      && !m(stateName, stateName)
      && !m(`, ${code.toLowerCase()}`, `, ${code}`));
  });
}

// `url` and `title` are optional. Callers that omit them get the original
// location-only semantics, which is what the existing unit tests exercise.
export function buildLocationFilter(locationFilter) {
  if (!locationFilter) return () => true;
  const alwaysAllowKeywords = normalizeKeywordList(locationFilter.always_allow).map(foldLocationWhitespace);
  const alwaysAllow = compileLocationKeywordList(locationFilter.always_allow, { stateNameSkipsDc: true });
  // US-targeted configs list the country in always_allow and foreign cities
  // in block. "Dublin, OH" does not contain "United States", so without this
  // expansion block: [Dublin] rejects a real US job. Opt-in on the country
  // token — configs with no US always_allow entry are unchanged.
  const usExpansion = alwaysAllowKeywords.some(k => US_COUNTRY_ALWAYS_ALLOW.has(k));
  if (usExpansion) {
    alwaysAllow.push(...US_STATE_ALWAYS_ALLOW_MATCHERS);
  }
  // Workday boards label remote roles "Work from Home, United States", which
  // a bare "Remote" token never matches. Admit the label with the same
  // home-country check the Remote token gets.
  const allowList = normalizeKeywordList(locationFilter.allow).includes('remote')
    && !normalizeKeywordList(locationFilter.allow).includes('work from home')
    ? [...[locationFilter.allow].flat(), 'Work from Home']
    : locationFilter.allow;
  const allowKeywords = normalizeKeywordList(allowList).map(foldLocationWhitespace);
  const allow = compileLocationKeywordList(allowList, { stateNameSkipsDc: true });
  // Do not widen city-only or mixed city/country targeting. Reuse the shared
  // country vocabulary rather than introducing a second country-name list.
  const countryOnlyAllow = allowKeywords.length > 0
    && [...alwaysAllowKeywords, ...allowKeywords].every(isCountryKeyword);
  // Only a list the user already filled: an empty `allow` means "everything not
  // blocked passes", and adding a matcher to it would reject every other place.
  if (usExpansion && allow.length > 0) {
    allow.push(...US_STATE_ALLOW_MATCHERS);
  }
  // A bare work-arrangement token says nothing about where the role is. When
  // the lists also name a home country, it cannot admit a location that names
  // only other places ("Remote (Hong Kong)" for a US list). With no home
  // country to read, matching is unchanged.
  const genericRemoteAllow = new Set(allow.filter((_, i) => GENERIC_REMOTE_ALLOW.has(allowKeywords[i])));
  // `exact:United States` still names the home country, so read through the
  // prefix here. usExpansion above does not: adding the state matchers would
  // admit the "City, ST" locations `exact:` is there to leave out.
  // Both spellings are read: trimming trailing punctuation turns "U.S." into
  // "u.s", which the country vocabulary does not know, while "United States."
  // needs the trim to be recognized.
  const homeKeywords = [...alwaysAllowKeywords, ...allowKeywords].flatMap((k) => {
    const exact = EXACT_LOCATION_PREFIX.exec(k);
    if (!exact) return [k];
    const value = foldLocationWhitespace(exact[1]).trim().toLowerCase();
    return [...new Set([value, exactLocationValue(value)])].filter(Boolean);
  });
  const homeCountries = genericRemoteAllow.size > 0 ? homeCountryCodes(homeKeywords, US_STATE_NAMES) : new Set();
  // The URL hint can name a place the display string leaves out ("Remote").
  // "Worldwide" beside a country is how someone says that they also take a remote job. It is no place, so it does not hide which country is home.
  const placeKeywords = homeKeywords.filter((k) => !WORLDWIDE_KEYWORD.test(k));
  const home = homeCountryCodes(placeKeywords, US_STATE_NAMES);
  const usHome = home.has('US');
  const remoteHome = placeKeywords.length < homeKeywords.length ? home : new Set();
  // A country in `always_allow` lets in all of it, so another name for it and its known cities count too.
  // Not for the US: its state codes are also countries, and the rules for them are above.
  const wholeCountry = homeCountryCodes(alwaysAllowKeywords.filter(isCountryKeyword));
  wholeCountry.delete('US');
  const namesUsState = (segment) => US_STATE_NAME_MATCHERS.some(m => m(segment));
  const outsideHome = (original, hint) => namesPlaceOutsideHome(hint ? `${original}; ${withUsStateComma(hint)}` : original, homeCountries, namesUsState);
  const block = compileLocationKeywordList(locationFilter.block);
  const blockHard = compileLocationKeywordList(locationFilter.block_hard);
  // Opt-in: fail closed when there is nothing to judge on. Only meaningful when
  // a restricting tier is configured — `{ strict: true }` alone restricts
  // nothing and must not reject every location-less posting.
  const strict = locationFilter.strict === true
    && (allow.length > 0 || block.length > 0 || blockHard.length > 0);

  return (location, url, title, offer) => {
    const original = typeof location === 'string' ? foldLocationWhitespace(location).trim() : '';
    const lower = original.toLowerCase();
    // "Pune, IN" and "Toronto, ON, CA" name their country by its code.
    const countryCodes = placeCountryCodes(original);
    const hint = locationHintFromUrl(url);
    // Nothing to judge on either field → pass (do not penalize missing data),
    // unless the config opted into strict mode: a location-restricted sweep
    // against a provider that never returns a location would otherwise let
    // every out-of-region posting through.
    if (lower === '' && hint === '') return !strict;
    const matches = (m) => (lower !== '' && m(lower, original)) || (hint !== '' && m(hint, undefined, lower))
      || countryCodes.some(code => m.countries?.has(code));
    // `block_hard` is the ONE tier always_allow cannot override. It exists because
    // a European city name can be a whole word inside a non-European location, so
    // word-boundary matching does not catch it and always_allow's
    // unconditional win silently discards the user's own block entry:
    //
    //   "Porto Alegre, Rio Grande do Sul, Brazil"  always_allow "Porto" beats block "Brazil"
    //   "USA - New York - Malta"                   always_allow "Malta" beats block "USA"
    //
    // Both configs already listed the country under `block`. Plain `block` cannot
    // be promoted wholesale — always_allow was added earlier precisely so a
    // multi-location posting survives one blocked city ("Stockholm · London ·
    // Madrid" must not die on a London entry) — so the user marks the entries
    // that are country-level and therefore never a false rejection. Opt-in and
    // additive: a config without `block_hard` behaves exactly as before.
    if (blockHard.length > 0 && blockHard.some(matches)) return false;
    // always_allow still wins over block, and may be satisfied by either field:
    // a genuinely US role whose display string says "United States" is never
    // rejected because of what its URL happens to contain.
    if (alwaysAllow.length > 0 && alwaysAllow.some(matches)) return true;
    if (block.length > 0 && block.some(matches)) return false;
    if (allow.length === 0) return true;
    const allowHits = allow.filter(matches);
    if (allowHits.some(m => !genericRemoteAllow.has(m))) return true;
    if (matchesMetro(original, [...alwaysAllow, ...allow].filter(m => !m.isExact))) return true;
    if (allowHits.length > 0) return !outsideHome(original, hint);
    const mayBeRemote = ['', 'remote'].includes(offerWorkMode(offer));
    if (usHome && BARE_US_LABELS.has(lower) && (remoteHome.size ? mayBeRemote : offerWorkMode(offer) === 'remote')) return true;
    if (usHome && isRemoteUsLabel(lower) && mayBeRemote) return true;
    if (usExpansion && (US_CITY_LABELS.has(withoutRemoteWords(lower)) || CITY_IN_US.test(lower))) return true;
    if (namesHome(original, wholeCountry, namesUsState)) return true;
    if (remoteHome.size && mayBeRemote && isRemoteAtHome(original, remoteHome) && !namesPlaceOutsideHome(withUsStateComma(hint), remoteHome, namesUsState)) return true;
    if (!strict && countryOnlyAllow && WORLDWIDE_LOCATION_LABELS.has(lower)) return true;
    // Last resort only. Deliberately placed AFTER `block` so a remote title can
    // never rescue a blocked location — "Program Manager - Remote" in Bengaluru
    // stays rejected. This widens `allow`, never `block`.
    // Nor can a remote title admit a place outside the home countries.
    if (outsideHome(original, hint)) return false;
    return locationFilter.remote_title_fallback !== false && titleSignalsRemote(title);
  };
}

// ── Posting-age filter ──────────────────────────────────────────────
// Optional opt-in. If `max_posting_age_days` is absent (or not a positive
// integer) in portals.yml, every offer passes. An offer is skipped only when
// the provider supplied a postedAt (epoch ms) AND it is older than N days.
// Offers with no date pass — same "do not penalize missing data" convention as
// the location filter — unless the provider gave a lower bound on the age
// (`minAgeDays`, e.g. Workday's "Posted 30+ Days Ago") that already puts the
// offer outside the window. `now` is injectable for deterministic tests.
//
// `knownSince` (epoch ms, optional) is the latest moment scan-history says the
// posting already existed: see earliestHistoryDates. A board that re-dates a
// listing (a bump or a refresh) gives a newer postedAt for the same URL, so age
// is judged on the earlier of the two. The filter carries its `cutoff`
// so the history reader can keep only the dates that can change a verdict.
export function buildPostingAgeFilter(maxAgeDays, now = Date.now()) {
  const max = Number(maxAgeDays);
  if (!Number.isInteger(max) || max <= 0) return Object.assign(() => true, { cutoff: null });
  const cutoff = now - max * 24 * 60 * 60 * 1000; // N days in ms, subtracted from now
  const filter = (postedAt, minAgeDays, knownSince) => {
    const provided = typeof postedAt === 'number' && Number.isFinite(postedAt) ? postedAt : null;
    const known = typeof knownSince === 'number' && Number.isFinite(knownSince) ? knownSince : null;
    if (known !== null && known < cutoff) return false;
    if (provided === null) {
      // Strictly greater: "30+" against a 30-day window could still be day 30.
      return !(Number.isFinite(minAgeDays) && minAgeDays > max);
    }
    return provided >= cutoff;
  };
  return Object.assign(filter, { cutoff });
}

// The latest moment a scan-history day (YYYY-MM-DD) can end anywhere: its UTC
// start plus 36 hours, the end of that date at UTC-12. `posted_at` is a UTC
// day and `first_seen` a local one, so either may be read here; this bound is
// never earlier than the posting's real time, so it never makes a posting
// older than it is. NaN for anything that is not a real calendar day.
const HISTORY_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function historyDayBound(day) {
  const m = HISTORY_DAY_RE.exec(String(day ?? '').trim());
  if (!m) return NaN;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Date.UTC rolls 2026-02-31 over to March: refuse it rather than guess.
  if (new Date(start).toISOString().slice(0, 10) !== m[0]) return NaN;
  return start + 36 * 60 * 60 * 1000;
}

/**
 * Per posting, the latest moment scan-history says it already existed: the
 * earliest of its first `posted_at` (skipped_dup rows excluded) and its earliest `first_seen`, as a historyDayBound.
 * A listing cannot be newer than the first day the scanner saw it.
 *
 * Fed one line at a time from the dedup pass, so the file is never held
 * whole. Only dates before `cutoff` are kept: a later one can never change the
 * age filter's verdict, and keeping every URL would grow with the history.
 *
 * @param {number} cutoff epoch ms, the age filter's cutoff
 * @returns {{add: (line: string) => void, dates: Map<string, number>}} keyed by seenJobKey
 */
export function earliestHistoryDates(cutoff) {
  const dates = new Map();
  const add = (line) => {
    const firstSeen = historyDayBound(scanHistoryCell(line, 'first_seen'));
    const status = (scanHistoryCell(line, 'status') || 'added').trim();
    const posted = status === 'skipped_dup' ? NaN : historyDayBound(scanHistoryCell(line, 'posted_at'));
    const bound = Math.min(Number.isNaN(firstSeen) ? Infinity : firstSeen, Number.isNaN(posted) ? Infinity : posted);
    if (!(bound < cutoff)) return;
    const key = seenJobKey(scanHistoryCell(line, 'url').trim());
    if (!key) return;
    const previous = dates.get(key);
    if (previous === undefined || bound < previous) dates.set(key, bound);
  };
  return { add, dates };
}

/**
 * Where a reader that goes from new to old may stop on one board. It is only a
 * hint, which drops no job: a job the person has seen is kept out by its link.
 *
 * `since` is the day agent/sources.mjs writes on each place that was read to its
 * end before. Without one the board is read in full. Nothing older than
 * max_posting_age_days would be kept, so there is no need to go further back.
 *
 * @param {unknown} since - YYYY-MM-DD, or absent.
 * @param {*} maxAgeDays - config.max_posting_age_days (may be absent/invalid).
 * @param {number} [now] - Injectable clock for tests.
 * @returns {number|null} Epoch ms, or null to read the whole board.
 */
export function resolveEarlyStopMs(since, maxAgeDays, now = Date.now()) {
  const from = Date.parse(`${since}T00:00:00Z`);
  if (Number.isNaN(from)) return null;
  const max = Number(maxAgeDays);
  return Math.max(from, Number.isInteger(max) && max > 0 ? now - max * 86_400_000 : -Infinity);
}

// The title_filter config an entry's own block resolves to. The block
// replaces the global filter for that entry; an entry without usable positive
// keywords keeps the global positives, with or without its own negatives.
function entryTitleFilterConfig(entryFilter, globalTitleFilter) {
  const hasEntryPositives = Array.isArray(entryFilter.positive)
    && entryFilter.positive.some(k => typeof k === 'string' && k.trim().length > 0);
  if (!hasEntryPositives && globalTitleFilter?.positive) {
    return { ...entryFilter, positive: globalTitleFilter.positive };
  }
  return entryFilter;
}

// ── Dedup ───────────────────────────────────────────────────────────

/**
 * The offers of each bucket not yet recorded under its status, one per URL, in
 * one streamed pass over the history. Only the keys of the offers being checked
 * are remembered, so memory follows the buckets, not the file.
 *
 * The title, location and posting-age cuts run before dedup, and their rows never
 * pin a URL (OBSERVATIONAL_SCAN_HISTORY_STATUSES), so without this every scan
 * appended the same rows again. A URL already carrying a row with the same
 * status is skipped, and so is a second listing of one URL within this scan.
 * A different status still writes, so a posting whose verdict changes is
 * recorded again.
 *
 * @param {Array<[string, Array<{url: string}>]>} buckets - `[status, offers]` pairs.
 * @param {string} [historyPath=SCAN_HISTORY_PATH]
 * @returns {Array<Array<{url: string}>>} The fresh offers of each bucket, in order.
 */
export function unrecordedOffersInHistory(buckets, historyPath = SCAN_HISTORY_PATH) {
  const wanted = new Map();
  for (const [status, offers] of buckets) {
    if (!wanted.has(status)) wanted.set(status, new Set());
    for (const offer of offers) wanted.get(status).add(seenJobKey(offer.url));
  }
  const recorded = new Map([...wanted.keys()].map((status) => [status, new Set()]));
  forEachScanHistoryLine(historyPath, (line) => {
    // The raw cells, as stored: a status is never formula-escaped.
    const rowStatus = scanHistoryRawCell(line, 5);
    const keys = wanted.get(rowStatus);
    if (!keys) return;
    const url = scanHistoryRawCell(line, 0);
    if (!url) return;
    const key = seenJobKey(url);
    if (keys.has(key)) recorded.get(rowStatus).add(key);
  });
  return buckets.map(([status, offers]) => {
    const seenHere = new Set(recorded.get(status));
    return offers.filter((offer) => {
      const key = seenJobKey(offer.url);
      if (seenHere.has(key)) return false;
      seenHere.add(key);
      return true;
    });
  });
}

function daysBetweenIsoDates(start, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return null;
  const startDate = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  // A month or day out of range (`2026-13-01`) is an Invalid Date, and
  // toISOString() throws on one: a single such scan-history row aborted
  // loadSeenUrls, and with it the scan. Read it as no date, as the check below
  // reads `2026-02-30`.
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return null;
  if (startDate.toISOString().slice(0, 10) !== start || endDate.toISOString().slice(0, 10) !== end) return null;
  return Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24));
}

/** After this many days, a new link with a known company and title is a new opening. The old link stays known. */
const SAME_JOB_DAYS = 90;
/** Whether a row of that day still makes a post with the same company, title and place the same job. A row without a day does. */
function stillSameJob(day, today = localToday()) {
  const age = daysBetweenIsoDates(day, today);
  return age === null || age < SAME_JOB_DAYS;
}
/** Nothing is under way in these, so they age like a job that waits. agent/jobs.mjs has the same rule. */
const NOT_UNDER_WAY = new Set(['Evaluated', 'Rejected', 'Discarded', 'SKIP', 'Hired']);
/** Nothing was sent for these, so they say nothing about the same title in another city. */
const NEVER_SENT = new Set(['Evaluated', 'SKIP']);

// Query params that carry no identity information for a job posting. Safe to
// strip when computing the URL-shaped dedup key. An allowlist on purpose:
// several ATSes key the posting off a query param (Greenhouse's gh_jid), so a
// blanket strip would collapse distinct roles.
const DEDUP_STRIP_PARAMS = new Set([
  // The language a page renders in: the language versions of one posting share a key.
  ...LANGUAGE_PARAMS,
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'ref', 'src', 'source', 'gh_src', 'lever-origin', 'lever-source',
  'rltr', // StepStone: regenerated per request, so one posting returns as new every scan
]);

/**
 * Normalize a job posting URL into a stable, URL-shaped comparison key.
 *
 * Strips cosmetic query params (locale/tracking), promotes recognized
 * hash-route job IDs before dropping other fragments, drops a trailing slash,
 * and lowercases scheme, host, and path. Callers keep writing the original URL.
 *
 * Query values keep their original casing. Those can be identity-bearing
 * (Greenhouse's gh_jid), which is why DEDUP_STRIP_PARAMS is an allowlist.
 * This function does not turn a Greenhouse URL into `greenhouse:{id}`. That
 * question is {@link seenJobKey}.
 *
 * Falls back to the raw string when the URL is malformed.
 *
 * @param {string} url
 * @returns {string}
 */
export function normalizeUrlForDedup(url) {
  if (typeof url !== 'string' || !url) return url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  for (const param of Array.from(parsed.searchParams.keys())) {
    if (DEDUP_STRIP_PARAMS.has(param.toLowerCase())) {
      parsed.searchParams.delete(param);
    }
  }
  promoteKnownFragmentIdentity(parsed);
  canonicalizeKnownPostingUrl(parsed);
  parsed.hash = '';
  parsed.pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase() || '/';
  return parsed.toString();
}

// The pipeline writer stores `|`, its cell separator, as `%7C`
// (sanitizePipelineUrl), so a dedup key reads the two alike. A query already
// keys them alike; this covers a `|` in the path.
function pipeEncoded(url) {
  return url.replace(/\|/g, '%7C');
}

/** Same-job key for a seen-set. Short ATS ids win; otherwise the URL-shaped key. */
export function seenJobKey(url) {
  if (typeof url !== 'string' || !url) return url;
  const encoded = pipeEncoded(url);
  return canonicalJobKey(encoded) || normalizeUrlForDedup(encoded);
}

/**
 * Build the seen-URL set from already-read source texts. An absent file is
 * passed as '' (the readIfExists convention shared with
 * `collectSeenCompanyRoles`) — every parse below yields nothing on ''.
 *
 * `extraTokensFor(url, portal)` (optional) lets a caller add provider-scoped
 * dedup tokens alongside the plain normalized-URL one — e.g. a Workday
 * requisition served under several tenant sites: a historical row
 * recorded under site A's URL would not otherwise match a fresh job fetched
 * from site B, since normalizeUrlForDedup compares URLs verbatim. Only
 * scan-history.tsv rows carry a `portal` column (the pipeline.md/
 * applications.md sources do not record which scanner/provider produced a
 * URL), so the hook only fires there. Return a string, an array of strings,
 * or a falsy value for "nothing extra".
 */
function scanHistoryRows(text, rows) {
  return rows ?? parsedScanHistory(text);
}

export function collectSeenUrls(sources = {}, { extraTokensFor, resolveLocalRef = null } = {}) {
  const { scanHistoryText = '', pipelineText = '', applicationsText = '', historyRows = null } = sources;
  const seen = new Set();
  const identityPromotableUrls = new Map();

  // scan-history.tsv
  // Line 0 only when it is the header; a headerless legacy file starts with a data row.
  // `historyRows` is that parse already done, so a snapshot does not repeat it.
  for (const row of scanHistoryRows(scanHistoryText, historyRows)) {
    const { url, portal, listing_key: listingKey } = row;
    const status = row.status || 'added';
    // An observational row records a config rejection or an inconclusive check, and
    // the URL was never queued. A `cooldown:` row is from a setting that is gone.
    if (!url || OBSERVATIONAL_SCAN_HISTORY_STATUSES.has(status) || status.startsWith('cooldown:')) continue;
    const urlToken = seenJobKey(url);
    seen.add(urlToken);
    // Only accepted posting rows can teach this scan a strong identity. A
    // rejected row such as an expired URL may pin that URL, but must not
    // suppress a different live alias with the same provider identity.
    if (status !== 'added') continue;
    if (!identityPromotableUrls.has(urlToken)) identityPromotableUrls.set(urlToken, new Set());
    identityPromotableUrls.get(urlToken).add(listingKey || null);
    if (!extraTokensFor) continue;
    for (const token of [].concat(extraTokensFor(url, portal, listingKey) || [])) {
      if (token) seen.add(token);
    }
  }

  // pipeline.md — extract URLs from checkbox lines, wherever the URL sits in the
  // line (see engine/lib/pipeline-md.mjs: five of the six documented shapes lead with a
  // report number, a report link, or a strikethrough rather than the URL).
  for (const entry of pipelineEntries(pipelineText)) {
    const posting = entryPosting(entry);
    let url = entryUrl(entry);
    if (!url && typeof resolveLocalRef === 'function') {
      // A cached-JD row has no http url of its own. Its JD file names the
      // posting, so the row pins that posting like any queued url would.
      url = posting && LOCAL_JD_REF.test(posting.url) ? resolveLocalRef(posting.url) : null;
    }
    if (url) seen.add(seenJobKey(url));
  }

  // applications.md — each row's URL cell, read whole (extractCellUrl).
  // The inline scan below stops at the first `)`, which cuts a URL with
  // parentheses (a Workday slug such as `…Engineer-(Remote)_R1234`) short.
  for (const { url } of trackerRoleRows(applicationsText)) {
    if (/^https?:\/\//i.test(url)) seen.add(seenJobKey(url));
  }

  // Every inline URL as before, for Notes and lines outside the table.
  for (const match of applicationsText.matchAll(/https?:\/\/[^\s|)]+/g)) seen.add(seenJobKey(match[0]));

  return { seen, identityPromotableUrls };
}

// Path options mirror mergeIntoPipeline's seam below: the defaults are the
// CALLBACK_ROOT-anchored module constants, and a caller with its own lane
// (or a test with a fixture) passes explicit paths. Before CALLBACK_ROOT the
// defaults were cwd-relative strings, so callers could retarget them by
// chdir'ing; an anchored default needs a real parameter instead.
export function loadSeenUrls({
  scanHistoryPath = SCAN_HISTORY_PATH,
  pipelinePath = PIPELINE_PATH,
  applicationsPath = APPLICATIONS_PATH,
  extraTokensFor,
  resolveLocalRef = localJdPostingUrl,
} = {}) {
  // Streamed: collectSeenUrls reads no observational row, so only the others
  // are parsed and held.
  const { historyRows } = readDedupHistory((fn) => forEachScanHistoryLine(scanHistoryPath, fn), { rows: true });
  return collectSeenUrls({
    historyRows,
    pipelineText: readIfExists(pipelinePath),
    applicationsText: readIfExists(applicationsPath),
  }, { extraTokensFor, resolveLocalRef });
}

// Longer forms first so "incorporated" is taken whole. The separator is only
// the suffix boundary: punctuation inside the remaining name stays, so
// "C++ Consulting" does not collapse into "C Consulting".
const TRAILING_LEGAL_SUFFIX_RE = new RegExp(
  `(?:^|[\\s,.])(?:${[...LEGAL_SUFFIXES].sort((a, b) => b.length - a.length).join('|')})\\.?$`,
  'u',
);

function companyStemForDedup(name) {
  let key = String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  const folded = key;
  let guard = 0;
  while (key && guard++ < LEGAL_SUFFIXES.length + 1) {
    const match = TRAILING_LEGAL_SUFFIX_RE.exec(key);
    // A name that is only a suffix keeps that suffix. Stripping it would make
    // every such label the same empty key.
    if (!match || match.index === 0) break;
    key = key.slice(0, match.index).replace(/[\s,.]+$/u, '').trim();
  }
  return key || folded;
}

const ROLE_LOCATION_SUFFIXES = new Set([
  'amer',
  'americas',
  'amsterdam',
  'apac',
  'austin',
  'barcelona',
  'bay area',
  'belgium',
  'berlin',
  'boston',
  'brussels',
  'budapest',
  'canada',
  'chicago',
  'copenhagen',
  'distributed',
  'dublin',
  'emea',
  'eu',
  'europe',
  'finland',
  'france',
  'frankfurt',
  'germany',
  'hamburg',
  'helsinki',
  'hybrid',
  'india',
  'ireland',
  'italy',
  'la',
  'latin america',
  'lisbon',
  'london',
  'los angeles',
  'madrid',
  'melbourne',
  'milan',
  'montreal',
  'munich',
  'netherlands',
  'new york',
  'north america',
  'nyc',
  'on site',
  'onsite',
  'oslo',
  'paris',
  'poland',
  'porto',
  'prague',
  'remote',
  'rome',
  'san francisco',
  'seattle',
  'sf',
  'singapore',
  'spain',
  'stockholm',
  'sydney',
  'tokyo',
  'toronto',
  'uk',
  'united kingdom',
  'united states',
  'us',
  'u s',
  'usa',
  'u s a',
  'vancouver',
  'vienna',
  'warsaw',
  'wfh',
  'work from home',
  'zurich',
]);

const ROLE_REMOTE_SUFFIXES = new Set([
  'distributed',
  'hybrid',
  'on site',
  'onsite',
  'remote',
  'wfh',
  'work from home',
]);

/**
 * Normalize bracket text before checking whether it is a location suffix.
 *
 * @param {unknown} tag - Text from a trailing parenthetical or bracket suffix.
 * @returns {string} Lowercased, punctuation-normalized suffix text.
 */
function normalizeRoleSuffixTag(tag) {
  return String(tag ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Decide whether a trailing role-title suffix is a location/remote tag.
 *
 * Only known remote/location suffixes are stripped. Seniority, discipline, team,
 * and product qualifiers are intentionally preserved so distinct role variants
 * do not collapse to the same scanner dedupe key.
 *
 * @param {unknown} tag - Text from a trailing parenthetical or bracket suffix.
 * @returns {boolean} True when the suffix is safe to remove for dedupe.
 */
function isRoleLocationSuffix(tag) {
  const normalized = normalizeRoleSuffixTag(tag);
  if (!normalized) return false;
  if (ROLE_LOCATION_SUFFIXES.has(normalized)) return true;

  const raw = String(tag ?? '').toLowerCase();
  const parts = raw
    .split(/[,/|;]+|\s+(?:and|or)\s+/g)
    .map(normalizeRoleSuffixTag)
    .filter(Boolean);
  if (parts.length > 1 && parts.every(part => ROLE_LOCATION_SUFFIXES.has(part))) return true;

  for (const remote of ROLE_REMOTE_SUFFIXES) {
    const prefix = `${remote} `;
    if (normalized.startsWith(prefix) && ROLE_LOCATION_SUFFIXES.has(normalized.slice(prefix.length))) {
      return true;
    }
  }
  return false;
}

// "(m/w/d)", "(f/m/x)", "(H/F)", "(all genders)": the letter order differs by
// board, and the tag never tells two roles apart. "h" (homme) only counts
// next to "f": "(H/W)" is hardware, a discipline that does tell roles apart.
const ROLE_GENDER_TAG_RE = /^(?:[mwfdx](?:\s*\/\s*(?:[mwfdx]|div|divers)){1,3}|(?:h\s*\/\s*f|f\s*\/\s*h)(?:\s*\/\s*[xd])?|all genders?)$/;

/**
 * Normalize a role title for stable scan-time duplicate identity.
 *
 * Equivalent tracker/provider titles should collapse to one key when a company
 * splits a role per location with a trailing tag like "(Berlin)". Requisition
 * IDs live in URLs rather than titles, so this identity remains URL-agnostic.
 *
 * The normalizer lowercases the title, strips trailing location/remote
 * parenthetical/bracketed tags such as "(Berlin)" and "[Remote]", then
 * collapses punctuation and whitespace so em dash vs hyphen or double spaces do
 * not split a key.
 *
 * This helper does not infer posting churn or detect repost clusters. Those
 * post-tracking facts remain the responsibility of detect-reposts.mjs.
 *
 * @param {unknown} role - Raw role title from a tracker row or provider job.
 * @returns {string} Normalized role key.
 */
export function normalizeRoleForDedup(role) {
  // NFKC up front so full-width brackets fold to their ASCII forms while the
  // suffix loop can still see them: "Engineer （Remote）" now strips the same
  // way "Engineer (Remote)" always did.
  //
  // This does NOT make the loop understand non-Latin suffixes — the tag itself
  // is still matched against the English-only ROLE_LOCATION_SUFFIXES set via
  // normalizeRoleSuffixTag(), which carries its own [a-z0-9] strip. So
  // "エンジニア（東京）" and "エンジニア（大阪）" remain two keys. Teaching the
  // suffix vocabulary other scripts is a separate change (new vocabulary, not
  // a key fix) and is deliberately out of scope here.
  let title = String(role ?? '').normalize('NFKC').toLowerCase();
  while (true) {
    // Bracketed: "Engineering Manager (Remote)", "… [US]".
    const bracketed = title.match(/\s*[\[(]([^[\]()]+)[\])]\s*$/);
    if (bracketed && (isRoleLocationSuffix(bracketed[1]) || ROLE_GENDER_TAG_RE.test(bracketed[1].trim()))) {
      title = title.slice(0, bracketed.index).trimEnd();
      continue;
    }
    // Pipe-delimited: "Senior Engineering Manager, Grafana Frontend | USA | Remote".
    // Grafana Labs posts one requisition per country and packs the place into
    // the TITLE rather than only the location field, so the same role arrives
    // as six titles. Without this, the tracker's clean title never matches the
    // scanned one and an already-evaluated role is re-added on the next scan.
    // Only the trailing segment is considered, and only when it is a known
    // location suffix, so "Engineering Manager | Payments" keeps its qualifier.
    const piped = title.match(/\s*\|\s*([^|]+?)\s*$/);
    if (piped && isRoleLocationSuffix(piped[1])) {
      title = title.slice(0, piped.index).trimEnd();
      continue;
    }
    // "Engineer - Remote", "Engineer, Remote", and
    // "Engineer - Platform - Remote". The last separated dash or comma is
    // the delimiter, so a team tag in front of Remote stays. A hyphen inside
    // the suffix stays too ("On-site", "Work-from-home"). "Engineer - Platform"
    // is not a workplace tag.
    const trailed = title.match(/^(.*)\s*[-–—,]\s+([^,|–—]+)\s*$/);
    if (trailed && isRoleLocationSuffix(trailed[2])) {
      title = trailed[1].trimEnd();
      continue;
    }
    break;
  }
  // Unicode-aware: the [a-z0-9] strip this used to carry keyed
  // every non-Latin title to '', so バックエンドエンジニア and フロントエンド
  // エンジニア at one company shared a dedupe key and the scan dropped the
  // second as already-seen. Space separator keeps the word-collapsing shape.
  return normalizeTextKey(title, ' ');
}

/**
 * The separators a provider or a board uses to pack SEVERAL places into the one
 * free-text location field.
 *
 * The field is not reliably a single place, and the packing is not done one way.
 * Sampled across live Greenhouse boards, a multi-location value uses `;`, the
 * word `or`, `|` or `/`, and a single value mixes two of them — Anthropic ships
 * `"Boston, MA; Remote-Friendly (Travel-Required) | San Francisco, CA | Seattle,
 * WA | New York City, NY; Washington, DC"`. The scanner's own providers add a
 * fifth: greenhouse/ashby/eightfold/gem/ibm all fold a multi-site role's
 * extra cities into the string themselves, `' · '`-joined, in whatever order the
 * upstream array happened to arrive in.
 *
 * `,` is deliberately NOT a separator. It is the city/region delimiter INSIDE a
 * place ("London, UK"), so splitting on it would shatter every ordinary location
 * into fragments and make "London, UK" and "Dublin, UK" share the fragment `uk`.
 *
 * Used only by {@link normalizeLocationForDedup}; nothing else parses the field.
 */
const LOCATION_LIST_SEPARATOR_RE = /\s*(?:[;|\u00b7/]|\bor\b)\s*/iu;

/** One place under one name: "Bangalore", "Bengaluru, India" and "Bengaluru, Karnataka, India" are one, "Hyderabad, Pakistan" and "Hyderabad, India" are two. */
function placeForDedup(place) {
  const cities = place.split(',').map(knownCity).filter(Boolean);
  if (new Set(cities.map(({ name }) => name)).size > 1) return place; // "Bengaluru, Hyderabad, India"
  const { location, workMode } = place.includes(',') ? normalizeLocation(place) : { location: place };
  if (workMode) return place;
  const [city, ...rest] = location.split(', ');
  const known = knownCity(city);
  const own = known?.alone && (!rest.length || rest.at(-1) === countryName(known.code) || placeCountryCodes(location).includes(known.code));
  return own ? known.name : [placeName(city), ...rest].join(' ');
}

/**
 * Normalize a posting location into a dedupe-key component.
 *
 * Each place is keyed by the same rule as the role (`normalizeTextKey`,
 * space-separated) so "London, UK" and "London  UK" are one city and no second
 * private strip has to exist. A missing, blank or non-string location yields ''
 * — see {@link companyRoleDedupKey} for what that means.
 *
 * A value carrying several places is reduced to the SET of them, sorted, rather
 * than keyed as the verbatim string. Keying the string verbatim is stable only
 * while the employer lists the cities in a constant order, and nothing holds
 * that order still: the value is free text on the board's side, and on ours the
 * providers listed above build it from an upstream array. Re-order the list and
 * the verbatim key changes, so a posting already in scan-history reads as new
 * and re-enters the pipeline — the same duplicate-per-scan failure the location
 * key exists to avoid, arriving from the other direction. Sorting the set makes
 * the key depend on WHICH places a posting names and not on the order it names
 * them in, and deduplicating it absorbs the boards that repeat a city.
 *
 * Two spellings of one place give one key, see {@link placeForDedup}.
 *
 * @param {unknown} location - Raw location label from a provider or a data file.
 * @returns {string} Normalized location key, or '' when unknown.
 */
export function normalizeLocationForDedup(location) {
  if (typeof location !== 'string') return '';
  const places = new Set();
  for (const segment of location.split(LOCATION_LIST_SEPARATOR_RE)) {
    const place = normalizeTextKey(placeForDedup(segment), ' ');
    if (place) places.add(place);
  }
  // `+` cannot appear inside a component: normalizeTextKey keeps only letters,
  // marks and digits, so the join is unambiguous and two different sets can
  // never render as one string.
  return [...places].sort().join('+');
}

/**
 * Build the canonical company+role dedupe key.
 *
 * This shared helper is used by both the tracker-side load and the scan-side
 * check so those two code paths cannot drift.
 *
 * The place is part of the key: one title in two cities is two jobs, and
 * agent/same-job.mjs joins the copies of one job after both were read.
 *
 * A key with NO location is deliberately a wildcard rather than a fourth
 * component that happens to be empty: the seed sources do not all record a
 * location (applications.md usually has no Location column, and a report-led
 * pipeline row puts a score where a pending row puts the city), so a bare key
 * has to keep matching every city. Losing that would let a role the user has
 * already applied to resurface once per city.
 *
 * The location component is the canonical SET of the places the posting names
 * (see {@link normalizeLocationForDedup}), not the provider's display string, so
 * a board that re-orders a multi-city list does not turn one posting into two.
 *
 * @param {unknown} company - Raw company label.
 * @param {unknown} role - Raw role title.
 * @param {unknown} [location] - Optional posting location. Blank/absent/non-string
 *   → the bare two-component key.
 * @returns {string} Stable dedupe key: `company::role`, or `company::role@@places`.
 */
export function companyRoleDedupKey(company, role, location = undefined) {
  const base = `${companyStemForDedup(company)}::${normalizeRoleForDedup(role)}`;
  const places = normalizeLocationForDedup(location);
  // `@@` and not a third `::`: normalizeTextKey strips punctuation, so neither
  // the role nor the location component can ever contain the separator.
  return places ? `${base}@@${places}` : base;
}

/**
 * Marker for a seeded company+role row whose requisition is unknown. It means this row named none, not
 * that every id was seen. A later posting that names an id is a different
 * opening. A later posting that also names none stays a duplicate.
 */
export const ANY_REQUISITION = '*';

/**
 * Marker for a seeded pipeline row whose posting scan-history never recorded.
 * The scanner writes pipeline.md first and scan-history second, and the
 * requisition id lives only in scan-history. When only the pipeline write
 * landed, the row's id is lost, not absent: it may have been a provider-only
 * id such as `JR100`. Such a row keeps the duplicate, as an unknown row did
 * before, so a new URL for the same requisition cannot come back through it.
 * A row whose scan-history entry exists but names no id is still
 * {@link ANY_REQUISITION}.
 */
const UNRECORDED_REQUISITION = '?';

/**
 * Canonical requisition IDs for company+role dedupe — every form the source
 * could name; empty when none is known.
 *
 * Two same-titled postings at one employer are not always one role: UBC ran two
 * "Programmer Analyst I" requisitions at once (JR25919 and JR25853, different
 * departments), and the second was dropped as a duplicate of the first. The
 * requisition is the one signal that tells them apart. It is read from:
 *
 * - a requisition id the provider read from a dedicated ATS field
 *   (`Job.requisitionId`, e.g. SmartRecruiters `refNumber`), or the same value
 *   recorded in scan-history's `requisition_id` column. Not parsed: it is the
 *   employer's own identifier, not text, so it counts even without a digit.
 *   It is compared case-folded, with whitespace flattened the way the
 *   scan-history writer flattens it, so a live id meets its copy read back
 *   from the file. Forms read from a URL or from text must contain a digit;
 * - a Workday URL, via `workdayDedupKey` (the same parse the provider uses for
 *   cross-site dedupe, including its `-N` repost-suffix stripping);
 * - a Google Careers URL, via `googleCareersJobId` (url-key.mjs): the job id in
 *   the path is Google's only identifier for an opening, so it is read the way
 *   a Workday id is;
 * - labelled free text (tracker Notes, a posting title) via the tracker's own
 *   `extractReqNumber`, the vocabulary merge-tracker.mjs already relies on to
 *   keep same-title rows apart.
 *
 * Only these explicit forms count. A generic board's numeric posting ID is not
 * read: a repost gets a new one, and treating it as a requisition would disable
 * the company+role key it is layered on. Google is the exception because its id
 * is the only thing that tells two same-titled openings in one city apart.
 *
 * A labelled ID with a trailing `-N` is ambiguous. On Workday the suffix is a
 * cross-site repost disambiguator and `JR25919-1` IS JR25919 (the URL path
 * strips it via `workdayDedupKey`); on Lever or Greenhouse `ABC123-1` and
 * `ABC123-2` are two requisitions. The source decides how many forms come
 * back:
 *
 * - Workday URL: one form, the suffix stripped.
 * - Known non-Workday URL: one form, the label kept whole.
 * - No URL (a tracker note on a layout without a URL column): BOTH forms, as
 *   labelled and suffix-stripped. Nothing is guessed. A seeded row records
 *   every form and a candidate is distinct only when NONE of its forms was
 *   seen, so the ambiguous note matches whichever board the posting turns out
 *   to live on: note `req JR25919-1` recognises Workday `_JR25919`, and note
 *   `req ABC123-1` recognises a Lever title carrying `req ABC123-1` (whose
 *   own single form is `ABC123-1`), so neither applied posting is re-queued.
 *   Guessing one form was wrong in both directions: stripping changed the
 *   Lever ID, while keeping only the suffix-bearing form missed Workday.
 *
 * The suffix rule (`stripWorkdayRepostSuffix`) only strips a one- or
 * two-digit tail, so Walmart's `R-2593225` is one form on every path.
 *
 * Comparison ignores case only: prefixes and punctuation identify distinct
 * requisitions. Bare JR/R_ tokens retain the prefix consumed as a label by
 * the shared tracker parser, including label separators such as `JR: 25919`.
 * Glued punctuation (`JR-25919`) remains part of the identifier. Numeric-only
 * text (`Req #25919`) may omit a prefix, so it supplies no proof of a distinct
 * requisition. A numeric ID extracted from a Workday URL is authoritative.
 *
 * @param {{url?: unknown, text?: unknown, requisitionId?: unknown}} [source] -
 *   Posting URL, free text, and/or a provider-supplied requisition id. The id
 *   wins when present.
 * @returns {string[]} Canonical requisition IDs, as-labelled form first.
 */
export function requisitionIdsForDedup({ url, text, requisitionId } = {}) {
  const trimmedId = typeof requisitionId === 'string' ? requisitionId.trim() : '';
  // `*` and `?` are the seed markers (ANY_REQUISITION, UNRECORDED_REQUISITION),
  // not requisition IDs.
  const suppliedId = trimmedId === ANY_REQUISITION || trimmedId === UNRECORDED_REQUISITION ? '' : trimmedId;
  const workdayKey = !suppliedId && typeof url === 'string' ? workdayDedupKey({ url }) : null;
  if (suppliedId) return [normalizeScanScalar(suppliedId).toUpperCase()];
  // Google Careers has no requisition field: the job id in the URL path is the
  // posting's only identifier. Without it a second Google opening with the same
  // title and city (another team, or a re-listing under a new id) matched the
  // first one's company+role key and was dropped as a duplicate for good.
  const googleId = googleCareersJobId(url);
  if (googleId) return [googleId];
  let raws;
  if (workdayKey) {
    // `workday:{hostname}:{reqId}` — a hostname has no colon, so the ID is
    // everything after the second one.
    raws = [workdayKey.split(':').slice(2).join(':')];
  } else {
    const match = String(text ?? '').match(REQ_NUMBER_RE);
    const separatedPrefix = match?.[0].match(/^(JR|R_)[\s:#]+/i);
    const labelled = match && /^(?:JR[-_]?|R_)\d/i.test(match[0])
      ? match[0].toUpperCase()
      : separatedPrefix && /^\d/.test(match[1])
        ? `${separatedPrefix[1]}${match[1]}`.toUpperCase()
        : extractReqNumber(text);
    if (!labelled) return [];
    if (/^[\d-]+$/.test(labelled)) return [];
    const workdayUrl = isWorkdayJobUrl(url);
    raws = workdayUrl === true
      ? [stripWorkdayRepostSuffix(labelled)]
      : workdayUrl === false ? [labelled] : [labelled, stripWorkdayRepostSuffix(labelled)];
  }
  const forms = [];
  for (const raw of raws) {
    const id = String(raw ?? '').toUpperCase();
    if (/\d/.test(id) && !forms.includes(id)) forms.push(id);
  }
  return forms;
}

/**
 * Whether a candidate that matched a seen company+role key is nevertheless a
 * different requisition.
 *
 * True when the candidate names an id and no seeded row named that id. A seed
 * that named none does not count as a match, so the labelled posting comes
 * back, including when the seed is an Applied row. False when the candidate
 * names no id, when a seeded row named one of its forms, when a seeded
 * pipeline row lost its id ({@link UNRECORDED_REQUISITION}), or when there is
 * no seed. An ambiguous source contributes every form it could mean (see
 * {@link requisitionIdsForDedup}), and one hit on any of them is a duplicate.
 *
 * @param {Set<string>|undefined} seededRequisitions - Requisitions seen for matching keys.
 * @param {string[]|string|null} candidateRequisitions - From {@link requisitionIdsForDedup}.
 * @returns {boolean}
 */
export function isDistinctRequisition(seededRequisitions, candidateRequisitions) {
  const forms = toRequisitionForms(candidateRequisitions);
  // A row that names no requisition is still the same opening. A row that
  // names one is a different opening when the seed named none: the `*` marker
  // means "unknown", not "every id".
  if (!(seededRequisitions instanceof Set) || seededRequisitions.size === 0 || forms.length === 0) return false;
  if (seededRequisitions.has(UNRECORDED_REQUISITION)) return false;
  const named = [...seededRequisitions].filter((form) => form !== ANY_REQUISITION);
  if (named.length === 0) return true;
  return forms.every((form) => !seededRequisitions.has(form));
}

function toRequisitionForms(requisitions) {
  if (Array.isArray(requisitions)) return requisitions.filter(Boolean);
  return requisitions ? [requisitions] : [];
}

/** Match only the requisition sets belonging to keys that match
 * this location. A locationless candidate overlaps every located row, but a
 * located candidate overlaps only its exact key and genuinely locationless
 * wildcard rows. A seen key stops being a duplicate when the candidate is a
 * different requisition.
 */
export function matchesSeenCompanyRole({ key, baseKey, seen, requisitions, locatedRequisitions }, candidate) {
  if (key === null) return false;
  if (seen.has(key) && !isDistinctRequisition(requisitions.get(key), candidate)) return true;
  if (key !== baseKey && seen.has(baseKey) && !isDistinctRequisition(requisitions.get(baseKey), candidate)) return true;
  return key === baseKey && locatedRequisitions.has(baseKey)
    && !isDistinctRequisition(locatedRequisitions.get(baseKey), candidate);
}

/** Record a row's requisition forms under a key, or the
 * {@link ANY_REQUISITION} marker when the row named none. */
function recordForms(formsByKey, key, forms) {
  let seen = formsByKey.get(key);
  if (!seen) formsByKey.set(key, (seen = new Set()));
  const list = toRequisitionForms(forms);
  if (list.length === 0) seen.add(ANY_REQUISITION);
  for (const form of list) seen.add(form);
}

/**
 * Build the seen-role set from the same three sources as `loadSeenUrls`.
 *
 * Existing rows get the same company and role-title normalization as freshly
 * scanned jobs. That lets URL-new duplicates match
 * older entries instead of being evaluated again.
 *
 * Seeding from applications.md alone made the key effectively intra-run: a role
 * added by a prior scan lives in scan-history and pipeline, and does not reach
 * applications.md until the user evaluates and applies. Companies that open one req
 * per city therefore leaked one city variant per scan — run 1 added the SF req
 * (marking the key in memory only), run 2 re-seeded from applications.md, found the
 * key absent, and the NY req cleared both the URL check and the role check.
 *
 * Two deliberate semantics on the scan-history source:
 *
 * - Only `added` rows seed a key. `skipped_expired` / `skipped_invalid_url` /
 *   `skipped_blocked_host` are URL-level failures, not evidence the role was
 *   surfaced; seeding from them would let a dead SF URL bury a live NY req. An
 *   `added` row stops seeding once a later `skipped_expired` row records its URL,
 *   so when the canonical posting dies, its city variants and a new requisition
 *   with the same title become eligible again on the next scan. A tracker
 *   or pending pipeline row for the same role still seeds the key.
 * - Seeding ends after SAME_JOB_DAYS. A waiting `- [ ]` pipeline
 *   row ends with the history rows of its URL, and a tracker row with nothing
 *   under way ends by its own date. A job the person applied to, and a `- [x]`
 *   row, never end.
 *
 * @param {{applicationsText?: string, scanHistoryText?: string, pipelineText?: string}} sources
 *   Raw text of each dedupe source; absent sources default to empty.
 * @param {{requisitionsByBase?: Map<string, Set<string>>|null, today?: string}} [options] -
 *   A row seeds a key with its place where its source records one, and the bare
 *   wildcard key where it does not. `requisitionsByBase`, when a Map
 *   is supplied, collects every requisition seen per actual dedup key (or
 *   {@link ANY_REQUISITION} for a row that named none) — see
 *   {@link isDistinctRequisition}. `locatedRequisitionsByBase` separately
 *   aggregates located rows for matching a locationless candidate; it never
 *   acts as a bare wildcard against a located candidate.
 *
 * The requisition id is recorded per posting URL in scan-history
 * (`requisition_id`). A tracker or pipeline row carries none, so
 * it inherits it from the scan-history row with the same URL; a row whose URL
 * scan-history never recorded one for stays unknown. A pipeline row whose URL
 * scan-history has no row for at all, and whose URL names no id itself, is
 * seeded as {@link UNRECORDED_REQUISITION}: its history write never landed, so
 * the id it may have had is missing rather than absent.
 * @returns {Set<string>} Existing company+role dedupe keys.
 */
export function collectSeenCompanyRoles(sources = {}, { requisitionsByBase = null, locatedRequisitionsByBase = null, resolveLocalRef = null, postingAttributes: givenAttributes = null, today } = {}) {
  const { applicationsText = '', scanHistoryText = '', pipelineText = '', historyRows = null } = sources;
  const seen = new Set();
  // A caller that streamed the history passes the attributes it kept for the
  // URLs looked up below (postingAttributeLookupKeys); `historyRows` then
  // holds only the rows the other readers need.
  const postingAttributes = givenAttributes ?? collectPostingAttributes(scanHistoryText, historyRows);
  const attributesFor = (url) => {
    const key = postingAttributeKey(url);
    return key ? postingAttributes.get(key) ?? {} : {};
  };
  const add = (company, role, location, requisition = null) => {
    const c = String(company ?? '').trim();
    const r = String(role ?? '').trim();
    if (!c || !r) return;
    // Header and markdown-separator cells are not roles.
    if (c.toLowerCase() === 'company') return;
    if (/^[-:]+$/.test(c) || /^[-:]+$/.test(r)) return;
    const key = companyRoleDedupKey(c, r, location);
    seen.add(key);
    if (requisitionsByBase) recordForms(requisitionsByBase, key, requisition);
    const base = companyRoleDedupKey(c, r);
    if (locatedRequisitionsByBase && key !== base) recordForms(locatedRequisitionsByBase, base, requisition);
  };

  // applications.md — header-aware parse (tracker-parse.mjs). The old
  // positional regex captured the wrong cells on customized layouts (e.g. with a
  // Location column), so the seen-set keyed on garbage and dedup misfired.
  //
  // `row.location` is present only when the user's tracker actually has a
  // Location column; the default layout has none, so an applied role seeds the
  // wildcard and no city variant of it can resurface. A job that was only read
  // or skipped holds its own place, which scan-history knows by its link.
  const rows = scanHistoryRows(scanHistoryText, historyRows);
  const placeByUrl = new Map(rows.filter((row) => row.url && row.location).map((row) => [seenJobKey(row.url.trim()), row.location]));
  const tracked = new Set();
  const states = loadCanonicalStates(path.join(CODE_ROOT, 'templates', 'states.yml'));
  for (const row of trackerRoleRows(applicationsText)) {
    const status = resolveCanonicalState(stripStatusDecoration(row.status), states);
    if (NOT_UNDER_WAY.has(status) && !stillSameJob(row.date, today)) continue;
    const urlKey = postingAttributeKey(row.url);
    tracked.add(urlKey);
    add(row.company, row.role, row.location || (NEVER_SENT.has(status) ? placeByUrl.get(urlKey) : ''),
      requisitionIdsForDedup({ url: row.url, text: row.notes, requisitionId: attributesFor(row.url).requisitionId }));
  }

  // scan-history.tsv — url, first_seen, portal, title, company, status, location,
  // and (trailing) requisition_id. This is the source that carries a
  // location for every scanned posting, and so the one that tells two cities of
  // one role apart.
  //
  // scan-history is append-only, so row order is time order. An `added` row
  // whose URL a later `skipped_expired` row records is a posting that has since
  // closed, and it seeds nothing.
  const lastExpiredAt = new Map();
  rows.forEach((row, i) => {
    if (row.url && row.status === 'skipped_expired') lastExpiredAt.set(seenJobKey(row.url.trim()), i);
  });
  // Per URL, whether one of its `added` rows still seeds: a young one, or one in the tracker, which can spell the title its own way.
  const stillKnown = new Map();
  for (const [i, row] of rows.entries()) {
    const status = row.status || 'added';
    if (!row.url) continue;
    if (status !== 'added') continue;
    const urlKey = seenJobKey(row.url.trim());
    const known = tracked.has(urlKey) || stillSameJob(row.first_seen, today);
    stillKnown.set(urlKey, known || stillKnown.get(urlKey) === true);
    if ((lastExpiredAt.get(urlKey) ?? -1) > i) continue;
    if (!known) continue;
    add(row.company, row.title, row.location, requisitionIdsForDedup({ url: row.url, requisitionId: row.requisition_id }));
  }

  // An `added` row is the history write for the posting that entered the
  // pipeline. A skipped or other observational row for the same URL is an
  // earlier sighting, not proof that this write landed. Counting it left the
  // pipeline row with no marker, so a later URL for the same id looked new.
  let recordedUrls = null;
  const recordedInHistory = (url) => {
    if (!recordedUrls) {
      recordedUrls = new Set();
      for (const row of scanHistoryRows(scanHistoryText, historyRows)) {
        if (row.url && (row.status || 'added') === 'added') recordedUrls.add(seenJobKey(row.url.trim()));
      }
    }
    return recordedUrls.has(seenJobKey(url.trim()));
  };

  // pipeline.md — company/title are the two cells after the URL cell, plus
  // optional trailing columns (location, compensation, posted:/note:
  // segments). The URL is not always first, and expired/pre-screen shapes
  // contribute no pair at all — see entryPosting in engine/lib/pipeline-md.mjs. Same failure the
  // applications.md branch above fixed earlier: a positional regex read the
  // wrong cells, so the seen-set keyed on garbage.
  for (const { pair, postingUrl, finished } of pipelineRoleRows(pipelineText, resolveLocalRef)) {
    if (!finished && stillKnown.get(postingAttributeKey(postingUrl)) === false) continue;
    let requisition = requisitionIdsForDedup({ url: postingUrl, requisitionId: attributesFor(postingUrl).requisitionId });
    if (requisition.length === 0 && typeof postingUrl === 'string' && postingUrl && !recordedInHistory(postingUrl)) {
      requisition = [UNRECORDED_REQUISITION];
    }
    add(pair.company, pair.role, pair.location, requisition);
  }

  return seen;
}

// The tracker rows collectSeenCompanyRoles reads: header-aware.
function trackerRoleRows(applicationsText) {
  if (!applicationsText) return [];
  const lines = applicationsText.split('\n');
  const colmap = resolveColumns(lines);
  const rows = [];
  for (const line of lines) {
    const row = parseTrackerRow(line, colmap);
    if (row) rows.push(row);
  }
  return rows;
}

// The pipeline rows collectSeenCompanyRoles reads, each with the posting URL
// its history attributes are filed under. A cached-JD row names its local
// file, but history is keyed by the posting url. Resolve the file's own posting
// url when the caller can read it; a row it cannot resolve stays unrecorded,
// the conservative reading.
function pipelineRoleRows(pipelineText, resolveLocalRef) {
  const rows = [];
  for (const entry of pipelineEntries(pipelineText)) {
    const pair = entryPosting(entry);
    if (!pair) continue;
    const postingUrl = (typeof resolveLocalRef === 'function' && LOCAL_JD_REF.test(pair.url) && resolveLocalRef(pair.url)) || pair.url;
    rows.push({ pair, postingUrl, finished: entry.finished });
  }
  return rows;
}

function postingAttributeKey(url) {
  return typeof url === 'string' && url ? seenJobKey(url.trim()) : null;
}

/**
 * The posting-attribute keys collectSeenCompanyRoles looks up: one per tracker
 * and pipeline row URL. Attributes are only ever read for these, so a reader
 * that streams the history keeps the attributes of these URLs alone instead
 * of a map over every row that recorded one.
 *
 * @param {string} applicationsText
 * @param {string} pipelineText
 * @param {((ref: string) => string|null)|null} [resolveLocalRef]
 * @returns {Set<string>}
 */
function postingAttributeLookupKeys(applicationsText = '', pipelineText = '', resolveLocalRef = null) {
  const keys = new Set();
  for (const row of trackerRoleRows(applicationsText)) {
    const key = postingAttributeKey(row.url);
    if (key) keys.add(key);
  }
  for (const { postingUrl } of pipelineRoleRows(pipelineText, resolveLocalRef)) {
    const key = postingAttributeKey(postingUrl);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * Requisition id per posting URL, from every scan-history row that recorded one
 * (whatever its status: it describes the posting, not whether it was surfaced). Keyed by {@link seenJobKey}, the same form the URL
 * dedup uses, so a tracker or pipeline row spelling the URL differently still
 * finds its posting. One URL can have several rows (a re-add, a closed
 * posting); a later non-empty value replaces an earlier one.
 *
 * @param {string} scanHistoryText - Full scan-history.tsv contents.
 * @param {Array<Record<string, string>>|null} [historyRows] - Rows from
 *   {@link parsedScanHistory} when the caller already parsed the file.
 * @returns {Map<string, {requisitionId: string}>}
 */
export function collectPostingAttributes(scanHistoryText, historyRows = null) {
  const attributes = new Map();
  for (const row of scanHistoryRows(scanHistoryText, historyRows)) mergePostingAttributes(attributes, row);
  return attributes;
}

// Fold one row's requisition id into the per-URL map. With
// `onlyKeys`, a URL outside that set is ignored.
function mergePostingAttributes(attributes, row, onlyKeys = null) {
  const requisitionId = row.requisition_id.trim();
  if (!row.url || !requisitionId) return;
  const key = seenJobKey(row.url.trim());
  if (onlyKeys && !onlyKeys.has(key)) return;
  attributes.set(key, { requisitionId });
}

function readIfExists(filePath) {
  return existsSync(filePath) ? readFileSync(filePath, 'utf-8') : '';
}

// ── Pipeline writer ─────────────────────────────────────────────────

function normalizeScanScalar(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function normalizeScanUrl(value) {
  return String(value ?? '').trim().split(/\s+/)[0] || '';
}

// A posting locator is a URL only when it is an absolute http(s) one. Anything
// else — a `javascript:` href a hostile board put in its listing, `file:`, a
// placeholder, a scheme typo — is not a posting, and writing it into the inbox
// or the scan history puts board-authored text where the agent reads it as
// data. url-key.mjs's normalizeUrl already draws that line for dedup keys; this
// is the same predicate at the write boundary.
export function safePostingUrl(value) {
  const token = normalizeScanUrl(value);
  if (!token) return '';
  try {
    const parsed = new URL(token);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? token : '';
  } catch {
    return '';
  }
}

const MARKDOWN_ESCAPE_CHARS = {
  '\\': '\\\\',
  '[': '\\[',
  ']': '\\]',
};

export function sanitizeMarkdownField(value) {
  return normalizeScanScalar(value)
    .replace(/[\\[\]]/g, char => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/\|/g, '/');
}

// The inverse of the escapes above lives with the pipeline reader.

function sanitizePipelineUrl(value) {
  // Percent-encode the characters that can break the row's markdown cell: a
  // backtick opens inline code, `<`/`>` can be read as HTML, and `|` ends the
  // cell. Encoding keeps the value a URL (a server decodes it back) where
  // HTML-escaping would turn it into markup the reader has to unescape. `\`,
  // `[` and `]` keep the markdown escape; entryUrl and entryPosting
  // (engine/lib/pipeline-md.mjs) drop it, and pipeEncoded keys `|` and `%7C` alike.
  // Tracking params come off first, so the row a person opens carries no click
  // or campaign ids. Dedup is unaffected: canonicalJobKey already ignores them.
  return stripTrackingParams(safePostingUrl(value))
    .replace(/[\\[\]]/g, char => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/`/g, '%60')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/\|/g, '%7C');
}

// One TSV cell as scan-history stores it: tabs and line breaks flattened to
// spaces (the format has no escape for them), then reversible formula
// escaping. parseScanHistoryLine undoes the escaping, so a reader gets back
// normalizeScanScalar(value).
function sanitizeTsvField(value) {
  return escapeFormulaCell(normalizeScanScalar(value));
}

// Format an offer's parsed compensation (the annualized {min,max,currency} that
// providers like Ashby attach as `offer.salary`) into a compact, sanitized cell
// such as `120000-160000 USD`. Returns '' when there is no usable salary data.
// Non-positive bounds are dropped (a 0 min/max is meaningless comp data, not "$0").
export function formatCompensation(salary) {
  if (!salary || typeof salary !== 'object') return '';
  const num = (n) => (Number.isFinite(n) && n > 0 ? String(Math.round(n)) : null);
  const lo = num(salary.min);
  const hi = num(salary.max);
  const range = lo && hi && lo !== hi ? `${lo}-${hi}` : (lo || hi || '');
  if (!range) return '';
  const currency = typeof salary.currency === 'string' ? salary.currency.trim() : '';
  return sanitizeMarkdownField(currency ? `${range} ${currency}` : range);
}

export function formatPipelineOffer(offer) {
  const url = LOCAL_JD_REF.test(offer?.url ?? '') && offerPostingUrl(offer)
    ? offer.url
    : sanitizePipelineUrl(offer.url);
  // No safe http(s) URL, no row: an offer the board could not describe as a
  // posting must not become a line the pipeline mode then tries to evaluate.
  if (!url) return '';
  const company = sanitizeMarkdownField(offer.company);
  const title = sanitizeMarkdownField(offer.title);
  // Optional trailing columns, each sanitized like every other field:
  //   4th = location, 5th = compensation.
  // Gate location on an actual string so malformed provider data (a number or
  // object) degrades to the 3-column form instead of stringifying into a
  // spurious column. The columns are positional, so a present compensation
  // forces the (possibly empty) location cell to keep comp in column 5.
  // loadSeenUrls dedups on the URL and ignores trailing columns (backward-compatible).
  const location = typeof offer.location === 'string' ? sanitizeMarkdownField(offer.location) : '';
  const compensation = formatCompensation(offer.salary);
  const base = `- [ ] ${url} | ${company} | ${title}`;
  let line = base;
  if (compensation) line = `${base} | ${location} | ${compensation}`;
  else if (location) line = `${base} | ${location}`;
  // Optional labeled posting-date segment (like note:) — keeps the positional
  // 1/3/4/5-column contract of data/pipeline.md intact.
  const posted = postedAtIsoDate(offer.postedAt);
  if (posted) line = `${line} | posted: ${posted}`;
  // Optional free-text ranking signal (e.g. a curated-list flag an importer
  // attaches). Labeled — not positional like location/compensation — so it can
  // ride on any row shape (bare URL, 3-, 4-, or 5-column) without a reader
  // confusing it for a positional cell, and it stays generic: nothing here is
  // source-specific, and an offer without `note` produces byte-identical output.
  const note = typeof offer.note === 'string' ? sanitizeMarkdownField(offer.note) : '';
  return note ? `${line} | note: ${note}` : line;
}

// postedAt arrives as epoch ms (or absent). Convert to 'YYYY-MM-DD', or '' when missing.
function postedAtIsoDate(postedAt) {
  if (typeof postedAt !== 'number' || !Number.isFinite(postedAt) || postedAt <= 0) return '';
  return new Date(postedAt).toISOString().slice(0, 10);
}
// The offer's own work mode ('' when unknown): workplaceType, or isRemote.
function offerWorkMode(offer) {
  const type = normalizeWorkplaceType(offer?.workplaceType);
  if (type) return type;
  return offer?.isRemote === true ? 'remote' : '';
}

export function formatScanHistoryRow(offer, date, status = 'added') {
  const place = normalizeLocation(offer.location);
  const record = {
    url: offerPostingUrl(offer),
    first_seen: date,
    portal: offer.source,
    title: offer.title,
    company: offer.company,
    status,
    location: offer.location || '',
    posted_at: postedAtIsoDate(offer.postedAt),
    // Normalized company key: the canonical company form shared across
    // the tracker (normalizeCompanyName — lowercased, punctuation/whitespace
    // folded, trailing legal-entity suffixes stripped) so "Acme Inc.",
    // "Acme, Inc." and "ACME  Inc" all key to `acme`. Stored at write time so
    // repost/name-matching never has to route through executing a script, and
    // the raw display `company` stays faithful to what the provider returned.
    normalized_company: normalizeCompanyName(offer.company || ''),
    // Requisition id and posting language, as the provider reported them
    // (Job.requisitionId / Job.language); '' when it did not. The id lets
    // company+role dedup tell apart two same-titled postings, across runs.
    requisition_id: typeof offer.requisitionId === 'string' ? offer.requisitionId : '',
    language: typeof offer.language === 'string' ? offer.language : '',
    listing_key: typeof offer.listingKey === 'string' ? offer.listingKey : '',
    closes_at: closesAtIso(offer.closesAt) || closesAtIso(offer),
    // Job.employmentType, normalized again so a local parser's raw label
    // ("Contractor") is stored the way a provider's is; '' when unknown.
    employment_type: normalizeEmploymentType(offer.employmentType) ?? '',
    // `location` above stays as the provider wrote it, the way `company` does
    // beside `normalized_company`.
    normalized_location: place.location,
    // The location text names no mode for a bare "United States", so fall back
    // to the offer's own fields; the pending-row refilter reads this back.
    work_mode: place.workMode || offerWorkMode(offer),
    metro: place.metro,
  };
  // A column without a value here (fingerprint, trust_score, trust_flags) is one an older version filled.
  return SCAN_HISTORY_COLUMNS.map((name) => sanitizeTsvField(record[name] ?? '')).join('\t');
}

// The provider must explicitly supply all three ATS-native identity fields;
// a URL or title never fills a missing component. This v1 token shares the
// scanner's seen set with normalized URL tokens but remains type-prefixed.
export function listingIdentityToken(offer) {
  if (!offer?.listingIdentity) return null;
  try {
    const key = listingKeyOf(offer.listingIdentity);
    return key ? `listing:${key}` : null;
  } catch {
    // Malformed or incomplete provider identity is not strong evidence; the
    // existing URL and company/role rules remain responsible for that offer.
    return null;
  }
}

/**
 * Replace any provider-supplied listing key with the key derived from the
 * validated identity, or clear it when the identity is incomplete/malformed.
 * The scanner calls this before a job can reach history output.
 */
export function refreshListingKey(offer) {
  const token = listingIdentityToken(offer);
  offer.listingKey = token ? token.slice('listing:'.length) : '';
  return token;
}


export function isOfferSeen(offer, seenUrls, identityPromotableUrls = null) {
  const urlToken = seenJobKey(offerPostingUrl(offer) || offer?.url);
  const identityToken = listingIdentityToken(offer);
  if (seenUrls.has(urlToken)) {
    const historicalKeys = identityPromotableUrls?.get(urlToken);
    const currentKey = identityToken?.slice('listing:'.length);
    if (identityToken && historicalKeys
        && (historicalKeys.has(null) || historicalKeys.has(currentKey))) seenUrls.add(identityToken);
    return true;
  }
  return Boolean(identityToken && seenUrls.has(identityToken));
}

export function markOfferSeen(offer, seenUrls, { includeIdentity = true } = {}) {
  const urlToken = seenJobKey(offerPostingUrl(offer) || offer?.url);
  const identityToken = listingIdentityToken(offer);
  seenUrls.add(urlToken);
  if (identityToken && includeIdentity) {
    offer.listingKey = identityToken.slice('listing:'.length);
    seenUrls.add(identityToken);
  }
}

/**
 * Stream scan-history once and keep what the dedup readers use, instead of
 * parsing every row of a file that is mostly observational rows (an earlier change's
 * `skipped_title` and friends, over 95% of a long-running install's history).
 *
 * - `historyRows`: the parsed rows that are NOT observational
 *   (OBSERVATIONAL_SCAN_HISTORY_STATUSES). collectSeenUrls skips observational
 *   rows, and collectSeenCompanyRoles reads `added` rows only, so both give the
 *   same result from these as from every row.
 * - `postingAttributes` (with `attributeKeys`): the requisition id for
 *   those URLs only, merged in file order as collectPostingAttributes does.
 * - `historyDates` (with `ageCutoff`): earliestHistoryDates' map, from any
 *   status, for the posting-age filter.
 *
 * @param {(fn: (line: string) => void) => void} eachLine - Line source:
 *   forEachScanHistoryLine for a path, forEachScanHistoryTextLine for text.
 * @param {{attributeKeys?: Set<string>|null, rows?: boolean, ageCutoff?: number|null}} [want]
 */
function readDedupHistory(eachLine, { attributeKeys = null, rows = false, ageCutoff = null } = {}) {
  const historyRows = [];
  const postingAttributes = new Map();
  const wantAttributes = attributeKeys && attributeKeys.size > 0;
  const ages = Number.isFinite(ageCutoff) ? earliestHistoryDates(ageCutoff) : null;
  eachLine((line) => {
    if (!line.trim()) return;
    if (ages) ages.add(line);
    const observational = OBSERVATIONAL_SCAN_HISTORY_STATUSES.has(scanHistoryCell(line, 'status') || 'added');
    const keepRow = rows && !observational;
    const keepAttributes = wantAttributes && scanHistoryCell(line, 'requisition_id').trim() !== '';
    if (!keepRow && !keepAttributes) return;
    const row = parseScanHistoryLine(line);
    if (keepRow) historyRows.push(row);
    if (keepAttributes) mergePostingAttributes(postingAttributes, row, attributeKeys);
  });
  return { historyRows, postingAttributes, historyDates: ages ? ages.dates : new Map() };
}

/**
 * Read the three dedup sources once and derive every per-run dedup structure
 * from that single read. A scan run used to parse scan-history.tsv
 * three times and pipeline.md/applications.md twice each — at 50k history rows
 * that is ~600 ms of redundant parsing per run.
 *
 * The snapshot is deliberately per-run: callers hold the returned object in
 * run-scoped locals and nothing is cached at module level, so a later run
 * always re-reads the files. Dedup state is therefore frozen at run start;
 * rows appended by a concurrent process mid-run are picked up by the next run
 * (the previous re-read at the cross-listing step could not safely observe
 * them anyway — scan-history appends are not locked).
 *
 * @returns {{seen: Set<string>, identityPromotableUrls: Map<string, Set<string|null>>, seenCompanyRoles: Set<string>, seenCompanyRoleRequisitions: Map<string, Set<string>>, locatedRequisitionsByBase: Map<string, Set<string>>, historyDates: Map<string, number>}}
 */
// Same path seam as loadSeenUrls/appendToPipeline: anchored defaults, explicit
// paths for a caller with its own lane or a test with a fixture.
export function loadDedupSnapshot({
  scanHistoryPath = SCAN_HISTORY_PATH,
  pipelinePath = PIPELINE_PATH,
  applicationsPath = APPLICATIONS_PATH,
  ageCutoff = null,
  today,
} = {}) {
  const pipelineText = readIfExists(pipelinePath);
  const applicationsText = readIfExists(applicationsPath);
  // One streamed pass over the history, keeping only what the readers below
  // use (seen URLs, posting attributes, company roles). The file
  // is never held whole: at a few hundred MB that alone cost over a GB.
  const { historyRows, postingAttributes, historyDates } = readDedupHistory(
    (fn) => forEachScanHistoryLine(scanHistoryPath, fn),
    { rows: true, ageCutoff, attributeKeys: postingAttributeLookupKeys(applicationsText, pipelineText, localJdPostingUrl) },
  );
  const { seen, identityPromotableUrls } = collectSeenUrls(
    { pipelineText, applicationsText, historyRows },
    { extraTokensFor: (_url, _portal, listingKey) => listingKey ? `listing:${listingKey}` : null, resolveLocalRef: localJdPostingUrl },
  );
  // Keep exact/wildcard keys separate from the aggregate of located rows.
  // Only locationless candidates consult the latter.
  const seenCompanyRoleRequisitions = new Map();
  const locatedRequisitionsByBase = new Map();
  const seenCompanyRoles = collectSeenCompanyRoles({ applicationsText, pipelineText, historyRows }, {
    requisitionsByBase: seenCompanyRoleRequisitions,
    locatedRequisitionsByBase,
    today,
    resolveLocalRef: localJdPostingUrl,
    postingAttributes,
  });
  return { seen, identityPromotableUrls, seenCompanyRoles, seenCompanyRoleRequisitions, locatedRequisitionsByBase, historyDates };
}

// The inbox a fresh install starts with.
const PIPELINE_SKELETON = `# Pipeline — Pending URLs

Paste job URLs below as \`- [ ] {url}\`.

## Pending

## Processed
`;

function sameJobWriteKey(url) {
  if (typeof url !== 'string' || !url) return '';
  // No fallback to the raw string: a URL that is not an http(s) posting has no
  // key, and the callers below treat "no key" as "not a row". The old
  // `|| url` fallback gave every `javascript:`/`file:`/placeholder value a
  // non-empty key, so it was written to pipeline.md and scan-history.tsv —
  // exactly the board-authored text the sanitizer above exists to keep out.
  return canonicalJobKey(pipeEncoded(url));
}

// An offer whose JD the plugin cached carries `url: local:jds/<file>.md` and the
// posting's own link in `_remote_url`. The posting link is what identifies the
// job, so it supplies the dedup key and the scan-history url; the pipeline row
// keeps the local reference, as it did before this was fixed. Only that exact shape
// (LOCAL_JD_REF in engine/lib/pipeline-md.mjs) counts: any other non-http(s) url stays
// refused.

// The posting url a cached JD file recorded in its frontmatter when it was
// saved. Null when the file is missing, unreadable or carries no safe url.
function localJdPostingUrl(ref, root = DATA_ROOT) {
  if (typeof ref !== 'string' || !LOCAL_JD_REF.test(ref)) return null;
  try {
    const text = readFileSync(path.join(root, ref.slice('local:'.length)), 'utf-8');
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    return front ? safePostingUrl(loadYaml(front[1])?.url) : null;
  } catch {
    return null;
  }
}

function offerPostingUrl(offer) {
  const direct = safePostingUrl(offer?.url);
  if (direct) return direct;
  if (typeof offer?.url === 'string' && LOCAL_JD_REF.test(offer.url)) return safePostingUrl(offer._remote_url);
  return '';
}

function offerWriteKey(offer) {
  return sameJobWriteKey(offerPostingUrl(offer));
}

function keysInPipeline(text, resolveLocalRef = null) {
  const keys = new Set();
  for (const entry of pipelineEntries(text)) {
    let url = entryUrl(entry);
    if (!url && typeof resolveLocalRef === 'function') {
      // A cached-JD row has no http url of its own. Its JD file names the posting,
      // so the same posting cached under another filename still matches.
      const ref = entryLocalRef(entry);
      url = ref ? resolveLocalRef(ref) : null;
    }
    if (!url) continue;
    const key = sameJobWriteKey(url);
    if (key) keys.add(key);
  }
  return keys;
}

function offersMissingFromPipeline(offers, pipelineText, resolveLocalRef = null) {
  const keys = keysInPipeline(pipelineText, resolveLocalRef);
  const entries = pipelineEntries(pipelineText);
  return offers.filter((offer) => {
    const key = offerWriteKey(offer);
    if (!key || keys.has(key)) return false;
    // A row that already carries this offer's local JD reference has no http
    // key of its own, so it is matched on the reference itself. Cells are read the
    // way the http parser reads them, so a struck-through
    // row (`- [ ] ~~local:jds/a.md | Company | Role~~`) still matches.
    if (LOCAL_JD_REF.test(offer?.url ?? '') && entries.some((entry) => entry.cells.includes(offer.url))) return false;
    keys.add(key);
    return true;
  });
}

// Only the keys of the offers about to be written are kept, so a skip bucket
// with millions of rows costs a pass, not a set of millions.
function offersMissingFromHistory(offers, status, eachLine) {
  const candidates = new Set(offers.map(offerWriteKey).filter(Boolean));
  const keys = new Set();
  eachLine((line) => {
    if (scanHistoryCell(line, 'status') !== status) return;
    const key = sameJobWriteKey(scanHistoryCell(line, 'url'));
    if (candidates.has(key)) keys.add(key);
  });
  return offers.filter((offer) => {
    const key = offerWriteKey(offer);
    if (!key || keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

// Locked (pipeline-lock.mjs) so scan.mjs and scan-ats-full.mjs
// (pipeline mode) — the three current callers — can never interleave their
// read-modify-write and silently drop each other's offers.
// Same seam as loadSeenUrls above: the default is the CALLBACK_ROOT-anchored
// module constant; a caller with its own lane (or a fixture) passes the path.
//
// The read that decides "already here" happens inside the lock. Two scans can
// both decide a posting is new before either writes; the second write sees the
// first's row and skips that key. `onWritten` gets the offers that were written:
// only this function knows which they are.
export async function appendToPipeline(offers, {
  pipelinePath = PIPELINE_PATH,
  resolveLocalRef = localJdPostingUrl,
  onWritten = null,
} = {}) {
  if (offers.length === 0) return 0;

  // The row count comes back through the lock so the caller can tell a saved
  // offer from one this write boundary refused.
  return await withPipelineLock(pipelinePath, async () => {
    // Auto-create with standard skeleton if missing (fresh-install guard).
    let text = existsSync(pipelinePath)
      ? readFileSync(pipelinePath, 'utf-8')
      : PIPELINE_SKELETON;
    const fresh = offersMissingFromPipeline(offers, text, resolveLocalRef);
    if (fresh.length === 0) return 0;
    // formatPipelineOffer returns '' for an offer with no safe http(s) URL. The
    // filter is belt-and-braces: offersMissingFromPipeline already drops those
    // through sameJobWriteKey, but a row joined from an empty entry would be a
    // bare `- [ ]  | Company | Role` line the pipeline mode still parses.
    const written = fresh.filter(offer => formatPipelineOffer(offer));
    const rows = written.map(formatPipelineOffer);
    if (rows.length === 0) return 0;

    const headings = [...text.matchAll(/^##[ \t].*$/gm)];
    const pending = headings.find(h => sectionKind(h[0]) === 'pending');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';

    if (!pending) {
      // No Pending section found — insert one before Processed (or at end)
      const processed = headings.find(h => sectionKind(h[0]) === 'processed');
      const insertAt = processed ? processed.index : text.length;
      const block = `${eol}## Pending${eol}${eol}` + rows.join(eol) + eol + eol;
      text = text.slice(0, insertAt) + block + text.slice(insertAt);
    } else {
      // Find the end of existing Pending content (next ## or end)
      const afterMarker = pending.index + pending[0].length;
      const nextSection = text.indexOf('\n## ', afterMarker);
      // Land before the \r of a CRLF line break so it stays one break.
      const insertAt = nextSection === -1 ? text.length : (text[nextSection - 1] === '\r' ? nextSection - 1 : nextSection);

      const block = eol + rows.join(eol) + eol;
      text = text.slice(0, insertAt) + block + text.slice(insertAt);
    }

    atomicWriteFile(pipelinePath, text);
    onWritten?.(written);
    return rows.length;
  });
}

// data/scan-history.tsv has exactly the same set of concurrent writers as
// data/pipeline.md, so it takes the same lock appendToPipeline does, on its own
// path. Unlocked, two writers race in two places: the create branch below is a
// check-then-write, and its writeFileSync truncates, so a scanner that loses
// the race erases rows the winner already appended; and a multi-row
// appendFileSync is not atomic, so a concurrent append can interleave mid-line.
// Both surface as rows that silently stop counting, because every reader skips
// a malformed line quietly.
//
// `historyPath` is for a caller that resolves its own data root at call time,
// as the LinkedIn mail drop does. SCAN_HISTORY_PATH is fixed when this module
// first loads. The dedup read, the append, and the lock share that path.
export async function appendToScanHistory(offers, date, status = 'added', { historyPath = SCAN_HISTORY_PATH } = {}) {
  const write = () => {
    // Ensure file + header exist. The header is SCAN_HISTORY_COLUMNS, the same
    // list the row writer (formatScanHistoryRow) emits in order. Written ONLY
    // on fresh-file creation; existing files are never rewritten.
    if (!existsSync(historyPath)) {
      mkdirSync(path.dirname(historyPath), { recursive: true });
      atomicWriteFile(historyPath, `${SCAN_HISTORY_COLUMNS.join('\t')}\n`);
    }

    // Re-read under the lock.
    const fresh = offersMissingFromHistory(offers, status, (fn) => forEachScanHistoryLine(historyPath, fn));
    if (fresh.length === 0) return 0;
    // A direct caller (not the scanner) can hand this an offer whose URL is not
    // http(s). sameJobWriteKey already drops those; the filter keeps a future
    // caller from writing a row with an empty url, which every reader skips
    // silently and so would look like data loss.
    const recorded = fresh.filter(o => offerPostingUrl(o));
    if (recorded.length === 0) return 0;

    const lines = recorded.map(o => formatScanHistoryRow(o, date, status)).join('\n') + '\n';

    appendLedgerRows(historyPath, lines);
    return recorded.length;
  };

  return await withPipelineLock(historyPath, write);
}

// ── Company blacklist ───────────────────────────────────────

// User Layer, so it follows the data root like every other input this file reads. It was a bare relative string, i.e. resolved against process.cwd(),
// which meant a user with a data root configured got whatever blacklist happened
// to sit in the directory they ran from — usually none, so their do-not-apply
// list was silently empty while the run reported no filtering at all.
const BLACKLIST_PATH = path.join(DATA_ROOT, 'data/blacklist.md');

function normalizeBlacklistDomain(domain) {
  return String(domain || '').trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Parse the user's do-not-apply list (data/blacklist.md, user layer, opt-in).
 *
 * The file is a small markdown table the user owns:
 * `| Company | Since | Scope | Reason |`. Nothing here ever creates or writes
 * it — an absent file means no filtering. Companies are keyed with the same
 * normalization every tracker writer shares (normalizeCompany), so a
 * blacklist row "Acme Corp." still catches an ATS feed that says "acme corp".
 *
 * @param {string} text - Raw data/blacklist.md content.
 * @returns {Map<string, {company: string, since: string, scope: 'company'|'domain', reason: string}>}
 *          Normalized company key or domain:<hostname> → entry. First row wins on duplicate keys.
 */
export function parseBlacklist(text) {
  const entries = new Map();
  for (const line of String(text ?? '').replace(/\r/g, '').split('\n')) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.split('|').map(s => s.trim());
    const company = cells[1] || '';
    if (!company || /^[-: ]+$/.test(company)) continue; // separator row
    if (company.toLowerCase() === 'company') continue;  // header row
    const scope = (cells[3] || 'company').toLowerCase();
    const value = scope === 'domain' ? normalizeBlacklistDomain(company) : normalizeCompany(company);
    const key = scope === 'domain' ? `domain:${value}` : value;
    if (!value || entries.has(key)) continue;
    entries.set(key, {
      company,
      since: cells[2] || '',
      // A blank or unsupported scope keeps the long-standing company-name
      // behavior. Only the documented `domain` value enables host matching.
      scope: scope === 'domain' ? 'domain' : 'company',
      reason: cells[4] || '',
    });
  }
  return entries;
}

/**
 * Find the blacklist entry that applies to one posting.
 *
 * `company` is the established default: compare the feed's company label with
 * the normalized table value. `domain` is opt-in: the table's Company cell is
 * a hostname suffix, so `ibm.com` matches `jobs.ibm.com` but not `notibm.com`.
 * This deliberately does not infer parent/subsidiary ownership from a URL.
 *
 * @param {Map<string, {company: string, since: string, scope?: string, reason: string}>} blacklist
 * @param {string} company - Feed-provided company label.
 * @param {string} url - Posting URL.
 * @returns {{company: string, since: string, scope?: string, reason: string}|null}
 */
export function findBlacklistEntry(blacklist, company, url) {
  if (!blacklist || blacklist.size === 0) return null;

  const companyEntry = blacklist.get(normalizeCompany(company || ''));
  if (companyEntry && companyEntry.scope !== 'domain') return companyEntry;

  let hostname;
  try {
    hostname = normalizeBlacklistDomain(new URL(url).hostname);
  } catch {
    return null;
  }

  for (const entry of blacklist.values()) {
    if (entry.scope !== 'domain') continue;
    const suffix = normalizeBlacklistDomain(entry.company);
    if (suffix && (hostname === suffix || hostname.endsWith(`.${suffix}`))) return entry;
  }
  return null;
}

/**
 * Load data/blacklist.md if the user opted in. Absent file = empty Map = no
 * filtering anywhere — the scan stays byte-identical to a earlier run.
 *
 * @param {string} [filePath] - Override for tests.
 * @returns {Map<string, {company: string, since: string, scope: string, reason: string}>}
 */
export function loadBlacklist(filePath = BLACKLIST_PATH) {
  if (!existsSync(filePath)) return new Map();
  return parseBlacklist(readFileSync(filePath, 'utf-8'));
}

export function emptyTargetStatus(observation) {
  // A provider outside this HTTP context (local-parser or a keyed plugin)
  // gives no transport evidence. Preserve its previous empty classification.
  return observation.requests > 0 && observation.successfulResponses === 0
    ? 'unverified_zero' : 'empty';
}

// ── Parallel fetch with concurrency limit ───────────────────────────

export async function parallelFetch(tasks, limit, onDone = () => {}, { hostOf, hostLimit }) {
  const n = tasks.length;
  if (n === 0 || !(limit > 0)) return [];
  const hosts = tasks.map((task, index) => {
    try {
      const host = hostOf(task, index);
      return typeof host === 'string' ? host : '';
    } catch {
      return '';
    }
  });
  const hostCaps = new Map();
  for (const host of new Set(hosts.filter(Boolean))) {
    const cap = typeof hostLimit === 'function' ? hostLimit(host) : hostLimit;
    hostCaps.set(host, Math.max(1, cap));
  }
  const results = new Array(n);
  const pending = hosts.map((_, index) => index);
  const hostActive = new Map();
  let active = 0;
  let finished = 0;
  let firstError = null;

  function takeReady() {
    for (let k = 0; k < pending.length; k++) {
      const index = pending[k];
      const host = hosts[index];
      // An empty host is not a bucket. Unknown URLs must not share one cap.
      if (host && (hostActive.get(host) || 0) >= hostCaps.get(host)) continue;
      pending.splice(k, 1);
      return index;
    }
    return -1;
  }

  await new Promise((resolve, reject) => {
    const launch = () => {
      while (active < limit) {
        const index = takeReady();
        if (index < 0) break;
        active += 1;
        const host = hosts[index];
        if (host) hostActive.set(host, (hostActive.get(host) || 0) + 1);
        Promise.resolve()
          .then(() => tasks[index]())
          .then(
            (value) => {
              results[index] = value;
              try {
                onDone();
              } catch (err) {
                if (firstError === null) firstError = err;
              }
            },
            (err) => {
              if (firstError === null) firstError = err;
            },
          )
          .finally(() => {
            active -= 1;
            finished += 1;
            if (host) {
              const left = (hostActive.get(host) || 1) - 1;
              if (left <= 0) hostActive.delete(host);
              else hostActive.set(host, left);
            }
            launch();
            if (finished === n) {
              if (firstError !== null) reject(firstError);
              else resolve();
            }
          });
      }
    };
    launch();
  });
  return results;
}

// stderr, so it shows under --quiet and never mixes into the --json receipt.
function progressTicker(total, { every = PROGRESS_EVERY, write = (line) => process.stderr.write(line), now = () => new Date() } = {}) {
  let done = 0;
  return () => {
    done++;
    if (done % every === 0 || done === total) {
      write(`[${now().toTimeString().slice(0, 8)}] scan: ${done}/${total} sources done\n`);
    }
  };
}

// ── Main ────────────────────────────────────────────────────────────

// ── CLI args ────────────────────────────────────────────────────────
// `node engine/scan.mjs --help` used to run a full live scan and write to
// pipeline.md/scan-history.tsv instead of printing usage — the flag was
// never checked at all. Same shape as scan-ats-full.mjs, shared
// via engine/lib/cli-flags.mjs's validateFlags().
const KNOWN_FLAGS = [
  '--dry-run', '--company', '--quiet', '--json', '--help', '-h',
];

// Flags whose space-separated value is the NEXT argv token (the `--flag=value`
// form is self-contained and never needs this).
const VALUE_FLAGS = ['--company'];

const USAGE = `Usage:
  node engine/scan.mjs                              # scan all enabled companies
  node engine/scan.mjs --dry-run                    # preview without writing files
  node engine/scan.mjs --company Cohere             # scan a single company
  node engine/scan.mjs --json                       # emit one machine-readable receipt on stdout
  node engine/scan.mjs --quiet                      # accepted for scripts that pass it; the output is the same
  node engine/scan.mjs --help                       # print this usage block and exit

Exit status: 0 when the scan ran, 1 on a configuration or fatal error, 2 when
every target it tried failed (with --json: when any target failed).`;

async function main() {
  const args = process.argv.slice(2);
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS });
  const dryRun = args.includes('--dry-run');
  const jsonMode = args.includes('--json');
  if (jsonMode) console.log = console.error.bind(console);
  const consumed = new Set();
  args.forEach((token, idx) => {
    if (!VALUE_FLAGS.includes(token)) return;
    const next = args[idx + 1];
    if (typeof next === 'string' && !next.startsWith('-')) consumed.add(idx + 1);
  });
  const unexpected = args.find((token, idx) => !consumed.has(idx) && typeof token === 'string' && !token.startsWith('-'));
  if (unexpected) {
    console.error(`Error: unexpected argument "${unexpected}". Pass a company with --company, for example --company ${unexpected}.`);
    process.exit(1);
  }
  // flagValue reads both `--flag value` and `--flag=value`; a bare indexOf misses
  // the second form entirely and silently falls back to the unfiltered default.
  //
  // flagValue alone cannot tell an ABSENT flag from one passed with no operand —
  // both give undefined — so it is paired with hasFlag, per cli-flags.mjs's own
  // guidance. Without that, a trailing `--company` would fall back to "no
  // filter" and scan everything: the same silent-default failure this fixes.
  const requireValue = (flag) => {
    const value = flagValue(args, flag);
    if (value === undefined || value === '') {
      if (hasFlag(args, flag)) {
        console.error(`Error: ${flag} requires a value`);
        process.exit(1);
      }
      return null;
    }
    return value;
  };
  const filterCompanyRaw = requireValue('--company');
  const filterCompany = filterCompanyRaw?.toLowerCase() ?? null;
  // --company may ignore a legal suffix. It must not ignore a place name.
  const legalSuffixes = new Set(LEGAL_SUFFIXES);
  // 1. Load providers
  const providers = await loadProviders(PROVIDERS_DIR);
  if (providers.size === 0) {
    console.error('Error: no providers loaded from engine/providers/');
    process.exit(1);
  }

  // 2. Read portals.yml
  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found. Run onboarding first.');
    process.exit(1);
  }

  let rawConfig;
  try {
    rawConfig = parseYaml(readFileSync(PORTALS_PATH, 'utf-8'));
  } catch (err) {
    console.error(`Error: failed to parse ${PORTALS_PATH}: ${err.message}`);
    process.exit(1);
  }
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const typos = portalTopLevelTypos(config);
  if (typos.length > 0) {
    for (const typo of typos) {
      console.error(
        `Error: ${PORTALS_PATH}: unknown top-level key "${typo.key}" — did you mean "${typo.suggestion}"? The misspelled key is ignored, so this scan would report success without applying it.`,
      );
    }
    console.error('Example: node engine/scan.mjs --dry-run --json');
    process.exit(1);
  }
  // A setting another scan path reads and this one does not would otherwise
  // vanish without a word: the run reports success having ignored it.
  const ignoredScanSettings = ignoredSettings(config, 'scan.mjs');
  warnIgnoredSettings(ignoredScanSettings, 'scan.mjs');
  let profile;
  try {
    profile = parseYaml(readFileSync(hasProfileOverride() ? getProfilePath() : getProfilePath(DATA_ROOT), 'utf-8'));
  } catch { /* the scan needs nothing from it, so one that is missing or broken does not stop it */ }
  const retired = retiredSettings(config, profile);
  const hasRetired = Object.keys(retired).length > 0;
  if (hasRetired) console.error(`⚠️  Some settings are not used any more. You can delete ${fromTheirFiles(retired)}.`);

  const companies = Array.isArray(config.tracked_companies) ? config.tracked_companies : [];
  const boards = Array.isArray(config.job_boards) ? config.job_boards : [];
  const titleFilter = buildTitleFilter(config.title_filter);
  // One request budget per host family that shares an upstream rate limit
  // (every Workday tenant sits behind one Cloudflare edge). See
  // engine/providers/_host-pacing.mjs.
  // CALLBACK_HOST_PACING=0 turns pacing off (tests, a one-board debug run).
  if (process.env.CALLBACK_HOST_PACING !== '0') {
    configureHostPacing(config.host_pacing, { warn: (m) => console.error(`⚠️  ${m}`) });
  }

  const locationFilter = buildLocationFilter(config.location_filter);
  const postingAgeFilter = buildPostingAgeFilter(config.max_posting_age_days);
  // The user's own staffing-agency list. A typo must not leave the filter on and
  // matching nothing, so a malformed block exits here, before any network call.
  let staffingAgencyFilter;
  try {
    staffingAgencyFilter = buildStaffingAgencyFilter(config.staffing_agency_filter);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  // A tracked_companies / job_boards entry may carry its own title_filter,
  // which replaces the global filter for that entry only.
  const entryTitleFilters = new WeakMap();
  const titleFilterOf = (entry) => {
    const entryFilter = entry?.title_filter;
    if (!entryFilter || typeof entryFilter !== 'object' || Array.isArray(entryFilter)) return titleFilter;
    if (!entryTitleFilters.has(entryFilter)) entryTitleFilters.set(entryFilter, buildTitleFilter(entryTitleFilterConfig(entryFilter, config.title_filter)));
    return entryTitleFilters.get(entryFilter);
  };

  // 3. Resolve a provider for each enabled company / board
  const targets = [];
  const skipped = [];
  let boardCount = 0;
  let companyFilterMatched = filterCompanyRaw == null;
  const resolveErrors = [];
  const enabledWarnings = [];

  /**
   * Processes a list of configuration entries, resolves their appropriate data providers,
   * and appends valid entries to the global scanning targets list.
   * @param {Array<{ name?: string, enabled?: boolean, [key: string]: unknown }>} entries - List of entries.
   * @param {{ isBoard?: boolean }} [options={}] - Configuration options.
   */
  function resolveEntries(entries, { isBoard = false } = {}) {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.name !== 'string' || !entry.name.trim()) {
        // A disabled nameless row was already skipped before this warning.
        if (entry.enabled !== false) {
          console.error(`⚠️  Skipping entry — missing or non-string 'name' field: ${JSON.stringify(entry)}`);
        }
        continue;
      }
      // Substring, the tracker's normalized equality ("Acme Labs Inc" for
      // "Acme Labs, Inc."), plus legal suffixes only. "Acme Labs, Inc."
      // selects a row named "Acme Labs". A place or descriptor such as
      // "Canada" does not, so "Acme Canada" does not select "Acme". Tracker
      // dedup still allows those descriptors. A disabled row still counts,
      // so --company does not say the company is missing when it is only
      // turned off.
      if (filterCompany && !entry.name.toLowerCase().includes(filterCompany)
        && normalizeCompany(entry.name) !== normalizeCompany(filterCompanyRaw)
        && !companiesMatchIgnoringCorporateForm(entry.name, filterCompanyRaw, legalSuffixes)) continue;
      if (filterCompanyRaw != null) companyFilterMatched = true;
      if (entry.enabled === false) continue;
      // Only a real boolean false turns an entry off. The string "false" and
      // YAML's old `no` stay in the run, and the count alone does not say which
      // company, so say it here with the name.
      if (entry.enabled !== undefined && typeof entry.enabled !== 'boolean') {
        enabledWarnings.push(
          `${entry.name}: enabled is ${JSON.stringify(entry.enabled)}, not a boolean. Only boolean false turns a company off, so this one stays in the run and is scanned if a provider matches it.`,
        );
      }

      const resolved = resolveProvider(entry, providers);
      if (!resolved) {
        skipped.push(entry.name);
        continue;
      }

      if (resolved.error) {
        resolveErrors.push({ company: entry.name, error: resolved.error });
        continue;
      }

      targets.push({ ...entry, _provider: resolved.provider, _isBoard: isBoard, _targetId: targets.length });
      if (isBoard) boardCount++;
    }
  }

  resolveEntries(companies);
  resolveEntries(boards, { isBoard: true });

  if (filterCompanyRaw != null && !companyFilterMatched) {
    console.error(`Error: no tracked company matches "${filterCompanyRaw}"`);
    process.exit(1);
  }

  const exitOnConfigError = (message) => {
    console.error(`Error: ${message}`);
    process.exit(1);
  };
  for (const target of targets) {
    if (target.title_filter !== undefined) {
      if (!target.title_filter || typeof target.title_filter !== 'object' || Array.isArray(target.title_filter)) {
        exitOnConfigError(`${target.name}: title_filter must be an object with positive and/or negative keyword lists`);
      }
      for (const key of Object.keys(target.title_filter)) {
        if (!['positive', 'negative', 'seniority_boost'].includes(key)) {
          exitOnConfigError(`${target.name}: title_filter.${key} is not a recognized key - expected one of positive, negative, seniority_boost`);
        }
      }
    }
  }
  const localParserCount = targets.filter(t => t._provider.id === 'local-parser').length;
  const companyCount = targets.length - boardCount;
  const parts = [`${companyCount} companies`];
  if (boardCount > 0) parts.push(`${boardCount} job boards`);
  parts.push(`${localParserCount} local parser`);
  parts.push(`${skipped.length} skipped — no provider matched${skipped.length ? ` (${skipped.join(', ')})` : ''}`);
  console.log(`Scanning ${parts.join('; ')} via providers`);
  if (dryRun) console.log('(dry run — no files will be written)\n');
  for (const warning of enabledWarnings) console.error(`Warning: ${warning}`);

  // 3.5. Load the user's do-not-apply list. Opt-in: absent file =
  // empty Map = the filter below never fires.
  const blacklist = loadBlacklist();

  // 4. Load dedup sets — one read per source file for the whole run.
  const dedupSnapshot = loadDedupSnapshot({ ageCutoff: postingAgeFilter.cutoff });
  // The earliest date scan-history knows for a URL, for the age filter.
  const historyDates = dedupSnapshot.historyDates ?? new Map();
  const seenUrls = dedupSnapshot.seen;
  const seenCompanyRoles = dedupSnapshot.seenCompanyRoles;
  const seenCompanyRoleRequisitions = dedupSnapshot.seenCompanyRoleRequisitions ?? new Map();
  const locatedRequisitionsByBase = dedupSnapshot.locatedRequisitionsByBase ?? new Map();

  // 5. Fetch from each target
  // The LOCAL day: it is the firstSeen date written into scan-history.tsv. On the
  // UTC day a west-of-Greenwich evening scan stamped rows with tomorrow.
  const date = localToday();
  // Config-rejected offers, kept so the scan-history row can say what the
  // summary counter only counts. All three lists stay empty under --dry-run,
  // the same as every other history write below.
  const titleFilteredOffers = [];
  const locationFilteredOffers = [];
  const ageFilteredOffers = [];
  let totalFound = 0;
  let totalFilteredTitle = 0;
  let totalFilteredLocation = 0;
  let totalFilteredPostingAge = 0;
  // `skip` removes, `flag` keeps and notes.
  let totalFilteredAgency = 0;
  let totalFilteredBlacklist = 0;
  let totalDupes = 0;
  const newOffers = [];
  const errors = [...resolveErrors];
  // Targets whose fetch threw. Not errors.length: that also holds resolve
  // errors and a local parser rescued by its API fallback, which succeeded.
  let failedTargets = 0;
  // Boards that could not be read, keyed by company name -> { reason, kind }.
  // An entry is removed when a retry reads the board, so what is left at the
  // end is exactly the set of boards whose postings this run never saw: they
  // are listed by name, and never mistaken for a board with zero postings.
  // Keyed by target id (two entries may share a name); `name` is the label.
  /** @type {Map<number, { name: string, reason: string, kind: string }>} */
  const failedBoards = new Map();
  // Boards that failed during the sweep and were read on a retry: target id -> name.
  /** @type {Map<number, string>} */
  const recoveredBoards = new Map();
  const unverifiedZeroTargets = [];
  // Boards a provider read only partly (page cap, 429, fetch error), keyed by
  // company: see engine/lib/board-truncation.mjs.
  /** @type {Map<string, import('./lib/board-truncation.mjs').BoardTruncation>} */
  const partialTargets = new Map();
  const queryScopedTargets = new Map();

  // Values providers resolve once and reuse on later scans (provider-id-cache.mjs).
  const idCaches = openProviderIdCache(path.join(DATA_ROOT, PROVIDER_ID_CACHE_DIR));

  // Fetch every target concurrently, but filter board copies only after all
  // employers have made their location decisions for this scan's URLs.
  const deferredBoards = [];
  const employerLocationRejected = new Set();
  const employerLocationAccepted = new Set();
  // Boards whose fetch failed on a transient error, retried once after the
  // sweep (see retryTransientFailures below).
  const TRANSIENT_KINDS = new Set(['network', 'server']);
  const TRANSIENT_RETRY_GAP_MS = 3_000;
  // Nearly every one of ten boards or more: that is this computer's connection, not the boards.
  const NO_CONNECTION_FROM = 10;
  const NO_CONNECTION_SHARE = 0.9;
  let noConnection = false;
  /** @type {Array<{ company: any, entry: any }>} */
  const transientFailures = [];
  const retriedTargets = new Set();
  // Undo one recorded failure before a retry: the retry's own outcome decides.
  const forgetFailure = (company, entry) => {
    const at = errors.indexOf(entry);
    if (at !== -1) errors.splice(at, 1);
    failedTargets--;
    failedBoards.delete(company._targetId);
  };
  // For the first search, whose screen shows each board as it is read (agent/first-look.mjs). The size is what the open
  // index, one board as big as all the others, has sent so far.
  const eachBoard = process.env.CALLBACK_SCAN_EACH === '1';
  let boardsDone = 0;
  let bytesRead = 0;
  const sayHowFar = () => process.stderr.write(`scan: ${boardsDone}/${targets.length} boards, ${totalFound} jobs, ${Math.round(bytesRead / 1e6)} MB\n`);
  const tasks = targets.map(company => async () => {
    let provider = company._provider;
    const observation = { requests: 0, successfulResponses: 0, lastStatus: null, refused: false };
    const ctx = {
      ...makeHttpCtx({
        onRequest: () => { observation.requests++; },
        onResponse: status => {
          observation.lastStatus = status;
          if (status >= 200 && status < 300) observation.successfulResponses++;
          if (isRefusal({ status })) observation.refused = true;
        },
      }),
      sinceMs: resolveEarlyStopMs(company.since, config.max_posting_age_days),
      ...(eachBoard ? { heard: (bytes) => { bytesRead += bytes; sayHowFar(); } } : {}),
      locationHints: config.location_filter,
      // This scan's own title decision, for a provider that pays extra per
      // posting (Workday's multi-location detail GETs) and can skip postings
      // the title filter below will drop.
      titleWanted: titleFilterOf(company),
      // The same for the place, before the link is known.
      placeWanted: (job) => locationFilter(job.location, '', job.title, job),
      // The scan decides on the title and the place, so a board that has a plain list is read as one.
      textsUnused: true,
      idCache: idCaches.forProvider(provider.id),
    };
    applyEntryResponseCap(ctx, company);
    applyEntryTimeout(ctx, company);
    let sourceName = provider.id === 'local-parser' ? 'local-parser' : `${provider.id}-api`;
    const recordError = (err, { retryable = false } = {}) => {
      failedTargets++;
      const entry = {
        company: company.name,
        error: err.message,
        // A 429 or a Cloudflare challenge is its own kind: classifyFetchError
        // files it under 'unknown', which reads like a broken board rather than
        // one the edge turned away this run.
        kind: err?.status === 429 || isCloudflareChallenge(err) ? 'rate_limited' : classifyFetchError(err),
        status: err.status ?? observation.lastStatus,
      };
      errors.push(entry);
      // Keyed by target, not name: two portals.yml entries may share a name,
      // and one recovering must not erase the other's failure.
      failedBoards.set(company._targetId, { name: company.name, reason: err.message, kind: entry.kind });
      // A refusal is never retried: only a transient failure is.
      if (retryable && TRANSIENT_KINDS.has(entry.kind) && !retriedTargets.has(company)) {
        transientFailures.push({ company, entry });
      }
    };
    try {
      let jobs;
      try {
        jobs = await provider.fetch(company, ctx);
      } catch (parserErr) {
        if (provider.id !== 'local-parser') throw parserErr;
        const fallback = resolveProvider(company, providers, { skipIds: ['local-parser'] });
        if (!fallback || fallback.error) throw parserErr;
        provider = fallback.provider;
        sourceName = `${provider.id}-api`;
        ctx.idCache = idCaches.forProvider(provider.id);
        jobs = await provider.fetch(company, ctx);
        errors.push({
          company: company.name,
          error: `local parser failed, used API fallback: ${parserErr.message}`,
        });
      }
      if (!Array.isArray(jobs)) {
        throw new Error(`${provider.id}: fetch() did not return an array`);
      }
      totalFound += jobs.length;
      company._found = jobs.length;
      const truncation = boardTruncation(jobs);
      // Readers call a page that failed by several names. When the site said no, the caller must know, to leave it alone for a while.
      if (truncation && observation.refused && /fetch-error|transient|incomplete/.test(truncation.reason)) truncation.reason = 'rate-limited';
      if (jobs.queryScope) {
        queryScopedTargets.set(company, { company: company.name, provider: provider.id, ...jobs.queryScope });
      }
      // Boards (job_boards: aggregators) too: unlike an empty result, which is
      // routine for a keyword search, a capped or failed walk is a real gap.
      if (truncation) partialTargets.set(company.name, truncation);
      if (!company._isBoard && jobs.length === 0 && emptyTargetStatus(observation) !== 'empty') unverifiedZeroTargets.push(company.name);

      const processJobs = async () => {
      const companyTitleFilter = titleFilterOf(company);
      for (const job of jobs) {
        refreshListingKey(job);
        // Company blacklist — the user's own do-not-apply decision,
        // checked first: it is company-level, not a per-posting signal.
        if (blacklist.size > 0 && findBlacklistEntry(blacklist, job.company || company.name || '', job.url)) {
          totalFilteredBlacklist++;
          continue;
        }

        if (!companyTitleFilter(job.title)) {
          totalFilteredTitle++;
          if (!dryRun) titleFilteredOffers.push({ ...job, source: sourceName });
          continue;
        }
        // job.title is passed so a role whose remoteness is stated in the title
        // ("Program Manager - Remote") is not rejected for a city-only location.
        const locationUrl = normalizeUrlForDedup(job.url);
        const employerRejected = company._isBoard && employerLocationRejected.has(locationUrl)
          && !employerLocationAccepted.has(locationUrl);
        if (employerRejected || !locationFilter(job.location, job.url, job.title, job)) {
          if (!company._isBoard) employerLocationRejected.add(locationUrl);
          totalFilteredLocation++;
          if (!dryRun) locationFilteredOffers.push({ ...job, source: sourceName });
          continue;
        }
        if (!company._isBoard) employerLocationAccepted.add(locationUrl);
        const knownSince = historyDates.get(seenJobKey(offerPostingUrl(job) || job.url));
        if (!postingAgeFilter(job.postedAt, job.minAgeDays, knownSince)) {
          totalFilteredPostingAge++;
          if (!dryRun) ageFilteredOffers.push({ ...job, source: sourceName });
          continue;
        }
        // A listed staffing agency posts without naming the employer. `skip`
        // drops it here, before the dedup keys are marked, so removing the agency
        // from the list brings its postings back; `flag` keeps it and notes it below.
        const agencyHit = staffingAgencyFilter(job);
        if (agencyHit?.mode === 'skip') {
          totalFilteredAgency++;
          continue;
        }
        if (isOfferSeen(job, seenUrls, dedupSnapshot.identityPromotableUrls)) {
          totalDupes++;
          continue;
        }
        // Compare requisitions only in overlapping locations: the exact key,
        // truly locationless wildcard rows, and (for a locationless candidate)
        // the prebuilt aggregate of located rows. An unknown ID keeps the
        // historical duplicate decision. Aggregators use URL dedup only.
        const baseKey = companyRoleDedupKey(job.company, job.title);
        // No employer, no company+role identity. A board that cannot name a
        // posting's employer returns `company: ''` (engine/providers/_types.js allows
        // it), and `::{title}`
        // then stood for every unnamed employer at once: a second "Senior
        // Software Engineer" from a different company was dropped as a
        // duplicate of the first. Seeding already skips such rows
        // (collectSeenCompanyRoles), so they dedup by URL only, as an
        // aggregator's do.
        const key = company.aggregator === true || !String(job.company ?? '').trim()
          ? null
          : companyRoleDedupKey(job.company, job.title, job.location);
        const requisition = requisitionIdsForDedup({ url: job.url, text: job.title, requisitionId: job.requisitionId });
        if (matchesSeenCompanyRole({ key, baseKey, seen: seenCompanyRoles,
          requisitions: seenCompanyRoleRequisitions, locatedRequisitions: locatedRequisitionsByBase }, requisition)) {
          totalDupes++;
          continue;
        }
        // Mark as seen to avoid intra-scan dupes. The index is maintained in the
        // same breath as the set it indexes, so a role first surfaced with a
        // city THIS run also suppresses a locationless twin later in the run —
        // not only across runs.
        markOfferSeen(job, seenUrls);
        if (key !== null) {
          seenCompanyRoles.add(key);
          recordForms(seenCompanyRoleRequisitions, key, requisition);
          if (key !== baseKey) recordForms(locatedRequisitionsByBase, baseKey, requisition);
        }
        const newOffer = { ...job, source: sourceName };
        // An earlier change `flag` mode: ride the existing labeled `note:` column of the pipeline
        // line, after any note the provider already set.
        if (agencyHit) {
          newOffer.note = [typeof job.note === 'string' ? job.note : '', AGENCY_FLAG_NOTE]
            .filter(Boolean).join('; ');
        }
        newOffers.push(newOffer);
      }
      };
      if (company._isBoard) {
        // Never await an employer barrier inside a fetch worker: enough fast
        // boards could occupy every worker before the employer can start.
        deferredBoards.push(async () => {
          try { await processJobs(); } catch (err) { recordError(err); }
        });
      } else {
        await processJobs();
      }
    } catch (err) {
      recordError(err, { retryable: true });
    }
  });

  // Second pass for boards that failed on a TRANSIENT error (timeout, reset,
  // 5xx) during the concurrent sweep. A provider already retries each request
  // with backoff, but those retries run inside the same burst that caused the
  // failure: on 2026-11-07 Marvell's first page timed out four times while
  // other Workday boards on the same data center were paging, then read in
  // full in 26 s on its own. Re-running the failed boards one at a time after
  // the sweep removes the contention instead of repeating into it: the AWS Builders'
  // Library advice to retry with the load reduced rather than amplify it
  // ("Timeouts, retries, and backoff with jitter"). Bounded: one extra attempt
  // per board, never for a 4xx (a 403 or 404 will not change in seconds).
  // shortcut: a connection that breaks halfway still has its other half tried again, look at the connection itself if that happens.
  const retryTransientFailures = async () => {
    if (transientFailures.length === 0) return;
    // A server that answers with an error was reached.
    const unreached = transientFailures.filter(({ entry }) => entry.kind === 'network').length;
    noConnection = targets.length >= NO_CONNECTION_FROM && unreached >= targets.length * NO_CONNECTION_SHARE;
    if (noConnection) {
      process.stderr.write(`scan: ${unreached} of ${targets.length} boards could not be reached, so there is no connection and none is tried again\n`);
      return;
    }
    const pending = transientFailures.splice(0);
    process.stderr.write(`scan: retrying ${pending.length} board(s) that failed on a transient error, one at a time: ${pending.map((p) => p.company.name).join(', ')}\n`);
    for (const { company, entry } of pending) {
      retriedTargets.add(company);
      forgetFailure(company, entry);
      await new Promise((r) => setTimeout(r, TRANSIENT_RETRY_GAP_MS));
      await tasks[targets.indexOf(company)]();
    }
  };

  const companyFetches = async () => {
    await parallelFetch(tasks, SCAN_CONCURRENCY, eachBoard ? () => { boardsDone += 1; sayHowFar(); } : progressTicker(tasks.length), companyFetchPoolOptions(targets));
    await retryTransientFailures();
  };
  if (process.env.CALLBACK_HTTP_CACHE === '0') {
    await companyFetches();
  } else {
    const ttlMs = resolveHttpCacheTtlMs(process.env.CALLBACK_HTTP_CACHE_TTL_MS);
    await withHttpCache({
      dir: path.join(DATA_ROOT, 'data', 'cache', 'http'),
      ttlMs,
      write: !dryRun,
    }, async () => {
      await companyFetches();
      const stats = httpCacheStats();
      if (!stats || (stats.hits === 0 && stats.revalidated === 0)) return;
      const parts = [];
      if (stats.hits > 0) parts.push(`reused ${stats.hits} board responses saved in the last ${formatHttpCacheWindow(ttlMs)}`);
      if (stats.revalidated > 0) parts.push(`rechecked ${stats.revalidated} older board responses`);
      process.stderr.write(`scan: ${parts.join(', and ')}. Set CALLBACK_HTTP_CACHE=0 to always download.\n`);
    });
  }
  for (const processBoard of deferredBoards) await processBoard();
  // A retried board counts as recovered only once everything it queued has
  // run: an aggregator's postings are processed in deferredBoards above, and a
  // failure there goes back into failedBoards through recordError.
  for (const company of retriedTargets) {
    if (!failedBoards.has(company._targetId)) recoveredBoards.set(company._targetId, company.name);
  }
  // --dry-run leaves no trace, this cache included.
  if (!dryRun) {
    try {
      await idCaches.save();
    } catch (err) {
      // Losing the cache costs a lookup on the next scan, not this scan's results.
      console.warn(`⚠️  could not save the provider id cache: ${err.message}`);
    }
  }

  // 6. Write results
  // What the run reports as new. Another scan may have written some of these
  // offers since this one read the pipeline. A dry run has no write to ask, so
  // it previews the offers with a URL the pipeline takes.
  let addedOffers = dryRun ? newOffers.filter(offer => offerPostingUrl(offer)) : [];
  if (!dryRun && newOffers.length > 0) {
    await appendToPipeline(newOffers, { onWritten: (written) => { addedOffers = written; } });
    await appendToScanHistory(newOffers, date);
  }
  // The rest has no URL the pipeline takes, or is a duplicate by now.
  const unsafe = newOffers.filter(offer => !offerPostingUrl(offer)).length;
  totalDupes += newOffers.length - unsafe - addedOffers.length;
  // Offers the title, location and posting-age cuts removed: recorded for
  // visibility, never added to pipeline.md. All three are
  // OBSERVATIONAL_SCAN_HISTORY_STATUSES, so the rows carry no dedup weight —
  // the setting that rejected them is one the user edits, and a row written
  // under the old setting must not suppress the same posting once it moves.
  // Each posting is recorded once per status, not once per scan, so the file
  // grows with new postings rather than with scans.
  if (!dryRun && (titleFilteredOffers.length > 0 || locationFilteredOffers.length > 0 || ageFilteredOffers.length > 0)) {
    // One streamed pass checks all three buckets.
    const [newTitleRows, newLocationRows, newAgeRows] = unrecordedOffersInHistory([
      ['skipped_title', titleFilteredOffers],
      ['skipped_location', locationFilteredOffers],
      ['skipped_age', ageFilteredOffers],
    ]);
    if (newTitleRows.length > 0) await appendToScanHistory(newTitleRows, date, 'skipped_title');
    if (newLocationRows.length > 0) await appendToScanHistory(newLocationRows, date, 'skipped_location');
    if (newAgeRows.length > 0) await appendToScanHistory(newAgeRows, date, 'skipped_age');
  }

  // 7. Print summary
  printScanSummaryHeader('Portal Scan', date);
  console.log(`New offers added: ${addedOffers.length}${dryRun ? ' (dry run, nothing was saved)' : ''}`);
  if (dryRun) for (const { company, title, location } of addedOffers) console.log(`  + ${[company, title, location || 'N/A'].map(normalizeScanScalar).join(' | ')}`);
  if (unsafe > 0) console.log(`Dropped, no safe http(s) URL: ${unsafe}`);
  // Every board this run could not read: its postings were never seen, which is
  // not the same as a board with no postings. agent/first-look.mjs reads these lines.
  for (const { company, error } of errors) console.log(`  ✗ ${company}: ${error}`);
  console.log(`\n${pipelineRunHint()}`);

  if (jsonMode) {
    const filtered = totalFilteredTitle + totalFilteredLocation + totalFilteredPostingAge + totalFilteredAgency + totalFilteredBlacklist;
    emitJsonReceipt({
      version: 'callback.scan.receipt@1',
      date,
      scanned: targets.length,
      skipped: skipped.length,
      found: totalFound,
      filtered,
      duplicates: totalDupes,
      added: addedOffers.length,
      added_urls: addedOffers.map(offer => offer.url),
      errors: errors.map(({ company, error }) => ({ company, error })),
      // Boards whose postings this run never saw, and boards a retry rescued.
      failed_boards: [...failedBoards.values()].map(({ name, reason, kind }) => ({ company: name, reason, kind })),
      recovered_boards: [...recoveredBoards.values()],
      unverified_zero: unverifiedZeroTargets,
      // Postings each board gave before any filter, so automation can tell a
      // board that went quiet from one that never had any.
      board_counts: targets.filter((t) => t._found !== undefined).map((t) => ({ company: t.name, jobs: t._found })),
      // Boards read only partly (engine/lib/board-truncation.mjs), so automation can
      // tell a short read from a complete one without parsing stdout.
      partial: [...partialTargets].map(([company, { source: _source, ...t }]) => ({ company, ...t })),
      ...(queryScopedTargets.size ? { query_scoped: targets.flatMap(target => queryScopedTargets.get(target) ?? []) } : {}),
      // portals.yml settings this run ignored because scan.mjs does not read
      // them while another scan path does, so automation can tell two
      // runs of the same portals.yml apart instead of guessing.
      ...(ignoredScanSettings.length ? { ignored_settings: ignoredScanSettings } : {}),
      ...(hasRetired ? { retired_settings: retired } : {}),
      ...(noConnection ? { no_connection: true } : {}),
      dry_run: dryRun,
    }, errors.length > 0 ? 2 : 0);
  }

  // A run in which every target it tried failed read nothing, and exiting 0
  // told cron and the web scheduler it succeeded with zero new offers. Exit 2,
  // the receipt's failure code, so the outage is visible. Only when all failed:
  // a few dead boards are routine, and every run would turn red. An empty
  // config tried nothing and still exits 0. The message goes to stderr last, where a scheduler reads the cause.
  const attempted = targets.length + resolveErrors.length;
  const everyTargetFailed = attempted > 0 && failedTargets + resolveErrors.length === attempted;
  if (everyTargetFailed && !jsonMode) {
    console.error(`Error: every scan target failed (${attempted} of ${attempted}); no board could be read. See the errors above.`);
    process.exitCode = 2;
  }
}

// Only run main() when invoked directly (`node engine/scan.mjs`), not when imported by tests.
// `|| ''` guards the case where Node is invoked without a script arg (e.g. `node -e`).
if (isMainModule(import.meta.url)) {
  main().catch(err => {
    console.error('Fatal:', err.message);
    process.exitCode = 1;
  });
}
