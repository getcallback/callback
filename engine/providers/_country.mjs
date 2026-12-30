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
// "Coventry (GB); Bradford (GB)". A code that is also a US state is left out: "Remote (CA)" is California or Canada. So is US, because "Remote (US) hybrid" is no remote job.
const BRACKETED_ALPHA2 = /\p{L}\s*\(([A-Z]{2})\)/gu;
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
  return [
    ...[...location.matchAll(TRAILING_ALPHA3)].map(([, code]) => code)
      .filter(code => !ALPHA3_SKIPPED.has(code) && Object.hasOwn(ALPHA3_TO_ALPHA2, code)).map(code => ALPHA3_TO_ALPHA2[code]),
    ...[...location.matchAll(BRACKETED_ALPHA2)].map(([, code]) => code)
      .filter(code => code !== 'US' && !USPS_STATE_CODES.has(code.toLowerCase()) && isAssignedCountryCode(code)).map(isoCountryCode),
  ];
}

const fold = (v) => typeof v === 'string' ? v.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim() : '';
const list = (v) => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(fold) : [];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(s)}(?![\\p{L}\\p{N}])`, 'u');
// A pattern is made when a text first needs it: one takes most of a millisecond, there are some 900, and every part of Callback loads this file.
const once = (make) => { const made = new Map(); return (name) => made.has(name) ? made.get(name) : made.set(name, make(name)).get(name); };
const matchOf = once(word);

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
  if (name && name !== 'Unknown Region' && !['EU', 'EZ', 'UN'].includes(code)) COUNTRY_NAMES.push({ code, name: fold(name) });
}
const COUNTRY_ALIASES = [
  ['US', 'usa'], ['US', 'u.s.'], ['US', 'u.s.a.'], ['US', 'united states of america'],
  ['GB', 'uk'], ['GB', 'u.k.'], ['GB', 'great britain'], ['GB', 'england'],
  ['ES', 'espana'], ['ES', 'esp'],
  // The everyday English name, where CLDR has a long or a local one ("Türkiye", "Hong Kong SAR China").
  ['TR', 'turkey'], ['CZ', 'czech republic'], ['CI', 'ivory coast'], ['AE', 'uae'], ['HK', 'hong kong'], ['MO', 'macau'], ['MO', 'macao'], ['PS', 'palestine'], ['MM', 'myanmar'], ['MM', 'burma'], ['VN', 'viet nam'], ['SZ', 'swaziland'], ['CD', 'democratic republic of the congo'], ['CD', 'dr congo'], ['CD', 'drc'], ['CG', 'republic of the congo'], ['CG', 'congo republic'],
  ['CV', 'cabo verde'], ['TL', 'east timor'], ['KR', 'korea'], ['KR', 'republic of korea'], ['RU', 'russian federation'], ['SK', 'slovak republic'], ['IE', 'republic of ireland'], ['GB', 'northern ireland'], ['GB', 'britain'], ['BA', 'bosnia'], ['MK', 'macedonia'], ['TT', 'trinidad'], ['CN', "people's republic of china"],
  // The country in the language of the board, without accents. Words that are also everyday words or US places are left out.
  ...Object.entries({
    DE: 'deutschland|norddeutschland|suddeutschland|ostdeutschland|westdeutschland|deutschlandweit|bundesweit|allemagne|alemania|germania|duitsland|tyskland|niemcy|alemanha',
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
].map(([code, name]) => ({ code, name }));
const USPS_STATE_CODES = new Set(['al', 'ak', 'az', 'ar', 'ca', 'co', 'ct', 'de', 'fl', 'ga', 'hi', 'id', 'il', 'in', 'ia', 'ks', 'ky', 'la', 'me', 'md', 'ma', 'mi', 'mn', 'ms', 'mo', 'mt', 'ne', 'nv', 'nh', 'nj', 'nm', 'ny', 'nc', 'nd', 'oh', 'ok', 'or', 'pa', 'ri', 'sc', 'sd', 'tn', 'tx', 'ut', 'vt', 'va', 'wa', 'wv', 'wi', 'wy']);
const US_COUNTRY_PLACE_TOKENS = new Set(['us', 'usa', 'u.s.', 'u.s.a.', 'united states', 'united states of america']);
const countryOnlyPiece = (piece) => {
  const text = fold(piece).replace(/(\S)\s*\([^()]*\)\s*$/, '$1').replace(/^\(|\)$/g, '').trim();
  if (!text) return false;
  if (US_COUNTRY_PLACE_TOKENS.has(text)) return true;
  if ([...COUNTRY_NAMES, ...COUNTRY_ALIASES].some(country => country.name === text)) return true;
  return /^[a-z]{2,3}$/.test(text) && Boolean(fold(countryNameFromIso(text)));
};
// Remote work in German, Spanish, French, Italian, Portuguese, Dutch, Swedish and Polish, without accents.
// "à distance" is left out, because without its accent it reads as English.
const REMOTE_LOCAL = 'remoto|trabajo remoto|trabalho remoto|home ?office|telearbeit|teletravail|teletrabajo|teletrabalho|lavoro da remoto|da remoto|thuiswerk|op afstand|distansarbete|hemarbete|pa distans|praca zdalna|zdalnie';
// Partly remote is hybrid work ("télétravail partiel", "teilweise Homeoffice"), so it counts as an office.
const OFFICE_LOCAL = 'hybride|hibrido|ibrido|hybrydowa|hybrydowo|hybridarbete|teilweise home ?office|teletravail partiel|teletrabajo parcial|teletrabalho parcial|lavoro parziale da remoto|thuiswerk deels|delvis distansarbete|vor ort|presencial|sur site|sur place|presentiel|in sede|in presenza|op locatie|pa plats|stacjonarnie';
// "Home based - Worldwide" is how some Greenhouse boards (Canonical) name a remote job. "Office based" stays an office.
const REMOTE_WORDS = `remote(?:[ -]first)?|wfh|telecommut(?:e|ing)|work(?:ing)? from (?:home|anywhere)|home[ -]?(?:based|working)|distributed|virtual|${REMOTE_LOCAL}`;
const OFFICE_WORDS = `hybrid|on[ -]?site|in[ -]?office|office[ -]?based|${OFFICE_LOCAL}`;
const REMOTE = new RegExp(String.raw`\b(?:${REMOTE_WORDS})\b`);
// The words of a work mode can read as a country code: "på distans" folds to "pa distans", and PA is Panama.
const WORK_MODE_PHRASE = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${REMOTE_WORDS}|${OFFICE_WORDS})(?![\p{L}\p{N}])`, 'gu');
const stripWorkMode = (text) => text.replace(WORK_MODE_PHRASE, ' ').replace(/\s+/g, ' ').trim();
const NOT_REMOTE = new RegExp(String.raw`\b(?:non|not|no|nao|sem|nicht|kein|keine|ohne|sin|sans|senza|niet|geen|zonder|inte|utan|nie|bez)[^a-z]*(?:remote|${REMOTE_LOCAL})\b`);
const OFFICE = new RegExp(String.raw`\b(?:${OFFICE_WORDS})\b`);

