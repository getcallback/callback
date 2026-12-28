/**
 * Reads the structure of cv.md, also of one that Pandoc made from a Word file:
 *
 *   ## **[Professional Experience]{.smallcaps}**
 *   ### **Acme Health, Inc.** --- New York, NY (Remote)
 *   **Senior Director, Platform Engineering**\
 *   **09/2021 -- Present**
 *
 * In two steps. normalizePandocLine() leaves `**bold**` and escapes alone, so a caller can still ask whether a whole line
 * is bold. toPlainText() is for a value that was already found. Escapes go last: `\*\*` is two asterisks, not bold.
 */
import { aliasSectionKey } from './cv-section-aliases.mjs';

// A line of `---` or a row of a table is no prose, so its dashes stay.
const THEMATIC_BREAK_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const TABLE_ROW_RE = /^\s*\|/;

/**
 * Takes out Pandoc's spans and line breaks. Bold and punctuation stay.
 *
 * @param {string} line
 * @returns {string}
 */
export function unwrapPandocLine(line) {
  let s = String(line ?? '').replace(/\r$/, '');
  // One backslash at the end is a line break. Two are a real backslash.
  s = s.replace(/(?<!\\)((?:\\\\)*)\\\s*$/, '$1');
  // `[Experience]{.smallcaps}` becomes `Experience`.
  return s.replace(/\[([^\]\n]*)\]\{[^}\n]*\}/g, '$1');
}

export function normalizePandocLine(line) {
  let s = unwrapPandocLine(line);
  if (!THEMATIC_BREAK_RE.test(s) && !TABLE_ROW_RE.test(s)) {
    // Pandoc writes an em dash as `---` and an en dash as `--`.
    s = s.replace(/(?<!-)---(?!-)/g, '—').replace(/(?<!-)--(?!-)/g, '–');
  }
  return s;
}

