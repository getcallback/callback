// One spelling for a place that job boards write in many ways ("Austin, Texas, United States", "Austin, TX 78701"):
// "City, ST" in the US, "City, Country" elsewhere, "Remote (Germany)", "Multiple Locations", several joined with "; ".
// A place that cannot be read with certainty keeps its own spelling: no state or country is guessed from a city.

import { canonicalCountryName } from '../providers/_country.mjs';
import { US_METRO_SPEC } from './us-metros.mjs';

/** Frozen USPS [state name, abbreviation] pairs, lowercase. */
export const USPS_STATES = Object.freeze([
  Object.freeze(['alabama', 'al']),
  Object.freeze(['alaska', 'ak']),
  Object.freeze(['arizona', 'az']),
  Object.freeze(['arkansas', 'ar']),
  Object.freeze(['california', 'ca']),
  Object.freeze(['colorado', 'co']),
  Object.freeze(['connecticut', 'ct']),
  Object.freeze(['delaware', 'de']),
  Object.freeze(['florida', 'fl']),
  Object.freeze(['georgia', 'ga']),
  Object.freeze(['hawaii', 'hi']),
  Object.freeze(['idaho', 'id']),
  Object.freeze(['illinois', 'il']),
  Object.freeze(['indiana', 'in']),
  Object.freeze(['iowa', 'ia']),
  Object.freeze(['kansas', 'ks']),
  Object.freeze(['kentucky', 'ky']),
  Object.freeze(['louisiana', 'la']),
  Object.freeze(['maine', 'me']),
  Object.freeze(['maryland', 'md']),
  Object.freeze(['massachusetts', 'ma']),
  Object.freeze(['michigan', 'mi']),
  Object.freeze(['minnesota', 'mn']),
  Object.freeze(['mississippi', 'ms']),
  Object.freeze(['missouri', 'mo']),
  Object.freeze(['montana', 'mt']),
  Object.freeze(['nebraska', 'ne']),
  Object.freeze(['nevada', 'nv']),
  Object.freeze(['new hampshire', 'nh']),
  Object.freeze(['new jersey', 'nj']),
  Object.freeze(['new mexico', 'nm']),
  Object.freeze(['new york', 'ny']),
  Object.freeze(['north carolina', 'nc']),
  Object.freeze(['north dakota', 'nd']),
  Object.freeze(['ohio', 'oh']),
  Object.freeze(['oklahoma', 'ok']),
  Object.freeze(['oregon', 'or']),
  Object.freeze(['pennsylvania', 'pa']),
  Object.freeze(['rhode island', 'ri']),
  Object.freeze(['south carolina', 'sc']),
  Object.freeze(['south dakota', 'sd']),
  Object.freeze(['tennessee', 'tn']),
  Object.freeze(['texas', 'tx']),
  Object.freeze(['utah', 'ut']),
  Object.freeze(['vermont', 'vt']),
  Object.freeze(['virginia', 'va']),
  Object.freeze(['washington', 'wa']),
  Object.freeze(['west virginia', 'wv']),
  Object.freeze(['wisconsin', 'wi']),
  Object.freeze(['wyoming', 'wy']),
]);

const STATE_BY_NAME = new Map([...USPS_STATES, ['district of columbia', 'dc']]);
const STATE_CODES = new Set(STATE_BY_NAME.values());

const collapse = (s) => s.replace(/\s+/g, ' ').trim();
const cityKey = (city, state) => `${city.toLowerCase().replace(/\./g, '').replace(/^saint /, 'st ')}|${state}`;

const METRO_BY_CITY = new Map();
for (const line of US_METRO_SPEC.trim().split('\n')) {
  const [metro, ...others] = line.split('|');
  const metroState = metro.slice(-2);
  for (const entry of [metro, ...others]) {
    const [, city, state = metroState] = entry.match(/^(.+?)(?:, ([A-Z]{2}))?$/);
    METRO_BY_CITY.set(cityKey(city, state), metro);
  }
}

