#!/usr/bin/env node

/**
 * Reads the companies and job boards of portals.yml, without Claude. Each board has its reader in engine/providers/,
 * see ADDING_A_PROVIDER.md there.
 *
 * Usage:
 *   node engine/scan.mjs                  # scan all enabled companies
 *   node engine/scan.mjs --dry-run        # preview without writing files
 *   node engine/scan.mjs --company Cohere # scan a single company
 *   node engine/scan.mjs --json           # one receipt for a program on stdout
 *   node engine/scan.mjs --quiet          # accepted for scripts that pass it; the output is the same
 *   node engine/scan.mjs --help           # print the usage and exit
 */

import { loadSources, refusedEntry, refusesSoftware } from '../agent/refused.mjs';
import { countryCodeOf, countryKeywordCodes, countryName, countrySlot, homeCountryCodes, isCountryKeyword, isLongerName, isPlaceIn, isRemoteAtHome, knownCity, namesHome, namesPlaceOutsideHome, placeCountryCodes, withUsStateComma, withoutCityCountryCode, withoutForeignRegionCode, withoutLongerNames, withoutNamesakesOf, withoutOwnRegion } from './providers/_country.mjs';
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
import { BOARD_TIMEOUT_MS, boardScope } from './providers/_connection-scope.mjs';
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
import { KNOWN_ATS_VENDORS, atsVendorOf } from './ats-vendor.mjs';
import { fromTheirFiles, ignoredSettings, notASite, retiredSettings, warnIgnoredSettings } from './lib/scan-settings.mjs';
import { OBSERVATIONAL_SCAN_HISTORY_STATUSES, SCAN_HISTORY_COLUMNS, forEachScanHistoryLine, parseScanHistoryLine, parsedScanHistory, scanHistoryCell, scanHistoryRawCell } from './lib/scan-history-columns.mjs';
import { closesAtIso } from './lib/posting-close.mjs';
import { normalizeLocation, onlyInStates, USPS_STATES, usStatesOf } from './lib/location-normalize.mjs';
import { US_METRO_SPEC } from './lib/us-metros.mjs';
import { escapeFormulaCell } from './lib/tsv-formula-escape.mjs';
import { sectionKind } from './lib/pipeline-sections.mjs';
import { canonicalJobKey, stripTrackingParams, LANGUAGE_PARAMS, promoteKnownFragmentIdentity, canonicalizeKnownPostingUrl, googleCareersJobId, isAggregatorUrl } from './url-key.mjs';
import { getCallbackRoot, getProfilePath, hasProfileOverride, resolvePipelinePath } from './path-resolver.mjs';
import { normalizeEmploymentType } from './providers/_employment-type.mjs';
import { buildStaffingAgencyFilter, AGENCY_FLAG_NOTE } from './lib/staffing-agency-filter.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA_ROOT = getCallbackRoot();

// .env is the person's own file: read beside their data, not in the folder the scan was started from. A value already set stays.
try {
  process.loadEnvFile(path.join(DATA_ROOT, '.env'));
} catch (err) {
  if (err.code !== 'ENOENT') console.error(`⚠️  I could not read .env, so its settings are not used: ${err.message}`);
}

const parseYaml = loadYaml;

import { resolveTrackerPath } from './path-resolver.mjs';
import { applyEntryResponseCap } from './lib/entry-response-cap.mjs';
import { aroundCity, locationNameVariants, localizedTitleSignalsRemote, placeName } from './providers/_location-names.mjs';
import { applyEntryTimeout } from './lib/entry-timeout.mjs';
import { boardTruncation, cutFields } from './lib/board-truncation.mjs';
import { LOCAL_JD_REF, entryLocalRef, entryPosting, entryUrl, pipelineEntries } from './lib/pipeline-md.mjs';

export const PORTALS_PATH = process.env.CALLBACK_PORTALS || path.join(DATA_ROOT, 'portals.yml');
// Each file can be moved, for a second search beside the first. scan-history.tsv decides what is a duplicate, so two
// searches that share it hide jobs from each other. scan-ats-full.mjs imports these, so that both scans write to one place.
export const SCAN_HISTORY_PATH = process.env.CALLBACK_SCAN_HISTORY || path.join(DATA_ROOT, 'data/scan-history.tsv');
export const PIPELINE_PATH = resolvePipelinePath(DATA_ROOT);

// CALLBACK_PIPELINE moves the inbox, so the closing line names the real file.
export const pipelineRunHint = (lane = process.env.CALLBACK_PIPELINE) =>
  `→ The new offers wait in ${lane?.trim() || 'data/pipeline.md'} until they are read.`;

export const APPLICATIONS_PATH = resolveTrackerPath(DATA_ROOT);
const PROVIDERS_DIR = path.resolve(CODE_ROOT, 'engine', 'providers');

// Nothing here creates a folder while the module loads: another module may import it for one constant. Each writer makes its own.

// A board can answer with tens of megabytes, and the timer of a request also covers reading the body: too many at once
// make a healthy board time out on a slow line. CALLBACK_SCAN_CONCURRENCY limits the whole scan, CALLBACK_SCAN_HOST_CONCURRENCY one hostname.
export const DEFAULT_CONCURRENCY = 10;

