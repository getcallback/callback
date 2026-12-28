// Do two titles at one company mean the same job? One place for all tracker scripts, so that no two of them disagree.

export const SENIORITY_TOKENS = new Set([
  'junior', 'mid', 'middle', 'senior', 'staff', 'principal', 'lead', 'head',
  'chief', 'associate', 'intern', 'entry'
]);

// These put a job below the plain title, so "Associate X" and "X" are two jobs. "Senior" is often added or left out when
// the same job is posted again, so that says nothing.
const SUB_BASELINE_SENIORITY = new Set([
  'associate', 'junior', 'entry', 'intern',
]);

// "Specialist I" and "Specialist II" are two jobs, but roleTokens() drops words this short, so levels are read apart.
// Up to six: later Roman numbers look like real words.
export const LEVEL_TOKENS = new Map([
  ['i', 1], ['ii', 2], ['iii', 3], ['iv', 4], ['v', 5], ['vi', 6],
  ['1', 1], ['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6],
]);

// A level as a word of its own, so not "5G", "3.0" or "Web3". "II/III" states both.
const LEVEL_RE = /(?:^|[\s,(\/\-\u2013\u2014])(?:level|lvl|grade|tier)?\s*(i{1,3}|iv|vi?|[1-6])(?=$|[\s,)\/\-\u2013\u2014])/giu;

// Words that say nothing about which job it is.
const ROLE_STOPWORDS = new Set([
  'junior', 'mid', 'middle', 'senior', 'staff', 'principal', 'lead', 'head',
  'chief', 'associate', 'intern', 'entry', 'level',
  'remote', 'hybrid', 'onsite', 'contract', 'contractor', 'freelance',
  'fulltime', 'parttime', 'permanent', 'temporary', 'intern', 'internship',
  'role', 'position', 'opportunity', 'team', 'based',
  'repost', 'reposted', 'relisted',
  'bangalore', 'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'pune', 'chennai',
  'london', 'berlin', 'paris', 'madrid', 'barcelona', 'amsterdam', 'dublin',
  'york', 'francisco', 'seattle', 'boston', 'austin', 'chicago', 'toronto',
  'tokyo', 'singapore', 'sydney', 'melbourne', 'lisbon', 'warsaw',
  'europe', 'emea', 'apac', 'latam', 'americas', 'india', 'spain', 'germany',
  'france', 'italy', 'canada', 'brazil', 'mexico', 'japan',
  'with', 'from', 'into', 'over', 'this', 'that',
]);

// "Member of Technical Staff, Connector Platform": only what follows tells the jobs apart. The whole phrase goes, because
// "member" and "technical" count in other titles.
const MTS_PREFIX = /\bmember\s+of\s+technical\s+staff\b/g;

// Short words that do tell jobs apart. Not AI or ML, which stand in too many titles.
const SHORT_SPECIALTY = new Set([
  'api', 'sre', 'sdk', 'cli', 'gpu', 'cpu',
  'ios', 'qa', 'ux', 'ui', 'ar', 'vr',
  'ocr', 'crm', 'erp',
]);

// Two titles that share only these are not the same job.
const BASELINE_TOKENS = new Set([
  'software', 'engineer', 'developer', 'manager', 'architect',
  'analyst', 'designer', 'consultant', 'specialist',
  'platform', 'systems', 'services',
  'backend', 'frontend', 'full', 'stack', 'fullstack',
  // "Product Manager - Marketplace" and "Product Manager - AI" are two jobs, and "ai" is dropped.
  'product',
]);

/**
 * Lower case, without accents, because the lists here have none: "Sênior" would split into "s" and "nior".
 * \p{Mn} and not \p{Diacritic}, which also matches signs that separate words, such as "·".
 *
 * @param {unknown} value - Raw title, possibly not a string.
 * @returns {string} Lowercased, accent-folded text.
 */
function normalizeTitle(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text
    .toLowerCase()
    .normalize('NFD')
    // Only marks on a Latin letter: in Devanagari, Cyrillic and Japanese they change the word.
    .replace(/(?<=[a-z])\p{Mn}+/gu, '')
    .normalize('NFC');
}

/**
 * The words of a title that count. BASELINE_TOKENS stay in, but alone they never make a match.
 *
 * @param {string} role - Raw role title from the tracker or TSV addition.
 * @returns {string[]} Ordered role-title tokens.
 */
export function roleTokens(role) {
  return normalizeTitle(role)
    // A plain word and not nothing: "Member of Technical Staff, Backend" would be one word, and a match needs two.
    .replace(MTS_PREFIX, ' engineer ')
    // "CI/CD" becomes one word before the slash goes, or both halves are too short to count.
    .replace(/\b([a-z0-9]{1,3})\/([a-z0-9]{1,3})\b/g, '$1$2')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => (w.length > 3 || SHORT_SPECIALTY.has(w)) && !ROLE_STOPWORDS.has(w));
}

/**
 * The levels a title states, as numbers, so II and 2 are equal.
 *
 * @param {string} title - Raw role title.
 * @returns {Set<number>} Empty when the title states no level.
 */
export function extractLevels(title) {
  const levels = new Set();
  for (const m of normalizeTitle(title).matchAll(LEVEL_RE)) {
    const level = LEVEL_TOKENS.get(m[1]);
    if (level !== undefined) levels.add(level);
  }
  return levels;
}

function extractSeniorities(title) {
  return statedSeniorities(title);
}

/**
 * Do two titles state the same seniority? Stricter than roleFuzzyMatch, for when the title is the only thing to go by.
 *
 * @param {string} a - First role title.
 * @param {string} b - Second role title.
 * @returns {boolean} True when both titles state the same set of seniority words, or none.
 */