const PLACE_SEPARATOR = /\s*[;|\u00b7]\s*/u;
const MULTIPLE = /^(?:\d+\+? locations|multiple locations)$/i;
const ZIP = /\s+\d{5}(?:-\d{4})?$/;
// The words for remote, hybrid and on-site in English, German, Spanish, French, Italian, Portuguese, Dutch, Swedish and Polish.
const REMOTE_WORD = String.raw`remote|work from home|remoto|trabajo remoto|trabalho remoto|home[ -]?office|telearbeit|t[eé]l[eé]travail|teletrabajo|teletrabalho|à distance|lavoro da remoto|da remoto|thuiswerk|op afstand|distansarbete|hemarbete|p[aå] distans|praca zdalna|zdalnie`;
const REMOTE_LEAD = String.raw`(?:(?:fully|full|completely|entirely|totally|totalmente|completamente|100\s?%)[ -]+)?`;
const HYBRID_WORD = String.raw`hybrid|hybride|h[ií]brido|ibrido|hybrydowa|hybrydowo|hybridarbete`;
const ONSITE_WORD = String.raw`on[- ]?site|in[- ]?office|vor ort|presencial|sur site|sur place|pr[eé]sentiel|in sede|in presenza|op locatie|p[aå] plats|stacjonarnie`;

// Only a place that is the word and a region: "Remote Sensing Lab, Boston" and "Austin or Remote" stay as they are.
const REMOTE = new RegExp(String.raw`^${REMOTE_LEAD}(?:${REMOTE_WORD})(?:(?:\s*[-,:(\u2013\u2014]\s*|\s+in\s+|\s+)(.*?)\)?)?$`, 'iu');
const REMOTE_MODE = new RegExp(String.raw`^${REMOTE_LEAD}(?:${REMOTE_WORD})(?:$|\s*[-,:(\u2013\u2014])`, 'iu');
const MODE_ONLY = new RegExp(String.raw`^(?:(${HYBRID_WORD})|${ONSITE_WORD})$`, 'iu');
const REMOTE_SUFFIX = new RegExp(String.raw`\s*(?:\(|-\s+|,\s*)${REMOTE_LEAD}(?:${REMOTE_WORD})\)?$`, 'iu');
// "Hybrid - Austin, TX". Not for remote: "Remote - Austin, TX" does not say that the work is in Austin.
const MODE_PREFIX = new RegExp(String.raw`^(${HYBRID_WORD}|${ONSITE_WORD})\s*(?:[-:\u2013\u2014])\s+(?=\S)`, 'iu');
const BARE_ZIP = /^\d{5}(?:-\d{4})?$/;
const MODE_SUFFIX = new RegExp(String.raw`\s*(?:\(|-\s+|,\s*)(${HYBRID_WORD}|${ONSITE_WORD})\)?$`, 'iu');
const IS_HYBRID = new RegExp(String.raw`^(?:${HYBRID_WORD})$`, 'iu');

/** "tx", "TX" or "Texas" -> "TX"; '' when it is not a US state. */
function stateCode(value) {
  const lower = value.toLowerCase();
  if (STATE_BY_NAME.has(lower)) return STATE_BY_NAME.get(lower).toUpperCase();
  if (/^D\.C\.?$/.test(value)) return 'DC';
  return /^[A-Z]{2}$/.test(value) && STATE_CODES.has(lower) ? value : '';
}

// Two letters after a city are more often a region than a country ("SK" is Saskatchewan). Only US and UK are safe.
const namedCountry = (value) => (/^[a-z]{2}$/i.test(value) && !/^(?:us|uk)$/i.test(value) ? '' : canonicalCountryName(value));

function canonicalRemote(region) {
  if (!region) return 'Remote';
  const country = namedCountry(region);
  if (country === 'United States') return 'Remote (US)';
  return country ? `Remote (${country})` : null;
}