/**
 * A limit from the environment. Anything but a positive integer gives the fallback: under a limit of 0 no task would start.
 *
 * @param {unknown} raw
 * @param {number} [fallback=DEFAULT_CONCURRENCY]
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

// The location filter (`location_filter` in portals.yml). The order decides:
//   1. nothing to judge on: pass, or reject under `strict: true`
//   2. `block_hard` matches: reject, whatever the lists below say
//   3. `always_allow` matches: pass, so "Remote, Belgium or France" survives a blocked France
//   4. `block` matches: reject
//   5. `allow` is empty: pass. Else a keyword, the metro of a US suburb, a worldwide label or a remote title must match

// A list from portals.yml, which can also be one word. An empty keyword would match every location, so it goes.
function normalizeKeywordList(value) {
  if (value == null) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr
    .filter(k => typeof k === 'string')
    .map(k => k.toLowerCase().trim())
    .filter(Boolean);
}

// Country and city names begin other place names ("india" in "Indianapolis", "china" in "Chinatown"), so a keyword needs a word edge.
// Not \b: it goes wrong at punctuation (", IND") and beside letters outside ASCII ("al," in "Montréal,").
// One code point at a time: in Node 26, /[\p{L}]$/u fails on a letter outside the basic plane at the end of a string.
const LOCATION_WORD_CP = /^[\p{L}\p{M}\p{N}]$/u;
// Chinese and Japanese put nothing between words: 北京 has to match in "北京市海淀区", so such an edge needs no boundary. Korean uses spaces.
// Script_Extensions for kana, because the long-vowel mark ー has the script Common.
const UNSPACED_SCRIPT_CP = /^[\p{Script=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]$/u;
const needsLocationBoundary = (cp) => LOCATION_WORD_CP.test(cp ?? '') && !UNSPACED_SCRIPT_CP.test(cp ?? '');

// Boards send no-break and double spaces ("St.\u00a0Gallen"), and a keyword of several words is literal text.
// The case stays, because ISO codes are matched with it.
const foldLocationWhitespace = (s) => s.replace(/\s+/g, ' ');

function compileLocationKeyword(keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const codePoints = [...keyword];
  const startsWord = needsLocationBoundary(codePoints[0]);
  const endsWord = needsLocationBoundary(codePoints.at(-1));
  const prefix = startsWord ? '(?<![\\p{L}\\p{M}\\p{N}])' : '';
  const suffix = endsWord ? '(?![\\p{L}\\p{M}\\p{N}])' : '';
  let re = null; // made at the first text, because these are slow to make and whoever loads this file may never need them
  return (lower) => (re ??= new RegExp(`${prefix}${escaped}${suffix}`, 'u')).test(lower);
}

// Washington, DC is also written "D.C." and "District of Columbia", and its city part is the name of a state.
// An entry DC or D.C. matches every spelling. In `allow` and `always_allow` "Washington" is the state and not this city;
// in `block` and `block_hard` it is both, so a block never gets weaker. Known limit: "Washington" does not match "Seattle, WA".
const DC_TOKEN = String.raw`d\.?\s?c(?:\.|(?![\p{L}\p{M}\p{N}]))`;
const DC_ENTRY_RE = /^d\.?\s?c\.?$/i;
const DC_LOCATION_RE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${DC_TOKEN}`, 'u');
const DC_CITY_RE = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])washington\\s*[,(\\-\u2013\u2014]?\\s*(?:district of columbia|${DC_TOKEN})`, 'gu');
const withoutDcCity = (lower) => lower.replace(DC_CITY_RE, 'district of columbia');
// A Workday link puts the city first: when the display location names Washington, DC, a hint that starts with a bare
// "Washington" is that city. "Seattle-Washington" and "Washington-State" stay the state.
const DC_CITY_TEST_RE = new RegExp(DC_CITY_RE.source, 'u');
const LEADING_WASHINGTON_RE = /^washington(?![\p{L}\p{M}\p{N}])(?!\s+state(?![\p{L}\p{M}\p{N}]))/u;
const hintWithoutDcCity = (hint, display) => (typeof display === 'string' && DC_CITY_TEST_RE.test(display)
  ? hint.replace(LEADING_WASHINGTON_RE, 'district of columbia')
  : hint);

// `exact:United States` matches that whole location and nothing longer. The plain keyword also admits "San Francisco, CA, United States".
// The URL hint is a part of a path, so it is never an exact location.
const EXACT_LOCATION_PREFIX = /^exact:\s*(.*)$/i;
const exactLocationValue = (s) => foldLocationWhitespace(s).toLowerCase().trim().replace(/[\s.,;:!-]+$/u, '');

function compileExactLocation(value) {
  const target = exactLocationValue(value);
  // A bare `exact:` names nothing. As '' it would admit every location that trims to nothing.
  if (!target) return () => false;
  const matcher = (_lower, original) => typeof original === 'string' && exactLocationValue(original) === target;
  // A metro is wider than the location the posting gives, so matchesMetro skips exact matchers.
  matcher.isExact = true;
  return matcher;
}

// "London, ON", "Berlin, CT" and "Leeds, Alabama" are not the city they picked. One place with a region only: "London, New York" is two cities.
const REGIONS_ABROAD = ['ontario', ...USPS_STATES.map(([name]) => name).filter((name) => !/^(?:new york|washington|georgia)$/.test(name))];
const CITY_AND_REGION = new RegExp(`^[^,;|/·]+,\\s*(?!ny\\b)([a-z]{2}|${REGIONS_ABROAD.join('|')})(?:,\\s*(?:usa?|united states|canada|ca))?$`);
// Cities of the same name that a post gives with their country. By name, because "Bengaluru, Singapore" is two places.
const NAMESAKES = new Map(Object.entries({ hyderabad: 'PK', bengaluru: 'PK', lagos: 'PT MX', valencia: 'VE', barcelona: 'VE', guadalajara: 'ES', perth: 'GB', newcastle: 'AU ZA', london: 'ZA', melbourne: 'GB', wellington: 'ZA', cambridge: 'NZ', santiago: 'CL DO PA CU', 'mérida': 'ES MX VE', merida: 'ES MX VE', birmingham: 'US', manchester: 'US', vancouver: 'US', warsaw: 'US' }).map(([city, codes]) => [city, codes.split(' ')]));
const inNamesake = (label, { codes, name }) => {
  const lower = label.replace(/(,\s*[a-z]{2})\s+\d{5}(?:-\d{4})?(?!\d)/g, '$1'); // "Dublin, CA 94568"
  if (isLongerName(lower, name, codes)) return true;
  if (/^[^;|/·]+,[^;|/·]+$/.test(lower) && NAMESAKES.get(name)?.some((code) => !codes.has(code) && code === countryCodeOf(lower.split(',').at(-1).trim()))) return true;
  const region = CITY_AND_REGION.exec(lower)?.[1];
  if (!region) return false;
  const itsOwn = [...codes].some((country) => withoutForeignRegionCode(`${lower}, ${countryName(country)}`) !== `${lower}, ${countryName(country)}`); // the WA of "Perth, WA"
  return (!codes.has('CA') && /^(?:on|ns|ontario)$/.test(region)) || (!itsOwn && isPlaceIn(lower, codes) === false);
};

const withoutAccents = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');

function compileLocationKeywordList(value, { letsIn = false } = {}) {
  // Two uppercase letters are an ISO country code and keep their case: in lower case "IN" would match "in" in
  // "Anywhere in the World". The URL hint is in lower case, so a code never matches it.
  const raw = value == null ? [] : (Array.isArray(value) ? value : [value]);
  const homes = letsIn ? homeCountryCodes(normalizeKeywordList(raw).filter((k) => !WORLDWIDE_KEYWORD.test(k))) : new Set();
  return raw
    .filter(k => typeof k === 'string' && k.trim())
    .map((entry) => {
      const trimmed = foldLocationWhitespace(entry).trim();
      const exact = EXACT_LOCATION_PREFIX.exec(trimmed);
      if (exact) return compileExactLocation(exact[1]);
      if (DC_ENTRY_RE.test(trimmed)) return (lower) => DC_LOCATION_RE.test(lower);
      if (letsIn && /^global$/i.test(trimmed)) return (lower) => GLOBAL_LABEL.test(lower);
      if (letsIn && trimmed.toLowerCase() === 'washington') {
        const state = compileLocationKeyword('washington');
        // `display` is passed only when `lower` is the URL hint.
        return (lower, _original, display) => state(withoutDcCity(hintWithoutDcCity(lower, display)));
      }
      if (!/^[A-Z]{2}$/.test(trimmed)) {
        // "Germany" also names "Deutschland", "remote" also names "Homeoffice": one matcher for each spelling.
        const written = locationNameVariants(trimmed.toLowerCase());
        const names = [...new Set([...written, ...written.map(withoutAccents)])]; // "Merida, Yucatan"
        const matchers = names.map(compileLocationKeyword);
        // Their own country too: somebody in Canada who picks London can mean "London, ON".
        const known = letsIn ? knownCity(trimmed) : null;
        // A city on no list of mine is in a country of theirs: "Panama City, FL" is not, for somebody in Panama.
        const city = known ? { codes: new Set([known.code, ...homes]), name: known.name }
          : homes.size && !homes.has('US') && !names.some((name) => GENERIC_REMOTE_ALLOW.has(name)) ? { codes: homes, name: trimmed.toLowerCase() } : null;
        const around = letsIn ? aroundCity(trimmed).map(compileLocationKeyword) : [];
        // "名古屋市港区" is a ward of Nagoya: the wards of Tokyo stand without a 市. "Minato-ku, Nagoya" and "Century City, Los Angeles" name another city themselves.
        const itsOwn = new Set([trimmed, ...(letsIn ? aroundCity(trimmed) : [])].map(knownCity));
        const beside = (text) => /市\p{Script=Han}+区/u.test(text) || text.split(',').slice(1).map((part) => part.trim()).some((part) => (knownCity(part) && !itsOwn.has(knownCity(part))) || (!homes.has('US') && US_CITY_LABELS.has(part)));
        const isIn = (text) => !beside(text) && (!city || isPlaceIn(text, city.codes) !== false);
        const countries = countryKeywordCodes(names);
        const [country] = letsIn ? countries : [];
        return Object.assign((lower, ...more) => (matchers.some(m => m(country ? withoutNamesakesOf(lower, country) : lower, ...more)) && !(city && inNamesake(lower, city))) || (around.some(m => m(lower)) && isIn(lower)), { countries });
      }
      const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${trimmed}(?![\\p{L}\\p{M}\\p{N}])`, 'u');
      return (lower, original) => typeof original === 'string' && re.test(original);
    });
}

// US states count only when `always_allow` names the US as a country.
const US_COUNTRY_ALWAYS_ALLOW = new Set(['united states', 'usa', 'u.s.', 'u.s.a.']);

// A state code counts after a comma (", OH") or at the end ("Dublin OH"), never as a word: "in", "or" and "me" are English too.
function compileUsStateAbbrev(abbr) {
  const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let re = null; // as above
  const made = () => (re ??= new RegExp(`(?:,\\s*${escaped}(?![\\p{L}\\p{M}\\p{N}])|(?:^|[^\\p{L}\\p{M}\\p{N}])${escaped}[^\\p{L}\\p{M}\\p{N}]*$)`, 'u'));
  // "Pune, IN" is in India, and the WA of "Perth, WA, Australia" is not Washington.
  return (lower) => lower.includes(abbr)
    && placesWithoutCountryCode(withoutCityCountryCode(lower, abbr)).some((place) => made().test(withoutOwnRegion(withoutForeignRegionCode(place))));
}

// A place that ends in the code of another country has no US state: "Bengaluru, Karnataka, IN" is not Indiana.
// Providers join places with "; " (Lever) or " · " (Jobvite), and each is judged alone. Before "/" or "|" a code counts
// only after a comma: "DE/FR" and "Perth WA / Australia" name no US state.
const splitPlaces = (text) => text.split(/[|/]/).filter((piece, i, all) => i === all.length - 1 || /,\s*\p{L}{2}(?!\p{L})/u.test(piece));

function placesWithoutCountryCode(lower) {
  return lower.split(/[;·]/).flatMap(splitPlaces).flatMap((place) => {
    const slot = countrySlot(place);
    if (!slot) return [place];
    return slot.code === 'us' ? [slot.head] : [];
  });
}

// "Tbilisi, Georgia" is the country, so this name counts in `allow` only and cannot beat the person's own `block`.
// The code GA is clear and stays in `always_allow`.
const US_STATE_NAMES_ALSO_COUNTRIES = new Set(['georgia']);

const US_STATE_ALWAYS_ALLOW_MATCHERS = USPS_STATES.flatMap(([name, abbr]) => [
  ...(US_STATE_NAMES_ALSO_COUNTRIES.has(name) ? [] : [compileLocationKeyword(name)]),
  compileUsStateAbbrev(abbr),
]);

const US_STATE_ALLOW_MATCHERS = [...US_STATE_NAMES_ALSO_COUNTRIES].map(compileLocationKeyword);

// Workday can show "5 Locations" while its link names the place: .../job/Hyderabad-Telangana-India/Network-Engineer_R-65193-1.
// Only the part after `/job/` on a Workday host is read: anywhere else "india" could be the name of a company.
export function locationHintFromUrl(url) {
  if (typeof url !== 'string' || url.trim() === '') return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  const host = parsed.hostname.toLowerCase();
  // myworkdaysite.com has the same path.
  if (!host.endsWith('.myworkdayjobs.com') && !host.endsWith('.myworkdaysite.com')) return '';
  const segments = parsed.pathname.split('/').filter(Boolean);
  const jobIdx = segments.lastIndexOf('job');
  // Workday also emits /job/{Title}_{ReqId}; a location needs a title after it.
  if (jobIdx === -1 || segments.length - jobIdx - 1 < 2) return '';
  let segment = segments[jobIdx + 1];
  try {
    segment = decodeURIComponent(segment);
  } catch {
    // Broken percent-encoding: the raw segment will do.
  }
  // With spaces, so that a keyword of several words can match.
  return segment.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Some boards give the office as the location of a remote job and say "Remote" only in the title (Radancy: "Program Manager - Remote", "Las Vegas, Nevada").
// "remote" before another word is no such mark: "Remote Sensing Program Manager" is an on-site job.
const REMOTE_TITLE_RE = /(?<![a-z])remote(?=$|\s*[^a-z\s]|\s+in\b)/;

// "Non-Remote" and "Not Remote" are on-site. `[^a-z]*` covers every kind of dash and crosses no letter, so "Nonprofit Manager - Remote" stays remote.
// Too strict is the safe side: a title can only rescue a posting.
const REMOTE_NEGATED_RE = /\b(?:non|not|no|nicht|kein|keine|ohne|sin|sans|senza|niet|geen|zonder|inte|utan|nie|bez)[^a-z]*remote/;

/** @param {unknown} title @returns {boolean} whether the title marks the role remote. */
export function titleSignalsRemote(title) {
  if (typeof title !== 'string' || title.trim() === '') return false;
  const lower = title.toLowerCase();
  if (REMOTE_NEGATED_RE.test(lower)) return false;
  return REMOTE_TITLE_RE.test(lower) || localizedTitleSignalsRemote(title);
}

// Whole labels only: "Worldwide except Canada" is not worldwide.
const WORLDWIDE_LOCATION_LABELS = new Set([
  'worldwide',
  'anywhere in the world',
  'remote (worldwide)',
]);

// Only the country says nothing about where in it the job is, so the provider must mark it as remote.
const BARE_US_LABELS = new Set(['united states', 'united states of america', 'usa', 'us', 'u.s.', 'u.s', 'u.s.a.', 'u.s.a']);

// "Remote - US", "Remote (US)", "US; Remote": the same label, which says itself that the job is remote.
const REMOTE_LABEL_WORDS = /(?<![\p{L}\p{N}])(?:(?:fully|100%)[\s-]+)?(?:remote(?:ly|[ -]first(?=,))?|wfh|telecommut(?:e|ing)|virtual(?:ly)?)(?![\p{L}\p{N}])/gu;
const withoutRemoteWords = (lower) => lower.replace(REMOTE_LABEL_WORDS, ' ').replace(/\b(?:only|in|within|the|based)\b/g, ' ').replace(/[()[\],;:|/·–—-]+/g, ' ').replace(/\s+/g, ' ').trim();
const isRemoteUsLabel = (lower) => lower.search(REMOTE_LABEL_WORDS) >= 0 && BARE_US_LABELS.has(withoutRemoteWords(lower));

