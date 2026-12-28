// @ts-check

// Reads countries out of location text: a code, a name, or a city that tells its country. location_filter holds the names
// people write, so a bare code would never match. The names come from Intl.DisplayNames: a few differ from everyday use
// ("Czechia", "Türkiye") and can change with the Node version, so no test should pin them.

// location-normalize.mjs imports this module too. Its table is read only inside functions, so either one can load first.
import { USPS_STATES } from '../lib/location-normalize.mjs';
import { locationNameVariants, placeName } from './_location-names.mjs';

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/**
 * The English name of a two-letter ISO country code, or ''.
 * @param {unknown} code
 */
export function countryName(code) {
  if (typeof code !== 'string' || !/^[A-Za-z]{2}$/.test(code)) return '';
  try {
    const name = regionNames.of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? name : '';
  } catch {
    return '';
  }
}

// ISO 3166-1 alpha-3 to alpha-2. Intl.DisplayNames takes only alpha-2, and some boards send "USA" or "GBR" (Gem's `isoCountry`).
/** @type {Readonly<Record<string, string>>} */
const ALPHA3_TO_ALPHA2 = Object.freeze({
  ABW: 'AW', AFG: 'AF', AGO: 'AO', AIA: 'AI', ALA: 'AX', ALB: 'AL', AND: 'AD', ARE: 'AE',
  ARG: 'AR', ARM: 'AM', ASM: 'AS', ATA: 'AQ', ATF: 'TF', ATG: 'AG', AUS: 'AU', AUT: 'AT',
  AZE: 'AZ', BDI: 'BI', BEL: 'BE', BEN: 'BJ', BES: 'BQ', BFA: 'BF', BGD: 'BD', BGR: 'BG',
  BHR: 'BH', BHS: 'BS', BIH: 'BA', BLM: 'BL', BLR: 'BY', BLZ: 'BZ', BMU: 'BM', BOL: 'BO',
  BRA: 'BR', BRB: 'BB', BRN: 'BN', BTN: 'BT', BVT: 'BV', BWA: 'BW', CAF: 'CF', CAN: 'CA',
  CCK: 'CC', CHE: 'CH', CHL: 'CL', CHN: 'CN', CIV: 'CI', CMR: 'CM', COD: 'CD', COG: 'CG',
  COK: 'CK', COL: 'CO', COM: 'KM', CPV: 'CV', CRI: 'CR', CUB: 'CU', CUW: 'CW', CXR: 'CX',
  CYM: 'KY', CYP: 'CY', CZE: 'CZ', DEU: 'DE', DJI: 'DJ', DMA: 'DM', DNK: 'DK', DOM: 'DO',
  DZA: 'DZ', ECU: 'EC', EGY: 'EG', ERI: 'ER', ESH: 'EH', ESP: 'ES', EST: 'EE', ETH: 'ET',
  FIN: 'FI', FJI: 'FJ', FLK: 'FK', FRA: 'FR', FRO: 'FO', FSM: 'FM', GAB: 'GA', GBR: 'GB',
  GEO: 'GE', GGY: 'GG', GHA: 'GH', GIB: 'GI', GIN: 'GN', GLP: 'GP', GMB: 'GM', GNB: 'GW',
  GNQ: 'GQ', GRC: 'GR', GRD: 'GD', GRL: 'GL', GTM: 'GT', GUF: 'GF', GUM: 'GU', GUY: 'GY',
  HKG: 'HK', HMD: 'HM', HND: 'HN', HRV: 'HR', HTI: 'HT', HUN: 'HU', IDN: 'ID', IMN: 'IM',
  IND: 'IN', IOT: 'IO', IRL: 'IE', IRN: 'IR', IRQ: 'IQ', ISL: 'IS', ISR: 'IL', ITA: 'IT',
  JAM: 'JM', JEY: 'JE', JOR: 'JO', JPN: 'JP', KAZ: 'KZ', KEN: 'KE', KGZ: 'KG', KHM: 'KH',
  KIR: 'KI', KNA: 'KN', KOR: 'KR', KWT: 'KW', LAO: 'LA', LBN: 'LB', LBR: 'LR', LBY: 'LY',
  LCA: 'LC', LIE: 'LI', LKA: 'LK', LSO: 'LS', LTU: 'LT', LUX: 'LU', LVA: 'LV', MAC: 'MO',
  MAF: 'MF', MAR: 'MA', MCO: 'MC', MDA: 'MD', MDG: 'MG', MDV: 'MV', MEX: 'MX', MHL: 'MH',
  MKD: 'MK', MLI: 'ML', MLT: 'MT', MMR: 'MM', MNE: 'ME', MNG: 'MN', MNP: 'MP', MOZ: 'MZ',
  MRT: 'MR', MSR: 'MS', MTQ: 'MQ', MUS: 'MU', MWI: 'MW', MYS: 'MY', MYT: 'YT', NAM: 'NA',
  NCL: 'NC', NER: 'NE', NFK: 'NF', NGA: 'NG', NIC: 'NI', NIU: 'NU', NLD: 'NL', NOR: 'NO',
  NPL: 'NP', NRU: 'NR', NZL: 'NZ', OMN: 'OM', PAK: 'PK', PAN: 'PA', PCN: 'PN', PER: 'PE',
  PHL: 'PH', PLW: 'PW', PNG: 'PG', POL: 'PL', PRI: 'PR', PRK: 'KP', PRT: 'PT', PRY: 'PY',
  PSE: 'PS', PYF: 'PF', QAT: 'QA', REU: 'RE', ROU: 'RO', RUS: 'RU', RWA: 'RW', SAU: 'SA',
  SDN: 'SD', SEN: 'SN', SGP: 'SG', SGS: 'GS', SHN: 'SH', SJM: 'SJ', SLB: 'SB', SLE: 'SL',
  SLV: 'SV', SMR: 'SM', SOM: 'SO', SPM: 'PM', SRB: 'RS', SSD: 'SS', STP: 'ST', SUR: 'SR',
  SVK: 'SK', SVN: 'SI', SWE: 'SE', SWZ: 'SZ', SXM: 'SX', SYC: 'SC', SYR: 'SY', TCA: 'TC',
  TCD: 'TD', TGO: 'TG', THA: 'TH', TJK: 'TJ', TKL: 'TK', TKM: 'TM', TLS: 'TL', TON: 'TO',
  TTO: 'TT', TUN: 'TN', TUR: 'TR', TUV: 'TV', TWN: 'TW', TZA: 'TZ', UGA: 'UG', UKR: 'UA',
  UMI: 'UM', URY: 'UY', USA: 'US', UZB: 'UZ', VAT: 'VA', VCT: 'VC', VEN: 'VE', VGB: 'VG',
  VIR: 'VI', VNM: 'VN', VUT: 'VU', WLF: 'WF', WSM: 'WS', YEM: 'YE', ZAF: 'ZA', ZMB: 'ZM',
  ZWE: 'ZW',
});