function unescapeMarkdownPunctuation(text) {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/**
 * The plain text of a value: no emphasis, no escapes, single spaces.
 *
 * @param {string} text
 * @returns {string}
 */
export function toPlainText(text) {
  const unbolded = String(text ?? '')
    // In a word, underscores are only underscores (acme__labs).
    .replace(/(?<![\\\p{L}\p{N}_])__(?!\s)(.+?)(?<![\\\s])__(?![\p{L}\p{N}_])/gu, '$1')
    .replace(/(?<!\\)\*\*/g, '')
    .trim();
  return unescapeMarkdownPunctuation(stripItalicWrapper(unbolded))
    .replace(/\s+/g, ' ')
    .trim();
}

// Only when the whole value is one italic run: `*A* and *B*` and `* x *` stay as they are.
function stripItalicWrapper(s) {
  const m = s.match(/^([*_])(?!\s)(.*?)(?<![\s\\])\1$/s);
  if (!m || m[2] === '') return s;
  const inner = m[2];
  if (new RegExp(`(?<!\\\\)\\${m[1]}`).test(inner)) return s;
  return inner;
}

// A heading of exactly `level`, without Pandoc's `{#experience .unnumbered}` and closing hashes, else null.
function headingSource(line, level) {
  const m = String(line ?? '').match(new RegExp(`^ {0,3}#{${level}}\\s+(.+?)\\s*$`));
  if (!m) return null;
  return m[1]
    .replace(/\s*\{[^}]*\}\s*$/, '')
    .replace(/\s+#+\s*$/, '');
}

/**
 * The plain text of a heading of exactly `level`, or null.
 *
 * @param {string} line a line already passed through normalizePandocLine()
 * @param {number} level
 * @returns {string|null}
 */
export function headingText(line, level) {
  const source = headingSource(line, level);
  return source === null ? null : toPlainText(source);
}

/**
 * headingText() with each link read as its text: `### [Acme](https://acme.example) — Remote` is `Acme — Remote`. Links are
 * read before the escapes go, or `\[Acme\]` would look like one.
 *
 * @param {string} line a line already passed through normalizePandocLine()
 * @param {number} level
 * @returns {string|null}
 */
export function headingTextWithoutLinks(line, level) {
  const source = headingSource(line, level);
  return source === null ? null : toPlainText(stripMarkdownLinks(source));
}

/**
 * The text of a line that is bold from end to end, or null. A note in italics after it is allowed and left out:
 * `**Lyon | 2021 – 2025** *(contract signed in October 2020)*`.
 *
 * @param {string} line a line already passed through normalizePandocLine()
 * @returns {string|null}
 */
export function boldLineText(line) {
  const m = String(line ?? '').match(/^(\*\*|__)(.+?)\1(?:\s+(?:\*[^*\s][^*]*\*|_[^_\s][^_]*_))?\s*$/);
  if (!m) return null;
  // `**Title** · **2020**` matches as one run, so bold marks inside it mean that there are more.
  if (new RegExp(`(?<!\\\\)${m[1] === '**' ? '\\*\\*' : '__'}`).test(m[2])) return null;
  return toPlainText(m[2]);
}

// Only names that cv-section-aliases.mjs does not have ("Employment History"), and those of the first languages here.
// Add a new language there: isExperienceHeading() reads both.
const EXPERIENCE_HEADING_RE = /^(?:(?:work|professional)\s+)?experience$|^(?:employment|work)\s+history$|^(?:experiencia(?:\s+(?:laboral|profesional))?)$|^(?:工作|专业)(?:经历|经验)$|^(?:工作|專業)(?:經歷|經驗)$|^(?:do[śs]wiadczenie(?:\s+zawodowe)?|przebieg\s+kariery)$|^(?:experi[êe]ncias?(?:\s+profissiona(?:l|is))?|hist[óo]rico\s+profissional)$|^(?:esperienz[ae](?:\s+(?:professional[ei]|lavorativ[ae]))?|percorso\s+professionale)$/i;

/**
 * @param {string} text plain heading text
 * @returns {boolean}
 */
export function isExperienceHeading(text) {
  // NFC, for letters written as a letter and a loose accent.
  const title = String(text ?? '').normalize('NFC').trim().replace(/\s*[:\uFF1A]$/, '');
  return EXPERIENCE_HEADING_RE.test(title) || aliasSectionKey(title) === 'experience';
}

/**
 * `[text](url)` becomes `text`. An escaped `\[text\](url)` stays: an odd number of backslashes escapes the bracket.
 *
 * @param {string} text
 * @returns {string}
 */
export function stripMarkdownLinks(text) {
  return String(text ?? '').replace(/(?<!(?<!\\)(?:\\\\)*\\)\[([^\]]*)(?<!(?<!\\)(?:\\\\)*\\)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)/g, '$1');
}

/**
 * Splits `### Company — Location` in two, or gives null.
 *
 * @param {string} line a line already passed through normalizePandocLine()
 * @returns {{company: string, location: string}|null}
 */
export function parseCompanyHeading(line) {
  const header = headingTextWithoutLinks(line, 3);
  if (header === null) return null;
  const match = header.match(/^(.+?)\s+(?:—|–|-{1,3})\s+(.+)$/);
  return match ? { company: match[1].trim(), location: match[2].trim() } : null;
}

/**
 * The lines of each Experience section, without its heading. A section ends at the next `##`.
 *
 * @param {string} cvText raw cv.md content
 * @returns {string[][]}
 */
export function findExperienceSections(cvText) {
  const lines = String(cvText ?? '').replace(/\r\n/g, '\n').split('\n').map(normalizePandocLine);
  const sections = [];
  let current = null;
  for (const line of lines) {
    // A table of contents writes "## [Experience](#experience)".
    const h2 = headingTextWithoutLinks(line, 2);
    if (h2 !== null) {
      current = isExperienceHeading(h2) ? [] : null;
      if (current) sections.push(current);
      continue;
    }
    if (current) current.push(line);
  }
  return sections;
}
