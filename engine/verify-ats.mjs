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
import { decodeEntities } from './providers/_html-entities.mjs';
import { HEADING_LANGUAGES, HTML_ATTR_RE, headingPatterns, htmlLangAttribute, languageFromHtml } from './cv-lexicons.mjs';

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

// What stands in a tag after its name. A ">" in quotes does not end the tag.
const REST = `(?:"[^"]*"|'[^']*'|[^"'>])*`;
// A comment, a declaration, a whole script or stylesheet, or one tag. A "<" that starts none of them is text.
const MARKUP_RE = new RegExp(
  `<!--.*?(?:--!?>|$)|<[!?][^>]*>|<(script|style)(?=[\\s/>])${REST}>(.*?)(?:</\\1(?=[\\s/>])[^>]*>|$)|<(/?)([a-z][^\\s/>]*)${REST}>`,
  'gisy',
);

/**
 * For each place in the page, whether a tag whose name goes on there comes to its ">". Worked out once, from the
 * end: at every "<" of a broken page, MARKUP_RE would read all the rest of it again.
 * @param {string} html
 * @returns {Uint8Array}
 */
function tagEnds(html) {
  const inName = new Uint8Array(html.length + 1);
  const inRest = new Uint8Array(html.length + 1);
  const quote = { '"': html.length, "'": html.length }; // the next one of each kind
  for (let i = html.length - 1; i >= 0; i--) {
    const char = html[i];
    if (char === '"' || char === "'") {
      inRest[i] = inRest[quote[char] + 1] ?? 0;
      quote[char] = i;
    } else inRest[i] = char === '>' ? 1 : inRest[i + 1];
    inName[i] = inRest[i] || (/[\s/>]/.test(char) ? 0 : inName[i + 1]);
  }
  return inName;
}

/**
 * @param {string} html
 * @returns {Generator<RegExpExecArray>} What MARKUP_RE finds, in order.
 */
function* markupOf(html) {
  const ends = tagEnds(html);
  const lastEnd = html.lastIndexOf('>');
  const start = /<(?:(!--)|[!?]|\/?[a-z])/gi;
  for (let opened; (opened = start.exec(html));) {
    const [mark, comment] = opened;
    if (!comment && !(/[a-z]$/i.test(mark) ? ends[start.lastIndex] : opened.index < lastEnd)) continue;
    MARKUP_RE.lastIndex = opened.index;
    const found = MARKUP_RE.exec(html);
    if (!found) continue;
    start.lastIndex = MARKUP_RE.lastIndex;
    yield found;
  }
}
const BLOCK_RE = /^(?:br|p|div|li|h[1-6]|section|header|footer|tr|address)$/;

/**
 * The page as an employer's system reads it, without comments and scripts. A block starts a new line in `text`.
 * `body` is the text outside <header> and <footer>.
 * @param {string} html
 * @returns {{text:string, body:string, css:string[], tags:{name:string, close:boolean, source:string, start:number, end:number, inBody:boolean, closedAt?:number}[]}}
 */
function readPage(html) {
  const page = { text: '', body: '', css: [], tags: [] };
  let cursor = 0;
  let edges = 0; // how many <header> and <footer> are open
  const open = new Map(); // the tags of each name that wait for their closing one
  const add = (text) => {
    page.text += text;
    if (!edges) page.body += text;
  };
  // Entities are decoded: build-cv-html writes every apostrophe as &#39;.
  const addWords = (to) => add(decodeEntities(html.slice(cursor, to), { bareNumeric: true }).replace(/[\r\n]/g, ' '));
  for (const match of markupOf(html)) {
    const [source, raw, content, slash, rawName] = match;
    addWords(match.index);
    cursor = match.index + source.length;
    if (raw?.toLowerCase() === 'style') page.css.push(content);
    const name = rawName?.toLowerCase();
    const edge = name === 'header' || name === 'footer';
    if (edge && !slash) edges++;
    const start = page.text.length;
    add(BLOCK_RE.test(name) ? '\n' : ' ');
    if (name) {
      const tag = { name, close: Boolean(slash), source, start, end: page.text.length, inBody: !edges };
      page.tags.push(tag);
      if (!open.has(name)) open.set(name, []);
      if (!slash) open.get(name).push(tag);
      else if (open.get(name).length) open.get(name).pop().closedAt = start;
    }
    if (edge && slash && edges) edges--;
  }
  addWords(html.length);
  return page;
}