/**
 * The same for a code of two or three letters.
 * @param {unknown} code
 */
export function countryNameFromIso(code) {
  if (typeof code !== 'string') return '';
  const c = code.trim().toUpperCase();
  if (/^[A-Z]{3}$/.test(c)) return Object.hasOwn(ALPHA3_TO_ALPHA2, c) ? countryName(ALPHA3_TO_ALPHA2[c]) : '';
  return countryName(c);
}

// A three-letter country code that ends a place: "Ottawa, ON, CAN", "Remote (Pune, IND)".
const TRAILING_ALPHA3 = /,\s*([A-Z]{3})(?=\s*(?:$|[;·|()]|\s[/–—-]\s))/gu;
// "USA" is what users write in their own lists, and "Georgia" reads as the US state.
const ALPHA3_SKIPPED = new Set(['USA', 'GEO']);

/**
 * The countries whose three-letter code ends a place: "Ottawa, ON, CAN" gives CA. ADP and some Workday boards print it.
 * Codes and not names, because "Hong Kong SAR China" would also match "China".
 * @param {unknown} location
 * @returns {string[]}
 */
export function trailingCountryCodes(location) {
  if (typeof location !== 'string') return [];
  return [...location.matchAll(TRAILING_ALPHA3)].map(([, code]) => code)
    .filter(code => !ALPHA3_SKIPPED.has(code) && Object.hasOwn(ALPHA3_TO_ALPHA2, code))
    .map(code => ALPHA3_TO_ALPHA2[code]);
}