// A text is held only against the names whose first word it has: there are some 900 of them, and a scan asks for every label.
const FIRST_WORD = /[\p{L}\p{N}]+/gu;
const finder = (entries) => {
  const byWord = Map.groupBy(entries, ({ name }) => name.match(FIRST_WORD)[0]);
  return (text) => {
    const found = [...new Set(text.match(FIRST_WORD))].flatMap((first) => byWord.get(first) ?? []).filter(({ name }) => matchOf(name).test(text));
    // What stands only inside a longer name does not count: "Northern Ireland" is not Ireland, and "Papua New Guinea" not Guinea.
    return found.length < 2 ? found : found.filter(({ name }) => {
      const longer = found.filter((other) => other.name !== name && other.name.includes(name));
      return !longer.length || matchOf(name).test(longer.reduce((rest, other) => rest.replace(new RegExp(matchOf(other.name), 'gu'), ' '), text));
    });
  };
};
const countriesIn = finder([...COUNTRY_NAMES, ...COUNTRY_ALIASES]);
const countries = (text) => new Set(countriesIn(text).map(c => c.code));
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
function isAssignedCountryCode(code) {
  return COUNTRY_KEYWORD_CODES.has(code);
}

/** The code of each country by every name it has here. One Map, because the names of thousands of companies are looked up in it word by word. */
const CODE_BY_NAME = new Map([...COUNTRY_NAMES, ...COUNTRY_ALIASES].filter(({ code }) => isAssignedCountryCode(code)).reverse().map(({ code, name }) => [name, code]));

/** Exact country name, alias or ISO token in a config list, not a city or region.
 * @param {unknown} value
 */
export const isCountryKeyword = (value) => countryCodeOf(value) !== '';

/** Display name of an exact country name, alias or ISO code ("USA" -> "United States"), or ''.
 * @param {unknown} value
 */
export function canonicalCountryName(value) {
  const code = countryCodeOf(value);
  return code && countryName(code);
}

/** Its two-letter code in use today ("Germany" -> "DE", never the old "DD"), or ''.
 * @param {unknown} value
 */
export function countryCodeOf(value) {
  return CODE_BY_NAME.get(countryValue(fold(value).replace(/^the /, ''))) ?? '';
}

