// @ts-check
/**
 * Whole labels, folded (see foldLabel). A longer phrase ("Homeoffice nach Absprache", "Remote - Worldwide") says more than
 * the arrangement, so it does not count.
 * @type {Readonly<Record<'remote' | 'hybrid' | 'onsite', ReadonlySet<string>>>}
 */
const LOCALIZED_LABELS = Object.freeze({
  remote: new Set([
    // de
    'homeoffice', 'home office', 'telearbeit', 'komplett remote', 'voll remote', '100 remote', '100 homeoffice', 'mobiles arbeiten',
    // es, pt
    'remoto', 'trabajo remoto', '100 remoto', 'teletrabajo', 'teletrabalho', 'trabalho remoto', 'totalmente remoto', 'trabalho a distancia',
    // fr
    'teletravail', 'travail a distance', 'a distance', '100 teletravail', '100 a distance', 'full remote', 'en teletravail',
    // it
    'da remoto', 'lavoro da remoto', '100 da remoto', 'smart working', 'lavoro agile',
    // nl
    'thuiswerk', 'thuiswerken', 'op afstand', 'volledig thuiswerk', 'werken op afstand',
    // sv
    'distans', 'distansarbete', 'hemarbete', 'arbete pa distans', 'helt pa distans',
    // pl
    'zdalnie', 'zdalna', 'praca zdalna', 'praca zdalna 100', 'w pelni zdalnie',
  ]),
  hybrid: new Set([
    'hybride', 'hybrid arbeiten', 'teilweise homeoffice', 'teilweise remote', 'hybrides arbeiten', 'hybrides modell',
    'hibrido', 'hibrida', 'semipresencial', 'semi presencial', 'parcialmente remoto', 'teletrabajo parcial', 'modelo hibrido', 'trabalho hibrido',
    'teletravail partiel', 'modele hybride', 'partiellement a distance', 'mode hybride',
    'ibrido', 'ibrida', 'lavoro ibrido', 'parzialmente da remoto', 'modalita ibrida',
    'hybride werken', 'gedeeltelijk thuiswerk', 'deels thuiswerken', 'hybride werkwijze',
    'hybridarbete', 'delvis distans', 'delvis hemarbete',
    'hybrydowa', 'hybrydowo', 'praca hybrydowa', 'tryb hybrydowy',
  ]),
  onsite: new Set([
    'vor ort', 'im buro', 'vor ort im buro', 'prasenz', 'praesenz', 'prasenzarbeit', 'buro',
    'presencial', 'presenciais', 'trabajo presencial', 'trabalho presencial', 'en el centro',
    'sur site', 'sur place', 'presentiel', 'en presentiel', 'travail sur site',
    'in sede', 'in presenza', 'presenza', 'lavoro in sede',
    'op locatie', 'op kantoor', 'kantoor', 'op locatie werken',
    'pa plats', 'pa kontoret', 'pa arbetsplatsen', 'kontoret',
    'stacjonarnie', 'stacjonarna', 'praca stacjonarna', 'w biurze',
  ]),
});

/**
 * "Télétravail" becomes "teletravail", and "100% Remoto" becomes "100 remoto".
 * @param {string} s
 * @returns {string}
 */
function foldLabel(s) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * @param {unknown} val
 * @returns {'remote' | 'hybrid' | 'onsite' | undefined}
 */
export function normalizeWorkplaceType(val) {
  if (typeof val !== 'string') return undefined;
  const s = val.trim().toLowerCase();
  if (s === 'remote') return 'remote';
  if (s === 'hybrid') return 'hybrid';
  if (s === 'onsite' || s === 'on-site') return 'onsite';
  const folded = foldLabel(s);
  for (const kind of /** @type {const} */ (['remote', 'hybrid', 'onsite'])) {
    if (LOCALIZED_LABELS[kind].has(folded)) return kind;
  }
  return undefined;
}

/**
 * To spread into a job: the key is absent when the source did not say.
 * @param {unknown} val
 * @returns {{ workplaceType: 'remote' | 'hybrid' | 'onsite' } | {}}
 */
export function workplaceField(val) {
  const wt = normalizeWorkplaceType(val);
  return wt ? { workplaceType: wt } : {};
}