const fold = (v) => typeof v === 'string' ? v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim() : '';
const list = (v) => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(fold) : [];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(s)}(?![\\p{L}\\p{N}])`, 'u');
const has = (text, values) => values.some(v => word(v).test(text));

/**
 * Whole-word match in text as a board wrote it, in any case.
 * @param {string} text
 * @param {string} needle
 * @returns {boolean}
 */
export function hasWholeWord(text, needle) {
  return new RegExp(word(needle).source, 'iu').test(text);
}
const COUNTRY_NAMES = [];
for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
  const code = String.fromCharCode(a, b), name = countryName(code);
  if (name && name !== 'Unknown Region' && !['EU', 'EZ', 'UN'].includes(code)) COUNTRY_NAMES.push({ code, name: fold(name), match: word(fold(name)) });
}
const COUNTRY_ALIASES = [
  ['US', 'usa'], ['US', 'u.s.'], ['US', 'u.s.a.'], ['US', 'united states of america'],
  ['GB', 'uk'], ['GB', 'u.k.'], ['GB', 'great britain'], ['GB', 'england'],
  ['ES', 'espana'], ['ES', 'esp'],
  // The everyday English name, where CLDR has a long or a local one ("Türkiye", "Hong Kong SAR China").
  ['TR', 'turkey'], ['CZ', 'czech republic'], ['CI', 'ivory coast'], ['AE', 'uae'], ['HK', 'hong kong'], ['MO', 'macau'], ['MO', 'macao'], ['PS', 'palestine'], ['MM', 'myanmar'], ['MM', 'burma'],
  // The country in the language of the board, without accents. Words that are also everyday words or US places are left out.
  ...Object.entries({
    DE: 'deutschland|allemagne|alemania|germania|duitsland|tyskland|niemcy|alemanha',
    AT: 'osterreich|autriche|oostenrijk|osterrike|ausztria',
    CH: 'schweiz|suisse|suiza|svizzera|zwitserland|szwajcaria|suica',
    ES: 'spanien|espagne|spagna|espanha|spanje|hiszpania',
    FR: 'frankreich|francia|frankrijk|frankrike|francja|franca',
    IT: 'italien|italia|italie|wlochy|włochy',
    NL: 'niederlande|paises bajos|pays bas|pays-bas|paesi bassi|nederland|nederlanderna|holandia|paises baixos',
    BE: 'belgien|belgica|belgique|belgio|belgie|belgia',
    SE: 'schweden|suecia|suede|svezia|zweden|sverige|szwecja',
    PL: 'polen|polonia|pologne|polska',
    PT: 'portogallo|portugalia',
    DK: 'danemark|dinamarca|danimarca|denemarken|danmark|dania',
    NO: 'norwegen|noruega|norvege|norvegia|noorwegen|norge|norwegia',
    FI: 'finnland|finlandia|finlande|suomi',
    IE: 'irland|irlanda|irlande|ierland|irlandia',
    CZ: 'tschechien|republica checa|republique tcheque|repubblica ceca|tsjechie|tjeckien|czechy|cesko',
    GB: 'reino unido|royaume uni|royaume-uni|regno unito|verenigd koninkrijk|storbritannien|wielka brytania|vereinigtes konigreich',
    GR: 'griechenland|grecia|grece|griekenland|grekland|grecja',
    HU: 'ungarn|hungria|hongrie|ungheria|hongarije|ungern|wegry|magyarorszag',
    RO: 'rumanien|rumania|roumanie|romenia|roemenie|rumunia',
    BR: 'brasilien|brasil|bresil|brasile|brazilie|brazylia',
  }).flatMap(([code, names]) => names.split('|').map((name) => [code, name])),
].map(([code, name]) => ({ code, name, match: word(name) }));
// "franca" is France in Portuguese, but "lingua franca" names no country: it counts as a label of its own, never in running text.
const PROSE_AMBIGUOUS_ALIASES = new Set(['franca']);
const PROSE_PLACES = [...COUNTRY_NAMES, ...COUNTRY_ALIASES.filter(c => !PROSE_AMBIGUOUS_ALIASES.has(c.name))];
const PROSE_WORD_CODES = new Set(['in', 'as', 'at', 'be', 'is', 'it', 'no', 'so', 'to', 'do', 'me', 'my', 'am']);
const USPS_STATE_CODES = new Set(['al', 'ak', 'az', 'ar', 'ca', 'co', 'ct', 'de', 'fl', 'ga', 'hi', 'id', 'il', 'in', 'ia', 'ks', 'ky', 'la', 'me', 'md', 'ma', 'mi', 'mn', 'ms', 'mo', 'mt', 'ne', 'nv', 'nh', 'nj', 'nm', 'ny', 'nc', 'nd', 'oh', 'ok', 'or', 'pa', 'ri', 'sc', 'sd', 'tn', 'tx', 'ut', 'vt', 'va', 'wa', 'wv', 'wi', 'wy']);
const US_COUNTRY_PLACE_TOKENS = new Set(['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'united states of america']);
const WORKPLACE_PLACE_WORDS = new Set(['remote', 'hybrid', 'onsite', 'on', 'site', 'in', 'office', 'based', 'work', 'from', 'home', 'anywhere', 'global', 'worldwide']);
const cityWords = (head) => head.replace(/[-–—:|/]+/g, ' ').split(/\s+/).filter(word => word && !WORKPLACE_PLACE_WORDS.has(word));
const regionLabel = (head) => /^(?:eu|europe|asia|africa|emea|apac|latam|(?:north|south|latin) america)$/.test(cityWords(head).join(' '));
// A slash or dash with spaces also separates places: "San Francisco, CA / Seattle, WA", "Remote - Austin, TX - Denver, CO".
// Without spaces it stands inside one ("Winston-Salem, NC"). A piece that is only a country belongs to the place before
// it: "Berlin - Germany (Hybrid)", "Remote - DE".
const SPACED_PLACE_SEPARATOR = /(\s[/\u2013\u2014-]\s)/;
const countryOnlyPiece = (piece) => {
  const text = fold(piece).replace(/(\S)\s*\([^()]*\)\s*$/, '$1').replace(/^\(|\)$/g, '').trim();
  if (!text) return false;
  if (US_COUNTRY_PLACE_TOKENS.has(text)) return true;
  if ([...COUNTRY_NAMES, ...COUNTRY_ALIASES].some(country => country.name === text)) return true;
  return /^[a-z]{2,3}$/.test(text) && Boolean(fold(countryNameFromIso(text)));
};
const splitPlaces = (text) => {
  const places = [];
  for (const chunk of text.split(/[;·|]/)) {
    const parts = chunk.split(SPACED_PLACE_SEPARATOR);
    let current = parts[0];
    for (let i = 1; i < parts.length; i += 2) {
      if (countryOnlyPiece(parts[i + 1])) current += parts[i] + parts[i + 1];
      else {
        places.push(current);
        current = parts[i + 1];
      }
    }
    places.push(current);
  }
  return places;
};
const trailingUspsCode = (head) => {
  const match = /(?:^|[^\p{L}\p{M}\p{N}])([a-z]{2})$/u.exec(head);
  return match && USPS_STATE_CODES.has(match[1]) ? match[1] : '';
};
// The codes that are a US state here: in "City, ST", and before a US token. "Remote Europe, DE", "City, Region, CC" and "Remote - DE" stay countries.
const uspsStateCodesBeatingIso = (text) => {
  const ignore = new Set();
  for (const raw of splitPlaces(text)) {
    const place = raw.trim();
    if (!place) continue;
    const parts = place.split(',').map(part => part.trim()).filter(Boolean);
    const last = parts.at(-1) || '';
    if (parts.length >= 2 && US_COUNTRY_PLACE_TOKENS.has(last)) {
      const code = trailingUspsCode(parts.at(-2));
      if (code) ignore.add(code);
      continue;
    }
    if (parts.length >= 3 && /^[a-z]{2}$/.test(last)) {
      if (USPS_STATE_CODES.has(last) && parts.at(-2) === last) ignore.add(last);
      continue;
    }
    if (parts.length === 2 && USPS_STATE_CODES.has(last)) {
      const headCode = trailingUspsCode(parts[0]);
      if (headCode && headCode === parts[0]) {
        ignore.add(headCode);
        ignore.add(last);
      } else if (cityWords(parts[0]).length && !regionLabel(parts[0])) ignore.add(last);
      continue;
    }
    if (parts.length === 1 && !/-\s*[a-z]{2,3}$/.test(place)) {
      const code = trailingUspsCode(place);
      const head = place.slice(0, place.length - code.length);
      if (code && code !== place && cityWords(head).length && !regionLabel(head)) ignore.add(code);
    }
  }
  return ignore;
};
// Remote work in German, Spanish, French, Italian, Portuguese, Dutch, Swedish and Polish, without accents.
// "à distance" is left out, because without its accent it reads as English.
const REMOTE_LOCAL = 'remoto|trabajo remoto|trabalho remoto|home ?office|telearbeit|teletravail|teletrabajo|teletrabalho|lavoro da remoto|da remoto|thuiswerk|op afstand|distansarbete|hemarbete|pa distans|praca zdalna|zdalnie';
// Partly remote is hybrid work ("télétravail partiel", "teilweise Homeoffice"), so it counts as an office.
const OFFICE_LOCAL = 'hybride|hibrido|ibrido|hybrydowa|hybrydowo|hybridarbete|teilweise home ?office|teletravail partiel|teletrabajo parcial|teletrabalho parcial|lavoro parziale da remoto|thuiswerk deels|delvis distansarbete|vor ort|presencial|sur site|sur place|presentiel|in sede|in presenza|op locatie|pa plats|stacjonarnie';
// "Home based - Worldwide" is how some Greenhouse boards (Canonical) name a remote job. "Office based" stays an office.
const REMOTE_WORDS = `remote|work from (?:home|anywhere)|home[ -]?based|distributed|${REMOTE_LOCAL}`;
const OFFICE_WORDS = `hybrid|on[ -]?site|in[ -]?office|office[ -]?based|${OFFICE_LOCAL}`;
const REMOTE = new RegExp(String.raw`\b(?:${REMOTE_WORDS})\b`);
// The words of a work mode can read as a country code: "på distans" folds to "pa distans", and PA is Panama.
const WORK_MODE_PHRASE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${REMOTE_WORDS}|${OFFICE_WORDS})(?![\p{L}\p{N}])`, 'gu');
const stripWorkMode = (text) => text.replace(WORK_MODE_PHRASE, ' ').replace(/\s+/g, ' ').trim();
const NOT_REMOTE = new RegExp(String.raw`\b(?:non|not|no|nao|sem|nicht|kein|keine|ohne|sin|sans|senza|niet|geen|zonder|inte|utan|nie|bez)[^a-z]*(?:remote|${REMOTE_LOCAL})\b`);
const OFFICE = new RegExp(String.raw`\b(?:${OFFICE_WORDS})\b`);

