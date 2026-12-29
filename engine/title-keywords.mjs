// How a `title_filter` keyword matches a job title, for everything that filters titles. Not in scan.mjs,
// because that makes data/ when it is imported.

// `word:agent` matches the whole word only. Each entry asks for it, because a negative like "crypto" is
// often meant to catch "Cryptocurrency" too.
const WORD_PREFIX = 'word:';

// `stem:agent` matches a word that starts with it: Agentforce and Agentic, but not Reagents. A bare
// `agent` matches all three.
const STEM_PREFIX = 'stem:';

function escapeForRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// What counts as inside a word. Not \b, which knows ASCII only: `vp` would match inside an accented word.
// Chinese, Japanese and Korean letters are an edge, because they follow a Latin word without a space
// ("AI全栈工程师"). String.raw, or `\p` loses its backslash and the check is off without an error.
const WORD_CHAR = String.raw`(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{M}\p{N}_])`;
const anchoredPattern = (body) => new RegExp(`(?<!${WORD_CHAR})${body}(?!${WORD_CHAR})`, 'u');
// The keyword must start a word, which may go on after it.
const stemPattern = (body) => new RegExp(`(?<!${WORD_CHAR})${body}`, 'u');

// A matcher for a keyword with `word:` or `stem:`, or null when it has neither.
function compilePrefixedKeyword(kw) {
  if (kw.startsWith(WORD_PREFIX)) {
    const bare = kw.slice(WORD_PREFIX.length).trim();
    // An empty `word:` matches nothing. If it matched everything, one stray colon would reject a whole scan.
    if (!bare) return () => false;
    const re = anchoredPattern(escapeForRegExp(bare));
    return (lower) => re.test(lower);
  }
  if (kw.startsWith(STEM_PREFIX)) {
    const bare = kw.slice(STEM_PREFIX.length).trim();
    if (!bare) return () => false;
    const re = stemPattern(escapeForRegExp(bare));
    return (lower) => re.test(lower);
  }
  return null;
}

// Takes the accents off keyword and title: many Spanish and Portuguese boards write titles in capitals
// without accents. The dotless i of Turkish is a letter of its own, and in capitals an I. Not engine/lib/ascii-fold.mjs, which also drops spaces, ".NET" and "L&D".
function foldAccents(s) {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
}

// Also turns no-break and double spaces into one, or "product manager" misses "Product\u00a0Manager".
export function foldTitle(s) {
  return foldAccents(String(s ?? '').toLowerCase()).replace(/\s+/g, ' ');
}

/**
 * A matcher for one keyword. Two or three letters match as a whole word, so "coo" does not match
 * "Coordinator". Everything else matches as part of the title.
 * @param {string} kw - already trimmed and lowercased.
 * @returns {(lower: string) => boolean}
 */
export function compileKeyword(kw) {
  const prefixed = compilePrefixedKeyword(kw);
  if (prefixed) return prefixed;
  if (/^[a-z]{2,3}$/.test(kw)) {
    const re = anchoredPattern(kw);
    return (lower) => re.test(lower);
  }
  return (lower) => lower.includes(kw);
}

// "alert unless manager | director" rejects a title with "alert" only when neither exception is in it.
const UNLESS_SEPARATOR = /\s+unless\s+/;

/**
 * A matcher for one `title_filter.negative` entry.
 * @param {string} kw - already trimmed and lowercased.
 * @returns {(lower: string) => boolean} true when the entry vetoes the title.
 */
function compileNegativeKeyword(kw) {
  const parts = kw.split(UNLESS_SEPARATOR);
  if (parts.length !== 2 || !parts[0].trim()) return compileKeyword(kw);
  const veto = compileKeyword(parts[0].trim());
  const exceptions = parts[1].split('|').map(t => t.trim()).filter(Boolean).map(compileKeyword);
  if (exceptions.length === 0) return veto;
  return (lower) => veto(lower) && !exceptions.some(m => m(lower));
}

// "director + engineering" matches when every term is in the title, in any order, because titles differ
// in order and separators ("Director - Software Engineering", "Senior Director, Platform Engineering").
// The spaces around "+" are required, or "C++" would become "c" and match nearly every title.
export const AND_SEPARATOR = /\s+\+\s+/;

