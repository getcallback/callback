#!/usr/bin/env node

/**
 * Score how well an ATS can parse a generated CV, from 0 to 100. No network, no writes.
 * verify-cv-facts.mjs checks what a CV claims; this checks whether a machine can read it.
 *
 * Usage: node engine/verify-ats.mjs <generated-cv.html>
 * Exit 0 when the score is 70 or more and no issue is critical, else 1.
 */

import { readFileSync, statSync } from 'fs';
import { isAbsolute, join, basename } from 'path';
import { isMainModule } from './lib/is-main-module.mjs';
import { asciiFold } from './lib/ascii-fold.mjs';
import { HEADING_LANGUAGES, headingPatterns, htmlLangAttribute, languageFromHtml } from './cv-lexicons.mjs';

const MIN_SCORE = 70;

// The weights sum to 100.
const WEIGHTS = {
  text: 15,        // real, selectable text present (not image-only / rasterized)
  sections: 20,    // standard, recognizable section headings
  contact: 15,     // email (+ phone) reachable in the body
  layout: 20,      // single-column, no layout tables / multi-column CSS
  images: 10,      // no CV text baked into images
  fonts: 10,       // standard, embeddable fonts
  charset: 5,      // UTF-8 declared
  hidden: 5,       // no hidden text / keyword stuffing
};

const TEXT_MIN_CHARS = 300;      // below this, the CV likely has no real text layer
const TEXT_LOW_WITH_IMG = 800;   // images + this little text ⇒ text probably baked in

// A Japanese or Chinese CV says the same in about a third of the characters, so each CJK or Hangul
// character counts as three. Not as more: a CV that is only an image must still be caught.
const CJK_CHAR_WEIGHT = 3;
const CJK_CHAR_RE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu;

// Fonts that ATS text extractors read reliably. Any other font is reported as a risk.
const ATS_SAFE_FONTS = new Set([
  'arial', 'helvetica', 'helvetica neue', 'liberation sans', 'dejavu sans',
  'calibri', 'candara', 'corbel', 'segoe ui', 'tahoma', 'verdana', 'trebuchet ms',
  'times new roman', 'times', 'georgia', 'cambria', 'garamond', 'book antiqua',
  'palatino', 'palatino linotype', 'lato', 'roboto', 'open sans', 'noto sans',
  'source sans pro', 'pt sans',
  // CJK and Arabic fallbacks of templates/cv-template.html.
  'hiragino sans', 'hiragino kaku gothic pron', 'yu gothic', 'yugothic',
  'noto sans cjk jp', 'noto sans jp', 'meiryo', 'ms pgothic', 'pingfang sc',
  'hiragino sans gb', 'microsoft yahei', 'noto sans cjk sc', 'noto sans sc',
  'source han sans sc',
  // Korean and Traditional Chinese: the template names these fonts in every CV, English ones too.
  'apple sd gothic neo', 'malgun gothic', 'noto sans cjk kr', 'noto sans kr',
  'nanum gothic', 'pingfang tc', 'microsoft jhenghei', 'noto sans cjk tc',
  'noto sans tc', 'source han sans tc',
]);

// Generic CSS families, never reported.
const GENERIC_FAMILIES = new Set([
  'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji',
  '-apple-system', 'blinkmacsystemfont', 'inherit', 'initial', 'unset',
]);

// The lookbehind starts a match only at the beginning of a run of address characters, so a long run
// without @ is scanned once.
const EMAIL_RE = /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
// The length is bounded, so a match is never slow. hasPhoneNumber counts the digits: a date range like
// "2019 - 2024" has only 8.
const PHONE_CANDIDATE_RE = /\+?\(?\d[\d\s().-]{6,23}\d/g;
const PHONE_MIN_DIGITS = 9;
const PHONE_MAX_CANDIDATES = 50;   // bound the work on adversarial digit-heavy input

/**
 * @param {string} text
 * @returns {string}
 */
function collapse(text) {
  return text.replace(/\s+/g, ' ').trim();
}

// What a generated CV writes by name: markup, curly quotes, accented Latin letters. The rest is numeric.
const NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
  szlig: 'ß', thorn: 'þ', eth: 'ð', scaron: 'š', zcaron: 'ž', oelig: 'œ',
};

/**
 * Decode HTML entities in one pass, so `&amp;lt;` gives `&lt;` and is not decoded twice.
 * Names match in any case.
 * @param {string} text
 * @returns {string}
 */