// The short words of a city before its state are no country codes: the "St" of "St Louis, MO".
const cityHeadIsoTokens = (segment) => {
  const place = segment.replace(/\s*\(hybrid\)\s*$/, '').trim();
  const parts = place.split(',').map(part => part.trim()).filter(Boolean);
  const last = parts.at(-1) || '';
  if (parts.length !== 2 || !USPS_STATE_CODES.has(last)) return new Set();
  if (!cityWords(parts[0]).length || regionLabel(parts[0])) return new Set();
  const headCode = trailingUspsCode(parts[0]);
  if (headCode && headCode === parts[0]) return new Set();
  const tokens = new Set();
  for (const token of parts[0].split(/[,;/|()\s-]+/)) {
    if (/^[a-z]{2,3}$/.test(token)) tokens.add(token);
  }
  return tokens;
};
const countries = (text, codes = false, prose = false) => {
  const found = new Set((prose ? PROSE_PLACES : [...COUNTRY_NAMES, ...COUNTRY_ALIASES]).filter(c => c.match.test(text)).map(c => c.code));
  if (codes) {
    for (const raw of splitPlaces(text)) {
      const segment = raw.trim();
      if (!segment) continue;
      const stateCodes = uspsStateCodesBeatingIso(withoutTrailingHybrid(segment));
      const cityTokens = cityHeadIsoTokens(segment);
      for (const token of stripWorkMode(segment).split(/[,;/|()\s-]+/)) {
        if (stateCodes.has(token) || cityTokens.has(token)) continue;
        if (/^[a-z]{2,3}$/.test(token) && !PROSE_WORD_CODES.has(token)) {
          const name = fold(countryNameFromIso(token));
          const c = COUNTRY_NAMES.find(c => c.name === name);
          if (c) found.add(c.code);
        }
      }
    }
  }
  return found;
};
const withoutTrailingHybrid = (segment) => segment.replace(/\s*\(hybrid\)\s*$/, '');
const isoCountryCode = (token) => {
  const name = fold(countryNameFromIso(token));
  return COUNTRY_NAMES.find(country => country.name === name)?.code || '';
};
// Without Georgia, which is also a country: "Tbilisi, Georgia" looks like a US place. Read late, see the import.
let usStateNames;
const usStateName = (name) => (usStateNames ??= new Set(USPS_STATES.map(([state]) => state).filter(state => state !== 'georgia'))).has(name);
// In a list a value is a country as a whole, so "in" and "no" are India and Norway here, not words.
const countryValue = value => fold(countryNameFromIso(value)) || value;

// CLDR also names aggregates and regions. Only assigned countries count, and Kosovo (XK).
const COUNTRY_KEYWORD_CODES = new Set([...Object.values(ALPHA3_TO_ALPHA2), 'XK']);

/** An assigned country code or Kosovo, not EU or UN.
 * @param {string} code
 */
export function isAssignedCountryCode(code) {
  return COUNTRY_KEYWORD_CODES.has(code);
}

/** Exact country name, alias or ISO token in a config list, not a city or region.
 * @param {unknown} value
 */
export function isCountryKeyword(value) {
  const name = countryValue(fold(value));
  return COUNTRY_NAMES.some(country => COUNTRY_KEYWORD_CODES.has(country.code) && country.name === name)
    || COUNTRY_ALIASES.some(country => country.name === name);
}

/** Display name of an exact country name, alias or ISO code ("USA" -> "United States"), or ''.
 * @param {unknown} value
 */
export function canonicalCountryName(value) {
  if (!isCountryKeyword(value)) return '';
  const name = countryValue(fold(value));
  const found = [...COUNTRY_NAMES, ...COUNTRY_ALIASES].find(country => country.name === name);
  return found ? countryName(found.code) : '';
}

// "Remote" says nothing about where, so location text is read against the home countries of the person's lists: "Remote (Hong
// Kong)" does not pass a US list. Cities that are also US places (London, Paris, Dublin) are in AMBIGUOUS_CITIES and
// count only without a US mark in the same text.
const PLACE_ALIASES = [
  ['TW', 'taiwan'], ['KR', 'korea'], ['RU', 'russia'], ['VN', 'vietnam'], ['GB', 'scotland'], ['GB', 'wales'],
  ['CA', 'toronto'], ['CA', 'vancouver'], ['CA', 'montreal'], ['CA', 'ottawa'], ['CA', 'calgary'], ['IN', 'bangalore'], ['IN', 'bengaluru'], ['IN', 'hyderabad'], ['IN', 'mumbai'], ['IN', 'pune'], ['IN', 'delhi'], ['IN', 'gurgaon'], ['IN', 'gurugram'], ['IN', 'chennai'], ['IN', 'noida'], ['IN', 'kolkata'],
  ['JP', 'tokyo'], ['AU', 'sydney'], ['AU', 'melbourne'], ['NL', 'amsterdam'], ['ES', 'madrid'], ['PL', 'warsaw'], ['PL', 'krakow'], ['PH', 'manila'], ['CN', 'shanghai'], ['CN', 'beijing'], ['CN', 'shenzhen'], ['KR', 'seoul'], ['IL', 'tel aviv'], ['MX', 'mexico city'], ['BR', 'sao paulo'], ['AR', 'buenos aires'],
  ['AE', 'dubai'], ['CH', 'zurich'], ['DE', 'munich'], ['SE', 'stockholm'], ['PT', 'lisbon'], ['CZ', 'prague'], ['HU', 'budapest'], ['RO', 'bucharest'], ['MY', 'kuala lumpur'], ['ID', 'jakarta'], ['TH', 'bangkok'],
];
// Cities in the language of the board.
PLACE_ALIASES.push(
  ...Object.entries({
    DE: 'munchen|koln|nurnberg|hannover|frankfurt am main|dusseldorf',
    AT: 'wien|salzburg|graz|innsbruck',
    CH: 'genf|geneve|zurigo',
    CZ: 'praha|prag|praga',
    PL: 'warszawa|warschau|krakau|wroclaw|gdansk|poznan',
    PT: 'lisboa|lisbonne|lissabon',
    IT: 'milano|mailand|torino|firenze|napoli|bologna',
    DK: 'kobenhavn|kopenhagen',
    BE: 'brussel|bruxelles|brussels|brussel|antwerpen|anvers',
    SE: 'goteborg|gothenburg',
    NL: 'den haag|utrecht|eindhoven',
    ES: 'sevilla',
  }).flatMap(([code, names]) => names.split('|').map((name) => [code, name])),
);
const AMBIGUOUS_CITIES = [['GB', 'london'], ['FR', 'paris'], ['IE', 'dublin'], ['DE', 'berlin'], ['GB', 'manchester'], ['GB', 'birmingham'], ['GB', 'cambridge'], ['AU', 'perth'], ['AU CA', 'victoria'], ['AT', 'vienna'], ['IT', 'rome'], ['RU', 'moscow'], ['PE', 'lima'], ['EG', 'cairo'], ['GR', 'athens']]
  .map(([codes, name]) => ({ name, codes: codes.split(' '), match: word(name) }));
