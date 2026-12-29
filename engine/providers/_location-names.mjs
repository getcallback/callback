// @ts-check
// Countries, cities and remote work in the languages of European boards ("Deutschland", "Wien", "Homeoffice"). A
// location_filter is written in English, so without these such a board would never match it.
//
// A keyword that is one member of a group matches all of them. Members are in lower case, as scan.mjs compares them, and
// also without accents, because boards drop those ("Munchen"). Only names that cannot mean another place are listed.

/** @type {ReadonlyArray<readonly string[]>} */
const LOCATION_NAME_GROUPS = Object.freeze([
  // countries
  ['germany', 'deutschland', 'allemagne', 'alemania', 'germania', 'duitsland', 'tyskland', 'niemcy', 'alemanha'],
  ['austria', 'österreich', 'osterreich', 'autriche', 'oostenrijk', 'österrike', 'osterrike', 'áustria', 'austria', 'ausztria'],
  ['switzerland', 'schweiz', 'suisse', 'suiza', 'svizzera', 'zwitserland', 'schweiz', 'szwajcaria', 'suíça', 'suica'],
  ['spain', 'spanien', 'españa', 'espana', 'espagne', 'spagna', 'espanha', 'spanje', 'hiszpania'],
  ['france', 'frankreich', 'francia', 'frankrijk', 'frankrike', 'francja', 'frança', 'franca'],
  ['italy', 'italien', 'italia', 'italie', 'italië', 'italie', 'włochy', 'wlochy', 'itália'],
  ['netherlands', 'niederlande', 'países bajos', 'paises bajos', 'pays-bas', 'pays bas', 'paesi bassi', 'nederland', 'nederländerna', 'nederlanderna', 'holandia', 'países baixos', 'paises baixos'],
  ['belgium', 'belgien', 'bélgica', 'belgica', 'belgique', 'belgio', 'belgië', 'belgie', 'belgia'],
  ['sweden', 'schweden', 'suecia', 'suède', 'suede', 'svezia', 'zweden', 'sverige', 'szwecja', 'suécia', 'suecia'],
  ['poland', 'polen', 'polonia', 'pologne', 'polska', 'polônia', 'polonia'],
  ['portugal', 'portugal', 'portogallo', 'portugalia'],
  ['denmark', 'dänemark', 'danemark', 'dinamarca', 'danimarca', 'denemarken', 'danmark', 'dania'],
  ['norway', 'norwegen', 'noruega', 'norvège', 'norvege', 'norvegia', 'noorwegen', 'norge', 'norwegia'],
  ['finland', 'finnland', 'finlandia', 'finlande', 'finlândia', 'finlandia', 'finland', 'suomi', 'finlandia'],
  ['ireland', 'irland', 'irlanda', 'irlande', 'ierland', 'irlandia'],
  ['czech republic', 'czechia', 'tschechien', 'república checa', 'republica checa', 'république tchèque', 'republique tcheque', 'repubblica ceca', 'tsjechië', 'tsjechie', 'tjeckien', 'czechy', 'česko', 'cesko'],
  ['united kingdom', 'vereinigtes königreich', 'vereinigtes konigreich', 'reino unido', 'royaume-uni', 'royaume uni', 'regno unito', 'verenigd koninkrijk', 'storbritannien', 'wielka brytania'],
  ['greece', 'griechenland', 'grecia', 'grèce', 'grece', 'griekenland', 'grekland', 'grecja', 'grécia'],
  ['hungary', 'ungarn', 'hungría', 'hungria', 'hongrie', 'ungheria', 'hongarije', 'ungern', 'węgry', 'wegry', 'magyarország', 'magyarorszag'],
  ['romania', 'rumänien', 'rumanien', 'rumania', 'roumanie', 'romênia', 'romenia', 'roemenië', 'roemenie', 'rumänien', 'rumunia', 'românia'],
  ['brazil', 'brasilien', 'brasil', 'brésil', 'bresil', 'brasile', 'brazilië', 'brazilie', 'brazylia'],
  // cities
  ['munich', 'münchen', 'munchen', 'muenchen', 'monaco di baviera', 'múnich', 'munique', 'monachium'],
  ['cologne', 'köln', 'koln', 'koeln', 'colonia', 'colonge', 'keulen', 'kolonia'],
  ['vienna', 'wien', 'viena', 'vienne', 'vienna', 'wenen', 'wiedeń', 'wieden'],
  ['zurich', 'zürich', 'zuerich', 'zúrich', 'zurigo', 'zurique'],
  ['geneva', 'genf', 'genève', 'geneve', 'ginebra', 'ginevra', 'genebra', 'genewa'],
  ['nuremberg', 'nürnberg', 'nurnberg', 'nuernberg', 'norimberga', 'núremberg', 'nuremberga', 'norymberga'],
  ['prague', 'prag', 'praga', 'praha', 'praag'],
  ['warsaw', 'warschau', 'varsovia', 'varsovie', 'varsavia', 'warschau', 'warszawa', 'varsóvia', 'varsovia'],
  ['krakow', 'kraków', 'krakau', 'cracovia', 'cracovie', 'cracóvia', 'krakau'],
  ['lisbon', 'lissabon', 'lisboa', 'lisbonne', 'lisbona'],
  ['milan', 'mailand', 'milán', 'milan', 'milano', 'mediolan', 'milão', 'milao'],
  ['rome', 'roma', 'rzym'],
  ['turin', 'turin', 'turín', 'torino', 'turijn', 'turyn'],
  ['florence', 'florenz', 'florencia', 'firenze', 'florentie', 'florencja', 'florença', 'florenca'],
  ['copenhagen', 'kopenhagen', 'copenhague', 'copenaghen', 'köpenhamn', 'kopenhamn', 'kopenhaga', 'københavn', 'kobenhavn'],
  ['brussels', 'brüssel', 'brussel', 'bruselas', 'bruxelles', 'bruxelas', 'bruksela'],
  ['gothenburg', 'göteborg', 'goteborg', 'gotemburgo', 'göteborg', 'goteborg', 'gotenburg'],
  ['the hague', 'den haag', 'la haya', 'la haye', "l'aia"],
  ['seville', 'sevilla', 'séville', 'seville', 'siviglia', 'sevilha', 'sewilla'],
  ['luxembourg', 'luxemburg', 'luxemburgo', 'lussemburgo', 'luksemburg'],
  ['frankfurt', 'frankfurt am main', 'francfort', 'francoforte', 'frankfurt a. m.', 'frankfurt a.m.'],
  ['hanover', 'hannover'],
  ['bruges', 'brügge', 'brugge', 'brujas', 'bruges'],
  ['antwerp', 'antwerpen', 'amberes', 'anvers', 'anversa', 'antuérpia', 'antuerpia'],
  // the new name and the old one
  ['bengaluru', 'bangalore', 'blr'],
  ['gurugram', 'gurgaon'],
  ['kochi', 'cochin'],
  ['thiruvananthapuram', 'trivandrum'],
  ['mysuru', 'mysore'],
  ['mangaluru', 'mangalore'],
  ['visakhapatnam', 'vizag'],
  // work arrangement: the generic "remote" allow token
  ['remote', 'homeoffice', 'home office', 'home-office', 'telearbeit', 'remoto', 'teletrabajo', 'teletrabalho', 'trabajo remoto', 'trabalho remoto', 'télétravail', 'teletravail', 'à distance', 'a distance', 'lavoro da remoto', 'da remoto', 'thuiswerk', 'thuiswerken', 'op afstand', 'distansarbete', 'hemarbete', 'på distans', 'pa distans', 'praca zdalna', 'zdalnie'],
]);