// "Remote" says nothing about where, so location text is read against the home countries of the person's lists: "Remote (Hong
// Kong)" does not pass a US list. Cities that are also US places (London, Paris, Dublin) are in AMBIGUOUS_CITIES and
// count only without a US mark in the same text.
const PLACE_ALIASES = [
  ['TW', 'taiwan'], ['RU', 'russia'], ['VN', 'vietnam'], ['GB', 'scotland'], ['GB', 'wales'],
  ['CA', 'toronto'], ['CA', 'vancouver'], ['CA', 'montreal'], ['CA', 'ottawa'], ['CA', 'calgary'], ['IN', 'bangalore'], ['IN', 'bengaluru'], ['IN', 'hyderabad'], ['IN', 'mumbai'], ['IN', 'pune'], ['IN', 'delhi'], ['IN', 'gurgaon'], ['IN', 'gurugram'], ['IN', 'chennai'], ['IN', 'noida'], ['IN', 'kolkata'],
  ['JP', 'tokyo'], ['AU', 'sydney'], ['AU', 'melbourne'], ['NL', 'amsterdam'], ['ES', 'madrid'], ['PL', 'warsaw'], ['PL', 'krakow'], ['PH', 'manila'], ['CN', 'shanghai'], ['CN', 'beijing'], ['CN', 'shenzhen'], ['KR', 'seoul'], ['IL', 'tel aviv'], ['MX', 'mexico city'], ['BR', 'sao paulo'], ['AR', 'buenos aires'],
  ['AE', 'dubai'], ['CH', 'zurich'], ['DE', 'munich'], ['SE', 'stockholm'], ['PT', 'lisbon'], ['CZ', 'prague'], ['HU', 'budapest'], ['RO', 'bucharest'], ['MY', 'kuala lumpur'], ['ID', 'jakarta'], ['TH', 'bangkok'],
];
// Cities in the language of the board.
PLACE_ALIASES.push(
  ...Object.entries({
    DE: 'munchen|muenchen|koln|koeln|nurnberg|nuernberg|hannover|frankfurt|dusseldorf|duesseldorf|leipzig|karlsruhe|mannheim|dortmund|essen|bonn|darmstadt|aachen|freiburg|augsburg|regensburg|erlangen|walldorf|wolfsburg|bielefeld|wiesbaden|mainz|bochum|duisburg|munster|heilbronn|ingolstadt|saarbrucken|saarbruecken|paderborn|kassel|braunschweig|osnabruck|osnabrueck|oldenburg|rostock|chemnitz|erfurt|wurzburg|wuerzburg|wuppertal|kaiserslautern|konstanz|tubingen|tuebingen|gottingen|goettingen|magdeburg|lubeck|luebeck|koblenz|passau|ludwigshafen|garching|gelsenkirchen|monchengladbach|moenchengladbach|krefeld|oberhausen|hagen|hamm|leverkusen|solingen|herne|neuss|furth|fuerth|offenbach|pforzheim|reutlingen|trier|hildesheim|gutersloh|guetersloh|ludwigsburg|esslingen|boblingen|sindelfingen|friedrichshafen|cottbus|zwickau|schwerin|bremerhaven|salzgitter|hanau|giessen|gießen|marburg|eschborn|ismaning|ottobrunn|herzogenaurach|flensburg|weimar|bayreuth|bamberg|remscheid|aschheim|unterfohring',
    IN: 'ahmedabad|jaipur|kochi|cochin|coimbatore|indore|thiruvananthapuram|trivandrum|chandigarh|mohali|bhubaneswar|nagpur|mysuru|mysore|mangaluru|mangalore|vadodara|visakhapatnam|vizag|faridabad|ghaziabad|lucknow|thane|secunderabad|goa|blr|koramangala|indiranagar|electronic city|gachibowli|hitec city|powai|calcutta|bombay|madras|kozhikode|calicut|surat|bhopal|patna|ranchi|raipur|guwahati|kanpur|varanasi|nashik|aurangabad|madurai|tiruchirappalli|vijayawada|hubli|dehradun|udaipur|jodhpur|amritsar|ludhiana|gandhinagar|panaji|puducherry|pondicherry|jamshedpur|rajkot|greater noida|whitefield|hsr layout|marathahalli|bellandur|panchkula',
    AT: 'wien|salzburg|graz|innsbruck',
    CH: 'genf|geneve|zurigo',
    CZ: 'praha|prag|praga|brno|ostrava',
    PL: 'warszawa|warschau|krakau|wroclaw|gdansk|poznan|katowice|gliwice|szczecin|lublin',
    PT: 'lisboa|lisbonne|lissabon|braga|coimbra|aveiro',
    IT: 'milano|mailand|torino|firenze|napoli|bologna|genova|padova|modena|bergamo|trieste',
    DK: 'kobenhavn|kopenhagen|aarhus|odense|aalborg',
    BE: 'brussel|bruxelles|brussels|brussel|antwerpen|anvers|ghent|leuven',
    SE: 'goteborg|gothenburg|malmo|uppsala|linkoping|lund|vasteras',
    NL: 'den haag|utrecht|eindhoven|rotterdam|delft|leiden|groningen|nijmegen|tilburg|haarlem|hilversum|amersfoort|arnhem|maastricht|enschede|breda|apeldoorn',
    ES: 'sevilla|barcelona|malaga|bilbao|zaragoza',
    FR: 'lyon|marseille|toulouse|nantes|bordeaux|lille|rennes|grenoble|montpellier|strasbourg|sophia antipolis|la defense',
    GB: 'edinburgh|leeds|sheffield|nottingham|leicester|cardiff|milton keynes|liverpool',
    IE: 'galway|limerick',
    NO: 'oslo|trondheim|stavanger',
    FI: 'helsinki|espoo|tampere|oulu|turku|vantaa',
    EE: 'tallinn', LV: 'riga', LT: 'vilnius|kaunas', SK: 'bratislava|kosice', SI: 'ljubljana', HR: 'zagreb', RS: 'belgrade|beograd|novi sad', BG: 'sofia|plovdiv', UA: 'kyiv|kiev|lviv|kharkiv|odesa|dnipro', GE: 'tbilisi', TR: 'istanbul|ankara|izmir',
    CA: 'edmonton|winnipeg|mississauga|kitchener|saskatoon|burnaby|markham|gatineau|guelph', AU: 'brisbane|adelaide|canberra', NZ: 'auckland|wellington|christchurch',
    JP: 'osaka|kyoto|yokohama|fukuoka|nagoya|sapporo|東京|大阪|京都|横浜|福岡|名古屋', CN: 'hangzhou|guangzhou|chengdu|北京|上海|深圳|杭州|广州|suzhou|nanjing|wuhan|tianjin|dalian', VN: 'ho chi minh|hanoi|da nang|my tho', ID: 'bandung|batam|surabaya|yogyakarta', PH: 'cebu|makati|taguig|quezon city',
    IL: 'haifa|herzliya|jerusalem|ramat gan|petah tikva|rehovot|netanya|givatayim|beer sheva', AE: 'abu dhabi|sharjah', SA: 'riyadh|jeddah|dammam|khobar', QA: 'doha', PK: 'karachi|lahore|islamabad|rawalpindi', BD: 'dhaka|chittagong|chattogram', LK: 'colombo', NP: 'kathmandu', NG: 'lagos|abuja|ibadan|port harcourt', KE: 'nairobi|mombasa', GH: 'accra', ZA: 'cape town|johannesburg|pretoria|durban|stellenbosch',
    BR: 'rio de janeiro|belo horizonte|curitiba|florianopolis|campinas|recife|porto alegre|brasilia|fortaleza|goiania|joinville|osasco|barueri', MX: 'guadalajara|monterrey|queretaro|puebla|zapopan|tijuana', CO: 'bogota|medellin',
    KR: 'busan|pangyo', TW: 'taipei|hsinchu|taichung|kaohsiung', MY: 'penang|cyberjaya|petaling jaya|johor bahru', TH: 'chiang mai', KH: 'phnom penh', CY: 'nicosia|limassol|larnaca', AM: 'yerevan', AZ: 'baku', KZ: 'almaty|astana', UZ: 'tashkent', RO: 'cluj|iasi|timisoara|brasov', HU: 'debrecen', BA: 'sarajevo', MK: 'skopje', AL: 'tirana', MD: 'chisinau', GR: 'thessaloniki', MT: 'valletta|sliema', IS: 'reykjavik', MA: 'casablanca|rabat', TN: 'tunis', EG: 'giza', RW: 'kigali', UG: 'kampala', TZ: 'dar es salaam', ET: 'addis ababa', SN: 'dakar', CI: 'abidjan', JO: 'amman', LB: 'beirut', BH: 'manama', OM: 'muscat', UY: 'montevideo', EC: 'quito|guayaquil', PY: 'asuncion', DO: 'santo domingo', CR: 'heredia', AR: 'rosario',
  }).flatMap(([code, names]) => names.split('|').map((name) => [code, name])),
);
const AMBIGUOUS_CITIES = [['GB', 'london'], ['FR', 'paris'], ['IE', 'dublin'], ['DE', 'berlin'], ['DE', 'hamburg'], ['DE', 'stuttgart'], ['DE', 'dresden'], ['DE', 'bremen'], ['DE', 'heidelberg'], ['DE', 'potsdam'], ['DE', 'kiel'], ['DE', 'ulm'], ['DE', 'jena'], ['DE', 'halle'], ['DE', 'siegen'], ['GB', 'bristol'], ['GB', 'oxford'], ['GB', 'glasgow'], ['GB', 'reading'], ['GB', 'brighton'], ['GB', 'belfast'], ['GB', 'newcastle'], ['GB', 'york'], ['IE', 'cork'], ['ES', 'valencia'], ['CA', 'waterloo'], ['CA', 'halifax'], ['PT', 'porto'], ['CH', 'lausanne'], ['CH', 'basel'], ['CH', 'bern'], ['CH', 'lugano'], ['AT', 'linz'], ['PL', 'lodz'], ['GB', 'manchester'], ['GB', 'birmingham'], ['GB', 'cambridge'], ['AU', 'perth'], ['AU CA', 'victoria'], ['AT', 'vienna'], ['IT', 'rome'], ['RU', 'moscow'], ['PE', 'lima'], ['EG', 'cairo'], ['GR', 'athens'], ['CL DO', 'santiago']]
  .map(([codes, name]) => ({ name, codes: codes.split(' ') }));