const PLACES = [...COUNTRY_NAMES, ...COUNTRY_ALIASES].map(c => ({ codes: [c.code], match: c.match }))
  .concat(PLACE_ALIASES.map(([code, name]) => ({ codes: [code], match: word(name) })));
// The known cities of a country in every spelling: "Muenchen" and "Munchen" are Munich too.
const citySpellings = (code) => [...new Set(PLACE_ALIASES.filter(([c]) => c === code)
  .flatMap(([, name]) => locationNameVariants(name)).map(name => escape(fold(name))))].join('|');
// The known cities of each country with its own code right behind: "Pune, IN". In "Pune or Indianapolis, IN" the IN belongs to Indianapolis.
const CITY_BEFORE_OWN_CODE = new Map([...new Set(PLACE_ALIASES.map(([code]) => code))].map((code) => {
  const cities = citySpellings(code);
  const own = `(?:\\s*,\\s*|\\s+)${code.toLowerCase()}(?![\\p{L}\\p{N}])`;
  return [code, new RegExp(`(?<![\\p{L}\\p{N}])(${cities})(?:${own})+`, 'gu')];
}));

// Each well-known city under every spelling. `alone` says that the bare name can only be this one: "Berlin" can be in Connecticut.
// Victoria is left out, because it is also a state.
const CITY_BY_NAME = new Map([
  ...PLACE_ALIASES.map(([code, name]) => ({ code, name, alone: true })),
  ...AMBIGUOUS_CITIES.filter(({ codes }) => codes.length === 1).map(({ name, codes: [code] }) => ({ code, name, alone: false })),
].flatMap(({ code, name, alone }) => locationNameVariants(name).map((spelling) => [fold(spelling), Object.freeze({ code, name: fold(placeName(name)), alone })])));

/** The well-known city with this name, in any spelling. */
export const knownCity = (name) => CITY_BY_NAME.get(fold(name));

/**
 * The location without a two-letter code that is the country of the known city right before it: the IN of "Pune, IN" is
 * India, not Indiana. Only that code goes, so "Pune, IN/Indianapolis, IN" keeps Indiana. Names that US towns share are
 * not on the list: "Ontario, CA" and "Malta, MT" keep their state.
 * @param {string} location - one or more places, any case
 * @param {string} code - the two-letter code, any case
 * @returns {string} the folded text without those codes, or the input unchanged when it has none
 */
export function withoutCityCountryCode(location, code) {
  const pairs = CITY_BEFORE_OWN_CODE.get(code.toUpperCase());
  if (!pairs) return location;
  const text = fold(location);
  const rest = text.replace(pairs, '$1');
  return rest === text ? location : rest;
}

// The known cities of each country, anywhere in a place: "chennai, tn" for IN.
const CITIES_OF_COUNTRY = new Map([...new Set(PLACE_ALIASES.map(([code]) => code))].map((code) => {
  const cities = citySpellings(code);
  return [code, new RegExp(`(?<![\\p{L}\\p{N}])(?:${cities})(?![\\p{L}\\p{N}])`, 'u')];
}));
// Region codes before a country code that is also a US state ("Toronto, ON, CA"), without those that US places use too:
// "Remote - NY, DC, CA" is in the US.
const SLOT_REGIONS = new Map(Object.entries({
  CA: 'ab bc mb nb nl ns nt nu on pe qc sk yt',
  DE: 'bw by be bb hb hh he mv ni nw rp sl sn st sh th',
  IN: 'an ap br cg ch dl dn gj hp hr jh jk ka kl ld mh ml mz od pb py rj sk tg ts tr up uk wb',
}).map(([country, regions]) => [country, new Set(regions.split(' '))]));
// A postcode alone: digits, or the Canadian ("M5V 2T6") or British ("SW1A 1AA") shape.
const POSTCODE_PART = /^\s*(?:\d[\d -]{2,9}|[a-z]\d[a-z] ?\d[a-z]\d|[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2})\s*$/i;
// Is IN, CA, DE or IL at the end of a place really the country? Yes after a region of that country or a known city of it.
function foreignSlotEvidence(slot, code) {
  // Without its work mode "600001 (Hybrid)" is a postcode too.
  const head = slot.head.split(',').filter((part) => {
    const bare = withoutWorkModeWords(part);
    return bare && !POSTCODE_PART.test(bare);
  });
  const region = withoutWorkModeWords(head.at(-1) ?? '');
  if (SLOT_REGIONS.get(code)?.has(region)) return true;
  // "Vancouver, WA, 98660, CA" is in the US. "Chennai, TN, IN" is not, because TN is also Tamil Nadu.
  if (USPS_STATE_CODES.has(region) && !REGIONS_LIKE_US_STATES.get(code)?.has(region)) return false;
  if (usStateName(region)) return false;
  // Only the city and its region, the two parts before the code: "Vancouver, WA, San Francisco, CA" names a US Vancouver.
  return CITIES_OF_COUNTRY.get(code)?.test(fold(head.slice(-2).join(','))) ?? false;
}
// The country of a place that is only a city and a code: "Paris, FR", "London, UK". Not when the code is also a region:
// "St. John's, NL", "Adelaide, SA", and "Berlin, BE", which is the city's own state. CITY_BEFORE_OWN_CODE reads "Amsterdam, NL".
// A work mode can stand for the city ("Remote, FR"), but not after a dash: "Australia - Remote, VC" is Victoria.
// "Remote, US" is left to scan.mjs, which knows the work mode of the posting.
function cityCountryCode(segment, afterDash) {
  const written = segment.split(',');
  const parts = written.filter((part) => withoutWorkModeWords(part));
  const workModeOnly = parts.length === 1 && withoutWorkModeWords(written[0]) === '' && written[0].trim() !== '';
  if (parts.length !== 2 && (!workModeOnly || afterDash)) return '';
  const token = withoutWorkModeWords(parts.at(-1));
  if (!/^[a-z]{2}$/.test(token) || USPS_STATE_CODES.has(token)) return '';
  const code = token === 'uk' ? 'GB' : token.toUpperCase();
  if (!isAssignedCountryCode(code) || SLOT_REGIONS.get('CA').has(token) || token === 'sa') return '';
  if (workModeOnly) return code === 'US' ? '' : code;
  const city = fold(parts[0]);
  for (const [country, regions] of SLOT_REGIONS) {
    if (regions.has(token) && (CITIES_OF_COUNTRY.get(country).test(city)
      || AMBIGUOUS_CITIES.some(c => c.codes.includes(country) && c.match.test(city)))) return '';
  }
  return code;
}
/**
 * The countries that the places of a location end in without their name: "Ottawa, ON, CAN", "Bengaluru, KA, IN", "Paris, FR",
 * "Pune, IN". The entry "India" of a location_filter is read against these. A US state code is no country, so one that is
 * both needs more in the same place (foreignSlotEvidence): US boards also write "Seattle, WA, San Francisco, CA".
 * @param {unknown} location
 * @returns {string[]}
 */