function canonicalPlace(place) {
  if (MULTIPLE.test(place)) return 'Multiple Locations';
  const remote = place.match(REMOTE);
  if (remote) return canonicalRemote((remote[1] ?? '').trim()) ?? place;

  const parts = place.split(',').map((part) => part.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !part)) return place;
  const [city, region] = parts;
  // "Georgia" is a state and a country, so "Tbilisi, Georgia" stays as written.
  if (parts.at(-1).toLowerCase() === 'georgia') return place;

  if (parts.length === 3) {
    // "Austin, TX, 78701". In "Berlin, DE, 10115" the letters can be a state or a country, so it stays as written.
    if (BARE_ZIP.test(parts[2])) {
      const zipState = stateCode(region);
      return zipState && !canonicalCountryName(region) ? `${city}, ${zipState}` : place;
    }
    const last = parts[2].replace(ZIP, '');
    // The same here: "IN" is Indiana and India.
    const country = STATE_CODES.has(last.toLowerCase()) ? '' : canonicalCountryName(last);
    if (!country) return place;
    if (country !== 'United States') return `${city}, ${country}`;
    const state = stateCode(region.replace(ZIP, ''));
    return state ? `${city}, ${state}` : place;
  }

  const last = region.replace(ZIP, '');
  const state = stateCode(last);
  if (state) return `${city}, ${state}`;
  const country = namedCountry(last);
  return country ? `${city}, ${country}` : place;
}

/**
 * @param {unknown} raw Provider location string.
 * @returns {{location: string, workMode: ''|'remote'|'hybrid'|'onsite', metro: string}} `metro` only for US places.
 */
export function normalizeLocation(raw) {
  if (typeof raw !== 'string') return { location: '', workMode: '', metro: '' };
  const places = [];
  const metros = [];
  let workMode = '';
  let remote = false;
  for (const segment of collapse(raw).split(PLACE_SEPARATOR)) {
    // Every mark counts, in front, behind or alone ("On-site - Austin, TX (Hybrid)"), and hybrid wins over on-site.
    let prefix = null;
    let body = segment;
    const prefixes = [];
    for (let p = body.match(MODE_PREFIX); p; p = body.match(MODE_PREFIX)) {
      prefix ??= p;
      prefixes.push(p);
      body = body.slice(p[0].length);
    }
    const mode = segment.match(MODE_ONLY) ?? prefix ?? body.match(MODE_SUFFIX);
    const trailing = body.match(MODE_SUFFIX);
    const bodyMode = body.match(MODE_ONLY);
    const markers = [mode, trailing, bodyMode, ...prefixes];
    if (markers.some(Boolean)) {
      const hybrid = markers.some((m) => m && IS_HYBRID.test(m[1] ?? ''));
      workMode = hybrid ? 'hybrid' : (workMode || 'onsite');
    }
    const unmarked = MODE_ONLY.test(body) ? '' : body.replace(MODE_SUFFIX, '').trim();
    // One mark can hide another: "Madrid (Híbrido) - Remoto" shows the first only when the second is off.
    let text = unmarked;
    let remoteHere = false;
    for (;;) {
      const trailingMode = text.match(MODE_SUFFIX);
      if (trailingMode) {
        workMode = IS_HYBRID.test(trailingMode[1] ?? '') ? 'hybrid' : (workMode || 'onsite');
        text = text.replace(MODE_SUFFIX, '').trim();
        continue;
      }
      if (!REMOTE_SUFFIX.test(text)) break;
      remoteHere = true;
      text = text.replace(REMOTE_SUFFIX, '').trim();
    }
    if (remoteHere) remote = true;
    if (!text) continue;
    const place = (remoteHere && canonicalRemote(text)) || canonicalPlace(text);
    if (remoteHere || REMOTE_MODE.test(place)) remote = true;
    if (!places.includes(place)) places.push(place);
    const metro = metroOfPlace(place);
    if (metro && !metros.includes(metro)) metros.push(metro);
  }
  if (!workMode && remote) workMode = 'remote';
  return { location: places.join('; '), workMode, metro: metros.join('; ') };
}

/** Metro of one canonical "City, ST" place ("Round Rock, TX" -> "Austin, TX"), or ''. */
function metroOfPlace(place) {
  const m = place.match(/^(.+), ([A-Z]{2})$/);
  return (m && METRO_BY_CITY.get(cityKey(m[1], m[2]))) || '';
}