const dedupe = (names) => [...new Set(names)];

/** @type {ReadonlyMap<string, readonly string[]>} */
const GROUP_BY_NAME = new Map();
for (const raw of LOCATION_NAME_GROUPS) {
  const group = dedupe(raw);
  for (const name of group) {
    // A name in two groups keeps its first one.
    if (!GROUP_BY_NAME.has(name)) GROUP_BY_NAME.set(name, group);
  }
}

/**
 * Every spelling of the place or idea a keyword names, the keyword itself first.
 * @param {string} keyword
 * @returns {readonly string[]}
 */
export function locationNameVariants(keyword) {
  const key = keyword.trim().toLowerCase();
  const group = GROUP_BY_NAME.get(key);
  if (!group) return [keyword];
  return [keyword, ...group.filter((n) => n !== key)];
}

/** The one name that all spellings of a place share, or the place as it is written. */
export const placeName = (place) => GROUP_BY_NAME.get(place.trim().toLowerCase())?.[0] ?? place;

// Remote work in a title, in the languages above. It counts only at the end of the title or before punctuation, and a
// word for hybrid or partly anywhere in the title cancels it ("Teilweise Homeoffice", "Híbrido / Remoto").
const MARKER_WORDS = String.raw`(?:home[ -]?office|telearbeit|telecommuting|t[eé]l[eé]travail|teletrabajo|teletrabalho|remoto|[àa] distance|lavoro da remoto|da remoto|thuiswerk|op afstand|distansarbete|hemarbete|p[aå] distans|praca zdalna|zdalnie)`;
const POSSIBLE_WORDS = String.raw`(?:m[oö]glich|possible|posible|poss[ií]vel|possibile|mogelijk|m[oö]jligt|mo[zż]liwa)`;
// What a "not" behind the marker can deny: that it is possible, allowed or available, in each gender and number.
const ALLOWED_WORDS = String.raw`(?:${POSSIBLE_WORDS}|erlaubt|gestattet|vorgesehen|verf[uü]gbar|allowed|permitted|available|permitid[oa]s?|autorizad[oa]s?|disponibles?|autoris[eé]e?s?|permis(?:es?)?|consentit[oaie]|autorizzat[oaie]|disponibil[ei]|dispon[ií]ve(?:l|is)|toegestaan|beschikbaar|till[aå](?:te[nt]|tna)|tillg[aä]nglig[at]?|dozwolon[aey]|dost[eę]pn[aey])`;
const NEW_REMOTE_MARKER = new RegExp(
  String.raw`(?<![\p{L}\p{N}])${MARKER_WORDS}(?=$|\s*[^\p{L}\s]|\s+${POSSIBLE_WORDS}(?![\p{L}\p{N}]))`,
  'iu',
);
// Where a "not" cancels the marker:
//   - before it in the same clause, at most three words away ("kein Homeoffice", "sin posibilidad de teletrabajo")
//   - right behind it, a colon or an opening bracket, with "possible" or "allowed" ("Homeoffice: nicht möglich für diese Stelle")
//   - behind any other mark, only when it ends its clause ("Remoto: no", "Entwickler (Homeoffice) - nicht möglich")
// Where it is about something else: "Homeoffice - ohne Vorkenntnisse", "Engineer (telecommuting) - not available for C2C".
// A part of a longer word is no "not" ("No-Code") and no marker ("Homeofficepflicht").
const NEGATION_WORDS = String.raw`(?:nicht|kein|keine|ohne|not|without|no|sin|non|senza|sans|pas|niet|geen|zonder|inte|utan|nie|bez|n[aã]o|sem)`;
// What joins two words into one: the hyphen, the two of Unicode (U+2010, U+2011) and the apostrophes.
const WORD_JOIN = String.raw`[-\u2010\u2011'’]`;
const WORD_GAP = String.raw`(?:\s+|${WORD_JOIN})`;
const NEGATED_REMOTE_MARKER = new RegExp(
  String.raw`(?<![\p{L}\p{N}]|[\p{L}\p{N}]${WORD_JOIN})${NEGATION_WORDS}(?:${WORD_JOIN}|\s+(?:[\p{L}\p{N}%]+${WORD_GAP}){0,3})${MARKER_WORDS}(?![\p{L}\p{N}])`
  + String.raw`|(?<![\p{L}\p{N}])${MARKER_WORDS}[\s:(\[]+${NEGATION_WORDS}\s+${ALLOWED_WORDS}(?![\p{L}\p{N}])`
  + String.raw`|(?<![\p{L}\p{N}])${MARKER_WORDS}[^\p{L}\p{N}]+${NEGATION_WORDS}(?:\s+${ALLOWED_WORDS})?(?=\s*(?:$|(?!${WORD_JOIN}[\p{L}\p{N}])[^\p{L}\p{N}\s]))`,
  'iu',
);
const REMOTE_PARTIAL = /(?<![\p{L}\p{N}])(?:hybrid|hybride|hybrido|h[ií]brido|ibrido|hybrydowa|hybrydowo|teilweise|teils|partiel|partiellement|parcial|parcialmente|parziale|parzialmente|gedeeltelijk|deels|delvis|cz[eę][sś]ciowo|onsite|on-site|vor ort|presencial|sur site|in sede|op locatie)(?![\p{L}\p{N}])/iu;

/**
 * Does a title in one of these languages mark the job as remote? titleSignalsRemote in scan.mjs adds the English marker.
 * @param {unknown} title
 * @returns {boolean}
 */
export function localizedTitleSignalsRemote(title) {
  if (typeof title !== 'string' || title.trim() === '') return false;
  const text = title.normalize('NFC');
  if (!NEW_REMOTE_MARKER.test(text)) return false;
  if (NEGATED_REMOTE_MARKER.test(text) || REMOTE_PARTIAL.test(text)) return false;
  return true;
}