export function placeCountryCodes(location) {
  if (typeof location !== 'string') return [];
  const codes = new Set(trailingCountryCodes(location));
  // A dash with spaces ends a place too: "Toronto, ON, CA - Austin, TX" is two.
  const pieces = location.split(/([;·|/]|\s(?:or|and|&)\s|\s[–—-]\s)/);
  for (let i = 0; i < pieces.length; i += 2) {
    const segment = pieces[i];
    const slot = countrySlot(segment);
    if (!slot) {
      const code = cityCountryCode(segment, /[–—-]/.test(pieces[i - 1] ?? ''));
      if (code) codes.add(code);
      continue;
    }
    const code = slot.code === 'uk' ? 'GB' : slot.code.toUpperCase();
    if (!isAssignedCountryCode(code)) continue;
    if (USPS_STATE_CODES.has(slot.code) && !foreignSlotEvidence(slot, code)) continue;
    codes.add(code);
  }
  const text = fold(location);
  for (const [code, cities] of CITY_BEFORE_OWN_CODE) {
    if (text.search(cities) !== -1) codes.add(code);
  }
  return [...codes];
}
// "MI, Italy" or "WA 6000, Australia" at the end of a place: a region, its postcode if there is one, and the country.
// A "/" needs spaces around it, as in TRAILING_ALPHA3. No two parts match the same spaces, so a long run of them stays cheap.
const REGION_BEFORE_COUNTRY = /,\s*(\p{L}{2})(?:\s+\d[\d-]{3,8})?(\s*,\s*(\p{L}(?:[^,;·|/()\s]|\s(?![–—-]\s))*))(?=[;·|()]|\s[–—-]\s|(?<=\s)\/\s|$)/gu;
// Regions of other countries that are also US state codes (ISO 3166-2, and India's older CT, OR and UT). Any other pair is
// two places and keeps its state: "Boston, MA, Germany".
const REGIONS_LIKE_US_STATES = new Map(Object.entries({
  AU: 'wa',
  BR: 'al ma ms mt pa sc',
  IE: 'co ky mn mo',
  IN: 'ar ct ga la mn or tn ut',
  IT: 'al ar ca co ct me mi mn mo ms mt or pa ri tn va vt',
}).map(([country, regions]) => [country, new Set(regions.split(' '))]));
// By name, alias and three-letter code, so that a lookup does not go through every country.
const REGIONS_BY_COUNTRY_NAME = new Map([
  ...[...COUNTRY_NAMES, ...COUNTRY_ALIASES].filter(c => c.name.length > 2).map(c => [c.name, c.code]),
  ...Object.entries(ALPHA3_TO_ALPHA2).map(([alpha3, code]) => [alpha3.toLowerCase(), code]),
].filter(([, code]) => REGIONS_LIKE_US_STATES.has(code)).map(([name, code]) => [name, REGIONS_LIKE_US_STATES.get(code)]));

/**
 * The location without a region code that its own country follows: the WA of "Perth, WA, Australia" is not Washington.
 * "Austin, TX, USA" keeps Texas.
 * @param {string} location - any case
 * @param {string} [mark] - put where each region was
 * @returns {string}
 */
export function withoutForeignRegionCode(location, mark = '') {
  return location.replace(REGION_BEFORE_COUNTRY, (all, region, rest, country) => (
    REGIONS_BY_COUNTRY_NAME.get(fold(country))?.has(region.toLowerCase()) ? mark + rest : all));
}

// The text without the cities before a foreign region: "Victoria Park, WA, Australia" is not in Canada, but the first place
// of "Victoria, BC · Cagliari, CA, Italy" is.
function withoutForeignRegionCities(text) {
  return withoutForeignRegionCode(text, '\0').split(/(?=[,;·|/])/).filter(piece => !piece.includes('\0')).join('');
}
// These regions never include the US or Canada.
const REGION_LABEL = /(?<![\p{L}\p{N}])(?:emea|apac|europe|latam)(?![\p{L}\p{N}])/u;
const NORTH_AMERICA = new Set(['US', 'CA']);
// A region in the person's list is wider than any list of home countries.
const REGION_KEYWORD = /^(?:eu|european union|europe|emea|apac|asia|africa|latam|(?:north|south|latin) america|worldwide|global|international)$/;
// "New Mexico", "New Jersey", "Georgia", "New South Wales" and "New England" contain the name of another place.
const US_STATE_NAMES_WITH_COUNTRY_WORD = /(?<![\p{L}\p{N}])(?:new mexico|new jersey|new south wales|new england|georgia)(?![\p{L}\p{N}])/gu;
const GEORGIA = /(?<![\p{L}\p{N}])georgia(?![\p{L}\p{N}])/u;
const US_MARKER = /(?<![\p{L}\p{N}])(?:united states(?: of america)?|usa|u\.s\.a?\.?|us)(?![\p{L}\p{N}])/u;

/**
 * The countries that keywords name as a whole: "Equatorial Guinea" is GQ and not GN. Two letters do not count, because US
 * lists use them for states.
 * @param {unknown} keywords
 * @returns {Set<string>}
 */
export function countryKeywordCodes(keywords) {
  const names = new Set(list(keywords).filter(v => !/^[a-z]{2}$/.test(v)).map(countryValue));
  return new Set([...COUNTRY_NAMES, ...COUNTRY_ALIASES].filter(c => names.has(c.name)).map(c => c.code));
}

/**
 * The home countries in a keyword list. A US state name counts as the US. Of the two-letter entries only "UK" and "US"
 * count: "IL" is Illinois there, not Israel. A region in the list gives an empty set, which turns the home check off.
 * @param {unknown} keywords
 * @param {Set<string>} usStateNames
 * @returns {Set<string>}
 */
export function homeCountryCodes(keywords, usStateNames = new Set()) {
  const values = list(keywords);
  if (values.some(v => REGION_KEYWORD.test(v))) return new Set();
  const codes = new Set(values.filter(v => !/^(?!uk$|us$)[a-z]{2}$/.test(v) && isCountryKeyword(v)).flatMap(v => [...countries(countryValue(v))]));
  if (values.some(v => usStateNames.has(v))) codes.add('US');
  return codes;
}

/**
 * A Workday link says "austin tx", without the comma that marks a state. This puts it back, but not before a code that is
 * also a country: "bangalore in" stays India.
 * @param {string} hint folded URL location hint
 * @returns {string}
 */