function decodeEntities(text) {
  return text.replace(/&(#\d+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      // Lone surrogates and values out of range are not text.
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      if (code >= 0xd800 && code <= 0xdfff) return whole;
      return String.fromCodePoint(code);
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

/** A fragment as plain text. Entities are decoded, or `Exp&eacute;rience` matches no section heading. */
function stripInline(fragment) {
  return collapse(decodeEntities(fragment.replace(/<[^>]+>/g, ' ')));
}

/**
 * The font names one `font-family` declaration asks for. `var(--x, Georgia)` is not a name, but its
 * fallback is one. The value of `--x` is checked where it is declared.
 * @param {string} declaration The text after `font-family:`, up to the `;`.
 * @returns {string[]} Lowercased family names, empty entries removed.
 */
function parseFontFamilies(declaration) {
  return declaration
    // `var(--name` and the comma before its fallback. A name can be non-ASCII or hold a CSS escape, so it
    // is "anything but a separator". The separators are CSS whitespace, see cssTrim.
    .replace(/var\([ \t\n\f\r]*--(?:\\[\s\S]|[^ \t\n\f\r,()])*[ \t\n\f\r]*,?/gi, ' ')
    .split(',')
    // cssTrim, not `.trim()`: a name that starts with U+00A0 is not Arial and must not pass as Arial.
    .map(raw => cssTrim(raw.replace(/['"()]/g, '')).toLowerCase())
    .filter(Boolean);
}

/**
 * Trim the five characters that CSS calls whitespace. `.trim()` and `\s` also take U+00A0 and other
 * spaces, which CSS reads as part of a name.
 * @param {string} text
 * @returns {string}
 */
function cssTrim(text) {
  // Two scans from the ends: a `[ws]+$` regex is quadratic on a long run of whitespace.
  let start = 0;
  let end = text.length;
  while (start < end && isCssSpaceCode(text.charCodeAt(start))) start++;
  while (end > start && isCssSpaceCode(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

/**
 * A declaration value without a trailing `! important` (any case, any whitespace around the "!").
 * @param {string} value
 * @returns {string}
 */
function stripImportant(value) {
  let end = value.length;
  while (end > 0 && isCssSpaceCode(value.charCodeAt(end - 1))) end--;
  if (end < 9 || value.slice(end - 9, end).toLowerCase() !== 'important') return value;
  let bang = end - 9;
  while (bang > 0 && isCssSpaceCode(value.charCodeAt(bang - 1))) bang--;
  if (bang === 0 || value.charCodeAt(bang - 1) !== 0x21) return value;
  bang--;
  while (bang > 0 && isCssSpaceCode(value.charCodeAt(bang - 1))) bang--;
  return value.slice(0, bang);
}

/**
 * A font name made safe to print: a character that shows as blank, other than a plain space, becomes
 * an escape, so the reader sees why the name was reported.
 * @param {string} name
 * @returns {string}
 */
function describeFontName(name) {
  return name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}]/gu, ch => {
    if (ch === ' ') return ch;
    const code = ch.codePointAt(0);
    // Above U+FFFF only the braced form shows where the escape ends.
    return code > 0xffff
      ? `\\u{${code.toString(16)}}`
      : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}

/**
 * Remove `<script>` elements and comments: a `mailto:` in one of them is not contact info.
 * @param {string} html
 * @returns {string}
 */
function stripCommentScriptRegions(html) {
  return stripMarkupRegions(html, false);
}

/**
 * Like stripCommentScriptRegions, and `<style>` elements go too.
 * @param {string} html
 * @returns {string}
 */
function stripNonContentRegions(html) {
  return stripMarkupRegions(html, true);
}

/**
 * @param {string} html
 * @param {boolean} dropStyle
 * @returns {string}
 */
function stripMarkupRegions(html, dropStyle) {
  const out = [];
  let cursor = 0;
  for (const ev of scanMarkup(html)) {
    if (ev.kind === 'comment' || ev.kind === 'junk' || (ev.kind === 'raw' && (ev.name === 'script' || dropStyle))) {
      out.push(html.slice(cursor, ev.start), ' ');
      cursor = ev.end;
    }
  }
  out.push(html.slice(cursor));
  return out.join('');
}

const isTagSpace = c => c === 9 || c === 10 || c === 12 || c === 13 || c === 32;
const COMMENT_END = /--!?>/g;
// Elements whose content is plain text to the tokenizer, so a "<" inside is not markup. `plaintext` never ends.
const TEXT_MODE_CLOSE = new Map();
function textModeClose(name) {
  let re = TEXT_MODE_CLOSE.get(name);
  if (!re) {
    re = new RegExp('</' + name + '(?=[\\t\\n\\f\\r />])', 'gi');
    TEXT_MODE_CLOSE.set(name, re);
  }
  return re;
}
const TEXT_MODE_ELEMENTS = new Set(['title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

/**
 * Read one tag from just after its name, as the HTML tokenizer does. `end` is past the closing `>`, or -1
 * when the input ends inside the tag. A quote opens a value only straight after `=`, and a `/` inside
 * an unquoted value belongs to the value.
 * @param {string} html
 * @param {number} from
 * @returns {{end:number, selfClosing:boolean}}
 */
function scanTag(html, from) {
  const n = html.length;
  const BEFORE_NAME = 0, NAME = 1, AFTER_NAME = 2, BEFORE_VALUE = 3, DQ = 4, SQ = 5, UQ = 6, AFTER_Q = 7, SELF = 8;
  let st = BEFORE_NAME;
  for (let j = from; j < n; j++) {
    const c = html.charCodeAt(j);
    switch (st) {
      case BEFORE_NAME:
        if (isTagSpace(c)) break;
        if (c === 47) st = SELF;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        else st = NAME;
        break;
      case NAME:
        if (isTagSpace(c)) st = AFTER_NAME;
        else if (c === 47) st = SELF;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        else if (c === 61) st = BEFORE_VALUE;
        break;
      case AFTER_NAME:
        if (isTagSpace(c)) break;
        if (c === 47) st = SELF;
        else if (c === 61) st = BEFORE_VALUE;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        else st = NAME;
        break;
      case BEFORE_VALUE:
        if (isTagSpace(c)) break;
        if (c === 34) st = DQ;
        else if (c === 39) st = SQ;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        else st = UQ;
        break;
      case DQ:
        if (c === 34) st = AFTER_Q;
        break;
      case SQ:
        if (c === 39) st = AFTER_Q;
        break;
      case UQ:
        if (isTagSpace(c)) st = BEFORE_NAME;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        break;
      case AFTER_Q:
        if (isTagSpace(c)) st = BEFORE_NAME;
        else if (c === 47) st = SELF;
        else if (c === 62) return { end: j + 1, selfClosing: false };
        else { st = BEFORE_NAME; j--; }
        break;
      default: // SELF: "/" seen
        if (c === 62) return { end: j + 1, selfClosing: true };
        st = BEFORE_NAME;
        j--;
    }
  }
  return { end: -1, selfClosing: false };
}

// Start tags that leave SVG/MathML content (HTML parsing: "in foreign content").
const FOREIGN_BREAKOUT = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'embed',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li', 'listing', 'menu', 'meta',
  'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span', 'strong', 'strike', 'sub', 'sup', 'table',
  'tt', 'u', 'ul', 'var',
]);
const hasFontBreakoutAttribute = tag => ['color', 'face', 'size'].some(a => tagAttributes(tag).has(a));
const SVG_INTEGRATION = new Set(['foreignobject', 'desc', 'title']);
const MATH_TEXT_INTEGRATION = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);

/**
 * The attributes of one start tag, as the tokenizer reads them: the first of two equal names wins, and
 * text inside a quoted value is never an attribute.
 * @param {string} tag the tag source, `<name ...>`
 * @returns {Map<string,string>} lowercased name to raw value
 */
function tagAttributes(tag) {
  const attrs = new Map();
  const n = tag.length;
  let i = 1;
  while (i < n && !isTagSpace(tag.charCodeAt(i)) && tag[i] !== '/' && tag[i] !== '>') i++;
  while (i < n) {
    while (i < n && (isTagSpace(tag.charCodeAt(i)) || tag[i] === '/')) i++;
    if (i >= n || tag[i] === '>') break;
    const nameStart = i++;
    while (i < n) {
      const c = tag.charCodeAt(i);
      if (isTagSpace(c) || c === 47 || c === 62 || c === 61) break;
      i++;
    }
    const name = tag.slice(nameStart, i).toLowerCase();
    let j = i;
    while (j < n && isTagSpace(tag.charCodeAt(j))) j++;
    let value = '';
    if (tag[j] === '=') {
      j++;
      while (j < n && isTagSpace(tag.charCodeAt(j))) j++;
      const quote = tag[j];
      if (quote === '"' || quote === "'") {
        const close = tag.indexOf(quote, j + 1);
        value = tag.slice(j + 1, close === -1 ? n : close);
        i = close === -1 ? n : close + 1;
      } else {
        let e = j;
        while (e < n && !isTagSpace(tag.charCodeAt(e)) && tag[e] !== '>') e++;
        value = tag.slice(j, e);
        i = e;
      }
    }
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return attrs;
}

/**
 * Index of the `<` that closes a `<script>`, or -1. Follows the tokenizer's escape states: a `</script>`
 * inside `<!-- <script> ... </script> -->` does not end the element.
 * @param {string} html
 * @param {number} from
 * @param {{dash:number}} cache the next "-->" (-2 not looked up, -1 none), shared by all scripts of one scan
 * @returns {number}
 */
function scriptEnd(html, from, cache) {
  const n = html.length;
  let state = 0; // 0 data, 1 escaped, 2 double escaped
  let i = from;
  let lt = html.indexOf('<', i);
  while (i < n) {
    if (lt !== -1 && lt < i) lt = html.indexOf('<', i);
    // "-->" only matters inside an escape, so it is looked up only then.
    let dash = -1;
    if (state !== 0) {
      if (cache.dash !== -1 && cache.dash < i) cache.dash = html.indexOf('-->', i);
      dash = cache.dash;
    }
    // Only "-->" leaves the escaped states: "--!>" closes a comment, not script text.
    if (dash !== -1 && (lt === -1 || dash < lt)) {
      state = 0;
      i = dash + 3;
      continue;
    }
    if (lt === -1) return -1;
    if (html.startsWith('<!--', lt)) {
      if (state === 0) state = 1;
      i = lt + 2; // the dashes may also start a "-->"
    } else if (matchesTagWord(html, lt + 1, 'script')) {
      if (state === 1) state = 2;
      i = lt + 7;
    } else if (html[lt + 1] === '/' && matchesTagWord(html, lt + 2, 'script')) {
      if (state !== 2) return lt;
      state = 1;
      i = lt + 8;
    } else {
      i = lt + 1;
    }
  }
  return -1;
}

/**
 * Whether `word` (any case) sits at `at` and is followed by whitespace, "/" or ">".
 * @param {string} html
 * @param {number} at
 * @param {string} word
 * @returns {boolean}
 */
function matchesTagWord(html, at, word) {
  if (html.slice(at, at + word.length).toLowerCase() !== word) return false;
  const c = html.charCodeAt(at + word.length);
  return isTagSpace(c) || c === 47 || c === 62;
}

// What the HTML parser calls "special": the end tag of another element does not pass through these.
const HTML_SPECIAL = new Set([
  'address', 'applet', 'area', 'article', 'aside', 'base', 'basefont', 'bgsound', 'blockquote', 'body', 'br',
  'button', 'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dir', 'div', 'dl', 'dt', 'embed',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'head', 'header', 'hgroup', 'hr', 'html', 'iframe', 'img', 'input', 'keygen', 'li', 'link', 'listing',
  'main', 'marquee', 'menu', 'meta', 'nav', 'noembed', 'noframes', 'noscript', 'object', 'ol', 'p', 'param',
  'plaintext', 'pre', 'script', 'search', 'section', 'select', 'source', 'style', 'summary', 'table', 'tbody',
  'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul', 'wbr', 'xmp',
]);
const HTML_VOID = new Set([
  'area', 'base', 'basefont', 'bgsound', 'br', 'col', 'embed', 'frame', 'hr', 'img', 'input', 'keygen', 'link',
  'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * The open SVG and MathML elements, and the HTML elements inside their integration points. An HTML end
 * tag cannot pass a `barrier`. Names are indexed so that a run of unmatched end tags stays linear.
 */
class OpenForeign {
  constructor() {
    this.items = [];
    this.byName = new Map(); // name -> indexes into items, innermost last
    this.barriers = [];      // indexes of barrier entries
    this.foreign = [];       // indexes of SVG/MathML entries
    this.htmlEntries = [];   // indexes of HTML entries
  }

  get size() { return this.items.length; }

  get top() { return this.items[this.items.length - 1]; }

  /** The tokenizer's "adjusted current node is a foreign element": CDATA is a section. */
  get inForeignElement() { return this.size > 0 && this.top.ns !== 'html'; }

  /** Foreign content rules apply: the innermost element is foreign and not an integration point. */
  get inForeignContent() { return this.size > 0 && this.top.ns !== 'html' && !this.top.integration; }

  push(name, ns, integration = false) {
    const barrier = ns !== 'html' || HTML_SPECIAL.has(name);
    const at = this.items.length;
    this.items.push({ name, ns, integration, barrier });
    let list = this.byName.get(name);
    if (!list) this.byName.set(name, list = []);
    list.push(at);
    if (barrier) this.barriers.push(at);
    (ns === 'html' ? this.htmlEntries : this.foreign).push(at);
  }

  truncate(length) {
    while (this.items.length > length) {
      const item = this.items.pop();
      this.byName.get(item.name).pop();
      if (item.barrier) this.barriers.pop();
      (item.ns === 'html' ? this.htmlEntries : this.foreign).pop();
    }
  }

  /** Foreign content ends at a breakout tag: pop to an integration point or an HTML element. */
  leaveForeign() {
    while (this.size > 0 && this.top.ns !== 'html' && !this.top.integration) this.truncate(this.size - 1);
  }

  /** A start tag that ends an open paragraph, list item or definition, as the HTML parser does. */
  implyEnd(name) {
    const top = this.top;
    if (!top || top.ns !== 'html') return;
    if ((top.name === 'p' && P_CLOSERS.has(name))
      || (name === 'li' && top.name === 'li')
      || ((name === 'dd' || name === 'dt') && (top.name === 'dd' || top.name === 'dt'))) {
      this.truncate(this.size - 1);
    }
  }

  /**
   * An end tag. Inside a foreign element the nearest open element of that name closes, up to an HTML
   * element. Inside an HTML element the search stops at an integration point, and a name that is not
   * special also stops at a special element: `</svg>` inside `<foreignObject><div>` is ignored.
   */
  close(name) {
    const list = this.byName.get(name);
    if (!list || list.length === 0) return;
    const at = list[list.length - 1];
    const lastHtml = this.htmlEntries.length ? this.htmlEntries[this.htmlEntries.length - 1] : -1;
    if (this.top.ns !== 'html') {
      if (lastHtml < at) this.truncate(at);
      return;
    }
    const lastForeign = this.foreign.length ? this.foreign[this.foreign.length - 1] : -1;
    if (at < lastForeign || this.items[at].ns !== 'html') return;
    if (!HTML_SPECIAL.has(name)) {
      const lastBarrier = this.barriers.length ? this.barriers[this.barriers.length - 1] : -1;
      if (lastBarrier > at) return;
    }
    this.truncate(at);
  }
}

/**
 * One linear pass over the markup, as the HTML tokenizer reads it. Yields:
 * - `comment`: also one that ends as `<!-->`, `<!--->` or `--!>`;
 * - `decl`: a declaration or bogus comment up to the first ">", CDATA inside SVG/MathML up to "]]>";
 * - `tag`: a start or end tag;
 * - `raw`: a whole `<script>` or `<style>` element;
 * - `junk`: a tag the input ends inside, which a browser drops.
 * @param {string} html
 * @returns {Generator<{kind:'comment'|'decl'|'tag'|'raw'|'junk', start:number, end:number, name?:string, close?:boolean, selfClosing?:boolean, bodyStart?:number, bodyEnd?:number, closed?:boolean}>}
 */
function* scanMarkup(html) {
  const n = html.length;
  const scriptCache = { dash: -2 };
  // Raw text and the self-closing flag are HTML rules: they do not apply inside SVG and MathML, but they do
  // again inside an integration point, whose children are HTML.
  const open = new OpenForeign();
  let i = 0;
  while (i < n) {
    const idx = html.indexOf('<', i);
    if (idx === -1) return;
    const next = html[idx + 1];
    if (html.startsWith('<!--', idx)) {
      let end;
      if (html[idx + 4] === '>') end = idx + 5;
      else if (html.startsWith('->', idx + 4)) end = idx + 6;
      else {
        COMMENT_END.lastIndex = idx + 4;
        const m = COMMENT_END.exec(html);
        end = m ? m.index + m[0].length : n;
      }
      yield { kind: 'comment', start: idx, end };
      i = end;
      continue;
    }
    const close = next === '/';
    if (next === '!' || next === '?' || (close && html[idx + 2] !== undefined && !/[a-zA-Z]/.test(html[idx + 2]))) {
      let end;
      if (close && html[idx + 2] === '>') {
        end = idx + 3;
      } else if (open.inForeignElement && html.startsWith('<![CDATA[', idx)) {
        const cdataEnd = html.indexOf(']]>', idx + 9);
        end = cdataEnd === -1 ? n : cdataEnd + 3;
      } else {
        const gt = html.indexOf('>', idx + 2);
        end = gt === -1 ? n : gt + 1;
      }
      yield { kind: 'decl', start: idx, end };
      i = end;
      continue;
    }
    const nameStart = idx + (close ? 2 : 1);
    const first = html.charCodeAt(nameStart) | 32;
    if (!(first >= 97 && first <= 122)) { i = idx + 1; continue; }
    let nameEnd = nameStart + 1;
    while (nameEnd < n && !isTagSpace(html.charCodeAt(nameEnd)) && html[nameEnd] !== '/' && html[nameEnd] !== '>') nameEnd++;
    const name = html.slice(nameStart, nameEnd).toLowerCase();
    const { end, selfClosing } = scanTag(html, nameEnd);
    if (end === -1) {
      yield { kind: 'junk', start: idx, end: n };
      return;
    }
    // An HTML tag like these ends foreign content and is read as HTML.
    if (open.inForeignContent && (close ? name === 'br' || name === 'p'
      : FOREIGN_BREAKOUT.has(name) || (name === 'font' && hasFontBreakoutAttribute(html.slice(idx, end))))) {
      open.leaveForeign();
    }
    const foreign = open.inForeignContent;
    if (!close && (name === 'style' || name === 'script') && !(foreign && selfClosing)) {
      let bodyEnd;
      if (name === 'script') {
        bodyEnd = scriptEnd(html, end, scriptCache);
      } else {
        const re = /<\/style(?=[\t\n\f\r />])/gi;
        re.lastIndex = end;
        const m = re.exec(html);
        bodyEnd = m ? m.index : -1;
      }
      if (bodyEnd === -1) {
        yield { kind: 'raw', name, start: idx, bodyStart: end, bodyEnd: n, end: n, closed: false };
        return;
      }
      const closeTag = scanTag(html, bodyEnd + 2 + name.length);
      const rawEnd = closeTag.end === -1 ? n : closeTag.end;
      yield { kind: 'raw', name, start: idx, bodyStart: end, bodyEnd, end: rawEnd, closed: true };
      i = rawEnd;
      continue;
    }
    if (close) {
      open.close(name);
    } else if (name === 'svg' || name === 'math') {
      if (!selfClosing) open.push(name, name);
    } else if (foreign) {
      if (!selfClosing) {
        const ns = open.top.ns;
        let integration = ns === 'svg' ? SVG_INTEGRATION.has(name) : MATH_TEXT_INTEGRATION.has(name);
        if (ns === 'math' && name === 'annotation-xml') {
          const encoding = (tagAttributes(html.slice(idx, end)).get('encoding') ?? '').toLowerCase();
          integration = encoding === 'text/html' || encoding === 'application/xhtml+xml';
        }
        open.push(name, ns, integration);
      }
    } else if (open.size > 0) {
      // Tracked so that an end tag cannot pass it. HTML ignores the self-closing flag, so only void elements stay closed.
      open.implyEnd(name);
      if (!HTML_VOID.has(name)) open.push(name, 'html');
    }
    yield { kind: 'tag', start: idx, end, name, close, selfClosing };
    i = end;
    // The self-closing flag counts only in foreign content: `<title/>` in HTML still opens its text mode.
    if (!close && !foreign && TEXT_MODE_ELEMENTS.has(name)) {
      if (name === 'plaintext') return;
      const re = textModeClose(name);
      re.lastIndex = end;
      const m = re.exec(html);
      if (!m) return; // the rest is text
      i = m.index;
    }
  }
}

/**
 * Decoded text, with a newline where a block element starts or ends.
 * @param {string} html
 * @returns {string}
 */
function visibleTextWithBreaks(html) {
  const out = [];
  let cursor = 0;
  const fragment = end => decodeEntities(html.slice(cursor, end)).replace(/[\r\n]/g, ' ');
  for (const ev of scanMarkup(html)) {
    if (ev.kind === 'comment') continue;
    const boundary = /^(?:br|p|div|li|h[1-6]|section|header|footer|tr|address)$/.test(ev.name);
    out.push(fragment(ev.start), boundary ? '\n' : ' ');
    cursor = ev.end;
  }
  out.push(fragment(html.length));
  return out.join('');
}

/**
 * The text an ATS is left with. Entities are decoded: build-cv-html writes every apostrophe as &#39;, so
 * "Master's degree" would look missing.
 * @param {string} html
 * @returns {string}
 */
function extractVisibleText(html) {
  return collapse(visibleTextWithBreaks(stripNonContentRegions(html)));
}

/**
 * Length of the text with each CJK or Hangul character counted CJK_CHAR_WEIGHT times.
 * @param {string} text
 * @returns {number}
 */
function weightedTextLength(text) {
  const cjk = (text.match(CJK_CHAR_RE) || []).length;
  return text.length + cjk * (CJK_CHAR_WEIGHT - 1);
}

/**
 * Whether the text holds a phone-shaped run with at least PHONE_MIN_DIGITS digits.
 * @param {string} text
 * @returns {boolean}
 */
function hasPhoneNumber(text) {
  const candidates = text.match(PHONE_CANDIDATE_RE);
  if (!candidates) return false;
  for (const candidate of candidates.slice(0, PHONE_MAX_CANDIDATES)) {
    if ((candidate.match(/\d/g) || []).length >= PHONE_MIN_DIGITS) return true;
  }
  return false;
}

const OPEN_END = 'present|current|now|ongoing|date';
const DATE_SEPARATOR = '\\s*(?:[-–—]{1,2}|\\bto\\b|\\buntil\\b|\\bthrough\\b)\\s*';
const CV_MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?'
  + '|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CV_DATE = '(?:' + CV_MONTH + "\\.? *(?:, *)?(?:\\d{4}|['’]\\d{2})"
  + '|(?:0?[1-9]|1[0-2]) *[/.] *\\d{4}'
  + '|\\d{4}(?:-(?:0[1-9]|1[0-2]))?)';
const CV_DATE_RANGE_RE = new RegExp(
  // A country calling code can precede a subscriber number shaped like two years.
  '(?<!\\+\\d{1,3} )(?<![\\w./-])(' + CV_DATE + ')' + DATE_SEPARATOR
    + '(' + CV_DATE + '|' + OPEN_END + ')(?!\\w|[./-]\\d)', 'gi',
);

function dateRangeFormats(text) {
  const formats = new Set();
  let count = 0;
  for (const [, start, end] of text.matchAll(CV_DATE_RANGE_RE)) {
    count++;
    for (const point of [start, end]) {
      if (!/\d/.test(point)) continue; // the open end, such as Present
      if (/^[a-z]/i.test(point)) formats.add(/['’]/.test(point) ? "Mon 'YY" : 'Mon YYYY');
      else if (point.includes('-')) formats.add('YYYY-MM');
      else if (/[/.]/.test(point)) formats.add('MM/YYYY');
      else formats.add('YYYY');
    }
  }
  return count >= 2 ? [...formats] : [];
}

function hasContactGlyph(line) {
  // Pictograms only: letters of other scripts and Unicode punctuation are valid CV text.
  if (!/[☎☏📞📱📲✆✉📧📨📩📬📍🌐🔗]/u.test(line)) return false;
  // A numeric date range beside a location pin can look like a phone number.
  return EMAIL_RE.test(line) || hasPhoneNumber(collapse(line).replace(CV_DATE_RANGE_RE, ' '));
}

/**
 * Whether a real `<a href>` holds a `mailto:` or `tel:`, for a link whose text is not the address ("Email me").
 * @param {string} html
 * @returns {{email:boolean, phone:boolean}}
 */
function linkContacts(html) {
  let email = false, phone = false;
  for (const ev of scanMarkup(html)) {
    if (ev.kind !== 'tag' || ev.close) continue;
    const raw = tagAttributes(html.slice(ev.start, ev.end)).get('href');
    if (raw === undefined) continue;
    const href = raw.trim();
    if (/^mailto:.+@.+/i.test(href)) email = true;
    else if (/^tel:.*\d/i.test(href)) phone = true;
  }
  return { email, phone };
}

/**
 * @param {string} decl
 * @returns {{prop:string, val:string}|null}
 */
function parseCssDeclaration(decl) {
  const colon = decl.indexOf(':');
  if (colon === -1) return null;
  const prop = cssTrim(decl.slice(0, colon)).toLowerCase();
  if (!prop) return null;
  const rawVal = cssTrim(decl.slice(colon + 1));
  const val = stripImportant(rawVal);
  return { prop, val };
}

// A value with a unit, like `11px`, is a column width and not a count.
function isMultiColumnDecl({ prop, val }) {
  if (prop === 'column-count') {
    const clean = cssTrim(val);
    return /^\d+$/.test(clean) && Number(clean) >= 2;
  }
  if (prop === 'columns') {
    for (const token of cssTrim(val).split(/[ \t\n\f\r]+/)) {
      if (/^\d+$/.test(token) && Number(token) >= 2) return true;
    }
  }
  return false;
}

/**
 * The markup with every `<style>` element's contents removed.
 * @param {string} html
 * @returns {string}
 */
function stripStyleBodies(html) {
  let out = '';
  let cursor = 0;
  for (const blk of scanStyleBlocks(html)) {
    out += html.slice(cursor, blk.bodyStart) + html.slice(blk.bodyEnd, blk.end);
    cursor = blk.end;
  }
  return out + html.slice(cursor);
}

/**
 * Each real `<style>` element: one written inside a quoted attribute or a comment is skipped.
 * @param {string} html
 * @returns {{bodyStart:number, bodyEnd:number, end:number}[]}
 */
function scanStyleBlocks(html) {
  const blocks = [];
  for (const ev of scanMarkup(html)) {
    if (ev.kind === 'raw' && ev.name === 'style' && ev.closed) {
      blocks.push({ bodyStart: ev.bodyStart, bodyEnd: ev.bodyEnd, end: ev.end });
    }
  }
  return blocks;
}

/**
 * Each `<style>` body on its own, so an unfinished comment in one cannot swallow the next.
 * @param {string} html
 * @returns {string[]}
 */
function extractStyleBodies(html) {
  return scanStyleBlocks(html).map(blk => html.slice(blk.bodyStart, blk.bodyEnd));
}

/**
 * Every inline `style` value, in either kind of quotes.
 * @param {string} html
 * @returns {string[]}
 */
function extractInlineStyles(html) {
  const styles = [];
  for (const ev of scanMarkup(html)) {
    if (ev.kind !== 'tag' || ev.close) continue;
    const style = tagAttributes(html.slice(ev.start, ev.end)).get('style');
    if (style !== undefined) styles.push(style);
  }
  return styles;
}

// UTF-16 code units that cssDeclarations reacts to.
const BACKSLASH = 0x5c;
const SLASH = 0x2f;
const STAR = 0x2a;
const SEMICOLON = 0x3b;
const DOUBLE_QUOTE = 0x22;
const SINGLE_QUOTE = 0x27;
const LPAREN = 0x28;
const RPAREN = 0x29;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const LF = 0x0a;
const CR = 0x0d;
const FF = 0x0c;
// Lowercase ASCII letters, for the `| 32` case fold that finds `url`.
const LOWER_U = 0x75;
const LOWER_R = 0x72;
const LOWER_L = 0x6c;
// CSS whitespace, see cssTrim.
const isCssSpaceCode = c => c === 0x20 || c === 0x09 || c === LF || c === CR || c === FF;
// URL_TAIL_BREAK: a character before `url` that makes it part of a longer name.
const CUSTOM_PROPERTY_HEAD = /^[ \t\n\f\r]*--[^\s:;{}()]*[ \t\n\f\r]*:/;
const URL_TAIL_BREAK = /[\w\u0080-\uffff-]/;

/**
 * Split CSS into its declarations as a browser does. A `;` ends one only outside strings, comments and
 * open brackets. A backslash escapes the next character (CRLF counts as one), a comment counts as
 * whitespace, a raw newline ends a string, and an unquoted `url(` is raw text up to the first
 * unescaped `)`. One pass, linear on any input.
 * @param {string} style
 * @returns {string[]}
 */
function cssDeclarations(style, { blocks = false } = {}) {
  const declarations = [];
  // Code units and slices, not one string for each character: that is slow on a long style.
  const n = style.length;
  // A stack of the code units that close each open bracket. Nothing nests deeper than the string is long.
  const closers = new Uint8Array(n + 1);
  let depth = 0;
  // The declaration being read starts at `start`. `parts` stays null until a comment is replaced by a space.
  let start = 0;
  let parts = null;
  let quote = 0;
  let customValue = false;
  for (let i = 0; i < n; i++) {
    const c = style.charCodeAt(i);
    if (c === BACKSLASH && i + 1 < n) {
      i += style.charCodeAt(i + 1) === CR && style.charCodeAt(i + 2) === LF ? 2 : 1;
      continue;
    }
    if (quote) {
      if (c === quote || c === LF || c === CR || c === FF) quote = 0;
      continue;
    }
    if (c === SLASH && style.charCodeAt(i + 1) === STAR) {
      const end = style.indexOf('*/', i + 2);
      parts ??= [];
      if (i > start) parts.push(style.slice(start, i));
      parts.push(' ');
      i = end === -1 ? n : end + 1;
      start = i + 1;
      continue;
    }
    // A `{` after `--name:` belongs to the value of that custom property, not to a rule.
    if (blocks && c === LBRACE && depth === 0 && !customValue) {
      const head = parts === null ? style.slice(start, i) : parts.join('') + style.slice(start, i);
      if (CUSTOM_PROPERTY_HEAD.test(head)) customValue = true;
      else {
        parts = null;
        start = i + 1;
        continue;
      }
    }
    if ((c === SEMICOLON || (blocks && c === RBRACE)) && depth === 0) {
      if (parts === null) {
        declarations.push(style.slice(start, i));
      } else {
        if (i > start) parts.push(style.slice(start, i));
        declarations.push(parts.join(''));
        parts = null;
      }
      start = i + 1;
      customValue = false;
      continue;
    }
    // The `(` of an unquoted `url(`. `| 32` folds ASCII case; a regex here is slow on a run of open brackets.
    if (
      c === LPAREN && i >= 3
      && (style.charCodeAt(i - 1) | 32) === LOWER_L
      && (style.charCodeAt(i - 2) | 32) === LOWER_R
      && (style.charCodeAt(i - 3) | 32) === LOWER_U
      && (i - 4 < 0 || !URL_TAIL_BREAK.test(style[i - 4]))
    ) {
      let bodyStart = i + 1;
      while (bodyStart < n && isCssSpaceCode(style.charCodeAt(bodyStart))) bodyStart++;
      const bodyFirst = style.charCodeAt(bodyStart);
      if (bodyFirst !== DOUBLE_QUOTE && bodyFirst !== SINGLE_QUOTE) {
        let end = i + 1;
        while (end < n && style.charCodeAt(end) !== RPAREN) {
          end += style.charCodeAt(end) === BACKSLASH ? 2 : 1;
        }
        // `start` stays, so the body is copied as it stands.
        i = Math.min(end, n - 1);
        continue;
      }
    }
    if (c === DOUBLE_QUOTE || c === SINGLE_QUOTE) quote = c;
    else if (c === LPAREN) closers[depth++] = RPAREN;
    else if (c === LBRACKET) closers[depth++] = RBRACKET;
    else if (c === LBRACE) closers[depth++] = RBRACE;
    else if (depth > 0 && c === closers[depth - 1]) depth--;
  }
  if (parts === null) {
    declarations.push(style.slice(start));
  } else {
    if (n > start) parts.push(style.slice(start));
    declarations.push(parts.join(''));
  }
  return declarations;
}

// Tags that end an open <p> without a </p>.
const P_CLOSERS = new Set([
  'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'address', 'blockquote', 'pre',
  'ul', 'ol', 'li', 'dl', 'dd', 'dt', 'table', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'form', 'fieldset',
  'figure', 'figcaption', 'hr', 'details', 'summary', 'menu', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'body', 'html',
]);

/**
 * The text of every `.section-title` element, in one pass. Text is collected once, so deep nesting does
 * not cost the depth squared.
 * @param {string} contentHtml
 * @returns {string[]}
 */
function sectionTitleTexts(contentHtml) {
  // pieces[k] is the text before tag k; pieces[tags.length] is the tail.
  const pieces = [];
  const tags = [];
  let last = 0;
  for (const ev of scanMarkup(contentHtml)) {
    if (ev.kind !== 'tag') continue;
    pieces.push(contentHtml.slice(last, ev.start));
    tags.push({ index: ev.start, text: contentHtml.slice(ev.start, ev.end) });
    last = ev.end;
  }
  pieces.push(contentHtml.slice(last));
  const stacks = new Map(); // tag name -> open entries, innermost last
  const spans = [];         // { tag, open, k0, k1, order } k0/k1: tag indexes bounding the body
  const headingOpens = [];  // { tag, order, matched }
  let openP = null;
  const finishP = (k1) => {
    if (!openP) return;
    if (openP.entry) { openP.entry.matched = true; spans.push({ tag: 'p', k0: openP.entry.k0, k1, order: openP.entry.order }); }
    openP = null;
  };
  for (let k = 0; k < tags.length; k++) {
    const t = tags[k].text;
    const nm = /^<(\/?)([a-z][a-z0-9]*)/i.exec(t);
    if (!nm) continue;
    const closing = nm[1] === '/';
    const name = nm[2].toLowerCase();
    const after = t.charCodeAt(nm[0].length);
    const delimOpen = after === 0x3e || isCssSpaceCode(after) || after === 0x2f;
    const delimClose = after === 0x3e || isCssSpaceCode(after);
    if (P_CLOSERS.has(name) && (closing ? delimClose : delimOpen) && name !== 'p' && openP) finishP(k);
    if (closing) {
      if (!delimClose) continue;
      if (name === 'p') { finishP(k); continue; }
      const st = stacks.get(name);
      if (st && st.length) {
        const e = st.pop();
        if (e.heading) { e.matched = true; spans.push({ tag: name, k0: e.k0, k1: k, order: e.order }); }
      }
      continue;
    }
    if (!delimOpen && !/^<[a-z][a-z0-9]*\b/i.test(t)) continue;
    const classes = tagAttributes(t).get('class');
    const heading = classes !== undefined && /(?:^|[ \t\n\f\r])section-title(?:[ \t\n\f\r]|$)/.test(classes);
    const entry = { heading, k0: k + 1, order: headingOpens.length, matched: false };
    if (heading) headingOpens.push({ tag: name, order: entry.order, entry });
    if (name === 'p') {
      finishP(k);
      if (delimOpen) openP = { entry: heading ? entry : null };
      continue;
    }
    if (!delimOpen) continue;
    if (!stacks.has(name)) stacks.set(name, []);
    stacks.get(name).push(entry);
  }
  // The end of the input closes an open paragraph, as the HTML parser does.
  finishP(tags.length);
  // A heading whose tag never closes hides itself and every later heading of the same tag name.
  const firstUnclosed = new Map();
  for (const h of headingOpens) {
    if (!h.entry.matched && !firstUnclosed.has(h.tag)) firstUnclosed.set(h.tag, h.order);
  }
  spans.sort((x, y) => x.order - y.order);
  const nonEmpty = [];
  for (let q = 0; q < pieces.length; q++) if (pieces[q].trim() !== '') nonEmpty.push(q);
  const out = [];
  for (const sp of spans) {
    const cut = firstUnclosed.get(sp.tag);
    if (cut !== undefined && sp.order >= cut) continue;
    // Only pieces with text are joined (found by binary search), so empty nesting levels cost nothing.
    let lo = 0, hi = nonEmpty.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (nonEmpty[mid] < sp.k0) lo = mid + 1; else hi = mid; }
    const parts = [];
    for (let q = lo; q < nonEmpty.length && nonEmpty[q] <= sp.k1; q++) parts.push(pieces[nonEmpty[q]]);
    out.push(stripInline(parts.join(' ')));
  }
  return out;
}

/**
 * Candidate section headings, lowercased: every `.section-title` element and every <h1> to <h6>.
 * @param {string} html
 * @returns {string[]}
 */
function extractHeadings(html) {
  const contentHtml = stripNonContentRegions(html);
  const out = [...sectionTitleTexts(contentHtml)];
  // Each open <h1> to <h6> pairs with the next closing one. One pass, so a run that never closes stays linear.
  const hTags = [...scanMarkup(contentHtml)].filter(ev => ev.kind === 'tag' && /^h[1-6]$/.test(ev.name));
  for (let k = 0; k < hTags.length; k++) {
    if (hTags[k].close) continue;
    let c = k + 1;
    while (c < hTags.length && !(hTags[c].close && /^<\/h[1-6]>$/i.test(contentHtml.slice(hTags[c].start, hTags[c].end)))) c++;
    if (c >= hTags.length) break;
    out.push(stripInline(contentHtml.slice(hTags[k].end, hTags[c].start)));
    k = c;
  }
  // The patterns are ASCII, so `Compétences` needs the folded text. The unfolded text stays for scripts
  // that folding empties (スキル, مهارات).
  return out
    .flatMap(s => [s.toLowerCase(), asciiFold(s).toLowerCase()])
    .filter(Boolean);
}

/**
 * The language the document declares, if Callback knows its headings.
 * @param {string} html
 * @returns {string|null}
 */
function headingLanguageFromHtml(html) {
  const supported = languageFromHtml(html);
  if (supported) return supported;
  const rawAttr = htmlLangAttribute(html);
  if (!rawAttr) return null;
  const raw = rawAttr.trim().replace(/_/g, '-').toLowerCase();
  const primary = raw.split('-')[0];
  return HEADING_LANGUAGES.find((code) => code.toLowerCase() === raw)
    ?? HEADING_LANGUAGES.find((code) => code.toLowerCase() === primary)
    ?? null;
}

/**
 * The languages whose headings count. English always does: a CV may keep English headings. A document
 * that declares no language is checked against all of them, or a good German CV without `lang` fails.
 * @param {string} html
 * @returns {string[]}
 */
function headingLanguages(html) {
  const declared = headingLanguageFromHtml(html);
  if (declared) return declared === 'en' ? ['en'] : ['en', declared];
  return HEADING_LANGUAGES;
}

/**
 * Tested on the raw text and on its ASCII fold: Latin patterns are written without accents, and folding
 * empties Cyrillic, Arabic, Devanagari, CJK and Hangul text.
 * @param {RegExp[]} patterns
 * @param {string} raw lowercased heading blob
 * @param {string} folded asciiFold(raw)
 * @returns {boolean}
 */
function matchesHeading(patterns, raw, folded) {
  return patterns.some(re => re.test(raw) || (folded && re.test(folded)));
}

/**
 * @param {number} score
 * @returns {string} One of A, B, C, D, F.
 */
function gradeFor(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

// `structural` reads markup and styling, so it also holds for an unrendered template. `content` needs
// the filled-in CV.
const CHECK_SCOPE = {
  'text-layer': 'content',
  'section-headings': 'content',
  'email-in-header-footer': 'content',
  'email-missing': 'content',
  'phone-missing': 'content',
  'contact-glyphs': 'content',
  'date-format-consistency': 'content',
  'layout-tables': 'structural',
  'multi-column': 'structural',
  'absolute-positioning': 'structural',
  'images-text-baked': 'content',
  'images-non-photo': 'structural',
  'fonts': 'structural',
  'charset': 'structural',
  'hidden-text': 'structural',
};

/**
 * Score a CV HTML string for ATS-friendliness.
 * @param {string} html
 * @returns {{score:number, grade:string, issues:{id:string,scope:'structural'|'content',severity:string,message:string}[]}}
 */
function auditAts(html) {
  const htmlNoCS = stripCommentScriptRegions(html);
  const contentHtml = stripNonContentRegions(htmlNoCS);
  const visibleLines = visibleTextWithBreaks(contentHtml);
  const text = collapse(visibleLines);
  // A `style="…"` inside a CSS comment is not a rendered span.
  const inlineStyles = extractInlineStyles(stripStyleBodies(htmlNoCS));
  const cssParsedDecls = extractStyleBodies(htmlNoCS)
    .flatMap(body => cssDeclarations(body, { blocks: true }))
    .map(parseCssDeclaration).filter(Boolean);
  const inlineParsedLists = inlineStyles.map(s => cssDeclarations(s).map(parseCssDeclaration).filter(Boolean));
  const allParsedDecls = [...cssParsedDecls, ...inlineParsedLists.flat()];
  const issues = [];
  let score = 0;

  const add = (id, severity, message) => issues.push({ id, scope: CHECK_SCOPE[id], severity, message });

  // 1. Selectable text, weighted by script.
  const textVolume = weightedTextLength(text);
  const volumeNote = textVolume === text.length
    ? `${text.length} chars`
    : `${text.length} chars, ${textVolume} script-weighted`;
  if (textVolume >= TEXT_MIN_CHARS) {
    score += WEIGHTS.text;
  } else {
    add('text-layer', 'critical', `Very little selectable text (${volumeNote}, expected >= ${TEXT_MIN_CHARS}). The CV may be image-based or rasterized; ATS parsers need a real text layer.`);
  }

  // 2. Standard section headings, in the document's own language.
  const headingBlob = extractHeadings(contentHtml).join(' | ');
  const foldedBlob = asciiFold(headingBlob);
  const languages = headingLanguages(html);
  const required = [
    { name: 'Experience', concept: 'experience' },
    { name: 'Education', concept: 'education' },
    { name: 'Skills', concept: 'skills' },
  ];
  const missing = [];
  for (const s of required) {
    if (matchesHeading(headingPatterns(s.concept, languages), headingBlob, foldedBlob)) score += 5;
    else missing.push(s.name);
  }
  const bonus = ['summary', 'projects', 'certifications']
    .filter(concept => matchesHeading(headingPatterns(concept, languages), headingBlob, foldedBlob)).length;
  score += Math.min(5, bonus * 2);
  if (missing.length) {
    add('section-headings', missing.length >= 2 ? 'critical' : 'warning',
      `Missing standard section heading(s): ${missing.join(', ')}. ATS parsers key off recognizable headings (Experience, Education, Skills).`);
  }

  // 3. Contact info in the body. Only real <header> and <footer> elements are taken out: they become the
  // page regions that an ATS drops. The template's <div class="header"> parses fine.
  const bodyOnlyHtml = contentHtml
    .replace(/<header\b[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ');
  const bodyText = extractVisibleText(bodyOnlyHtml);
  const links = linkContacts(contentHtml);
  const bodyLinks = linkContacts(bodyOnlyHtml);
  const hasEmail = EMAIL_RE.test(text) || links.email;
  const emailInBody = EMAIL_RE.test(bodyText) || bodyLinks.email;
  const hasPhone = hasPhoneNumber(text) || links.phone;
  // An address only in a <header> or <footer> is critical: isPass would let a warning through.
  if (emailInBody) {
    score += 10;
  } else if (hasEmail) {
    add('email-in-header-footer', 'critical', 'Contact email appears only inside a semantic <header>/<footer> element; ATS routinely drop those regions, so the address is effectively unreachable. Move contact details into the main document body.');
  } else {
    add('email-missing', 'critical', 'No email address found. ATS and recruiters need a parseable contact email in the body of the CV.');
  }
  if (hasPhone) score += 5;
  else add('phone-missing', 'info', 'No phone number detected (optional, but many ATS intake forms expect one).');

  // 4. One column, no layout tables. `display:table` on one element does not reorder content, so it is fine.
  let layout = WEIGHTS.layout;
  const contentTags = [...scanMarkup(contentHtml)].filter(ev => ev.kind === 'tag' && !ev.close);
  const tableTags = contentTags.filter(ev => ev.name === 'table').length;
  const multiColumn = allParsedDecls.some(isMultiColumnDecl);
  const absPos = cssParsedDecls.filter(d => d.prop === 'position' && /^absolute$/i.test(cssTrim(d.val))).length
    + inlineParsedLists.filter(list => list.some(d => d.prop === 'position' && /^absolute$/i.test(cssTrim(d.val)))).length;
  if (tableTags > 0) {
    layout -= 12;
    add('layout-tables', 'critical', `Found ${tableTags} <table> element(s). Table-based layouts scramble the reading order ATS extractors follow; use a single-column flow.`);
  }
  if (multiColumn) {
    layout -= 8;
    add('multi-column', 'warning', 'CSS multi-column layout detected (column-count/columns). Single-column content parses most reliably.');
  }
  if (absPos > 0) {
    layout -= 4;
    add('absolute-positioning', 'warning', `Found ${absPos} absolutely-positioned element(s); absolute positioning can break ATS reading order.`);
  }
  score += Math.max(0, layout);

  // 5. No CV text baked into images.
  let imageScore = WEIGHTS.images;
  // Content regions only: a CSS comment in templates/cv-template.html holds the text "<img>".
  const imgs = contentTags.filter(ev => ev.name === 'img').map(ev => contentHtml.slice(ev.start, ev.end));
  const contentImgs = imgs.filter(tag => !/(?:^|[ \t\n\f\r])cv-photo(?:[ \t\n\f\r]|$)/.test(tagAttributes(tag).get('class') ?? ''));
  if (contentImgs.length > 0 && textVolume < TEXT_LOW_WITH_IMG) {
    imageScore = 0;
    add('images-text-baked', 'critical', `Found ${contentImgs.length} content image(s) with little surrounding text (${volumeNote}). Text baked into images is invisible to ATS.`);
  } else if (contentImgs.length > 0) {
    imageScore -= 5;
    add('images-non-photo', 'warning', `Found ${contentImgs.length} non-photo image(s). Ensure no CV text (skills, headings, contact) is baked into images — ATS cannot read image text.`);
  }
  score += Math.max(0, imageScore);

  // 6. Standard, embeddable fonts, in stylesheets and inline styles.
  const families = new Set();
  for (const { prop, val } of allParsedDecls) {
    if (prop !== 'font-family' && !(prop.startsWith('--') && prop.endsWith('font-family'))) continue;
    for (const fam of parseFontFamilies(val)) {
      if (!GENERIC_FAMILIES.has(fam)) families.add(fam);
    }
  }
  const unsafeFonts = [...families].filter(f => !ATS_SAFE_FONTS.has(f));
  if (unsafeFonts.length === 0) {
    score += WEIGHTS.fonts;
  } else {
    score += Math.max(0, WEIGHTS.fonts - unsafeFonts.length * 3);
    add('fonts', 'warning', `Non-standard font(s): ${unsafeFonts.map(describeFontName).join(', ')}. Prefer widely-supported, embeddable fonts (Arial, Helvetica, Calibri, Times New Roman, Georgia) for reliable ATS text extraction.`);
  }

  // 7. UTF-8 declared.
  if (contentTags.some(ev => ev.name === 'meta' && /charset\s*=\s*["']?\s*utf-8/i.test(contentHtml.slice(ev.start, ev.end)))) {
    score += WEIGHTS.charset;
  } else {
    add('charset', 'warning', 'No <meta charset="utf-8"> declared. Declare UTF-8 so accented characters and symbols survive ATS text extraction.');
  }

  // 8. No hidden text, in stylesheets and inline styles.
  const hiddenSignals = [];
  if (allParsedDecls.some(d => d.prop === 'display' && /^none$/i.test(cssTrim(d.val)))) hiddenSignals.push('display:none');
  if (allParsedDecls.some(d => d.prop === 'visibility' && /^hidden$/i.test(cssTrim(d.val)))) hiddenSignals.push('visibility:hidden');
  if (allParsedDecls.some(d => d.prop === 'font-size' && /^[+-]?(?:0+(?:\.0+)?|\.0+)(?:[a-z%]+)?$/i.test(cssTrim(d.val)))) hiddenSignals.push('font-size:0');
  // White text counts only in an inline style: in a stylesheet it is nearly always a badge or a header.
  // `-webkit-text-fill-color` overrides `color`. The style is split first, so text in a string or comment
  // does not count, and each piece is tested from its start: `background-color:#fff` is a visible badge.
  // Whitespace is that of CSS, see cssTrim.
  const ws = '[ \\t\\n\\f\\r]*';
  const whiteDeclaration = new RegExp(
    `^${ws}(?:-webkit-text-fill-)?color${ws}:${ws}(?:#fff(?:fff)?\\b|white\\b|rgb\\(${ws}255${ws},${ws}255${ws},${ws}255${ws}\\))`,
    'i',
  );
  if (inlineStyles.some(s => cssDeclarations(s).some(d => whiteDeclaration.test(d)))) {
    hiddenSignals.push('white-on-white text');
  }
  if (hiddenSignals.length === 0) {
    score += WEIGHTS.hidden;
  } else {
    add('hidden-text', 'warning', `Possible hidden text / keyword stuffing (${hiddenSignals.join(', ')}). Hidden keywords are penalised by modern ATS and by recruiters who read the extracted text.`);
  }

  const formats = dateRangeFormats(text.replace(/&(?:ndash|mdash);/gi, '–'));
  if (formats.length > 1) {
    add('date-format-consistency', 'warning',
      `Date ranges mix ${formats.join(', ')}. Use one format throughout, preferably Mon YYYY (Jan 2020 – Mar 2023).`);
  }
  if (visibleLines.split(/[\r\n]+/).some(hasContactGlyph)) {
    add('contact-glyphs', 'warning', 'Decorative contact icons may disappear during ATS extraction. Use plain text for contact details.');
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, grade: gradeFor(score), issues };
}

/**
 * Whether a result passes the gate: score at or above the threshold and no
 * critical issue.
 * @param {{score:number, issues:{severity:string}[]}} result
 * @returns {boolean}
 */
function isPass(result) {
  return result.score >= MIN_SCORE && !result.issues.some(i => i.severity === 'critical');
}

export {
  extractVisibleText,
  extractHeadings,
  auditAts,
  isPass,
  MIN_SCORE,
};

/**
 * @param {{score:number, grade:string, issues:{severity:string,message:string}[]}} result
 * @param {string} file - Display name for the checked file.
 * @returns {void}
 */
function printHuman(result, file) {
  const pass = isPass(result);
  console.log(`ATS check: ${file}`);
  console.log(`Score: ${result.score}/100 (${result.grade})   Threshold: ${MIN_SCORE}`);
  if (result.issues.length) {
    console.log('\nIssues:');
    for (const i of result.issues) console.log(`  [${i.severity}] ${i.message}`);
  }
  console.log(`\nATS check ${pass ? 'passed' : 'failed'}: ${file}`);
  if (!pass) {
    console.log('Fix the critical/warning items above.');
  }
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);

  let targetArg = '';

  for (const arg of args) {
    if (arg === '--help' || arg === '-h') {
      // handled below
    } else if (arg.startsWith('--')) {
      console.error(`ERROR: unknown option: ${arg}`);
      process.exit(1);
    } else if (!targetArg) {
      targetArg = arg;
    } else {
      console.error(`ERROR: unexpected extra positional argument: ${arg}`);
      process.exit(1);
    }
  }

  const helpRequested = args.includes('--help') || args.includes('-h');
  if (!targetArg || helpRequested) {
    console.log(`Usage: node engine/verify-ats.mjs <generated-cv.html>

Scores a generated CV's HTML for ATS parseability (0-100 + letter grade) and lists
concrete, fixable issues. Deterministic, read-only. Exits 0 when the score is
${MIN_SCORE} or more and no critical issue is present, else 1.`);
    // An explicit --help is a success; a missing target is a usage error.
    process.exit(helpRequested ? 0 : 1);
  }

  const targetPath = isAbsolute(targetArg) ? targetArg : join(process.cwd(), targetArg);
  let html;
  try {
    if (!statSync(targetPath).isFile()) throw new Error('not a regular file');
    html = readFileSync(targetPath, 'utf-8');
  } catch (err) {
    console.error(`ERROR: cannot read target file: ${targetArg} (${err.code || err.message})`);
    process.exit(1);
  }
  const result = auditAts(html);
  printHuman(result, basename(targetPath));
  // Not process.exit: buffered output drains first.
  process.exitCode = isPass(result) ? 0 : 1;
}