// Some boards give only the state. It is no city: "Bengaluru, Karnataka" is one place, not two.
const STATES_ALONE = Object.entries({
  IN: 'karnataka|maharashtra|telangana|tamil nadu|kerala|haryana|gujarat|uttar pradesh|andhra pradesh|west bengal',
  DE: 'bayern|bavaria|baden-wurttemberg|nordrhein-westfalen|hessen',
  CA: 'quebec|british columbia|alberta|manitoba|saskatchewan|nova scotia', AU: 'nsw|new south wales|queensland|western australia|south australia|tasmania', // no New Brunswick, a town in New Jersey, and no Victoria
  ES: 'cataluna|catalunya|catalonia|andalucia', FR: 'ile-de-france|ile de france', IT: 'lombardia|lombardy', NL: 'noord-holland|zuid-holland', MX: 'jalisco|nuevo leon',
}).flatMap(([code, names]) => names.split('|').map((name) => [code, name]));
const placesIn = finder([...COUNTRY_NAMES, ...COUNTRY_ALIASES].map(c => ({ codes: [c.code], name: c.name }))
  .concat([...PLACE_ALIASES, ...STATES_ALONE].map(([code, name]) => ({ codes: [code], name }))));
const ambiguousIn = finder(AMBIGUOUS_CITIES);
// The same cities as others write them: "Cologne", "Geneva", "Saigon". Each speaks only for its own country, because "Naples" and "Florence" are also towns in the US.
const LISTED_CITIES = new Set([...PLACE_ALIASES.map(([, name]) => name), ...AMBIGUOUS_CITIES.map(({ name }) => name)]);
const OTHER_SPELLINGS = [...PLACE_ALIASES.map(([code, name]) => ({ codes: [code], name })), ...AMBIGUOUS_CITIES]
  .flatMap(({ codes, name }) => locationNameVariants(name).map(fold).filter((spelling) => !LISTED_CITIES.has(spelling)).map((spelling) => ({ codes, name: spelling })));
const spelledIn = finder(OTHER_SPELLINGS);
// The known cities of a country in every spelling: "Muenchen" and "Munchen" are Munich too.
const citySpellings = (code, also = []) => [...new Set([...PLACE_ALIASES, ...also].filter(([c]) => c === code)
  .flatMap(([, name]) => locationNameVariants(name)).map(name => escape(fold(name))))].join('|');
// The known cities of each country with its own code right behind: "Pune, IN". In "Pune or Indianapolis, IN" the IN belongs to Indianapolis.
const CODES_WITH_CITIES = new Set(PLACE_ALIASES.map(([code]) => code));
const cityBeforeOwnCode = once((code) => {
  // "Berlin, DE" is in Germany too: no state shares a code with the country of a city that shares its name.
  const cities = citySpellings(code, AMBIGUOUS_CITIES.map(({ codes: [first, more], name }) => [more ? '' : first, name]));
  const own = `(?:\\s*,\\s*|\\s+)${code.toLowerCase()}(?![\\p{L}\\p{N}])`;
  return new RegExp(`(?<![\\p{L}\\p{N}])(${cities})(?:${own})+`, 'gu');
});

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
  if (!CODES_WITH_CITIES.has(code.toUpperCase())) return location;
  const text = fold(location);
  const rest = text.replace(cityBeforeOwnCode(code.toUpperCase()), '$1');
  return rest === text ? location : rest;
}