export function withUsStateComma(hint) {
  return hint.replace(/^(.*\S)\s([a-z]{2})$/, (whole, head, code) =>
    USPS_STATE_CODES.has(code) && !isAssignedCountryCode(code.toUpperCase()) ? `${head}, ${code}` : whole);
}

// What is left of a place part once its work mode goes: "IN (Remote)" is "in", "Hybrid" is "".
const withoutWorkModeWords = (part) => stripWorkMode(fold(part)).replace(/[()[\]|/-]+/g, ' ').trim();

/**
 * The country code that ends one place, and the text before it: "Bengaluru, Karnataka, IN" is not Indiana.
 * - It has two parts before it, or one that ends in a state code ("Perth WA, AU").
 * - It is not a state that is no country ("Downtown, Austin, TX"), DC, or a second state ("LA, CA", "Brooklyn, NY, NY").
 * - A part that is only a work mode does not count, wherever it stands ("Toronto, ON, CA (Hybrid)").
 * @param {string} place - one place, any case
 * @returns {{code: string, head: string} | null} the code in lower case and the place before it, or null without one
 */
export function countrySlot(place) {
  const text = String(place);
  if (!text.includes(',')) return null;
  // scan.mjs asks once for each of about 50 state codes, so recent answers are kept.
  if (COUNTRY_SLOTS.has(text)) return COUNTRY_SLOTS.get(text);
  if (COUNTRY_SLOTS.size >= 2000) COUNTRY_SLOTS.clear();
  const slot = readCountrySlot(text);
  COUNTRY_SLOTS.set(text, slot);
  return slot;
}
const COUNTRY_SLOTS = new Map();
// The US state codes that are no country's, and DC. Any other code stays a slot, so "Modena, MO, EU" is not in Missouri.
const US_ONLY_CODES = new Set([...USPS_STATE_CODES, 'dc'].filter(code => !isAssignedCountryCode(code.toUpperCase())));
function readCountrySlot(place) {
  const parts = place.split(',').filter((part) => withoutWorkModeWords(part));
  const code = parts.length >= 2 ? withoutWorkModeWords(parts.at(-1)) : '';
  if (!/^\p{L}{2}$/u.test(code) || US_ONLY_CODES.has(code)) return null;
  if (parts.length === 2) {
    const cityTail = /(?:^|[^\p{L}\p{M}\p{N}])(\p{L}{2})\s*$/u.exec(parts[0]);
    if (!cityTail || !USPS_STATE_CODES.has(cityTail[1].toLowerCase()) || USPS_STATE_CODES.has(code)) return null;
  } else if (USPS_STATE_CODES.has(code) && parts.at(-2).trim().toLowerCase() === code) {
    return null;
  }
  return Object.freeze({ code, head: parts.slice(0, -1).join(',') });
}

/**
 * @param {unknown} location
 * @param {Set<string>} home ISO codes from homeCountryCodes
 * @param {boolean | ((segment: string) => boolean)} namesUsState whether the
 *   caller found a US state name, or a test run on each `;` segment
 * @returns {boolean} whether the text names a place and none of them is home.
 */
export function namesPlaceOutsideHome(location, home, namesUsState = false) {
  const named = placesNamed(location, home, namesUsState);
  return named.length > 0 && !named.some(codes => codes.some(code => home.has(code)));
}

/**
 * Whether the text names the home country, or one of its known cities with nothing beside it that is somewhere else:
 * "Bangalore" and "Manchester, UK", but not "Birmingham, Alabama", "London, Ontario" or "Non-UK".
 * @param {string} location
 * @param {Set<string>} home ISO codes from homeCountryCodes
 * @param {(segment: string) => boolean} namesUsState
 */
export function namesHome(location, home, namesUsState) {
  if (!home.size) return false;
  const text = fold(location).replace(/\bnew york\b/g, ' '); // "London, New York" is two cities
  if (/\b(?:non|not|no|except|excluding|excl|outside)\b/.test(text)) return false;
  if ([...countries(text.replace(US_STATE_NAMES_WITH_COUNTRY_WORD, ' '))].some(code => home.has(code))) return true;
  const places = text.split(/[;|/·]|\s(?:or|and|&)\s/).filter(withoutWorkModeWords);
  return places.some(place => {
    if (!home.has('CA') && /\bontario\b|,\s*on\b/.test(place)) return false;
    const named = placesNamed(place, home, namesUsState);
    // Beside other places, a lone "CA" is more often California than Canada.
    return named.length > 0 && named.every(codes => codes.some(code => home.has(code)) && !(places.length > 1 && codes.includes('US')));
  });
}

const sharedCities = new Set(AMBIGUOUS_CITIES.map(({ codes }) => codes));
/**
 * Whether a place is in a country: `false` when the text names another one, and `null` when it does not say, as in
 * "Porto", which is on no list here, and in "Dublin" or "Georgia", which can be in two. "Dublin, Ireland" does say.
 * @param {string} location
 * @param {Set<string>} country its ISO codes from homeCountryCodes
 * @returns {boolean | null}
 */
export function isPlaceIn(location, country) {
  const namesUsState = (segment) => segment.split(',').some(part => usStateName(part.trim()));
  const told = location.split(/[;|/·]|\sor\s/i).filter(withoutWorkModeWords).map(place => {
    const named = [...placeCountryCodes(place).map(code => [code]), ...placesNamed(place, country, namesUsState), ...(/\bontario\b|,\s*on\s*(?:,|$)/i.test(place) ? [['CA']] : [])];
    const sure = named.filter(codes => codes.length === 1 && !sharedCities.has(codes));
    return sure.length ? sure.every(([code]) => country.has(code)) : null;
  });
  return told.includes(false) ? false : told.length > 0 && !told.includes(null) ? true : null;
}

