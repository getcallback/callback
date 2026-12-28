// @ts-check
import { ENTITIES, LEGACY_NAMES } from './_html-entity-table.mjs';

// The one decoder of HTML entities for all readers, named (&amp;) and numeric (&#252; / &#xfc;).
//
// Letters too, because a European board writes `D&eacute;veloppeur` in its titles. An unknown name stays as written.
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç',
  egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
  ntilde: 'ñ',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü',
  yacute: 'ý', yuml: 'ÿ', szlig: 'ß',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ',
  Ccedil: 'Ç',
  Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
  Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï',
  Ntilde: 'Ñ',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü',
  Yacute: 'Ý',
  deg: '°', hellip: '…', laquo: '«', raquo: '»', ndash: '–', mdash: '—',
  // Attribute mode reads the full table in _html-entity-table.mjs, not this one.
  colon: ':', sol: '/',
  Tab: '\t', NewLine: '\n',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201C', rdquo: '\u201D', middot: '·', euro: '€', bull: '•', trade: '™', minus: '−',
  // Symbols, because a posting writes its pay as `&pound;60,000`.
  cent: '¢', pound: '£', yen: '¥', curren: '¤', brvbar: '¦', sect: '§',
  uml: '¨', copy: '©', ordf: 'ª', not: '¬', shy: '­', reg: '®',
  macr: '¯', plusmn: '±', sup2: '²', sup3: '³', acute: '´', micro: 'µ',
  para: '¶', cedil: '¸', sup1: '¹', ordm: 'º', frac14: '¼', frac12: '½',
  frac34: '¾', iquest: '¿', times: '×', divide: '÷', iexcl: '¡',
  eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ',
};

// HTML reads the numeric references 0x80 to 0x9F as windows-1252. Five of them have no character and stay controls.
const WINDOWS_1252_C1 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const CASE_INSENSITIVE_NAMES = new Set(['amp', 'lt', 'gt', 'quot', 'apos', 'nbsp']);

/**
 * Whether a numeric reference gives a character that is safe in a title: the set Char of XML 1.0 §2.2. String.fromCodePoint
 * would also give NUL, control characters, lone surrogates and U+FFFE, which break the files that a title is written to.
 *
 * `&#146;` stays a control character here. Only attribute mode makes U+2019 of it.
 *
 * @param {number} code
 */
function isEmittableCodePoint(code) {
  return code === 0x9 || code === 0xa || code === 0xd
    || (code >= 0x20 && code <= 0xd7ff)
    || (code >= 0xe000 && code <= 0xfffd)
    || (code >= 0x10000 && code <= 0x10ffff);
}

// The default mode wants the semicolon. Decimal and hex are apart, so that `&#1a2;` matches neither and stays as written.
// A name can have digits after its first letter (`&frac12;`, `&sup2;`).
const STRICT_REF = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g;
// Attribute mode reads like a browser: a numeric reference needs no semicolon (`&#58//x` is `://x`), and neither does an old
// name such as `&amp`, unless a letter, a digit or `=` follows (`&amp=1`, `&ampx` and `&notit;` stay as written).
const ATTRIBUTE_REF = /&(?:(#[xX][0-9a-fA-F]+|#[0-9]+);?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g;
const LEGACY_MAX = 6;

/** The text inside a tag of a feed: a CDATA section as it is, anything else decoded. @param {string} inner */
export function feedText(inner) {
  const cdata = inner.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decodeEntities(inner)).trim();
}

/** The text of the first <tag> in a block of a feed, or ''. The name can have a namespace (tt:city). @param {string} block @param {string} tag */
export function tagText(block, tag) {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? feedText(m[1]) : '';
}

/**
 * @param {string} s
 * @param {{bareNumeric?: boolean}} [opts]
 */
export function decodeEntities(s, { bareNumeric = false } = {}) {
  if (bareNumeric) return s.replace(ATTRIBUTE_REF, (m, numeric, name, semi, at) => {
    if (numeric === undefined) {
      if (semi && Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
      for (let n = Math.min(name.length, LEGACY_MAX); n >= 2; n--) {
        const head = name.slice(0, n);
        if (!LEGACY_NAMES.has(head)) continue;
        const next = n < name.length ? name[n] : s[at + m.length];
        return next !== undefined && /[A-Za-z0-9=]/.test(next) ? m : ENTITIES[head];
      }
      return m;
    }
    const isHex = numeric[1] === 'x' || numeric[1] === 'X';
    const code = parseInt(numeric.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    // As a browser does: NUL, a surrogate and anything past U+10FFFF become U+FFFD.
    if (code >= 0x80 && code <= 0x9f) return WINDOWS_1252_C1[code - 0x80];
    return code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
  });
  return s.replace(STRICT_REF, (m, ref) => {
    if (ref[0] === '#') {
      const isHex = ref[1] === 'x' || ref[1] === 'X';
      const code = parseInt(ref.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      // Else it stays as written: `&#0;` in a title does no harm, a real NUL does.
      return isEmittableCodePoint(code) ? String.fromCodePoint(code) : m;
    }
    // Case matters: `&Eacute;` is É and not é. Only for the basic names old pages write `&AMP;` too.
    if (Object.hasOwn(NAMED_ENTITIES, ref)) return NAMED_ENTITIES[ref];
    const lower = ref.toLowerCase();
    return CASE_INSENSITIVE_NAMES.has(lower) ? NAMED_ENTITIES[lower] : m;
  });
}
