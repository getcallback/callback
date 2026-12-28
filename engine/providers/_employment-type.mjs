// @ts-check
// One reading of the many words for a kind of employment ("Contractor", "PartTime", "freelance", "Fixed-Term").
// The values are those of schema.org/JobPosting. Anything else ("Volunteer", "Permanent") gives undefined, and the job
// says nothing: a guess would be worse than a gap.

/** @typedef {'full_time'|'part_time'|'contract'|'temporary'|'internship'} EmploymentType */

// A term right after a "not" does not count ("Non-Contract", "sans stage"), also with an article ("ohne ein Praktikum")
// or a form of "to be" ("no son temporales") between them. Other terms still do: "Full-time, non-contract" is full time.
// This is tested on the folded text, so without accents and hyphens.
const NEGATION = '(?:non|no|not|without|nicht|kein|keine|keinen|ohne|sin|sans|pas|senza|niet|geen|zonder|inte|icke|ej|ikke|utan|bez|nie|nao|sem)';
const COPULA = '(?:is|are|ist|sind|es|son|est|sont|e|sono|sao|ar|er|zijn|jest|sa)';
const ARTICLE = '(?:an?|de|d|ein|eine|einen|un|una|um|uma|een|en|ett|et)';
const NOT_NEGATED = String.raw`(?<!\b${NEGATION}(?: ${COPULA})?(?: ${ARTICLE})? )`;

/**
 * @param {string} terms - the words for one type, with `|` between them
 * @returns {RegExp}
 */
const termPattern = (terms) => new RegExp(String.raw`${NOT_NEGATED}\b(?:${terms})\b`);

/**
 * Whole words, tested on the folded text. The first type that fits wins: a full-time contract is a contract to somebody
 * who looks for one, or avoids them.
 * @type {ReadonlyArray<[EmploymentType, RegExp]>}
 */
const PATTERNS = [
  ['internship', termPattern([
    'intern|interns|internship|internships',
    // de, es, fr, it, pt, nl, sv/da, pl
    'praktikum|praktikant|praktikantin|praktika|pflichtpraktikum|practicas|practica|becario|becaria|pasante|stagiaire|stagiaires',
    'tirocinio|tirocinante|stagista|estagio|estagiario|estagiaria|stagiair|stagiaire|praktik|praktikplats|praktyka|praktyki|staz|stazysta|stage',
  ].join('|'))],
  // An adjective changes with its noun, so every form is here: "Befristeter Vertrag", "Contratos temporales".
  ['temporary', termPattern([
    'temporary|temp|fixed term|short term|seasonal',
    'befristet(?:e[mnrs]?)?|zeitarbeit|zeitlich begrenzt(?:e[mnrs]?)?|saisonarbeit|saisonal(?:e[mnrs]?)?|aushilfe',
    'temporal(?:es)?|temporada|plazo fijo|duracion determinada|eventual(?:es)?',
    'temporaires?|interimaires?|interim|saisonni(?:er|ere)s?|cdd|duree determinee',
    'tempo determinato|temporane[oaie]|stagional[ei]',
    'temporari[oa]s?|prazo determinado|termo certo|sazona(?:l|is)',
    'tijdelijke?|bepaalde tijd|seizoenswerk',
    'tidsbegransa(?:d|t|de)|tidsbegr(?:ae|e)nse(?:t|de)|visstid|tillfallig[at]?|sasongsarbete|midlertidig[et]?',
    'czas okreslony|tymczasow(?:a|e|y|ej|ego|emu|ych|ym|ymi)|sezonow(?:a|e|y|ej|ego|emu|ych|ym|ymi)',
  ].join('|'))],
  ['contract', termPattern([
    'contract|contractor|contractors|contracts|freelance|freelancer|freelancers|freelancing',
    'freiberuflich|freiberufler|freiberuflerin|werkvertrag|honorarbasis|projektbasis',
    'autonomo|contratista|por obra|por proyecto',
    'independant|prestataire|freelances',
    'libero professionista|partita iva|collaborazione',
    'prestador de servicos|pj',
    'zzp|zzper|opdrachtbasis',
    'frilans|konsultuppdrag|uppdrag|konsult',
    'kontrakt|b2b|umowa zlecenie|zlecenie|umowa o dzielo',
  ].join('|'))],
  ['part_time', termPattern([
    'part time|parttime',
    'teilzeit',
    'tiempo parcial|media jornada|jornada parcial|jornada reducida',
    'temps partiel|mi temps',
    'tempo parziale|part time',
    'meio periodo|meio expediente|tempo parcial',
    'deeltijd|deeltijds',
    'deltid|deltidsanstallning',
    'niepelny etat|polowa etatu|pol etatu|czesc etatu',
  ].join('|'))],
  ['full_time', termPattern([
    'full time|fulltime',
    'vollzeit',
    'tiempo completo|jornada completa|jornada total',
    'temps plein|temps complet',
    'tempo pieno|tempo integral|periodo integral|tempo completo',
    'voltijd|voltijds',
    'heltid|heltidsanstallning|fuldtid',
    'pelny etat|caly etat',
  ].join('|'))],
];

// "Permanent contract", "Open-ended contract", "Vast contract": an employee's agreement, not a contractor's. The phrase is
// taken out before the types are read. Its words must stand together: "Permanent / Contract" offers two types, and
// "Non-permanent contract" is no permanent one.
const JOIN = String.raw`[\s_-]+`;
const PERMANENT_CONTRACT = new RegExp(
  String.raw`(?<![a-z0-9]|\bno[nt]${JOIN})`
  + String.raw`(?:(?:permanent|indefinite|open${JOIN}ended|unlimited|vast)${JOIN}(?:employment${JOIN})?contracts?`
  + String.raw`|contract${JOIN}voor${JOIN}onbepaalde${JOIN}tijd)(?![a-z0-9])`,
  'g',
);

/**
 * Lower case, no accents, "PartTime" as two words, and spaces for everything else.
 * @param {string} raw
 * @returns {string}
 */
function foldEmploymentText(raw) {
  return raw
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    // Letters that do not split into a letter and an accent are written out below.
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(PERMANENT_CONTRACT, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * A value that is normalized already stays as it is: scan.mjs does this again to what a local parser gave.
 *
 * @example
 *   normalizeEmploymentType('Full-time Contract') // 'contract'
 *   normalizeEmploymentType('Permanent')          // undefined, it tells the term and not the type
 *   normalizeEmploymentType('Non-Contract')       // undefined
 *
 * @param {unknown} raw - a label or a list of them (schema.org allows both)
 * @returns {EmploymentType | undefined}
 */
export function normalizeEmploymentType(raw) {
  const labels = Array.isArray(raw) ? raw : [raw];
  // Each label alone, so that a "not" in one never reaches the next.
  const texts = labels
    .filter((v) => typeof v === 'string' && v.trim() !== '')
    .map((v) => foldEmploymentText(/** @type {string} */ (v)))
    .filter(Boolean);
  for (const [type, pattern] of PATTERNS) {
    if (texts.some((text) => pattern.test(text))) return type;
  }
  return undefined;
}

/**
 * To spread into a job, so that the field is absent and not `undefined` when the source did not say.
 * @param {unknown} raw
 * @returns {{ employmentType?: EmploymentType }}
 */
export function employmentTypeField(raw) {
  const employmentType = normalizeEmploymentType(raw);
  return employmentType ? { employmentType } : {};
}