const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE';
const EUROPE = `${EU} AD AL BA BY CH GB GE IS LI MC MD ME MK NO RS RU SM TR UA VA XK`;
const AFRICA = 'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG EH ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW';
const MIDDLE_EAST = 'AE BH CY EG IL IQ IR JO KW LB OM PS QA SA SY TR YE';
const ASIA = 'AF AM AZ BD BN BT CN GE HK ID IN JP KG KH KP KR KZ LA LK MM MN MO MV MY NP PH PK SG TH TJ TL TM TW UZ VN';
const SOUTH_AMERICA = 'AR BO BR CL CO EC GY PE PY SR UY VE';
const LATIN_AMERICA = `${SOUTH_AMERICA} CR CU DO GT HN MX NI PA PR SV`;
/** The countries in each region that a remote job is open to, in the words job posts use. */
const REGION_COUNTRIES = new Map(Object.entries({
  eu: EU, 'european union': EU, europe: EUROPE, emea: `${EUROPE} ${AFRICA} ${MIDDLE_EAST}`,
  africa: AFRICA, 'middle east': MIDDLE_EAST, mena: `${MIDDLE_EAST} DZ LY MA TN`,
  asia: ASIA, apac: `${ASIA} AU NZ FJ PG`, 'asia pacific': `${ASIA} AU NZ FJ PG`,
  'south america': SOUTH_AMERICA, latam: LATIN_AMERICA, 'latin america': LATIN_AMERICA,
  'north america': 'US CA MX', americas: `US CA ${LATIN_AMERICA}`, 'the americas': `US CA ${LATIN_AMERICA}`,
  dach: 'DE AT CH', nordics: 'DK FI IS NO SE',
}).map(([region, codes]) => [region, new Set(codes.split(' '))]));

/**
 * Whether a label says no more than "remote", or names only regions and the home country is in one of them:
 * "Remote", "Remoto", "Anywhere", "Remote - EMEA", "LATAM or Europe". "Remote - Canada" and "Hybrid, Europe" say more.
 * @param {unknown} label
 * @param {Set<string>} home ISO codes from homeCountryCodes
 */
export function isRemoteAtHome(label, home) {
  const text = fold(label);
  if (!text || OFFICE.test(text) || NOT_REMOTE.test(text)) return false;
  const parts = stripWorkMode(text).replace(/asia-pacific/g, 'asia pacific').split(/[()[\],;:|/·&\u2013\u2014-]+|\s(?:or|and)\s|\b(?:only|fully|anywhere(?: in the world)?)\b|100%/).map(part => part.trim()).filter(Boolean);
  if (!parts.length) return REMOTE.test(text) || /\banywhere\b/.test(text);
  return parts.every(part => REGION_COUNTRIES.has(part)) && parts.some(part => [...home].some(code => REGION_COUNTRIES.get(part).has(code)));
}

/** Each place the text names, as the ISO codes it can stand for. Empty without a home country, because there is nothing to compare. */
function placesNamed(location, home, namesUsState) {
  if (!home.size) return [];
  const text = fold(location);
  if (!text) return [];
  const named = trailingCountryCodes(location).map(code => [code]);
  // A US marker in one `;` segment must not hide a city named in another.
  for (const segment of text.split(';')) {
    // "Georgia" is the country or the state: foreign to a German home, home to a US one.
    if (GEORGIA.test(segment)) named.push(['GE', 'US']);
    const part = segment.replace(US_STATE_NAMES_WITH_COUNTRY_WORD, ' ');
    const ownRegions = withoutForeignRegionCode(part);
    // "Toronto, ON, CA" ends in its country, so its CA is Canada, its region is no US state, and "London, ON, CA" is not in England.
    // Places joined by "or", "and" or "&" are read one by one: the CA of "Toronto, Canada or San Francisco, CA" is California.
    // A known city's own code goes first, as in scan.mjs.
    const pieces = part.split(/([·|/]|\s(?:or|and|&)\s)/);
    const cityPieces = [...pieces];
    for (let i = 0; i < pieces.length; i += 2) {
      const place = pieces[i];
      const slot = countrySlot(place);
      if (!slot || slot.code === 'us' || !countrySlot(withoutCityCountryCode(place, slot.code))) continue;
      const code = isoCountryCode(slot.code);
      pieces[i] = stripWorkMode(slot.head).replace(/[\s()[\]\u2013\u2014-]+$/u, '').replace(/,\s*\p{L}{2}\s*$/u, '');
      // The country rules out the city it ends ("London, Middlesex County, ON, CA"), but not a place before a dash ("London -
      // Paris, Île-de-France, FR"). Two dashes are no such boundary: one before a work mode ("Madrid, MD - Remote, ES"), and one
      // between a region and its country ("London, ON - Canada, Ontario, CA"). A code that is no country ("Berlin, BE, EU") rules out nothing.
      if (!code) continue;
      named.push([code]);
      const before = [...slot.head.matchAll(/\s-\s/g)]
        .filter((m) => {
          const rest = slot.head.slice(m.index + m[0].length).split(/\s-\s/)[0];
          const first = rest.split(',')[0];
          if (!withoutWorkModeWords(first)) return false;
          if (!countryOnlyPiece(first)) return true;
          if (rest === first) return false;
          const prefix = slot.head.slice(0, m.index).split(',').map(withoutWorkModeWords).filter(Boolean);
          const region = prefix.length >= 2 && /^\p{L}{2}$/u.test(prefix.at(-1)) ? prefix.at(-1) : '';
          return !region || countryOnlyPiece(region);
        }).at(-1);
      cityPieces[i] = before ? slot.head.slice(0, before.index) : '';
    }
    const stateText = pieces.join('');
    const stateRegions = withoutForeignRegionCode(stateText);
    // After a foreign region, "aus" in lower case is a country code too.
    if (ownRegions !== part) named.push(...trailingCountryCodes(part.toUpperCase()).map(code => [code]));
    named.push(...PLACES.filter(p => p.match.test(part)).map(p => p.codes));
    // "Remote (FR)": a lone ISO code next to the work mode names that country.
    // "Remote (CA)" is California or Canada, so a USPS code also counts as the US.
    const lone = stripWorkMode(part).replace(/[()[\],:|/\u2013\u2014-]+/g, ' ').trim();
    const loneCode = /^[a-z]{2}$/.test(lone) && isAssignedCountryCode(lone.toUpperCase()) ? isoCountryCode(lone) : '';
    if (loneCode) named.push(USPS_STATE_CODES.has(lone) ? [loneCode, 'US'] : [loneCode]);
    // "Bremen, DE" stays Germany for a German home; elsewhere ", DE" is Delaware.
    const usStateCode = [...USPS_STATE_CODES].some(code => !home.has(isoCountryCode(code))
      && new RegExp(`,\\s*${code}(?![\\p{L}\\p{N}])`, 'u').test(withoutCityCountryCode(stateRegions, code)));
    const usState = typeof namesUsState === 'function' ? namesUsState(segment) : namesUsState;
    if (usState || usStateCode || US_MARKER.test(part)) named.push(['US']);
    else {
      const cities = withoutForeignRegionCities(cityPieces.join(''));
      named.push(...AMBIGUOUS_CITIES.filter(p => p.match.test(cities)).map(p => p.codes));
    }
  }
  if (REGION_LABEL.test(text) && [...home].every(code => NORTH_AMERICA.has(code))) named.push([]);
  return named;
}