/** The value of an attribute, or ''. */
function attribute(tag, name) {
  for (const [, key, double, single, bare] of tag.source.matchAll(HTML_ATTR_RE)) {
    if (key.toLowerCase() === name) return double ?? single ?? bare ?? '';
  }
  return '';
}

const hasClass = (tag, name) => attribute(tag, 'class').split(/\s+/).includes(name);

/** The text in the element that a tag opens. A paragraph without its </p> ends with its line. */
function elementText({ text }, { end, closedAt }) {
  const lineEnd = text.indexOf('\n', end);
  return collapse(text.slice(end, closedAt ?? (lineEnd < 0 ? undefined : lineEnd)));
}

// A ";" in quotes or in brackets does not end a value. The lookahead leaves out a selector like `a:hover {`.
const DECLARATION_RE = /([\w-]+)\s*:((?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\([^)]*\)|[^;{}"'(])*)(?=[;}]|$)/gs;

/**
 * @param {string} css A stylesheet, or the value of a `style` attribute.
 * @returns {{prop:string, value:string}[]}
 */
function cssDeclarations(css) {
  return [...css.replace(/\/\*.*?(?:\*\/|$)/gs, ' ').matchAll(DECLARATION_RE)]
    .map(([, prop, value]) => ({ prop: prop.toLowerCase(), value: value.replace(/\s*!\s*important\s*$/i, '').trim() }));
}

/**
 * The font names one `font-family` asks for, lowercased. `var(--x, Georgia)` is not a name, but its
 * fallback is one. The value of `--x` is checked where it is declared.
 * @param {string} value
 * @returns {string[]}
 */
function parseFontFamilies(value) {
  return value
    .replace(/var\(\s*--[^\s,()]*\s*,?/gi, ' ')
    .split(',')
    .map(name => name.replace(/['"()]/g, '').trim().toLowerCase())
    .filter(Boolean);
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

// A value with a unit, like `11px`, is a column width and not a count.
const isMultiColumn = ({ prop, value }) => (prop === 'column-count' || prop === 'columns')
  && value.split(/\s+/).some(part => /^\d+$/.test(part) && Number(part) >= 2);

/**
 * Candidate section headings, lowercased: every `.section-title` element and every <h1> to <h6>.
 * @param {ReturnType<typeof readPage>} page
 * @returns {string[]}
 */
function headingsOf(page) {
  return page.tags
    .filter(tag => !tag.close && (/^h[1-6]$/.test(tag.name) || hasClass(tag, 'section-title')))
    .map(tag => elementText(page, tag))
    // The patterns are ASCII, so `Compétences` needs the folded text. The unfolded text stays for scripts
    // that folding empties (スキル, مهارات).
    .flatMap(text => [text.toLowerCase(), asciiFold(text).toLowerCase()])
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

/**
 * Score a CV HTML string for ATS-friendliness.
 * @param {string} html
 * @returns {{score:number, grade:string, issues:{id:string,severity:string,message:string}[]}}
 */
function auditAts(html) {
  const page = readPage(html);
  const text = collapse(page.text);
  const openTags = page.tags.filter(tag => !tag.close);
  const inlineStyles = openTags.map(tag => cssDeclarations(attribute(tag, 'style')));
  const sheets = page.css.flatMap(cssDeclarations);
  const declarations = [...sheets, ...inlineStyles.flat()];
  const issues = [];
  let score = 0;

  const add = (id, severity, message) => issues.push({ id, severity, message });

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
  const headings = headingsOf(page).join(' | ');
  const languages = headingLanguages(html);
  const hasHeading = (concept) => headingPatterns(concept, languages).some(re => re.test(headings));
  const required = [
    { name: 'Experience', concept: 'experience' },
    { name: 'Education', concept: 'education' },
    { name: 'Skills', concept: 'skills' },
  ];
  const missing = [];
  for (const s of required) {
    if (hasHeading(s.concept)) score += 5;
    else missing.push(s.name);
  }
  const bonus = ['summary', 'projects', 'certifications'].filter(hasHeading).length;
  score += Math.min(5, bonus * 2);
  if (missing.length) {
    add('section-headings', missing.length >= 2 ? 'critical' : 'warning',
      `Missing standard section heading(s): ${missing.join(', ')}. ATS parsers key off recognizable headings (Experience, Education, Skills).`);
  }

  // 3. Contact info in the body. Only real <header> and <footer> elements do not count: they become the
  // page regions that an ATS drops. The template's <div class="header"> parses fine.
  // A link counts too, for one whose text is not the address ("Email me").
  const mailLinks = openTags.filter(tag => /^\s*mailto:.+@.+/i.test(attribute(tag, 'href')));
  const hasEmail = EMAIL_RE.test(text) || mailLinks.length > 0;
  const emailInBody = EMAIL_RE.test(page.body) || mailLinks.some(tag => tag.inBody);
  const hasPhone = hasPhoneNumber(text) || openTags.some(tag => /^\s*tel:.*\d/i.test(attribute(tag, 'href')));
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
  const tables = openTags.filter(tag => tag.name === 'table').length;
  const isAbsolute = ({ prop, value }) => prop === 'position' && /^absolute$/i.test(value);
  const absPos = sheets.filter(isAbsolute).length + inlineStyles.filter(style => style.some(isAbsolute)).length;
  if (tables > 0) {
    layout -= 12;
    add('layout-tables', 'critical', `Found ${tables} <table> element(s). Table-based layouts scramble the reading order ATS extractors follow; use a single-column flow.`);
  }
  if (declarations.some(isMultiColumn)) {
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
  const contentImgs = openTags.filter(tag => tag.name === 'img' && !hasClass(tag, 'cv-photo'));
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
  for (const { prop, value } of declarations) {
    if (prop !== 'font-family' && !(prop.startsWith('--') && prop.endsWith('font-family'))) continue;
    for (const fam of parseFontFamilies(value)) {
      if (!GENERIC_FAMILIES.has(fam)) families.add(fam);
    }
  }
  const unsafeFonts = [...families].filter(f => !ATS_SAFE_FONTS.has(f));
  if (unsafeFonts.length === 0) {
    score += WEIGHTS.fonts;
  } else {
    score += Math.max(0, WEIGHTS.fonts - unsafeFonts.length * 3);
    add('fonts', 'warning', `Non-standard font(s): ${unsafeFonts.join(', ')}. Prefer widely-supported, embeddable fonts (Arial, Helvetica, Calibri, Times New Roman, Georgia) for reliable ATS text extraction.`);
  }

  // 7. UTF-8 declared.
  if (openTags.some(tag => tag.name === 'meta' && /charset\s*=\s*["']?\s*utf-8/i.test(tag.source))) {
    score += WEIGHTS.charset;
  } else {
    add('charset', 'warning', 'No <meta charset="utf-8"> declared. Declare UTF-8 so accented characters and symbols survive ATS text extraction.');
  }

  // 8. No hidden text, in stylesheets and inline styles.
  const hiddenSignals = [];
  const says = (prop, value) => declarations.some(d => d.prop === prop && value.test(d.value));
  if (says('display', /^none$/i)) hiddenSignals.push('display:none');
  if (says('visibility', /^hidden$/i)) hiddenSignals.push('visibility:hidden');
  if (says('font-size', /^[+-]?(?:0+(?:\.0+)?|\.0+)(?:[a-z%]+)?$/i)) hiddenSignals.push('font-size:0');
  // White text counts only in an inline style: in a stylesheet it is nearly always a badge or a header.
  // `-webkit-text-fill-color` overrides `color`.
  const isWhite = ({ prop, value }) => /^(?:-webkit-text-fill-)?color$/.test(prop)
    && /^(?:#fff(?:fff)?\b|white\b|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))/i.test(value);
  if (inlineStyles.flat().some(isWhite)) hiddenSignals.push('white-on-white text');
  if (hiddenSignals.length === 0) {
    score += WEIGHTS.hidden;
  } else {
    add('hidden-text', 'warning', `Possible hidden text / keyword stuffing (${hiddenSignals.join(', ')}). Hidden keywords are penalised by modern ATS and by recruiters who read the extracted text.`);
  }

  const formats = dateRangeFormats(text);
  if (formats.length > 1) {
    add('date-format-consistency', 'warning',
      `Date ranges mix ${formats.join(', ')}. Use one format throughout, preferably Mon YYYY (Jan 2020 – Mar 2023).`);
  }
  if (page.text.split('\n').some(hasContactGlyph)) {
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
  readPage,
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