// Cities that boards write without a state, as the whole label. A city of the same name elsewhere is much smaller, or is written with its country.
const US_CITY_LABELS = new Set([
  ...US_METRO_SPEC.trim().split('\n').flatMap((metro) => metro.split('|').map((city) => city.split(',')[0].toLowerCase().replace(/\bst\./, 'st'))).filter((city) => !knownCity(city)),
  ...('sf|la|ny|nj|tx|dc|ct|san francisco bay area|sf bay area|bay area|silicon valley|menlo park|nyc|new york city|brooklyn|manhattan|washington dc|foster city|burlingame|emeryville|culver city|el segundo|fresno|hoboken|pittsburgh|research triangle park|memphis|knoxville|chattanooga|louisville|lexington|richmond|charlottesville|herndon|huntsville|boulder|colorado springs|tucson|albuquerque|reno|boise|honolulu|anchorage|madison|green bay|ann arbor|fort wayne|columbus|cleveland|toledo|cincinnati|saint louis|omaha|lincoln|wichita|tulsa|oklahoma city|baton rouge|jacksonville|tallahassee|gainesville|savannah|el paso|frisco|dallas-fort worth|dfw|rochester|syracuse|ithaca|new haven|worcester').split('|'),
]);
// "NYC (Hybrid)", "Austin HQ", "NY Office / Remote": how they work there, or what the office is.
const withoutOfficeWords = (lower) => withoutRemoteWords(lower.replace(/(?<![\p{L}\p{N}])(?:hybrid|on-?site|in-?office|in-?person|offices?|hq|hub|headquarters|(?:greater|metro|area)(?= )|(?<= )(?:metro|area))(?![\p{L}\p{N}])/gu, ' ').replace(/\b(st|d|c)\./g, '$1'));
const usCity = (place) => US_CITY_LABELS.has(withoutOfficeWords(place)) || US_CITY_LABELS.has(withoutRemoteWords(place));
// "SF, SEA, NYC, CHI" is a list, and two cities I know tell it from "San Francisco, Argentina". Ontario is a province before it is a town in California. NYC is one city only, also in "NYC-Privy".
const inUsCity = (lower) => /(?<![\p{L}\p{N}])nyc(?![\p{L}\p{N}])/u.test(lower) || lower.split(/[;|/·]|\s(?:or|and|&)\s/).some((place) => usCity(place) || (!/\bontario\b/.test(place) && place.split(',').filter(usCity).length > 1));
// "Remote (US - Continental)", "Anywhere in the US", "Remote, US & Canada". Not "Non-US", nor a shift that somebody elsewhere works: "Bengaluru (US hours)".
// In capitals only: "us" is a word.
const NAMES_US = /(?<![\p{L}\p{N}])(?:USA?|U\.S\.(?:A\.?)?)(?![\p{L}\p{N}])(?!\s*(?:client|shift|(?:business |working )?hours|time))/u;
const NOT_THERE = /\b(?:non|not|no|except|excluding|excl|outside)\b/i;