// The known cities of each country, anywhere in a place: "chennai, tn" for IN.
const citiesOfCountry = once((code) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${citySpellings(code)})(?![\\p{L}\\p{N}])`, 'u'));
const REGION_NAMES = {
  CA: 'ontario|quebec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick',
  DE: 'baden-wurttemberg|bayern|bavaria|berlin|brandenburg|bremen|hamburg|hessen|hesse|niedersachsen|lower saxony|nordrhein-westfalen|north rhine-westphalia|rheinland-pfalz|rhineland-palatinate|saarland|sachsen|saxony|sachsen-anhalt|saxony-anhalt|schleswig-holstein|thuringen|thuringia|mecklenburg-vorpommern',
  IN: 'karnataka|maharashtra|telangana|tamil nadu|kerala|haryana|gujarat|uttar pradesh|andhra pradesh|west bengal|delhi|rajasthan|madhya pradesh|punjab|odisha|goa|bihar|jharkhand|assam|uttarakhand',
};
// Region codes before a country code that is also a US state ("Toronto, ON, CA"), without those that US places use too:
// "Remote - NY, DC, CA" is in the US.
const SLOT_REGIONS = new Map(Object.entries({
  CA: 'ab bc mb nb nl ns nt nu on pe qc sk yt',
  DE: 'bw by be bb hb hh he mv ni nw rp sl sn st sh th',
  IN: 'an ap br cg ch dl dn gj hp hr jh jk ka kl ld mh ml mz od pb py rj sk tg ts tr up uk wb',
}).map(([country, regions]) => [country, new Set([...regions.split(' '), ...REGION_NAMES[country].replaceAll('-', ' ').split('|')])]));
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
  return CODES_WITH_CITIES.has(code) && citiesOfCountry(code).test(fold(head.slice(-2).join(',')));
}
// The country of a place that is only a city and a code: "Paris, FR", "London, UK". Not when the code is also a region:
// "St. John's, NL", "Adelaide, SA", and "Berlin, BE", which is the city's own state. `cityBeforeOwnCode` reads "Amsterdam, NL".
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
    if (regions.has(token) && (citiesOfCountry(country).test(city)
      || AMBIGUOUS_CITIES.some(c => c.codes.includes(country) && matchOf(c.name).test(city)))) return '';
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
  for (const code of CODES_WITH_CITIES) {
    if (text.includes(code.toLowerCase()) && text.search(cityBeforeOwnCode(code)) !== -1) codes.add(code);
  }
  return [...codes];
}
// "MI, Italy" or "WA 6000, Australia" at the end of a place: a region, its postcode if there is one, and the country.
// A "/" needs spaces around it, as in TRAILING_ALPHA3. No two parts match the same spaces, so a long run of them stays cheap.
const REGION_BEFORE_COUNTRY = /,\s*(\p{L}{2})(?:\s+\d[\d-]{3,8})?(\s*,\s*(\p{L}(?:[^,;·|/()\s]|\s(?![–—-]\s))*))(?=[;·|()]|\s[–—-]\s|(?<=\s)\/\s|$)/gu;
// Regions of other countries that are also US state codes (ISO 3166-2, and India's older CT, OR and UT). Any other pair is
// two places and keeps its state: "Boston, MA, Germany".
const REGIONS_LIKE_US_STATES = new Map(Object.entries({
  AE: 'az',
  AU: 'wa',
  BR: 'al ma ms mt pa sc',
  CH: 'ar ne',
  CN: 'hi nm sc sd',
  CO: 'dc',
  ES: 'ar ct ga md nc ri',
  IE: 'co ky mn mo',
  IN: 'ar ct ga la mn or tn ut',
  IT: 'al ar ca co ct me mi mn mo ms mt or pa ri tn va vt',
  NG: 'ak de la ri',
  NL: 'fl nh ut',
  ZA: 'nc',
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
// A US town has the same name as this Italian city and the same letters behind it.
const TWICE = /^milan$/;
/** The same for a known city without its country, which only that region follows: "Chennai, TN" is not in Tennessee and "Perth, WA" not in Washington. @param {string} location - any case */
export const withoutOwnRegion = (location) => location.replace(/(\p{L}[\p{L}\p{M} .'-]*),\s*(\p{L}{2})(?![\p{L}\p{N}])/gu, (all, name, region) => {
  const city = knownCity(name.trim());
  return city && (city.alone || city.code === 'AU') && !TWICE.test(fold(name)) && REGIONS_LIKE_US_STATES.get(city.code)?.has(region.toLowerCase()) ? name : all;
});
// Other towns whose name begins with a city people pick: "Lagos de Moreno" is in Mexico, "São Paulo de Olivença" a small town far away, and "Hyderabad, Sindh" in Pakistan.
const LONGER_NAME = /(?<![\p{L}\p{N}])(?:(?:lagos|sao paulo|santiago|porto|valencia|guadalajara) (?:de|del|do|da) (?!chile)\p{L}+|porto (?:velho|seguro)|hyderabad, sindh|lagos, (?:faro|algarve))/gu;
/** @param {string} location */
export const withoutLongerNames = (location) => { const text = fold(location); const rest = text.replace(LONGER_NAME, ' '); return rest === text ? location : rest; };
// Whole names that hold the name of another city.
const FULL_NAMES = [['CL', 'santiago de chile'], ['DO', 'santiago de los caballeros'], ['BR', 'porto alegre'], ['US', 'new york'], ['ZA', 'east london, eastern cape']];
/**
 * Whether the text means a longer name that this city is only a part of: "Santiago de Compostela" for Santiago. "Santiago de Cali" is Cali, and "Santiago de Compostela" itself.
 * @param {string} location @param {string} city @param {Set<string>} countries where the city can be
 */
export function isLongerName(location, city, countries) {
  const [text, name] = [fold(location), fold(city)];
  const held = FULL_NAMES.find(([, full]) => full !== name && ` ${full} `.includes(` ${name} `) && text.includes(full));
  if (held) return !countries.has(held[0]) && !text.replace(held[1], ' ').includes(name);
  return (text.match(LONGER_NAME) ?? []).some((long) => long.length > name.length && long.startsWith(name));
}
// These regions never include the US or Canada.
const REGION_LABEL = /(?<![\p{L}\p{N}])(?:emea|apac|europe|latam)(?![\p{L}\p{N}])/u;
const NORTH_AMERICA = new Set(['US', 'CA']);
// A region in the person's list is wider than any list of home countries.
const REGION_KEYWORD = /^(?:eu|european union|europe|emea|apac|asia|africa|latam|(?:north|south|latin) america|worldwide|global|international)$/;
// "New Mexico", "New Jersey", "Georgia" and "New England" contain the name of another place.
const US_STATE_NAMES_WITH_COUNTRY_WORD = /(?<![\p{L}\p{N}])(?:new mexico|new jersey|new england|georgia)(?![\p{L}\p{N}])/gu;
// Places elsewhere whose name holds the name of a country, for somebody in that country.
const HOLDS_THEIR_COUNTRY = new Map(Object.entries({
  MX: '(?:new mexico|nuevo m[eé]xico)', JE: '(?:new jersey|jersey (?:city|shore|village))', IE: 'northern ireland', GB: 'new england', SD: 'south sudan', GN: '(?:papua new guinea|equatorial guinea|guinea[- ]bissau)',
  GE: '(?:georgia,? \\(?(?:usa?|united states)|(?<!(?:tbilisi|batumi|kutaisi|rustavi|remote|hybrid)[^;|/]*)(?<=, )georgia)', // nearly every other town in a Georgia is in the US
}).map(([code, names]) => [code, new RegExp(`(?<![\\p{L}\\p{N}])${names}(?![\\p{L}\\p{N}])`, 'gu')]));
/**
 * The text without what only looks like this country: "Albuquerque, New Mexico" for Mexico, "Lebanon, PA 17042" for Lebanon and "Panama City, Florida" for Panama.
 * @param {string} text in lower case
 * @param {string} code the country
 */
export function withoutNamesakesOf(text, code) {
  const rest = HOLDS_THEIR_COUNTRY.has(code) ? text.replace(HOLDS_THEIR_COUNTRY.get(code), ' ') : text;
  // "Mexico, DE" and "Mexico, CA" are more often two countries than a town.
  return code === 'US' || !rest.includes(',') ? rest : rest.split(/([;|/·])/).map((place) => {
    const region = /^[^,-]+,\s*(\p{L}[\p{L} ]+?)(?:\s+\d{5}(?:-\d{4})?)?(?:,\s*(?:usa?|united states))?\s*$/u.exec(place)?.[1];
    const inUs = region && !['ca', 'de', code.toLowerCase()].includes(region) && (usStateName(region) || (USPS_STATE_CODES.has(region) && !REGIONS_LIKE_US_STATES.get(code)?.has(region)));
    return inUs ? ' ' : place;
  }).join('');
}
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
  if ([...home].some(code => countries(withoutNamesakesOf(text, code).replace(US_STATE_NAMES_WITH_COUNTRY_WORD, ' ')).has(code))) return true;
  const places = text.split(/[;|/·]|\s(?:or|and|&)\s/).filter(withoutWorkModeWords);
  return places.some(place => {
    if (!home.has('CA') && /\bontario\b|,\s*(?:on|ns)\b/.test(place)) return false;
    if (home.has('CA') && /\bontario\b(?!,\s*ca)/.test(place)) return true; // "Ontario, CA" is a town in California
    // "London, Montreal, Singapore" is a list: no address has cities of two countries.
    const listed = place.split(',');
    const parts = new Set(listed.map(part => knownCity(withoutWorkModeWords(part))?.code).filter(Boolean)).size > 1 ? listed : [place];
    return parts.some(part => {
      const named = placesNamed(part, home, namesUsState);
      // Beside other places, a lone "CA" is more often California than Canada.
      return named.length > 0 && named.every(codes => codes.some(code => home.has(code)) && !(places.length + parts.length > 2 && codes.includes('US')));
    });
  });
}

const sharedCities = new Set([...AMBIGUOUS_CITIES, ...OTHER_SPELLINGS].map(({ codes }) => codes));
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
    const all = named.filter(codes => codes.length === 1 && !sharedCities.has(codes));
    // "Mannheim, PA": right behind one city, a US state says which Mannheim.
    const sure = /^[^,]+,\s*[a-z]{2}\s*$/i.test(place) && all.some(([code]) => code === 'US') ? [['US']] : all;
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
const GULF = 'AE BH KW OM QA SA';
const NORTH_AFRICA = 'DZ EG LY MA SD TN';
const SOUTH_EAST_ASIA = 'BN ID KH LA MM MY PH SG TH TL VN';
const NORDICS = 'DK FI IS NO SE';
const EASTERN_EUROPE = 'AL BA BG BY CZ EE HR HU LT LV MD ME MK PL RO RS SI SK UA XK';
/** The countries in each region that a remote job is open to, in the words job posts use and in their languages, without accents. */
const REGION_COUNTRIES = new Map([
  ['eu|ue|european union|union europeenne|union europea|uniao europeia|unione europea|europaische union|europaischen union|europese unie|unia europejska', EU],
  ['europe|europa|europaweit|europie|western europe|southern europe|northern europe|central europe|mitteleuropa|westeuropa', EUROPE], ['eea|ewr|eee|european economic area', `${EU} IS LI NO`],
  ['emea', `${EUROPE} ${AFRICA} ${MIDDLE_EAST}`], ['dach', 'DE AT CH'], ['benelux', 'BE NL LU'], ['nordics|nordic|scandinavia', NORDICS], ['baltics|baltic|baltic states', 'EE LV LT'],
  ['cee|eastern europe|osteuropa', EASTERN_EUROPE], ['balkans', 'AL BA BG GR HR ME MK RO RS SI XK'], ['iberia', 'ES PT'], ['uki|uk&i', 'GB IE'], ['cis', 'AM AZ BY KG KZ MD RU TJ TM UZ'],
  ['africa|afrique', AFRICA], ['north africa', NORTH_AFRICA], ['sub saharan africa|subsaharan africa', AFRICA], ['east africa', 'BI DJ ER ET KE RW SO SS TZ UG'],
  ['west africa', 'BF BJ CI CV GH GM GN GW LR ML MR NE NG SL SN TG'], ['southern africa', 'AO BW LS MG MU MW MZ NA SZ ZA ZM ZW'],
  ['middle east', MIDDLE_EAST], ['mena', `${MIDDLE_EAST} ${NORTH_AFRICA}`], ['mea', `${MIDDLE_EAST} ${AFRICA}`], ['gcc|gulf|arabian gulf|gulf cooperation council', GULF], ['levant', 'IL JO LB PS SY'],
  ['asia', ASIA], ['apac|asia pacific|asia pac|apj|apjc|japac|jpac', `${ASIA} AU NZ FJ PG`], ['anz|australasia', 'AU NZ'], ['oceania', 'AU NZ FJ PG'],
  ['sea|southeast asia|south east asia|asean', SOUTH_EAST_ASIA], ['south asia|indian subcontinent', 'AF BD BT IN LK MV NP PK'], ['east asia', 'CN HK JP KR MN MO TW'], ['greater china', 'CN HK MO TW'], ['central asia', 'KG KZ TJ TM UZ'],
  ['south america|sudamerica|suramerica|america del sur|america do sul|amerique du sud', SOUTH_AMERICA], ['central america|centroamerica|america central', 'BZ CR GT HN NI PA SV'],
  ['latam|lac|latin america|latinoamerica|america latina|amerique latine|iberoamerica', LATIN_AMERICA], ['caribbean', 'BB BS CU DO HT JM PR TT'],
  ['north america|noram|namer|norteamerica|america del norte|america do norte|amerique du nord', 'US CA MX'], ['americas|ameriques|amer', `US CA ${LATIN_AMERICA}`],
  ['ist', 'IN LK IE IL'], ['cet|cest', EU], // a clock their day has to fit: India, Ireland and Israel each call theirs IST
  ['et|pt|est|cst|mst|pst|edt|cdt|mdt|pdt|eastern|central|mountain|pacific|eastern time|central time|mountain time|pacific time|east coast|west coast', 'US CA'],
  ['us|usa|united states|lower 48 states|lower 48', 'US'],
].flatMap(([names, codes]) => names.split('|').map((name) => [name, new Set(codes.split(' '))])));

// "UTC-5 to UTC+2" or "GMT+5:30": the range of clocks a remote job is open to. One clock alone is meant with an hour on each side.
const UTC_CLOCK = /\b(?:utc|gmt)\s*(?:([+-])\s*(\d{1,2})(?::?([0-5]\d))?)?(?![\d:])/g;
const clocksOf = (country) => CLOCKS.get(country) ?? CLOCKS.set(country, (new Intl.Locale('und', { region: country }).getTimeZones?.() ?? []).map((timeZone) => {
  const [, sign, hours, minutes = '0'] = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' }).format()) ?? [];
  return hours ? Number(`${sign}${Number(hours) + Number(minutes) / 60}`) : 0;
})).get(country);
const CLOCKS = new Map(); // one country has up to 29 zones, and the same label comes thousands of times
/** What a post calls a clock, as hours from UTC. IST is left out, because three countries call theirs so, and the clocks of whole regions are in REGION_COUNTRIES. */
const NAMED_CLOCKS = { wat: 1, cat: 2, sast: 2, eat: 3, wet: 0, bst: 1, cet: 1, cest: 2, eet: 2, eest: 3, msk: 3, gst: 4, pkt: 5, wib: 7, ict: 7, sgt: 8, hkt: 8, pht: 8, awst: 8, jst: 9, kst: 9, aest: 10, aedt: 11, nzst: 12, brt: -3, art: -3, est: -5, edt: -4, et: -5, cst: -6, cdt: -5, ct: -6, mst: -7, mdt: -6, mt: -7, pst: -8, pdt: -7, pt: -8 };
const CLOCK_NAME = new RegExp(`(?<![\\p{L}\\p{N}])(${Object.keys(NAMED_CLOCKS).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
const utc = (hours) => `utc${hours < 0 ? '-' : '+'}${Math.abs(hours)}`;
/** "WAT ± 3 hours" as "utc-2 to utc+4", and "WAT" as "utc+1". */
const inUtc = (text) => text
  .replace(CLOCK_NAME, (name) => (REGION_COUNTRIES.has(name) && !/±|\+\/?-/.test(text) ? name : utc(NAMED_CLOCKS[name])))
  .replace(/\b(?:utc|gmt)\s*(?:([+-])\s*(\d{1,2}))?\s*(?:\+\/-|\+-|±)\s*(\d{1,2})\s*(?:h|hrs?|hours?)?(?![\p{L}\p{N}])/gu, (_, sign = '+', hours = '0', around) => { const at = Number(`${sign}${hours}`); return `${utc(at - Number(around))} to ${utc(at + Number(around))}`; });
/** The label without its UTC clocks, or null when the day at home is outside them. */
function withoutClocks(text, home) {
  const clocks = [...text.matchAll(UTC_CLOCK)].map(([, sign = '+', hours = '0', minutes = '0']) => Number(`${sign}${Number(hours) + Number(minutes) / 60}`));
  if (!clocks.length) return text;
  const [from, to] = clocks.length > 1 ? [Math.min(...clocks), Math.max(...clocks)] : [clocks[0] - 1, clocks[0] + 1];
  return [...home].some((country) => clocksOf(country).some((clock) => clock >= from && clock <= to)) ? text.replace(UTC_CLOCK, ' remote ').replace(/\b(?:to|from|between|within)\b|(?<= remote )\s*(?:and|&)\s*(?= remote )/g, ' ') : null;
}

// "Central and Eastern Europe" is two regions.
const COMPASS_PAIR = /(?<!middle )\b((?:north|south|central|east|west)(?:ern)?) (?:and|&) ((?:north|south|central|east|west)(?:ern)?) (america|europe|africa|asia)\b/g;
// What stands around a region and names no place: "any EU country", "GCC countries only", "remoto en toda América Latina, pago en USD".
const NOT_A_REGION = new RegExp([
  String.raw`[()[\],;:|/·\u2013\u2014-]+|\s(?:or|and|&|y|e|et|und|o|ou|oder)\s|100%`,
  String.raw`(?<![\p{L}\p{N}])(?:within|across|from|the|in|en|em|dans|innerhalb|der|partout|toutes?|toda|todo|all of|all|any) (?=\p{L}{2})|(?<![\p{L}\p{N}])l'(?=\p{L})`,
  String.raw`(?<![\p{L}\p{N}])(?:only|fully|full|total|totalmente|completo|nationwide|landesweit|landelijk|(?:a )?nivel nacional|(?:(?:todo )?(?:o|el|tutto il) )?(?:territorio nacional|pais|paese)|caly kraj|globally|international|flexible|overlap|friendly|preferred|region|countries|roles?|jobs?|positions?|member states?|based|residents?|candidates?|contractors?|contract|freelance|b2b|(?:any|all) time ?zones?|anywhere(?: in the world)?|time ?zones?|(?:working |business )?hours|(?:paid|payment|salary|pago|pagado|pagamento|paye) (?:in|en|em) \p{L}+|usd|eur|gbp)(?![\p{L}\p{N}])`,
].join('|'), 'u');

// "フルリモート（国内在住）" is "remote (japan)". A script without spaces has no words that the lists above could find.
const inEnglish = (label) => String(label ?? '').normalize('NFKC')
  .replace(/(?:完全|全面|フル)?(?:リモート|在宅)(?:ワーク|勤務)?(?:可能?|OK|相談可)?/giu, ' remote ').replace(/(?:日本)?国内(?:在住|限定|のみ|どこでも)*|日本(?:在住|全国)+/gu, ' japan ')
  .replace(/(?:전면 ?|완전 ?)?(?:재택|원격)(?: ?근무)?/gu, ' remote ').replace(/(?:远程|遠端|遠距|居家)(?:办公|辦公|工作)?/gu, ' remote ');

/**
 * Whether a label says no more than "remote", or names only regions and the home country is in one of them:
 * "Remote", "Remoto", "Anywhere", "Remote - EMEA", "LATAM or Europe". "Remote - Canada" and "Hybrid, Europe" say more.
 * @param {unknown} label
 * @param {Set<string>} home ISO codes from homeCountryCodes
 */
export function isRemoteAtHome(label, home) {
  // What stands behind a clock I do not know, as in "IST +/- 2 hours", goes: it is a little more than that clock.
  const text = withoutClocks(inUtc(fold(inEnglish(label))).replace(/(?:\+\/-|\+-|±)\s*\d+\s*(?:h|hrs?|hours?)?(?![\p{L}\p{N}])/gu, ' '), home);
  if (!text || OFFICE.test(text) || NOT_REMOTE.test(text)) return false;
  const parts = stripWorkMode(text.replace(COMPASS_PAIR, '$1 $3, $2 $3').replace(/\b(?:any|every) (.{2,30}?) country\b/g, '$1')).replace(/\b(asia|south|sub|central|north|east|west)-(?=[a-z])/g, '$1 ').split(NOT_A_REGION).map(part => part.trim()).filter(Boolean);
  if (!parts.length) return REMOTE.test(text) || /\banywhere\b/.test(text);
  // "Europe or UK": a country beside the region that holds home changes nothing.
  return parts.every(part => REGION_COUNTRIES.has(part) || countryCodeOf(part)) && parts.some(part => [...home].some(code => REGION_COUNTRIES.get(part)?.has(code)) || (REMOTE.test(text) && home.has(countryCodeOf(part))));
}

/** Each place the text names, as the ISO codes it can stand for. Empty without a home country, because there is nothing to compare. */
function placesNamed(location, home, namesUsState) {
  if (!home.size) return [];
  const text = withoutLongerNames(fold(location));
  if (!text) return [];
  const named = trailingCountryCodes(location).map(code => [code]);
  // A US marker in one `;` segment must not hide a city named in another.
  for (const segment of text.split(';')) {
    // "Georgia" is the country or the state: foreign to a German home, home to a US one.
    if (GEORGIA.test(segment)) named.push(home.has('GE') && !GEORGIA.test(withoutNamesakesOf(segment, 'GE')) ? ['US'] : ['GE', 'US']);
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
    named.push(...placesIn(part).map(p => p.codes));
    // "Remote (FR)": a lone ISO code next to the work mode names that country.
    // "Remote (CA)" is California or Canada, so a USPS code also counts as the US.
    const lone = stripWorkMode(part).replace(/[()[\],:|/\u2013\u2014-]+/g, ' ').trim();
    const loneCode = /^[a-z]{2}$/.test(lone) && isAssignedCountryCode(lone.toUpperCase()) ? isoCountryCode(lone) : '';
    if (loneCode) named.push(USPS_STATE_CODES.has(lone) ? [loneCode, 'US'] : [loneCode]);
    // "Bremen, DE" stays Germany for a German home; elsewhere ", DE" is Delaware.
    const usStateCode = /,\s*[a-z]{2}(?![\p{L}\p{N}])/u.test(stateRegions) && [...USPS_STATE_CODES].some(code => !home.has(isoCountryCode(code))
      && new RegExp(`,\\s*${code}(?![\\p{L}\\p{N}])`, 'u').test(withoutCityCountryCode(stateRegions, code)));
    const usState = typeof namesUsState === 'function' ? namesUsState(segment) : namesUsState;
    if (usState || usStateCode || US_MARKER.test(part)) named.push(['US']);
    else {
      const cities = withoutForeignRegionCities(cityPieces.join(''));
      named.push(...ambiguousIn(cities).map(p => p.codes), ...spelledIn(cities).map(p => p.codes).filter(codes => codes.some(code => home.has(code))));
    }
  }
  if (REGION_LABEL.test(text) && [...home].every(code => NORTH_AMERICA.has(code))) named.push([]);
  return named;
}