export function senioritiesAgree(a, b) {
  const senA = statedSeniorities(a);
  const senB = statedSeniorities(b);
  return senA.size === senB.size && [...senA].every(s => senB.has(s));
}

const SENIORITY_ABBREVIATIONS = new Map([['sr', 'senior'], ['snr', 'senior'], ['jr', 'junior']]);

function statedSeniorities(title) {
  return new Set(
    normalizeTitle(title)
      .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .map(w => SENIORITY_ABBREVIATIONS.get(w) ?? w)
      .filter(w => SENIORITY_TOKENS.has(w))
  );
}

// Short codes such as DNB, FSI or GCP, which roleTokens() drops. Only in capitals, and only when the title is not all in
// capitals.
const SHORT_ACRONYM_NOISE = new Set([
  'ALL', 'AND', 'FOR', 'THE', 'NEW', 'FTE', 'PTE', 'LLC', 'INC', 'LTD',
  'SR', 'JR', 'II', 'III', 'IV', 'VI',
]);

export function extractShortAcronyms(title) {
  const text = String(title ?? '');
  // Any letter that is not a capital will do, also from a script that has none (Japanese, Arabic).
  const letters = text.replace(/[^\p{L}]/gu, '');
  if (letters === '' || letters.replace(/\p{Lu}/gu, '') === '') return new Set();
  const found = text.match(/(?<![A-Za-z0-9])[A-Z]{2,3}(?![A-Za-z0-9])/g) ?? [];
  // Codes with digits too: P2P, O2C, 5G, L2.
  const mixed = (text.match(/(?<![A-Za-z0-9])[A-Z0-9]{2,4}(?![A-Za-z0-9])/g) ?? [])
    .filter(w => /[A-Z]/.test(w) && /\d/.test(w));
  return new Set([...found, ...mixed].filter(w => !SHORT_ACRONYM_NOISE.has(w)));
}

/**
 * Do two titles probably mean the same job? They need two words in common, one of them not in BASELINE_TOKENS, and 60% of
 * all their words. "Full Stack Engineer, Foundation" and "Full Stack Engineer, Guarded Releases" stay two jobs.
 *
 * @param {string} a - First role title.
 * @param {string} b - Second role title.
 * @returns {boolean} True when the titles are similar enough to deduplicate.
 */
export function roleFuzzyMatch(a, b) {
  // The same text always matches, also a title without words that count. The tracker stores a pipe as a slash.
  const storedTitle = (value) => String(value ?? '').toLowerCase().replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim();
  const textA = storedTitle(a);
  const textB = storedTitle(b);
  if (textA && textA === textB) return true;

  const senA = extractSeniorities(a);
  const senB = extractSeniorities(b);

  // "Senior" and "Principal" differ. "Senior" and "Senior Staff" may match.
  if (senA.size > 0 && senB.size > 0) {
    const hasOverlap = [...senA].some(s => senB.has(s));
    if (!hasOverlap) return false;
  } else if (senA.size > 0 || senB.size > 0) {
    // roleTokens() drops these words, so "Associate Product Manager" would equal "Product Manager".
    const lone = senA.size > 0 ? senA : senB;
    if ([...lone].some(s => SUB_BASELINE_SENIORITY.has(s))) return false;
  }

  // A level on one side alone says nothing.
  const lvlA = extractLevels(a);
  const lvlB = extractLevels(b);
  if (lvlA.size > 0 && lvlB.size > 0 && ![...lvlA].some(l => lvlB.has(l))) return false;

  const wordsA = [...new Set(roleTokens(a))];
  const wordsB = [...new Set(roleTokens(b))];
  if (wordsA.length === 0 || wordsB.length === 0) return false;

  const setB = new Set(wordsB);
  const overlap = wordsA.filter(w => setB.has(w));
  if (overlap.length < 2) return false;

  const discriminating = overlap.filter(w => !BASELINE_TOKENS.has(w));
  if (discriminating.length === 0) return false;

  // One title is the other plus a word that counts: "Senior Analytics Engineer" and "Senior Analytics Engineer, People
  // Analytics" are two jobs.
  const smaller = wordsA.length <= wordsB.length ? wordsA : wordsB;
  const larger = wordsA.length <= wordsB.length ? wordsB : wordsA;
  const isProperSubset = larger.length > smaller.length && overlap.length === smaller.length;
  if (isProperSubset) {
    const smallerSet = new Set(smaller);
    const extraTokens = larger.filter(w => !smallerSet.has(w));
    if (extraTokens.some(w => !BASELINE_TOKENS.has(w))) return false;
  }

  // Each title has a word that the other lacks: "Customer Success Manager, Enterprise" and "..., Commercial" are two jobs,
  // though they share 60%. A plural is no difference.
  const setA = new Set(wordsA);
  const isPluralOf = (x, y) => x === `${y}s` || y === `${x}s`;
  const uniqueA = wordsA.filter(w => !setB.has(w) && !BASELINE_TOKENS.has(w));
  const uniqueB = wordsB.filter(w => !setA.has(w) && !BASELINE_TOKENS.has(w));
  const unmatchedA = uniqueA.filter(x => !uniqueB.some(y => isPluralOf(x, y)));
  const unmatchedB = uniqueB.filter(y => !uniqueA.some(x => isPluralOf(x, y)));
  if (unmatchedA.length > 0 && unmatchedB.length > 0) return false;

  // The same for short codes.
  const acrA = extractShortAcronyms(a);
  const acrB = extractShortAcronyms(b);
  if ([...acrA].some(w => !acrB.has(w)) && [...acrB].some(w => !acrA.has(w))) return false;

  // Of all the words, not of the shorter title: that would join titles with a long common start.
  const union = new Set([...wordsA, ...wordsB]).size;
  return overlap.length / union >= 0.6;
}