/**
 * A matcher for one `positive` entry.
 * @param {string} keyword - already trimmed and lowercased.
 * @returns {(lower: string) => boolean}
 */
export function compilePositiveKeyword(keyword) {
  return compileAndGroup(keyword, compileKeyword);
}

// The " + " of `title_filter.positive` and `domain_filter`, which differ only in how one term matches.
function compileAndGroup(keyword, compileTerm) {
  if (!AND_SEPARATOR.test(keyword)) return compileTerm(keyword);
  const terms = keyword.split(AND_SEPARATOR).map(t => t.trim()).filter(Boolean);
  if (terms.length === 0) return compileTerm(keyword);
  const matchers = terms.map(compileTerm);
  return (lower) => matchers.every(m => m(lower));
}

// An entry that is no text (null, a number) must not stop the scan.
function normalizeKeywords(arr, compile) {
  return (Array.isArray(arr) ? arr : [])
    .filter(k => typeof k === 'string')
    // "Java " ends with its space, so it is not "JavaScript". The first portals.yml has it so.
    .map(k => (/^[^\s:]+\s$/.test(k) ? `${WORD_PREFIX}${k}` : k))
    .map(k => foldTitle(k).trim())
    .filter(k => k.length > 0)
    .map(compile);
}

/**
 * A matcher for one `domain_filter` entry. Without a prefix it means `word:`, because one match lets in a
 * whole board: `defi` as part of a word also matches "Deficiência" and "Defiance". The price is that
 * "digital asset" misses "Digital Assets"; `stem:digital asset` finds both.
 * @param {string} kw - already trimmed and lowercased.
 * @returns {(lower: string) => boolean}
 */
function compileDomainKeyword(kw) {
  return compileAndGroup(kw, compileDomainTerm);
}

function compileDomainTerm(term) {
  if (term.startsWith(WORD_PREFIX) || term.startsWith(STEM_PREFIX)) return compileKeyword(term);
  return compileKeyword(WORD_PREFIX + term);
}

/**
 * The positions of `domain_filter` entries with an empty `word:` or `stem:`, alone or in a group
 * (`solana + word:`). Such an entry never matches and would drop every board, so scan-ats-full.mjs
 * refuses to start.
 * @param {unknown} domainKeywords - the raw `domain_filter` value from portals.yml.
 * @returns {number[]}
 */
export function barePrefixDomainKeywords(domainKeywords) {
  if (!Array.isArray(domainKeywords)) return [];
  const bare = (t) => [WORD_PREFIX, STEM_PREFIX].some((p) => t.startsWith(p) && t.slice(p.length).trim() === '');
  return domainKeywords.flatMap((item, idx) => (
    typeof item === 'string' && item.split(AND_SEPARATOR).map((t) => t.trim().toLowerCase()).some(bare) ? [idx] : []
  ));
}

/**
 * One test for a whole `domain_filter`, or null when there is none: the caller reports the filter only
 * when it ran.
 * @param {unknown} domainKeywords - the raw `domain_filter` value from portals.yml.
 * @returns {((title: string) => boolean) | null}
 */
export function buildDomainFilter(domainKeywords) {
  const matchers = normalizeKeywords(domainKeywords, compileDomainKeyword);
  if (matchers.length === 0) return null;
  return (title) => {
    const lower = foldTitle(title);
    return matchers.some(m => m(lower));
  };
}

/**
 * One test for a whole `title_filter`.
 * @param {{positive?: unknown, negative?: unknown}} [titleFilter]
 * @returns {(title: string) => boolean}
 */
export function buildTitleFilter(titleFilter) {
  // " + " works on the positive side only: a negative entry rejects by itself.
  const positive = normalizeKeywords(titleFilter?.positive, compilePositiveKeyword);
  const negative = normalizeKeywords(titleFilter?.negative, compileNegativeKeyword);

  return (title) => {
    const lower = foldTitle(title);
    // No positive entries means no limit, not "match nothing": a filter may only reject.
    const hasPositive = positive.length === 0 || positive.some(m => m(lower));
    const hasNegative = negative.some(m => m(lower));
    return hasPositive && !hasNegative;
  };
}