// "Los Angeles, USA", "US-WA-Seattle" and "US-Chicago": a place in the country, and not only "Remote, USA". Each place of "US-Remote; US-Chicago" for itself.
const CITY_IN_US = /(?:^|[;|·])\s*(?![^;|·]*\bremote)(?:[\p{L}\p{M}.' ]+,\s*(?:usa|us|u\.s\.a?\.?)\s*(?=$|[;|·])|usa? ?- ?\p{L})/u;

// "Osasco - SP", "Cotia/SP", "SP - Vila Olímpia": how boards in Brazil write a place, without the country. Behind a comma only the states that are no one else's: "Boston, MA".
const BRAZIL_STATE = /(?:\s[-–]\s?|\/)(?:A[CLMP]|BA|CE|DF|ES|GO|M[AGST]|P[ABEIR]|R[JNORS]|S[CEP]|TO)\s*(?=$|[(/;|]|-\s)|^(?:SP|RJ|MG)\s[-–]\s|,\s*(?:SP|RJ|MG|RS|DF|GO|CE|RN)\s*(?=$|[(/;|]|-\s)/;
// The same for a town on no list of mine in Canada or Australia: "Guelph, ON", "Geelong, VIC". Tijuana has a BC of its own.
// And for an office whose name starts with its country and state: "IN-MH-MUMBAI-HIRANANDANI". IN alone can be Indiana.
const OWN_REGION = Object.entries({ BR: BRAZIL_STATE, IN: /(?:^|[·;|])\s*(?:IND\b\s?[-.]|IN\s?-\s?(?:(?:AP|DL|GJ|HR|KA|KL|MH|PB|RJ|TG|TN|TS|UP|WB)\b|Maharashtra|Karnataka|Tamil|Telangana|Delhi|Haryana|Gujarat|Kerala|Uttar|Andhra|West Bengal))/i, CA: /^(?!.*\b(?:Tijuana|Mexicali|Ensenada)\b).*,\s*(?:ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|PEI)\s*(?=$|[(/;|,]|-\s)/, AU: /,?\s(?:NSW|VIC|QLD|TAS|ACT)(?:\s\d{4})?\s*(?=$|[(/;|,]|-\s)/ });
// No other country has a region with one of these codes, so "London, ON" is there for certain.
const IN_CANADA = /^[^,;|/]+,\s*(?:ON|QC|AB|MB|NS|NB)$/;

// How they work or how many places there are, and not one place: as good as no location.
const NO_PLACE_LABEL = /^(?:hybrid|on[- ]?site|in[- ]?office|flexible|n\/a|(?:multiple|various|several|\d+\+?) (?:locations|cities|offices))$/;

const WORLDWIDE_KEYWORD = /^(?:worldwide|global)$/;
// In front of an office it is a part of its name: "Global HQ (Quito)", "Global Delivery Center, Hanoi". A home office is none.
const GLOBAL_LABEL = /(?<![\p{L}\p{M}\p{N}])global(?![\p{L}\p{M}\p{N}]|(?:\s+|-)(?:headquarters|hq|(?:(?!(?:remote|home|or|and|with|any)\s)[^\s,;:|/()]+\s+){0,2}(?:center|centre|hub|park|campus|office))(?![\p{L}\p{N}]))/u;
const GENERIC_REMOTE_ALLOW = new Set(['remote', 'remote work', 'work from home', 'anywhere', 'distributed', ...locationNameVariants('remote')]);
const US_STATE_NAMES = new Set(USPS_STATES.map(([name]) => name).filter(name => !US_STATE_NAMES_ALSO_COUNTRIES.has(name)));
const ENDS_IN_STATE_CODE = new RegExp(`,\\s*(?:${USPS_STATES.map(([, code]) => code).join('|')})[^\\p{L}\\p{N}]*$`, 'iu');
const US_STATE_NAME_MATCHERS = [...US_STATE_NAMES].map(compileLocationKeyword);

// Does a keyword name the metro of one of the posting's US places? One that also names the state of the metro does not
// count: a metro can cross a state line ("Overland Park, KS" is in "Kansas City, MO").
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

// Without `url` and `title` only the location counts.
export function buildLocationFilter(locationFilter) {
  if (!locationFilter) return () => true;
  const alwaysAllowKeywords = normalizeKeywordList(locationFilter.always_allow).map(foldLocationWhitespace);
  const alwaysAllow = compileLocationKeywordList(locationFilter.always_allow, { letsIn: true });
  // "Dublin, OH" does not say "United States", so a US entry brings the states along, or `block: [Dublin]` would reject it.
  const usAlways = alwaysAllowKeywords.some(k => US_COUNTRY_ALWAYS_ALLOW.has(k));
  if (usAlways) {
    alwaysAllow.push(...US_STATE_ALWAYS_ALLOW_MATCHERS);
  }
  // Workday calls a remote job "Work from Home, United States", so `remote` in `allow` admits that label too.
  const allowList = normalizeKeywordList(locationFilter.allow).includes('remote')
    && !normalizeKeywordList(locationFilter.allow).includes('work from home')
    ? [...[locationFilter.allow].flat(), 'Work from Home']
    : locationFilter.allow;
  const allowKeywords = normalizeKeywordList(allowList).map(foldLocationWhitespace);
  const allow = compileLocationKeywordList(allowList, { letsIn: true });
  // A worldwide job counts only when the lists hold nothing but countries: a list with a city in it is not widened.
  const countryOnlyAllow = allowKeywords.length > 0
    && [...alwaysAllowKeywords, ...allowKeywords].every(isCountryKeyword);
  // "Remote" says nothing about where. When the lists name a home country, it cannot admit a place elsewhere ("Remote (Hong Kong)" for a US list).
  const genericRemoteAllow = new Set(allow.filter((_, i) => GENERIC_REMOTE_ALLOW.has(allowKeywords[i])));
  // "Anywhere in the United States" for someone abroad: the US stands in `allow`, so the states come after their own `block`.
  // Not beside a plain "remote", which with a country means remote work there.
  const usExpansion = usAlways || (!genericRemoteAllow.size && allowKeywords.some(k => US_COUNTRY_ALWAYS_ALLOW.has(k)));
  // An empty `allow` passes everything that is not blocked. A matcher in it would reject every other place.
  if (usExpansion && allow.length > 0) {
    allow.push(...US_STATE_ALLOW_MATCHERS, ...(usAlways ? [] : US_STATE_ALWAYS_ALLOW_MATCHERS));
  }
  // `exact:United States` names the home country too. Not for usExpansion above: the states would admit the "City, ST" that `exact:` keeps out.
  // Both spellings: the country list knows "u.s." and not "u.s", but "united states" and not "united states.".
  const homeKeywords = [...alwaysAllowKeywords, ...allowKeywords].flatMap((k) => {
    const exact = EXACT_LOCATION_PREFIX.exec(k);
    if (!exact) return [k];
    const value = foldLocationWhitespace(exact[1]).trim().toLowerCase();
    return [...new Set([value, exactLocationValue(value)])].filter(Boolean);
  });
  const homeCountries = genericRemoteAllow.size > 0 ? homeCountryCodes(homeKeywords, US_STATE_NAMES) : new Set();
  // "Worldwide" beside a country means that the person also takes a remote job. It is no place, so it does not hide which country is home.
  const placeKeywords = homeKeywords.filter((k) => !WORLDWIDE_KEYWORD.test(k));
  const home = homeCountryCodes(placeKeywords, US_STATE_NAMES);
  const usHome = home.has('US');
  const theirCities = usHome ? homeKeywords.filter((k) => usStatesOf(k).length) : [];
  const theirStates = theirCities.flatMap(usStatesOf);
  const remoteHome = placeKeywords.length < homeKeywords.length ? home : new Set();
  // A country in the lists lets in all of it, so its other names and its known cities count too: "Germany" is "Anywhere in Germany".
  // Not for the US: its state codes are also countries, and its rules are above.
  const [wholeCountry, alsoCountry] = [alwaysAllowKeywords, allowKeywords].map((keywords) => homeCountryCodes(keywords.filter(isCountryKeyword)));
  wholeCountry.delete('US');
  alsoCountry.delete('US');
  // In `allow` a place that ends in a US state code is only their country when the code was read as it above: "Sunnyvale, CA" is not in Canada.
  const inOwnRegion = (place) => OWN_REGION.some(([code, region]) => home.has(code) && region.test(place)) && ((home.has('CA') && IN_CANADA.test(place)) || !namesPlaceOutsideHome(place, home));
  const inCountry = (written) => { const place = withoutOwnRegion(written); return inOwnRegion(written) || namesHome(place, wholeCountry, namesUsState) || (!ENDS_IN_STATE_CODE.test(place) && namesHome(place, alsoCountry, namesUsState)); };
  const namesUsState = (segment) => US_STATE_NAME_MATCHERS.some(m => m(segment));
  const outsideHome = (original, hint) => namesPlaceOutsideHome(hint ? `${original}; ${withUsStateComma(hint)}` : original, homeCountries, namesUsState);
  const block = compileLocationKeywordList(locationFilter.block);
  const blockHard = compileLocationKeywordList(locationFilter.block_hard);
  // Alone, `strict` restricts nothing and must not reject every posting without a location.
  const strict = locationFilter.strict === true
    && (allow.length > 0 || block.length > 0 || blockHard.length > 0);

  return (location, url, title, offer) => {
    const original = typeof location === 'string' ? foldLocationWhitespace(location).trim() : '';
    const lower = original.toLowerCase();
    // "Pune, IN" and "Toronto, ON, CA" name their country by its code.
    const countryCodes = placeCountryCodes(original);
    const hint = locationHintFromUrl(url);
    // Missing data is no reason to reject. `strict` is for a provider that never gives a location: every place would pass.
    if (lower === '' && hint === '') return !strict;
    const matches = (m) => (lower !== '' && m(lower, original)) || (hint !== '' && m(hint, undefined, lower))
      || countryCodes.some(code => m.countries?.has(code));
    // A city can be a whole word in a place elsewhere: "Victoria" admits "Victoria, Entre Ríos, Argentina" although Argentina is in `block`.
    // The person puts countries in `block_hard`, which are never a wrong rejection.
    if (blockHard.length > 0 && blockHard.some(matches)) return false;
    const only = theirStates.length && !theirCities.some((city) => lower.includes(city)) ? onlyInStates(original) : [];
    if (only.length && !only.some((state) => theirStates.includes(state))) return false;
    // Before `block`, so that a posting in several places survives one blocked city. Either field will do.
    if (alwaysAllow.length > 0 && alwaysAllow.some(matches)) return true;
    if (block.length > 0 && block.some(matches)) return false;
    if (allow.length === 0) return true;
    const allowHits = allow.filter(matches);
    if (allowHits.some(m => !genericRemoteAllow.has(m))) return true;
    if (matchesMetro(original, [...alwaysAllow, ...allow].filter(m => !m.isExact))) return true;
    if (allowHits.length > 0) return !outsideHome(original, hint);
    if (hint === '' && NO_PLACE_LABEL.test(lower)) return !strict;
    const mayBeRemote = ['', 'remote'].includes(offerWorkMode(offer));
    if (usHome && BARE_US_LABELS.has(lower) && (remoteHome.size ? mayBeRemote : offerWorkMode(offer) === 'remote')) return true;
    if (usHome && isRemoteUsLabel(lower) && mayBeRemote) return true;
    if (usExpansion && (inUsCity(lower) || CITY_IN_US.test(lower))) return true;
    if (usExpansion && remoteHome.size && mayBeRemote && NAMES_US.test(original) && !NOT_THERE.test(lower)) return true;
    if (inCountry(original) || inCountry(withUsStateComma(hint))) return true;
    if (remoteHome.size && mayBeRemote && isRemoteAtHome(original, remoteHome) && !namesPlaceOutsideHome(withUsStateComma(hint), remoteHome, namesUsState)) return true;
    if (!strict && countryOnlyAllow && WORLDWIDE_LOCATION_LABELS.has(lower)) return true;
    // "Data Scientist (EMEA remote)" with an address in London is for all of EMEA.
    if (remoteHome.size && mayBeRemote && (offerWorkMode(offer) === 'remote' || titleSignalsRemote(title))
      && String(title ?? '').toLowerCase().split(/[()[\]|,;]|\s[-–—]\s/).some((part) => isRemoteAtHome(withoutRemoteWords(part), remoteHome))) return true;
    // Last, after `block`: a remote title never rescues a blocked place or one outside the home countries, unless it names home: "Engineer (Remote, India)" in "Singapore".
    if (outsideHome(original, hint)) return false;
    if (locationFilter.remote_title_fallback === false || !titleSignalsRemote(title)) return false;
    return !home.size || !namesPlaceOutsideHome(`${original}; ${withUsStateComma(hint)}`, home, namesUsState) || namesHome(title, home, namesUsState);
  };
}

// `max_posting_age_days` in portals.yml, off without it. An offer without a date passes, unless the provider gave a lower
// bound (`minAgeDays`: Workday's "Posted 30+ Days Ago"). `knownSince` is when scan-history first knew the posting: a board
// that gives an old listing a new date does not make it young. With `cutoff` the history reader keeps only dates that matter.
export function buildPostingAgeFilter(maxAgeDays, now = Date.now()) {
  const max = Number(maxAgeDays);
  if (!Number.isInteger(max) || max <= 0) return Object.assign(() => true, { cutoff: null });
  const cutoff = now - max * 24 * 60 * 60 * 1000;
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

// The latest moment a scan-history day can end anywhere: its UTC start plus 36 hours (UTC-12). `posted_at` is a UTC day
// and `first_seen` a local one, and this never makes a posting older than it is.
const HISTORY_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export function historyDayBound(day) {
  const m = HISTORY_DAY_RE.exec(String(day ?? '').trim());
  if (!m) return NaN;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Date.UTC rolls 2026-02-31 over to March.
  if (new Date(start).toISOString().slice(0, 10) !== m[0]) return NaN;
  return start + 36 * 60 * 60 * 1000;
}

/**
 * The latest moment each posting already existed by scan-history: the earlier of its `posted_at` (not of a skipped_dup row) and
 * its `first_seen`. Rows come one at a time and only dates before `cutoff` are kept, so memory does not grow with the history.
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
 * Where a reader that goes from new to old may stop on one board. It is only a hint, which drops no job.
 * `since` is the day agent/sources.mjs writes on a place that was read to its end. Nothing older than max_posting_age_days would be kept anyway.
 *
 * @param {unknown} since - YYYY-MM-DD, or absent.
 * @param {*} maxAgeDays - config.max_posting_age_days (may be absent/invalid).
 * @param {number} [now]
 * @returns {number|null} Epoch ms, or null to read the whole board.
 */
export function resolveEarlyStopMs(since, maxAgeDays, now = Date.now()) {
  const from = Date.parse(`${since}T00:00:00Z`);
  if (Number.isNaN(from)) return null;
  const max = Number(maxAgeDays);
  return Math.max(from, Number.isInteger(max) && max > 0 ? now - max * 86_400_000 : -Infinity);
}

// The title filter of one entry takes the place of the shared one. Without `positive` keywords of its own it keeps the shared ones.
function entryTitleFilterConfig(entryFilter, globalTitleFilter) {
  const hasEntryPositives = Array.isArray(entryFilter.positive)
    && entryFilter.positive.some(k => typeof k === 'string' && k.trim().length > 0);
  if (!hasEntryPositives && globalTitleFilter?.positive) {
    return { ...entryFilter, positive: globalTitleFilter.positive };
  }
  return entryFilter;
}

/**
 * The offers of each bucket that the history does not hold yet under that status, one per URL. The title, location and age
 * cuts run before dedup and their rows never pin a URL, so without this every scan would add the same rows again.
 * Another status still writes, so a changed verdict is recorded. Only the keys being checked stay in memory.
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
    // The raw cells: a status is never formula-escaped.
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
  // toISOString() throws on a date like `2026-13-01`, and one such row would end the scan. It counts as no date.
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

// These say nothing about which job it is. A fixed list, because some boards name the job in a query param (Greenhouse: gh_jid).
const DEDUP_STRIP_PARAMS = new Set([
  // The language a page renders in: the language versions of one posting share a key.
  ...LANGUAGE_PARAMS,
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'ref', 'src', 'source', 'gh_src', 'lever-origin', 'lever-source',
  'rltr', // StepStone: regenerated per request, so one posting returns as new every scan
]);

/**
 * A posting URL as a stable key that still has the shape of a URL. What gets written is the original.
 * Query values keep their case, because some name the job (Greenhouse: gh_jid). Whether two are one job is {@link seenJobKey}.
 *
 * @param {string} url - a broken one comes back as it is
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

// The pipeline stores `|`, its cell separator, as `%7C` (sanitizePipelineUrl), so a key reads the two alike.
function pipeEncoded(url) {
  return url.replace(/\|/g, '%7C');
}

/** The key of a job in a seen-set: the short id of its board, or else the URL-shaped key. */
export function seenJobKey(url) {
  if (typeof url !== 'string' || !url) return url;
  const encoded = pipeEncoded(url);
  return canonicalJobKey(encoded) || normalizeUrlForDedup(encoded);
}

function scanHistoryRows(text, rows) {
  return rows ?? parsedScanHistory(text);
}

/**
 * The seen URLs of the three files, given as text ('' for one that is absent).
 * `extraTokensFor(url, portal, listingKey)` adds the keys of a provider: a Workday requisition on several sites of one
 * tenant has another URL on each. Only scan-history.tsv has a `portal` column, so it is called for those rows only.
 */
export function collectSeenUrls(sources = {}, { extraTokensFor, resolveLocalRef = null } = {}) {
  const { scanHistoryText = '', pipelineText = '', applicationsText = '', historyRows = null } = sources;
  const seen = new Set();
  const identityPromotableUrls = new Map();

  for (const row of scanHistoryRows(scanHistoryText, historyRows)) {
    const { url, portal, listing_key: listingKey } = row;
    const status = row.status || 'added';
    // These rows record a filter or an unsure check, and the URL was never queued. A `cooldown:` row is from a setting that is gone.
    if (!url || OBSERVATIONAL_SCAN_HISTORY_STATUSES.has(status) || status.startsWith('cooldown:')) continue;
    const urlToken = seenJobKey(url);
    seen.add(urlToken);
    // Only an accepted posting teaches a strong identity: an expired URL must not hide a live posting with the same one.
    if (status !== 'added') continue;
    if (!identityPromotableUrls.has(urlToken)) identityPromotableUrls.set(urlToken, new Set());
    identityPromotableUrls.get(urlToken).add(listingKey || null);
    if (!extraTokensFor) continue;
    for (const token of [].concat(extraTokensFor(url, portal, listingKey) || [])) {
      if (token) seen.add(token);
    }
  }

  for (const entry of pipelineEntries(pipelineText)) {
    const posting = entryPosting(entry);
    let url = entryUrl(entry);
    if (!url && typeof resolveLocalRef === 'function') {
      // A row with a saved job text has no URL of its own. Its file names the posting.
      url = posting && LOCAL_JD_REF.test(posting.url) ? resolveLocalRef(posting.url) : null;
    }
    if (url) seen.add(seenJobKey(url));
  }

  // The URL cell read whole: the pattern below stops at `)`, which a Workday link can hold (`…Engineer-(Remote)_R1234`).
  for (const { url } of trackerRoleRows(applicationsText)) {
    if (/^https?:\/\//i.test(url)) seen.add(seenJobKey(url));
  }

  // For Notes and lines outside the table.
  for (const match of applicationsText.matchAll(/https?:\/\/[^\s|)]+/g)) seen.add(seenJobKey(match[0]));

  return { seen, identityPromotableUrls };
}

export function loadSeenUrls({
  scanHistoryPath = SCAN_HISTORY_PATH,
  pipelinePath = PIPELINE_PATH,
  applicationsPath = APPLICATIONS_PATH,
  extraTokensFor,
  resolveLocalRef = localJdPostingUrl,
} = {}) {
  // Streamed: the rows that only observe are read by nobody here, so they are not held.
  const { historyRows } = readDedupHistory((fn) => forEachScanHistoryLine(scanHistoryPath, fn), { rows: true });
  return collectSeenUrls({
    historyRows,
    pipelineText: readIfExists(pipelinePath),
    applicationsText: readIfExists(applicationsPath),
  }, { extraTokensFor, resolveLocalRef });
}

// Longest first, so that "incorporated" goes whole. Punctuation inside the name stays: "C++ Consulting" is not "C Consulting".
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
    // A name that is only a suffix keeps it, or all such names would share the empty key.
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
 * @param {unknown} tag - the text of a trailing bracket
 * @returns {string} in lower case, with one space for punctuation
 */
function normalizeRoleSuffixTag(tag) {
  return String(tag ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Is the end of a title only a place or a way of working? Level, team and product are not: they tell two jobs apart.
 *
 * @param {unknown} tag
 * @returns {boolean}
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

// "(m/w/d)", "(H/F)" and "(all genders)" never tell two jobs apart. "h" counts only beside "f": "(H/W)" is hardware.
const ROLE_GENDER_TAG_RE = /^(?:[mwfdx](?:\s*\/\s*(?:[mwfdx]|div|divers)){1,3}|(?:h\s*\/\s*f|f\s*\/\s*h)(?:\s*\/\s*[xd])?|all genders?)$/;

/**
 * A title as a key, without the places, ways of working and gender tags at its end: "Engineer (Berlin)" and "Engineer [Remote]" are one.
 *
 * @param {unknown} role
 * @returns {string}
 */
export function normalizeRoleForDedup(role) {
  // NFKC first, so that the loop sees full-width brackets: "Engineer （Remote）".
  // Known limit: the places are in Latin letters only, so "エンジニア（東京）" and "エンジニア（大阪）" stay two keys.
  let title = String(role ?? '').normalize('NFKC').toLowerCase();
  while (true) {
    // Bracketed: "Engineering Manager (Remote)", "… [US]".
    const bracketed = title.match(/\s*[\[(]([^[\]()]+)[\])]\s*$/);
    if (bracketed && (isRoleLocationSuffix(bracketed[1]) || ROLE_GENDER_TAG_RE.test(bracketed[1].trim()))) {
      title = title.slice(0, bracketed.index).trimEnd();
      continue;
    }
    // "Senior Engineering Manager, Grafana Frontend | USA | Remote": Grafana Labs posts one requisition per country, with the
    // place in the title. "Engineering Manager | Payments" keeps its part.
    const piped = title.match(/\s*\|\s*([^|]+?)\s*$/);
    if (piped && isRoleLocationSuffix(piped[1])) {
      title = title.slice(0, piped.index).trimEnd();
      continue;
    }
    // "Engineer - Remote", "Engineer, Remote" and "Engineer - Platform - Remote": only the part after the last separated dash
    // or comma, so a team in front of it stays, and so does the hyphen in "On-site".
    const trailed = title.match(/^(.*)\s*[-–—,]\s+([^,|–—]+)\s*$/);
    if (trailed && isRoleLocationSuffix(trailed[2])) {
      title = trailed[1].trimEnd();
      continue;
    }
    break;
  }
  // Every script counts: with [a-z0-9] alone, all Japanese titles of one company would share the empty key.
  // C++ and C# are written out, or both would be "c" and the second job would be dropped as a copy of the first.
  return normalizeTextKey(title.replace(/\bc\+\+/g, 'cpp').replace(/\b([cf])#/g, '$1sharp'), ' ');
}

/**
 * What boards and our providers put between several places in the one location field, also mixed.
 * Not the comma: it stands inside a place ("London, UK").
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
 * The place part of the key, '' when there is none. Several places become a sorted set: boards send the same cities in
 * another order or twice, and the text itself would then make a known posting new again.
 *
 * @param {unknown} location
 * @returns {string}
 */
export function normalizeLocationForDedup(location) {
  if (typeof location !== 'string') return '';
  const places = new Set();
  for (const segment of location.split(LOCATION_LIST_SEPARATOR_RE)) {
    const place = normalizeTextKey(placeForDedup(segment), ' ');
    if (place) places.add(place);
  }
  // normalizeTextKey leaves no `+` in a place, so two sets never give one text.
  return [...places].sort().join('+');
}

/**
 * The key of company, title and places. One title in two cities is two jobs, and agent/same-job.mjs joins the copies of one job after both were read.
 * A key without a place matches every city: applications.md usually has no Location column, and a job the person applied to must not come back once per city.
 *
 * @param {unknown} company
 * @param {unknown} role
 * @param {unknown} [location]
 * @returns {string} `company::role`, or `company::role@@places`.
 */
export function companyRoleDedupKey(company, role, location = undefined) {
  const base = `${companyStemForDedup(company)}::${normalizeRoleForDedup(role)}`;
  const places = normalizeLocationForDedup(location);
  // normalizeTextKey leaves no `@` in a part.
  return places ? `${base}@@${places}` : base;
}

/** The requisition of a known row that named none. It means unknown, not every id: a later posting that names an id is another opening. */
export const ANY_REQUISITION = '*';

/**
 * The requisition of a pipeline row that scan-history does not hold. The pipeline is written first and only scan-history has the id,
 * so a run cut off between the two lost it. Such a row stays a duplicate of every id, or its job would come back under a new URL.
 */
const UNRECORDED_REQUISITION = '?';

/**
 * The requisition ids a source names, in every form it could mean. Only they tell two openings with one title apart:
 * UBC had two "Programmer Analyst I" at once, in two departments.
 *
 * - The provider's own field or the `requisition_id` column: used as it is, even without a digit.
 * - A Workday or Google Careers URL. Not the number in the link of another board: a repost gets a new one.
 * - A label in text ("req JR25919"). A number alone ("Req #25919") may lack its prefix, so it proves nothing.
 *
 * A trailing `-N` is a repost on Workday (JR25919-1 is JR25919) and a part of the id elsewhere (ABC123-1, ABC123-2).
 * Without a URL both forms come back, and a match on one of them is a duplicate.
 *
 * @param {{url?: unknown, text?: unknown, requisitionId?: unknown}} [source] - `requisitionId` wins when present.
 * @returns {string[]} The form as labelled first.
 */
export function requisitionIdsForDedup({ url, text, requisitionId } = {}) {
  const trimmedId = typeof requisitionId === 'string' ? requisitionId.trim() : '';
  // `*` and `?` are the marks above, not ids.
  const suppliedId = trimmedId === ANY_REQUISITION || trimmedId === UNRECORDED_REQUISITION ? '' : trimmedId;
  const workdayKey = !suppliedId && typeof url === 'string' ? workdayDedupKey({ url }) : null;
  if (suppliedId) return [normalizeScanScalar(suppliedId).toUpperCase()];
  // The id in its link is all that tells two Google openings with one title and city apart.
  const googleId = googleCareersJobId(url);
  if (googleId) return [googleId];
  let raws;
  if (workdayKey) {
    // `workday:{hostname}:{reqId}`: a hostname holds no colon.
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
 * Is a posting with a known company and title still another opening? Yes when it names an id and no known row named one of
 * its forms. A known row without an id does not stop it, not even an application.
 *
 * @param {Set<string>|undefined} seededRequisitions - Requisitions seen for matching keys.
 * @param {string[]|string|null} candidateRequisitions - From {@link requisitionIdsForDedup}.
 * @returns {boolean}
 */
export function isDistinctRequisition(seededRequisitions, candidateRequisitions) {
  const forms = toRequisitionForms(candidateRequisitions);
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

/** A candidate without a place overlaps every known place. One with a place overlaps only its own key and the rows without a place. */
export function matchesSeenCompanyRole({ key, baseKey, seen, requisitions, locatedRequisitions }, candidate) {
  if (key === null) return false;
  if (seen.has(key) && !isDistinctRequisition(requisitions.get(key), candidate)) return true;
  if (key !== baseKey && seen.has(baseKey) && !isDistinctRequisition(requisitions.get(baseKey), candidate)) return true;
  return key === baseKey && locatedRequisitions.has(baseKey)
    && !isDistinctRequisition(locatedRequisitions.get(baseKey), candidate);
}

/** A row that named none is recorded as {@link ANY_REQUISITION}. */
function recordForms(formsByKey, key, forms) {
  let seen = formsByKey.get(key);
  if (!seen) formsByKey.set(key, (seen = new Set()));
  const list = toRequisitionForms(forms);
  if (list.length === 0) seen.add(ANY_REQUISITION);
  for (const form of list) seen.add(form);
}

/**
 * The company and title keys of the tracker, scan-history and the pipeline. The tracker alone is not enough: a job from an
 * earlier scan stands there only after it was read.
 *
 * - Of scan-history only `added` rows count, and not after a later `skipped_expired` row of the same URL: a dead posting must not hide a live one in another city.
 * - A row ends after SAME_JOB_DAYS. A job the person applied to and a `- [x]` row never end.
 * - A tracker or pipeline row takes its requisition from the scan-history row with the same URL.
 *
 * @param {{applicationsText?: string, scanHistoryText?: string, pipelineText?: string}} sources
 * @param {{requisitionsByBase?: Map<string, Set<string>>|null, today?: string}} [options] - `requisitionsByBase` collects the
 *   requisitions of each key, `locatedRequisitionsByBase` those of the rows with a place, for a candidate without one.
 * @returns {Set<string>}
 */
export function collectSeenCompanyRoles(sources = {}, { requisitionsByBase = null, locatedRequisitionsByBase = null, resolveLocalRef = null, postingAttributes: givenAttributes = null, today } = {}) {
  const { applicationsText = '', scanHistoryText = '', pipelineText = '', historyRows = null } = sources;
  const seen = new Set();
  // A caller that streamed the history passes the attributes of the URLs looked up here, and `historyRows` holds only the rows the others need.
  const postingAttributes = givenAttributes ?? collectPostingAttributes(scanHistoryText, historyRows);
  const attributesFor = (url) => {
    const key = postingAttributeKey(url);
    return key ? postingAttributes.get(key) ?? {} : {};
  };
  const add = (company, role, location, requisition = null) => {
    const c = String(company ?? '').trim();
    const r = String(role ?? '').trim();
    if (!c || !r) return;
    // Header and separator cells are not roles.
    if (c.toLowerCase() === 'company') return;
    if (/^[-:]+$/.test(c) || /^[-:]+$/.test(r)) return;
    const key = companyRoleDedupKey(c, r, location);
    seen.add(key);
    if (requisitionsByBase) recordForms(requisitionsByBase, key, requisition);
    const base = companyRoleDedupKey(c, r);
    if (locatedRequisitionsByBase && key !== base) recordForms(locatedRequisitionsByBase, base, requisition);
  };

  // The default tracker has no Location column, so a job the person applied to hides its title in every city.
  // One that was only read or skipped holds its own place, which scan-history knows by its link.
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

  // scan-history only grows, so a later row is newer: an `added` row whose URL has a later `skipped_expired` row is closed and seeds nothing.
  const lastExpiredAt = new Map();
  rows.forEach((row, i) => {
    if (row.url && row.status === 'skipped_expired') lastExpiredAt.set(seenJobKey(row.url.trim()), i);
  });
  // Does one of the `added` rows of a URL still count: a young one, or one in the tracker, which can spell the title its own way?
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

  // Only an `added` row proves that the history write landed. A skipped row is an earlier sighting.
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

// A row with a saved job text names a local file, but history is keyed by the posting's URL, which that file holds.
// A row that cannot be resolved counts as unrecorded.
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
 * The URLs that collectSeenCompanyRoles looks up: a reader that streams the history keeps the attributes of these alone.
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
 * The requisition id of each posting, from rows of every status: it describes the posting. A later value that is not empty wins.
 *
 * @param {string} scanHistoryText - Full scan-history.tsv contents.
 * @param {Array<Record<string, string>>|null} [historyRows] - Rows from {@link parsedScanHistory}, when the file is parsed already.
 * @returns {Map<string, {requisitionId: string}>} keyed by {@link seenJobKey}
 */
export function collectPostingAttributes(scanHistoryText, historyRows = null) {
  const attributes = new Map();
  for (const row of scanHistoryRows(scanHistoryText, historyRows)) mergePostingAttributes(attributes, row);
  return attributes;
}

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

function normalizeScanScalar(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function normalizeScanUrl(value) {
  return String(value ?? '').trim().split(/\s+/)[0] || '';
}

// Only an absolute http(s) URL is a posting. Anything else, such as a `javascript:` link in a listing, would put a stranger's text where the agent reads.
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

function sanitizeMarkdownField(value) {
  return normalizeScanScalar(value)
    .replace(/[\\[\]]/g, char => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/\|/g, '/');
}

function sanitizePipelineUrl(value) {
  // Encoded, so that the value stays a URL: a backtick opens code, `<` can be read as HTML and `|` ends the cell.
  // `\`, `[` and `]` get the markdown escape, which entryUrl and entryPosting take off again.
  // Click and campaign ids go, because the person opens this link.
  return stripTrackingParams(safePostingUrl(value))
    .replace(/[\\[\]]/g, char => MARKDOWN_ESCAPE_CHARS[char])
    .replace(/`/g, '%60')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/\|/g, '%7C');
}

// The format has no escape for tabs and line breaks, so they become spaces. parseScanHistoryLine undoes the formula escape.
function sanitizeTsvField(value) {
  return escapeFormulaCell(normalizeScanScalar(value));
}

// The pay as a cell, such as `120000-160000 USD`, or ''. A bound of 0 is missing data, not "$0".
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
  // Without a safe URL there is no row: the pipeline would try to read it as a job.
  if (!url) return '';
  const company = sanitizeMarkdownField(offer.company);
  const title = sanitizeMarkdownField(offer.title);
  // Optional columns by position: the 4th is the place, the 5th the pay. Pay without a place needs an empty 4th,
  // and a place that is not text must not become a column.
  const location = typeof offer.location === 'string' ? sanitizeMarkdownField(offer.location) : '';
  const compensation = formatCompensation(offer.salary);
  const base = `- [ ] ${url} | ${company} | ${title}`;
  let line = base;
  if (compensation) line = `${base} | ${location} | ${compensation}`;
  else if (location) line = `${base} | ${location}`;
  // With a label, so that it takes no position among the columns.
  const posted = postedAtIsoDate(offer.postedAt);
  if (posted) line = `${line} | posted: ${posted}`;
  // With a label too: a mark for ranking.
  const note = typeof offer.note === 'string' ? sanitizeMarkdownField(offer.note) : '';
  return note ? `${line} | note: ${note}` : line;
}

function postedAtIsoDate(postedAt) {
  // 8.64e15 is the last moment that a Date can hold.
  return typeof postedAt === 'number' && postedAt > 0 && postedAt <= 8.64e15 ? new Date(postedAt).toISOString().slice(0, 10) : '';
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
    // One key for "Acme Inc.", "Acme, Inc." and "ACME  Inc". `company` stays as the provider wrote it.
    normalized_company: normalizeCompanyName(offer.company || ''),
    // Tells two postings with one title apart in a later scan.
    requisition_id: typeof offer.requisitionId === 'string' ? offer.requisitionId : '',
    language: typeof offer.language === 'string' ? offer.language : '',
    listing_key: typeof offer.listingKey === 'string' ? offer.listingKey : '',
    closes_at: closesAtIso(offer.closesAt) || closesAtIso(offer),
    // Normalized again, because a local parser gives a raw label ("Contractor").
    employment_type: normalizeEmploymentType(offer.employmentType) ?? '',
    normalized_location: place.location,
    // A bare "United States" names no mode, so the offer's own fields answer.
    work_mode: place.workMode || offerWorkMode(offer),
    metro: place.metro,
  };
  // A column without a value here (fingerprint, trust_score, trust_flags) is one an older version filled.
  return SCAN_HISTORY_COLUMNS.map((name) => sanitizeTsvField(record[name] ?? '')).join('\t');
}

// The provider must give all three parts of the identity itself: a URL or a title never fills a missing one.
export function listingIdentityToken(offer) {
  if (!offer?.listingIdentity) return null;
  try {
    const key = listingKeyOf(offer.listingIdentity);
    return key ? `listing:${key}` : null;
  } catch {
    // An incomplete identity proves nothing. The URL, company and title still decide.
    return null;
  }
}

/** A listing key that came with the offer is not trusted: it is derived again, or cleared. */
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
 * One streamed pass over scan-history, which can be hundreds of MB and mostly holds rows that only observe.
 * `historyRows` are the other rows, `postingAttributes` the requisition ids of `attributeKeys`, and `historyDates`
 * what earliestHistoryDates finds in rows of every status.
 *
 * @param {(fn: (line: string) => void) => void} eachLine - forEachScanHistoryLine for a path, forEachScanHistoryTextLine for text.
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
 * All that dedup needs for one run, from one read of the three files. A row that another process adds meanwhile is seen
 * by the writers below, which read again under the lock.
 *
 * @returns {{seen: Set<string>, identityPromotableUrls: Map<string, Set<string|null>>, seenCompanyRoles: Set<string>, seenCompanyRoleRequisitions: Map<string, Set<string>>, locatedRequisitionsByBase: Map<string, Set<string>>, historyDates: Map<string, number>}}
 */
export function loadDedupSnapshot({
  scanHistoryPath = SCAN_HISTORY_PATH,
  pipelinePath = PIPELINE_PATH,
  applicationsPath = APPLICATIONS_PATH,
  ageCutoff = null,
  today,
} = {}) {
  const pipelineText = readIfExists(pipelinePath);
  const applicationsText = readIfExists(applicationsPath);
  const { historyRows, postingAttributes, historyDates } = readDedupHistory(
    (fn) => forEachScanHistoryLine(scanHistoryPath, fn),
    { rows: true, ageCutoff, attributeKeys: postingAttributeLookupKeys(applicationsText, pipelineText, localJdPostingUrl) },
  );
  const { seen, identityPromotableUrls } = collectSeenUrls(
    { pipelineText, applicationsText, historyRows },
    { extraTokensFor: (_url, _portal, listingKey) => listingKey ? `listing:${listingKey}` : null, resolveLocalRef: localJdPostingUrl },
  );
  // Rows with a place are also collected apart, for a candidate without one.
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
  // A value that is no http(s) URL has no key, and then the callers write no row. The text itself must never become the key.
  return canonicalJobKey(pipeEncoded(url));
}

// The posting URL that a saved job text holds in its frontmatter, or null.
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

// An offer with a saved job text has `url: local:jds/<file>.md` and the posting's own link in `_remote_url`. That link is
// its key and its history URL, and the pipeline row keeps the file. Only the shape of LOCAL_JD_REF counts.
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
      // A saved job text names its posting, so the same one under another file name still matches.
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
    // A row with this offer's file has no URL, so the file name itself is compared. Cells, because a row can be struck through.
    if (LOCAL_JD_REF.test(offer?.url ?? '') && entries.some((entry) => entry.cells.includes(offer.url))) return false;
    keys.add(key);
    return true;
  });
}

// Only the keys of the offers to write are kept: a history can hold millions of rows.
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

// Two scans can both take a posting for new, so reading, deciding and writing happen under one lock. Without it one scan
// also drops the rows of the other. `onWritten` gets the offers that were written, which only this function knows.
export async function appendToPipeline(offers, {
  pipelinePath = PIPELINE_PATH,
  resolveLocalRef = localJdPostingUrl,
  onWritten = null,
} = {}) {
  if (offers.length === 0) return 0;

  return await withPipelineLock(pipelinePath, async () => {
    let text = existsSync(pipelinePath)
      ? readFileSync(pipelinePath, 'utf-8')
      : PIPELINE_SKELETON;
    const fresh = offersMissingFromPipeline(offers, text, resolveLocalRef);
    if (fresh.length === 0) return 0;
    // offersMissingFromPipeline drops these already. An empty row would be a line `- [ ]  | Company | Role` that the pipeline still reads.
    const written = fresh.filter(offer => formatPipelineOffer(offer));
    const rows = written.map(formatPipelineOffer);
    if (rows.length === 0) return 0;

    const headings = [...text.matchAll(/^##[ \t].*$/gm)];
    const pending = headings.find(h => sectionKind(h[0]) === 'pending');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';

    if (!pending) {
      // No Pending section: put one before Processed, or at the end.
      const processed = headings.find(h => sectionKind(h[0]) === 'processed');
      const insertAt = processed ? processed.index : text.length;
      const block = `${eol}## Pending${eol}${eol}` + rows.join(eol) + eol + eol;
      text = text.slice(0, insertAt) + block + text.slice(insertAt);
    } else {
      // At the end of Pending.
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

// Under a lock too: the write that creates the file would erase rows another scan just added, and two appends can mix in
// one line. Every reader skips a broken line without a word, so those rows would be lost.
export async function appendToScanHistory(offers, date, status = 'added', { historyPath = SCAN_HISTORY_PATH } = {}) {
  const write = () => {
    // The header goes into a new file only. An existing one is never rewritten.
    if (!existsSync(historyPath)) {
      mkdirSync(path.dirname(historyPath), { recursive: true });
      atomicWriteFile(historyPath, `${SCAN_HISTORY_COLUMNS.join('\t')}\n`);
    }

    // Read again under the lock.
    const fresh = offersMissingFromHistory(offers, status, (fn) => forEachScanHistoryLine(historyPath, fn));
    if (fresh.length === 0) return 0;
    // Every reader skips a row with an empty URL without a word, so none is written.
    const recorded = fresh.filter(o => offerPostingUrl(o));
    if (recorded.length === 0) return 0;

    const lines = recorded.map(o => formatScanHistoryRow(o, date, status)).join('\n') + '\n';

    appendLedgerRows(historyPath, lines);
    return recorded.length;
  };

  return await withPipelineLock(historyPath, write);
}

const BLACKLIST_PATH = path.join(DATA_ROOT, 'data/blacklist.md');

/** The host name of an address, without `www.`. Anything else comes back as it is written, and then stops no posting. */
function normalizeBlacklistDomain(domain) {
  const text = String(domain || '').trim().toLowerCase();
  const address = /^[a-z][a-z\d+.-]*:\/\//.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return text;
  const { hostname, pathname } = new URL(address);
  // `jobs.lever.co/acme` is one employer. Its host name would stop all the others there too.
  if (pathname.length > 1 && (isAggregatorUrl(address) || KNOWN_ATS_VENDORS.includes(atsVendorOf(address)))) return text;
  return hostname.replace(/\.$/, '').replace(/^(?:\*?\.|www\.(?=.+\.))/, '');
}

/** The name in the address of a site: "infosys.com" and "https://www.infosys.com/careers" are Infosys. '' when it is no address, or one of a job board. */
function nameInSite(company) {
  const [site] = normalizeBlacklistDomain(company).split(/\/$/);
  // "x.ai" is not the company X.
  return /^(?:[a-z\d-]+\.)*?(?:([a-z\d-]+)\.(?:(?:co|com)\.[a-z]{2}|com|net|org|in|de|eu|us|uk|fr|nl|es|it|ch|at|se|pl|jp|cn)|([a-z\d-]{3,})\.(?:io|ai|co|dev|app|tech))$/.exec(site)?.slice(1).find(Boolean) ?? '';
}

/** What stands in the blacklist with the scope `domain` and is no address of a site. @param {ReturnType<typeof parseBlacklist>} blacklist */
export const notSites = (blacklist) => [...blacklist].filter(([key]) => /^domain:(?![a-z\d.-]+\.[a-z\d-]+$)/.test(key)).map(([, { company }]) => company);

/**
 * The companies the person does not want: data/blacklist.md, a table `| Company | Since | Scope | Reason |`. The file is theirs and only read.
 * Names are compared as in the tracker (normalizeCompany), so "Acme Corp." also stops "acme corp".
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
      // An empty or unknown scope means the company name.
      scope: scope === 'domain' ? 'domain' : 'company',
      reason: cells[4] || '',
    });
    // Typed as an address, it is the company by that name too. "Booking.com" keeps its own key above.
    const named = scope === 'domain' ? '' : normalizeCompany(nameInSite(company));
    if (named && !entries.has(named)) entries.set(named, entries.get(key));
  }
  return entries;
}

/**
 * The blacklist entry that stops a posting. With scope `domain` the Company cell is the end of a hostname, or an address: `ibm.com` stops
 * `jobs.ibm.com` and not `notibm.com`. Which company owns which is never guessed from a URL.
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
 * @param {string} [filePath]
 * @returns {Map<string, {company: string, since: string, scope: string, reason: string}>} empty when there is no file
 */
export function loadBlacklist(filePath = BLACKLIST_PATH) {
  if (!existsSync(filePath)) return new Map();
  return parseBlacklist(readFileSync(filePath, 'utf-8'));
}

export function emptyTargetStatus(observation) {
  // A provider that does not use this HTTP context (local-parser) gives no evidence, so its zero counts as empty.
  return observation.requests > 0 && observation.successfulResponses === 0
    ? 'unverified_zero' : 'empty';
}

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
      // Boards without a known host must not share one limit.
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

const KNOWN_FLAGS = [
  '--dry-run', '--company', '--quiet', '--json', '--help', '-h',
];

// Their value can be the next word of the command line.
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
  // flagValue says undefined for a missing flag and for one without a value. The second must stop here: a bare `--company` would scan everything.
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
  const providers = await loadProviders(PROVIDERS_DIR);
  if (providers.size === 0) {
    console.error('Error: no providers loaded from engine/providers/');
    process.exit(1);
  }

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
  // A setting that only the other scan reads would else be ignored without a word.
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
  // Boards behind one edge share its limit (every Workday tenant is behind one Cloudflare edge), so they share one budget of requests.
  // CALLBACK_HOST_PACING=0 turns that off.
  if (process.env.CALLBACK_HOST_PACING !== '0') {
    configureHostPacing(config.host_pacing, { warn: (m) => console.error(`⚠️  ${m}`) });
  }

  const locationFilter = buildLocationFilter(config.location_filter);
  const postingAgeFilter = buildPostingAgeFilter(config.max_posting_age_days);
  // A typo must not leave this filter on with nothing to match, so a malformed block ends the run before the first request.
  let staffingAgencyFilter;
  try {
    staffingAgencyFilter = buildStaffingAgencyFilter(config.staffing_agency_filter);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
  const entryTitleFilters = new WeakMap();
  const titleFilterOf = (entry) => {
    const entryFilter = entry?.title_filter;
    if (!entryFilter || typeof entryFilter !== 'object' || Array.isArray(entryFilter)) return titleFilter;
    if (!entryTitleFilters.has(entryFilter)) entryTitleFilters.set(entryFilter, buildTitleFilter(entryTitleFilterConfig(entryFilter, config.title_filter)));
    return entryTitleFilters.get(entryFilter);
  };

  const targets = [];
  const skipped = [];
  const refused = [];
  const sources = loadSources();
  let boardCount = 0;
  let companyFilterMatched = filterCompanyRaw == null;
  const resolveErrors = [];
  const enabledWarnings = [];

  /**
   * @param {Array<{ name?: string, enabled?: boolean, [key: string]: unknown }>} entries
   * @param {{ isBoard?: boolean }} [options={}]
   */
  function resolveEntries(entries, { isBoard = false } = {}) {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (typeof entry.name !== 'string' || !entry.name.trim()) {
        // One that is turned off needs no warning.
        if (entry.enabled !== false) {
          console.error(`⚠️  Skipping entry — missing or non-string 'name' field: ${JSON.stringify(entry)}`);
        }
        continue;
      }
      // `--company` takes a part of the name, or the name with another legal form. A place is not a legal form: "Acme Canada"
      // does not select "Acme". An entry that is turned off still counts as found.
      if (filterCompany && !entry.name.toLowerCase().includes(filterCompany)
        && normalizeCompany(entry.name) !== normalizeCompany(filterCompanyRaw)
        && !companiesMatchIgnoringCorporateForm(entry.name, filterCompanyRaw, legalSuffixes)) continue;
      if (filterCompanyRaw != null) companyFilterMatched = true;
      if (entry.enabled === false) continue;
      if (refusedEntry(entry, sources)) {
        refused.push(entry.name);
        continue;
      }
      // Only a real `false` turns an entry off. "false" as text and YAML's old `no` keep it in the run, so say which company it is.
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
  if (refused.length > 0) console.error(`I do not read these, because their sites keep software out: ${refused.join(', ')}.`);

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
  const parts = [`${companyCount} ${companyCount === 1 ? 'company' : 'companies'}`];
  if (boardCount > 0) parts.push(`${boardCount} ${boardCount === 1 ? 'job board' : 'job boards'}`);
  parts.push(`${localParserCount} local parser`);
  parts.push(`${skipped.length} skipped — no provider matched${skipped.length ? ` (${skipped.join(', ')})` : ''}`);
  console.log(`Scanning ${parts.join('; ')} via providers`);
  if (dryRun) console.log('(dry run — no files will be written)\n');
  for (const warning of enabledWarnings) console.error(`Warning: ${warning}`);

  const blacklist = loadBlacklist();
  const noSites = notSites(blacklist);
  for (const name of noSites) console.error(`⚠️  ${notASite(name)}`);

  const dedupSnapshot = loadDedupSnapshot({ ageCutoff: postingAgeFilter.cutoff });
  const historyDates = dedupSnapshot.historyDates ?? new Map();
  const seenUrls = dedupSnapshot.seen;
  const seenCompanyRoles = dedupSnapshot.seenCompanyRoles;
  const seenCompanyRoleRequisitions = dedupSnapshot.seenCompanyRoleRequisitions ?? new Map();
  const locatedRequisitionsByBase = dedupSnapshot.locatedRequisitionsByBase ?? new Map();

  // The local day: with the UTC day, an evening scan in America would date its rows tomorrow.
  const date = localToday();
  // Kept for their scan-history rows, so a dry run leaves them empty.
  const titleFilteredOffers = [];
  const locationFilteredOffers = [];
  const ageFilteredOffers = [];
  let totalFound = 0;
  let totalFilteredTitle = 0;
  let totalFilteredLocation = 0;
  let totalFilteredPostingAge = 0;
  // `skip` removes, `flag` keeps and notes.
  let totalFilteredAgency = 0;
  let totalFilteredRefused = 0;
  let totalFilteredBlacklist = 0;
  let totalDupes = 0;
  const newOffers = [];
  const errors = [...resolveErrors];
  // Not errors.length: that also holds resolve errors, and a local parser that its API fallback rescued.
  let failedTargets = 0;
  // The boards whose postings this run never saw, by target id, because two entries can share a name. A retry that reads one takes it out.
  /** @type {Map<number, { name: string, reason: string, kind: string }>} */
  const failedBoards = new Map();
  // Failed in the sweep and read on a retry: target id -> name.
  /** @type {Map<number, string>} */
  const recoveredBoards = new Map();
  const unverifiedZeroTargets = [];
  // Boards read only in part, by the target itself for the same reason: see engine/lib/board-truncation.mjs.
  /** @type {Map<{ name: string }, import('./lib/board-truncation.mjs').BoardTruncation>} */
  const partialTargets = new Map();
  const queryScopedTargets = new Map();

  // Values that providers find once and use again in later scans.
  const idCaches = openProviderIdCache(path.join(DATA_ROOT, PROVIDER_ID_CACHE_DIR));

  // The copies on job boards wait until every employer's own board has decided on the place of its URLs.
  const deferredBoards = [];
  const employerLocationRejected = new Set();
  const employerLocationAccepted = new Set();
  const TRANSIENT_KINDS = new Set(['network', 'server']);
  const TRANSIENT_RETRY_GAP_MS = 3_000;
  const RETRIES_AT_ONCE = 5;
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
  // index has sent so far: it is one board as big as all the others.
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
      // For a provider that needs one more request per posting (Workday): it can skip what the title filter drops.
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
    const read = () => boardScope(provider.id, provider.boardTimeoutMs ?? BOARD_TIMEOUT_MS, () => provider.fetch(company, ctx));
    const recordError = (err, { retryable = false } = {}) => {
      failedTargets++;
      const entry = {
        company: company.name,
        error: err.message,
        // classifyFetchError calls a 429 and a Cloudflare challenge 'unknown', which reads like a broken board. This one only turned the run away.
        kind: err?.status === 429 || isCloudflareChallenge(err) ? 'rate_limited' : classifyFetchError(err),
        status: err.status ?? observation.lastStatus,
      };
      errors.push(entry);
      failedBoards.set(company._targetId, { name: company.name, reason: err.message, kind: entry.kind });
      // A refusal is never retried: only a transient failure is.
      if (retryable && TRANSIENT_KINDS.has(entry.kind) && !retriedTargets.has(company)) {
        transientFailures.push({ company, entry });
      }
    };
    try {
      let jobs;
      try {
        jobs = await read();
      } catch (parserErr) {
        if (provider.id !== 'local-parser') throw parserErr;
        const fallback = resolveProvider(company, providers, { skipIds: ['local-parser'] });
        if (!fallback || fallback.error) throw parserErr;
        provider = fallback.provider;
        sourceName = `${provider.id}-api`;
        ctx.idCache = idCaches.forProvider(provider.id);
        jobs = await read();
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
      // Readers name a failed page in several ways. When the site said no, the caller must know, to leave it alone for a while.
      if (truncation && observation.refused && /fetch-error|transient|incomplete/.test(truncation.reason)) truncation.reason = 'rate-limited';
      if (jobs.queryScope) {
        queryScopedTargets.set(company, { company: company.name, provider: provider.id, ...jobs.queryScope });
      }
      // Job boards too: no result is normal for a search there, but a walk that was cut short is a gap.
      if (truncation) partialTargets.set(company, truncation);
      if (!company._isBoard && jobs.length === 0 && emptyTargetStatus(observation) !== 'empty') unverifiedZeroTargets.push(company.name);

      const processJobs = async () => {
      const companyTitleFilter = titleFilterOf(company);
      for (const job of jobs) {
        refreshListingKey(cutFields(job));
        // First, because it is the person's own decision about the company.
        if (blacklist.size > 0 && findBlacklistEntry(blacklist, job.company || company.name || '', job.url)) {
          totalFilteredBlacklist++;
          continue;
        }

        if (!companyTitleFilter(job.title)) {
          totalFilteredTitle++;
          if (!dryRun) titleFilteredOffers.push({ ...job, source: sourceName });
          continue;
        }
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
        // Before the dedup keys are set, so that taking an agency off the list brings its postings back.
        const agencyHit = staffingAgencyFilter(job);
        if (agencyHit?.mode === 'skip') {
          totalFilteredAgency++;
          continue;
        }
        // Nobody here may open it, so it must not take the place of one that can be read.
        if (refusesSoftware(job.url)) {
          totalFilteredRefused++;
          continue;
        }
        if (isOfferSeen(job, seenUrls, dedupSnapshot.identityPromotableUrls)) {
          totalDupes++;
          continue;
        }
        const baseKey = companyRoleDedupKey(job.company, job.title);
        // Without an employer there is no such key: `::{title}` would stand for every unnamed employer, and the job of a second
        // one would be dropped as a copy. Then only the URL decides, as for an aggregator.
        const key = company.aggregator === true || !String(job.company ?? '').trim()
          ? null
          : companyRoleDedupKey(job.company, job.title, job.location);
        const requisition = requisitionIdsForDedup({ url: job.url, text: job.title, requisitionId: job.requisitionId });
        if (matchesSeenCompanyRole({ key, baseKey, seen: seenCompanyRoles,
          requisitions: seenCompanyRoleRequisitions, locatedRequisitions: locatedRequisitionsByBase }, requisition)) {
          totalDupes++;
          continue;
        }
        // All indexes at once, so that a job with a city also stops its copy without one later in this run.
        markOfferSeen(job, seenUrls);
        if (key !== null) {
          seenCompanyRoles.add(key);
          recordForms(seenCompanyRoleRequisitions, key, requisition);
          if (key !== baseKey) recordForms(locatedRequisitionsByBase, baseKey, requisition);
        }
        const newOffer = { ...job, source: sourceName };
        // `flag`: after any note the provider set.
        if (agencyHit) {
          newOffer.note = [typeof job.note === 'string' ? job.note : '', AGENCY_FLAG_NOTE]
            .filter(Boolean).join('; ');
        }
        newOffers.push(newOffer);
      }
      };
      if (company._isBoard) {
        // Never wait for the employers inside a worker: enough fast boards would fill all workers before an employer can start.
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

  // Boards that failed on a timeout, a reset or a 5xx get one more try. A provider's own retries run inside the burst that
  // caused the failure, so these run after the sweep and a pause, a few at a time. Never for a 4xx: it does not change in seconds.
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
    process.stderr.write(`scan: retrying ${pending.length} board(s) that failed on a transient error: ${pending.map((p) => p.company.name).join(', ')}\n`);
    await new Promise((r) => setTimeout(r, TRANSIENT_RETRY_GAP_MS));
    const again = pending.map(({ company, entry }) => () => {
      retriedTargets.add(company);
      forgetFailure(company, entry);
      return tasks[company._targetId]();
    });
    await parallelFetch(again, Math.min(RETRIES_AT_ONCE, SCAN_CONCURRENCY), undefined, companyFetchPoolOptions(pending.map(({ company }) => company)));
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
  // Only here is a retried board really read: the postings of an aggregator ran just above and can fail too.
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

  // What is reported as new: another scan may have written some of these meanwhile. A dry run shows those with a URL the pipeline takes.
  let addedOffers = dryRun ? newOffers.filter(offer => offerPostingUrl(offer)) : [];
  if (!dryRun && newOffers.length > 0) {
    await appendToPipeline(newOffers, { onWritten: (written) => { addedOffers = written; } });
    await appendToScanHistory(newOffers, date);
  }
  // The rest has no URL the pipeline takes, or is a duplicate by now.
  const unsafe = newOffers.filter(offer => !offerPostingUrl(offer)).length;
  totalDupes += newOffers.length - unsafe - addedOffers.length;
  // Recorded for the person to see, never in the pipeline. These rows hold nothing back: when the filter changes, the same posting must come through.
  if (!dryRun && (titleFilteredOffers.length > 0 || locationFilteredOffers.length > 0 || ageFilteredOffers.length > 0)) {
    const [newTitleRows, newLocationRows, newAgeRows] = unrecordedOffersInHistory([
      ['skipped_title', titleFilteredOffers],
      ['skipped_location', locationFilteredOffers],
      ['skipped_age', ageFilteredOffers],
    ]);
    if (newTitleRows.length > 0) await appendToScanHistory(newTitleRows, date, 'skipped_title');
    if (newLocationRows.length > 0) await appendToScanHistory(newLocationRows, date, 'skipped_location');
    if (newAgeRows.length > 0) await appendToScanHistory(newAgeRows, date, 'skipped_age');
  }

  printScanSummaryHeader('Portal Scan', date);
  console.log(`New offers added: ${addedOffers.length}${dryRun ? ' (dry run, nothing was saved)' : ''}`);
  if (dryRun) for (const { company, title, location } of addedOffers) console.log(`  + ${[company, title, location || 'N/A'].map(normalizeScanScalar).join(' | ')}`);
  if (unsafe > 0) console.log(`Dropped, no safe http(s) URL: ${unsafe}`);
  // A board that could not be read is not a board without jobs. agent/first-look.mjs reads these lines.
  for (const { company, error } of errors) console.log(`  ✗ ${company}: ${error}`);
  if (!dryRun && addedOffers.length) console.log(`\n${pipelineRunHint()}`);

  if (jsonMode) {
    const filtered = totalFilteredTitle + totalFilteredLocation + totalFilteredPostingAge + totalFilteredAgency + totalFilteredRefused + totalFilteredBlacklist;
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
      failed_boards: [...failedBoards.values()].map(({ name, reason, kind }) => ({ company: name, reason, kind })),
      recovered_boards: [...recoveredBoards.values()],
      unverified_zero: unverifiedZeroTargets,
      // Before any filter, so that a board that went quiet can be told from one that never had a job.
      board_counts: targets.filter((t) => t._found !== undefined).map((t) => ({ company: t.name, jobs: t._found, ...(t.since && t._provider.onlyNew && { only_new: true }) })),
      partial: [...partialTargets].map(([{ name: company }, { source: _source, ...t }]) => ({ company, ...t })),
      ...(queryScopedTargets.size ? { query_scoped: targets.flatMap(target => queryScopedTargets.get(target) ?? []) } : {}),
      ...(ignoredScanSettings.length ? { ignored_settings: ignoredScanSettings } : {}),
      ...(hasRetired ? { retired_settings: retired } : {}),
      ...(noSites.length ? { not_sites: noSites } : {}),
      ...(noConnection ? { no_connection: true } : {}),
      dry_run: dryRun,
    }, errors.length > 0 ? 2 : 0);
  }

  // When every target failed, a scheduler must see it, so 2 and not 0. A few dead boards are normal and do not count.
  // The message comes last on stderr, where a scheduler reads the cause.
  const attempted = targets.length + resolveErrors.length;
  const everyTargetFailed = attempted > 0 && failedTargets + resolveErrors.length === attempted;
  if (everyTargetFailed && !jsonMode) {
    console.error(`Error: every scan target failed (${attempted} of ${attempted}); no board could be read. See the errors above.`);
    process.exitCode = 2;
  }
}

if (isMainModule(import.meta.url)) {
  // The agent loads this list ahead of the scan (KEEP_OUT in agent/refused.mjs). A person who starts it by hand does not.
  import('../agent/keep-out.mjs').then(() => main()).catch(err => {
    console.error('Fatal:', err.message);
    process.exitCode = 1;
  });
}
