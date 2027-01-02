#!/usr/bin/env node

/**
 * Turns the HTML of a CV or a cover letter into a PDF, with headless Chromium.
 *
 * Usage:
 *   node engine/generate-pdf.mjs <input.html> <output.pdf> [--format=letter|a4] [--report=NNN] [--kind=cv|cover] [--allow-reorder] [--max-pages=N] [--strict-pages] [--skip-fact-check]
 *
 * A relative path is read from the current directory when that lands in the workspace, else from the workspace root.
 * --report           the report number for data/pdf-index.tsv; without it, taken from the file name when it has one
 * --allow-reorder    a section order that differs from cv.md warns and does not stop the PDF
 * --max-pages        default 2; a longer PDF goes to {output}.overflow.pdf and is not indexed
 * --strict-pages     a longer PDF is an error, not a warning
 * --skip-fact-check  for a caller that already ran the voice check and the fact check
 */

import { resolve, dirname, relative, sep, isAbsolute, basename } from 'path';
import { readFile } from 'fs/promises';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { randomUUID } from 'node:crypto';
import { format as inWords } from 'node:util';
import { OTHER_DASH, between, onOneRow, paint, spread, withCodes } from '../web/src/lib/cv-page/one-row.mjs';
import { getCallbackRoot, getProfilePath, hasProfileOverride } from './path-resolver.mjs';
import { readStyleTokens, injectThemeStyle, readCvSectionOrder, readLockedSections, readCvPageBudget } from './theme-style.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { validateCvExperienceOrder } from './cv-experience-order.mjs';
import { nearestExistingPath, resolvePdfIndexPath, resolveTrackerPath, resolveWorkspaceRootFor, writeFileAtomic } from './tracker-utils.mjs';
import { withPipelineLock } from './pipeline-lock.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { localToday } from './lib/local-today.mjs';
import { stripEmptyRenderedSections } from './cv-sections-core.mjs';
import { PAGE_CSS_SIZE, PAGE_FORMATS, normalizePageFormat, resolvePageFormat } from './lib/page-format.mjs';
import { browserLaunchOptions } from './lib/browser-launch.mjs';
import { unwrapPandocLine } from './lib/cv-markdown.mjs';
import { foldDiacritics, SECTION_ALIASES } from './lib/cv-section-aliases.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const trackerPath = resolveTrackerPath(getCallbackRoot());
// Built from the tracker path as written: a repo whose data/ is a symlink must still find cv.md, config/ and output/ in the repo.
const workspaceRoot = resolveWorkspaceRootFor(getCallbackRoot());
const PDF_PAGE_MARGIN = '0.6in';

/** The profile a render reads: the root the caller named, else CALLBACK_PROFILE, else the workspace (which CALLBACK_TRACKER can move). */
function workspaceProfilePath(explicitRoot) {
  if (explicitRoot) return getProfilePath(explicitRoot);
  return hasProfileOverride() ? getProfilePath() : getProfilePath(workspaceRoot);
}

// The workspace is the safe boundary for input and output, and it is derived at each use:
// the environment and the .callback-data marker can change after import. Only realpathSync() is cached.
let __rootCache = { key: null, root: null, canonical: null };
function refreshRootCache() {
  const root = resolveWorkspaceRootFor(getCallbackRoot());
  if (__rootCache.key !== root) {
    __rootCache = { key: root, root, canonical: realpathSync(root) };
  }
  return __rootCache;
}

// The guard compares real paths, so a symlinked parent (/var on macOS) is no escape. The manifest uses the path as written.
function currentWorkspaceRoot() { return refreshRootCache().root; }
function canonicalWorkspaceRoot() { return refreshRootCache().canonical; }

/**
 * Throw unless an absolute path is inside the workspace once symlinks are resolved.
 * A path that does not exist yet is judged by its nearest existing parent.
 *
 * @param {string} absPath
 * @param {string} label - 'input' | 'output', used in the thrown message.
 * @returns {string} absPath unchanged when contained.
 */
function assertInsideWorkspace(absPath, label) {
  let probe = absPath;
  const tail = [];
  while (!existsSync(probe)) {
    tail.unshift(basename(probe));
    const parent = dirname(probe);
    if (parent === probe) break; // reached the filesystem root
    probe = parent;
  }
  let canonical;
  try {
    canonical = existsSync(probe) ? resolve(realpathSync(probe), ...tail) : absPath;
  } catch (err) {
    // Containment cannot be proved, so refuse. The message differs from an escape: here realpath failed, not the path.
    throw new Error(
      `${label} could not be canonicalized against the tracker workspace`
      + ` (${/** @type {any} */ (err)?.code || 'realpath failed'} on ${probe}): ${absPath}`,
    );
  }
  const workspace = canonicalWorkspaceRoot();
  const rel = relative(workspace, canonical);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    // Both sides are in the message, so that a reader sees which parent folder differs.
    throw new Error(
      `${label} escapes the tracker workspace: ${absPath}`
      + ` (workspaceRoot=${workspace} canonical=${canonical} rel=${rel})`,
    );
  }
  return absPath;
}

/**
 * An input or output argument as an absolute path: from the current directory when that lands
 * in the workspace, else from the workspace root (the data folder can be outside the checkout).
 *
 * @param {string} p
 * @returns {string}
 */
function resolvePdfCliPath(p) {
  if (isAbsolute(p)) return resolve(p);
  const fromCwd = resolve(p);
  try {
    return assertInsideWorkspace(fromCwd, 'input');
  } catch (err) {
    if (!/escapes the tracker workspace/.test(err?.message || '')) throw err;
    return resolve(workspaceRoot, p);
  }
}

mkdirSync(resolve(workspaceRoot, 'output'), { recursive: true });

/**
 * Say what normalizeTextForATS() rewrote, so that no character changes in silence.
 *
 * @param {Record<string, number>} replacements - Count per kind of rewrite.
 * @param {(line: string) => void} [print]
 * @returns {void}
 */
function reportAtsReplacements(replacements, print = console.log) {
  const total = Object.values(replacements).reduce((a, b) => a + b, 0);
  if (total === 0) return;
  const breakdown = Object.entries(replacements).map(([k, v]) => `${k}=${v}`).join(', ');
  print(`🧹 ATS normalization: ${total} replacements (${breakdown})`);
}

/**
 * Replace the characters that ATS parsers garble (long dashes, curly quotes, zero-width characters,
 * no-break spaces) in body text only, never in CSS, scripts, attributes or URLs.
 *
 * Each hyphenated word also gets a nowrap span: Chromium breaks a line after a hyphen, and then
 * "go-to-market" is two words in the text layer of the PDF. The span covers the whole run
 * ("30-40%"), because the fact gate turns tags into spaces and would read "40 %".
 * CJK text has no spaces, so there only the Latin word is wrapped.
 */
const WORD_CHAR = String.raw`[[\p{L}\p{N}]--[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]]`;
const HYPHENATED_WORD_SOURCE = String.raw`(?<![${WORD_CHAR}\-])${WORD_CHAR}+(?:-${WORD_CHAR}+)+(?![${WORD_CHAR}\-])`;
const HYPHENATED_WORD = new RegExp(HYPHENATED_WORD_SOURCE, 'v');
const HYPHENATED_WORDS = new RegExp(HYPHENATED_WORD_SOURCE, 'gv');
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
// A longer run (an identifier, a slug) may break, so it cannot overflow a narrow column.
const HYPHENATED_RUN_MAX = 40;
// [label](https://…). The URL may hold one level of balanced parentheses, as DOIs do.
const MARKDOWN_LINK = /\[([^\[\]\n]+)\]\((https?:\/\/(?:[^\s()<>"'\u0000]|\([^\s()<>"'\u0000]*\))+)\)/gi;

function normalizeTextForATS(html) {
  const replacements = {};
  const bump = (key, n) => { replacements[key] = (replacements[key] || 0) + n; };

  const masks = [];
  const masked = html.replace(
    /<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (match) => {
      const token = `\u0000MASK${masks.length}\u0000`;
      masks.push(match);
      return token;
    }
  );

  // The nowrap span is markup, so it must stay out of elements that hold plain text or foreign content.
  let plainUntil = null;
  // Links cannot nest, so a Markdown link inside an <a> stays literal.
  let inLink = false;
  const text = (t) => (plainUntil ? sanitizeText(t) : keepHyphenatedWordsWhole(sanitizeText(t)));
  // A `>` inside a quoted attribute value does not end the tag, and a quote opens a value only right after `=`.
  // Each alternative starts differently, so an unclosed tag never backtracks.
  const TAG = /<!--[\s\S]*?-->|<![^>]*>|<\/?[A-Za-z](?:[^>=]|=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["']))*>/y;
  let out = '';
  let i = 0;
  while (i < masked.length) {
    const lt = masked.indexOf('<', i);
    if (lt === -1) { out += text(masked.slice(i)); break; }
    out += text(masked.slice(i, lt));
    TAG.lastIndex = lt;
    const gt = TAG.test(masked) ? TAG.lastIndex - 1 : masked.indexOf('>', lt);
    if (gt === -1) { out += masked.slice(lt); break; }
    const tag = masked.slice(lt, gt + 1);
    const name = /^<\/?([A-Za-z][\w:-]*)/.exec(tag)?.[1].toLowerCase();
    // The end tag of an <option> is optional, so any tag closes it.
    if (plainUntil && (plainUntil === 'option' || (tag[1] === '/' && name === plainUntil))) plainUntil = null;
    if (!plainUntil && tag[1] !== '/' && !tag.endsWith('/>') && /^(?:title|textarea|option|svg|math|xmp|plaintext|noembed|noframes|iframe|noscript)$/.test(name || '')) {
      plainUntil = name;
    }
    if (name === 'a') inLink = tag[1] !== '/';
    out += tag;
    i = gt + 1;
  }

  const restored = out.replace(/\u0000MASK(\d+)\u0000/g, (_, n) => masks[Number(n)]);
  return { html: restored, replacements };

  function sanitizeText(text) {
    if (!text) return text;
    let t = text;
    // The text is already escaped, so the URL cannot close the attribute. The tag is masked, so no rule below rewrites the URL.
    if (!plainUntil && !inLink) {
      t = t.replace(MARKDOWN_LINK, (_, label, url) => {
        bump('markdown-link', 1);
        masks.push(`<a href="${url}">`);
        return `\u0000MASK${masks.length - 1}\u0000${label}</a>`;
      });
    }
    t = t.replace(/\u2014/g, () => { bump('em-dash', 1); return '-'; });
    t = t.replace(OTHER_DASH, () => { bump('en-dash', 1); return '-'; });
    t = t.replace(/[\u201C\u201D\u201E\u201F]/g, () => { bump('smart-double-quote', 1); return '"'; });
    t = t.replace(/[\u2018\u2019\u201A\u201B]/g, () => { bump('smart-single-quote', 1); return "'"; });
    t = t.replace(/\u2026/g, () => { bump('ellipsis', 1); return '...'; });
    t = t.replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, () => { bump('zero-width', 1); return ''; });
    // A phone or a letter from the icon font of an old CV. No other font has it.
    t = t.replace(/[\uE000-\uF8FF] ?/g, () => { bump('icon', 1); return ''; });
    t = t.replace(/\u00A0/g, () => { bump('nbsp', 1); return ' '; });
    // One sign for "fi", as a copied PDF has it. A search for "five" would not find the word.
    t = t.replace(/[\uFB00-\uFB06]/g, (m) => { bump('ligature', 1); return m.normalize('NFKC'); });
    // PDF text extractors often drop arrows.
    t = t.replace(/\s*\u2192\s*/g, () => { bump('right-arrow', 1); return ' to '; });
    t = t.replace(/\s*\u2190\s*/g, () => { bump('left-arrow', 1); return ' from '; });
    t = t.replace(/\s*[\u2191\u2193]\s*/g, () => { bump('vert-arrow', 1); return ' '; });
    // Some extractors garble dots and bullets. The dot in Catalan l·l (intel·ligència) is part of the word.
    t = t.replace(/\s*\u00B7\s*/g, (m, at, all) => {
      if (m === '\u00B7' && /[lL]/.test(all[at - 1] ?? '') && /[lL]/.test(all[at + 1] ?? '')) return m;
      bump('middot', 1);
      return ' | ';
    });
    t = t.replace(/\s*\u2022\s*/g, () => { bump('bullet', 1); return ' | '; });
    // Fonts in a PDF can lose currency signs. \u00A5 stays: it means both JPY and CNY.
    t = t.replace(/\u20AC/g, () => { bump('euro', 1); return 'EUR '; });
    t = t.replace(/\u00A3/g, () => { bump('pound', 1); return 'GBP '; });
    t = withCodes(t, () => bump('money-sign', 1));
    // The CV builder leaves **bold** in SUMMARY_TEXT.
    t = t.replace(/\*\*([^*]+?)\*\*/g, (_, inner) => {
      bump('markdown-bold', 1);
      return `<strong>${inner}</strong>`;
    });
    // _Italic_ needs a word boundary at both ends, so snake_case and docs/_draft_/cv.md stay literal.
    // Text-only elements would show the tag.
    if (!plainUntil) {
      t = t.replace(/(?<![\p{L}\p{N}_/\\])_(?=[^_\s])([^_\n]*?[^_\s])_(?![\p{L}\p{N}_/\\])/gu, (match, inner, at, whole) => {
        // Underscores inside an email address belong to it; around the whole address they are italics.
        const word = /\S*$/.exec(whole.slice(0, at))[0] + /^\S*/.exec(whole.slice(at))[0];
        if (word.includes('@') && !inner.includes('@')) return match;
        bump('markdown-italic', 1);
        return `<em>${inner}</em>`;
      });
    }
    return t;
  }

  function keepHyphenatedWordsWhole(text) {
    if (!text || !text.includes('-')) return text;
    const wrap = (s) => {
      bump('hyphen-nowrap', 1);
      return `<span style="white-space:nowrap">${s}</span>`;
    };
    // Wrap only the text between tags and masked blocks.
    return text.split(/(<[^>]*>|\u0000MASK\d+\u0000)/).map((part, n) => (n % 2 ? part : part.replace(/\S+/g, (run) => {
      if (!HYPHENATED_WORD.test(run)) return run;
      if (CJK.test(run)) return run.replace(HYPHENATED_WORDS, (w) => (w.length > HYPHENATED_RUN_MAX ? w : wrap(w)));
      return run.length > HYPHENATED_RUN_MAX ? run : wrap(run);
    }))).join('');
  }
}


function normalizeSectionTitle(text) {
  let title = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  // `## Summary:` and `## 技能：` name the same section as `## Summary`.
  while (title.endsWith(':') || title.endsWith('\uFF1A')) title = title.slice(0, -1).trimEnd();
  return title;
}

function sectionKey(text) {
  const normalized = foldDiacritics(normalizeSectionTitle(text));
  return SECTION_ALIASES.get(normalized) ?? normalized;
}

function extractRenderedSectionOrder(html) {
  const titleMatches = [...html.matchAll(/class=["'][^"']*\bsection-title\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi)];
  const sections = [];

  for (const match of titleMatches) {
    const text = normalizeSectionTitle(match[1]);
    if (!text) continue;
    sections.push({ key: sectionKey(text), title: text });
  }

  return sections;
}

// The attribute block Pandoc puts after a heading (`{#education .unnumbered}`, `{-}`). A title that ends in `{C++, Python}` keeps its braces.
const PANDOC_ATTRIBUTES_RE = /\{(?:\s*(?:[#.][^\s{}"=]+|-|[^\s{}"=#.-][^\s{}"=]*=(?:"[^"]*"|[^\s{}"]+))(?=[\s}]))+\s*\}\s*$/;

// The level and title of a cv.md heading. The `#` must start the line as written, so `[## Honors]{.smallcaps}` is body text.
// Pandoc markup in the title is taken out.
function sourceHeading(line) {
  const heading = String(line).match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
  if (!heading) return null;
  return { level: heading[1].length, title: unwrapPandocLine(heading[2]).replace(PANDOC_ATTRIBUTES_RE, '').trimEnd() };
}

function extractSourceSectionOrder(markdown) {
  const sections = [];

  for (const line of markdown.split(/\r?\n/)) {
    const heading = sourceHeading(line);
    if (!heading) continue;
    const text = normalizeSectionTitle(heading.title);
    if (!text) continue;
    sections.push({ key: sectionKey(text), title: text });
  }

  return sections;
}

/** The section order of a tailored CV, by key, in the order of templates/cv-template.html. */
const CANONICAL_TAILORED_ORDER = [
  'summary', 'competencies', 'experience', 'projects',
  'education', 'certifications', 'awards', 'interests', 'skills',
];
const CANONICAL_TAILORED_POSITIONS = new Map(
  CANONICAL_TAILORED_ORDER.map((key, index) => [key, index]),
);

/** Index of the first section that comes before its predecessor in `positions`, or -1. */
function findOrderDivergence(comparableSections, positions) {
  for (let i = 1; i < comparableSections.length; i++) {
    const previous = comparableSections[i - 1];
    const current = comparableSections[i];
    if (positions.get(current.key) < positions.get(previous.key)) return i;
  }
  return -1;
}

/**
 * Throw when the sections of a CV follow neither the order of cv.md nor the canonical tailored order.
 * Both are accepted, because a tailored CV moves Education after Experience and Projects.
 *
 * @param {string} html
 * @param {string} cvMarkdown
 * @param {{ allowReorder?: boolean }} [options] - `allowReorder` warns and does not throw.
 */
export function validateCvSectionOrder(html, cvMarkdown, { allowReorder = false } = {}) {
  const rendered = extractRenderedSectionOrder(html);
  const source = extractSourceSectionOrder(cvMarkdown);
  if (rendered.length < 2 || source.length < 2) return;

  const sourcePositions = new Map(source.map((section, index) => [section.key, index]));
  const renderedComparable = rendered.filter(section => sourcePositions.has(section.key));
  if (renderedComparable.length < 2) return;

  if (findOrderDivergence(renderedComparable, sourcePositions) === -1) return;

  const canonicalComparable = rendered.filter(section => CANONICAL_TAILORED_POSITIONS.has(section.key));
  if (canonicalComparable.length >= 2
      && findOrderDivergence(canonicalComparable, CANONICAL_TAILORED_POSITIONS) === -1) {
    return;
  }

  const renderedOrder = renderedComparable.map(section => section.title).join(' -> ');
  const sourceOrder = source
    .filter(section => renderedComparable.some(renderedSection => renderedSection.key === section.key))
    .map(section => section.title)
    .join(' -> ');
  const message = `CV section order diverges from cv.md: rendered ${renderedOrder}; cv.md ${sourceOrder}`;
  if (allowReorder) {
    console.warn(`⚠️  ${message} (proceeding — --allow-reorder set)`);
    return;
  }
  throw new Error(message);
}

function normalizeForComparison(text) {
  if (!text) return '';
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#?[a-z0-9]+;/gi, ' ')
    .replace(/[#*`_~|•·]/g, ' ') // Strip markdown and bullet chars
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ') // Strip punctuation to be safe against ATS transformations
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Two excerpts around the first difference, `context` characters to each side.
 * A whole section would be too long: the web app would cut it off before the change.
 * @param {string} expected
 * @param {string} found
 * @param {number} [context]
 * @returns {[string, string]}
 */
export function lockedSectionExcerpts(expected, found, context = 80) {
  let i = 0;
  const max = Math.min(expected.length, found.length);
  while (i < max && expected[i] === found[i]) i++;
  const start = Math.max(0, i - context);
  const cut = (text) => {
    const end = Math.min(text.length, i + context);
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
  };
  return [cut(expected), cut(found)];
}

/**
 * Throw when a section that config/profile.yml locks differs, formatting aside, from the one in cv.md.
 * @param {string} html
 * @param {string} cvMarkdown
 * @param {string[]} lockedKeys
 */
export function validateLockedSections(html, cvMarkdown, lockedKeys) {
  if (!lockedKeys || lockedKeys.length === 0) return;

  const htmlSections = html.matchAll(/<[^>]+class=["'][^"']*\bsection-title\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi);
  const renderedMap = new Map();
  let lastKey = null;
  let lastIndex = 0;
  for (const match of htmlSections) {
    if (lastKey) {
      renderedMap.set(lastKey, html.substring(lastIndex, match.index));
    }
    lastKey = sectionKey(match[1]);
    lastIndex = match.index + match[0].length;
  }
  if (lastKey) {
    renderedMap.set(lastKey, html.substring(lastIndex));
  }

  // A section runs to the next heading of its own level or higher, so a `# Name` title does not swallow
  // the `##` sections below it. For two headings with the same key the higher level wins, then the first.
  const sourceLines = cvMarkdown.split(/\r?\n/);
  const headings = [];
  sourceLines.forEach((line, index) => {
    const heading = sourceHeading(line);
    if (heading) headings.push({ index, level: heading.level, key: sectionKey(heading.title) });
  });
  const sourceMap = new Map();
  const sourceLevels = new Map();
  headings.forEach((heading, i) => {
    if (sourceLevels.has(heading.key) && sourceLevels.get(heading.key) <= heading.level) return;
    const next = headings.slice(i + 1).find(other => other.level <= heading.level);
    const end = next ? next.index : sourceLines.length;
    // The CV shows a Pandoc span as plain text.
    const body = sourceLines.slice(heading.index + 1, end).map(unwrapPandocLine);
    sourceMap.set(heading.key, body.length ? body.join('\n') + '\n' : '');
    sourceLevels.set(heading.key, heading.level);
  });

  for (const key of lockedKeys) {
    if (!sourceMap.has(key)) {
      const availableKeys = Array.from(sourceMap.keys()).map(k => `'${k}'`).join(', ');
      throw new Error(`Configured locked_section '${key}' not found in cv.md. Available sections: ${availableKeys}`);
    }
    const sourceNorm = normalizeForComparison(sourceMap.get(key));
    const renderedRaw = renderedMap.get(key) || '';
    const renderedNorm = normalizeForComparison(renderedRaw);

    if (sourceNorm !== renderedNorm) {
      const [expectedExcerpt, foundExcerpt] = lockedSectionExcerpts(sourceNorm, renderedNorm);
      throw new Error(`Locked section '${key}' was modified during tailoring.\nExpected (normalized): ${expectedExcerpt}\nFound (normalized): ${foundExcerpt}`);
    }
  }
}

/** Every section key the alias table can give, in template order. */
export const CV_SECTION_KEYS = [...new Set(SECTION_ALIASES.values())];

// The comments that mark the sections in a template. Keep in step with cv-sections-core.mjs.
const SECTION_MARKER_RE = /<!--\s+[A-Z][A-Z ]*-->/g;
const SECTION_TITLE_RE = /class=["'][^"']*\bsection-title\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/gi;

const DISPLAY_TITLE_MAX = 60;

/**
 * A section title made safe for a console warning: no control characters, at most 60 characters.
 *
 * @param {string} raw - Inner markup of the title element.
 * @returns {string}
 */
function displayTitle(raw) {
  const text = raw
    .replace(/<[^>]+>/g, ' ')
    // Control characters and direction overrides can make a terminal line show text that the tool never printed.
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Cut by code point, so no surrogate pair is split, and never end on a combining mark that lost its letter.
  const points = [...text];
  if (points.length <= DISPLAY_TITLE_MAX) return text;
  const kept = points.slice(0, DISPLAY_TITLE_MAX - 1);
  while (kept.length > 0 && /\p{M}/u.test(kept[kept.length - 1])) kept.pop();
  return `${kept.join('')}…`;
}

/**
 * The first section title in html[start, end) that is not inside raw text, such as a script.
 *
 * @param {string} html
 * @param {number} start
 * @param {number} end
 * @param {[number, number][]} inert
 * @returns {string|null}
 */
function findSectionTitle(html, start, end, inert) {
  // Search the slice only: a search of the whole document from each marker is quadratic.
  const within = html.slice(start, end);
  SECTION_TITLE_RE.lastIndex = 0;
  let match;
  while ((match = SECTION_TITLE_RE.exec(within)) !== null) {
    if (!isInRanges(inert, start + match.index)) return match[1];
  }
  return null;
}

// Elements without a closing tag open no nesting level.
const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

// Elements whose content is text for a parser: `<style>.x { content: "</div>" }` closes nothing.
const RAW_TEXT_ELEMENTS = new Set([
  'script', 'style', 'textarea', 'title',
  'xmp', 'plaintext', 'iframe', 'noembed', 'noframes',
]);

/**
 * Index of the `>` that ends the tag at `from`, or -1. A `>` inside a quoted attribute value does not count:
 * else a crafted value could make an unbalanced section look balanced.
 *
 * @param {string} html
 * @param {number} from - Index of the `<`.
 * @returns {number}
 */
function tagEnd(html, from) {
  let quote = null;
  for (let i = from + 1; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return i;
    }
  }
  return -1;
}

/**
 * Ranges of html that hold raw text, not markup. Scanned from the start of the document,
 * because a marker quoted inside a script looks like a real one from there on.
 *
 * @param {string} html
 * @returns {[number, number][]}
 */
function rawTextRanges(html) {
  const ranges = [];
  let index = 0;

  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open === -1) break;

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      index = close === -1 ? html.length : close + 3;
      continue;
    }

    const close = tagEnd(html, open);
    if (close === -1) break;
    const inner = html.slice(open + 1, close);
    index = close + 1;
    if (inner.startsWith('/')) continue;

    // `<script/>` opens raw text too: the slash means nothing in HTML.
    const name = /^([a-zA-Z][\w:-]*)/.exec(inner);
    if (!name || !RAW_TEXT_ELEMENTS.has(name[1].toLowerCase())) continue;

    // <plaintext> has no end tag: all that follows is text.
    if (name[1].toLowerCase() === 'plaintext') {
      ranges.push([index, html.length]);
      break;
    }

    const closeTag = new RegExp(`</${name[1]}\\s*>`, 'gi');
    closeTag.lastIndex = index;
    const end = closeTag.exec(html);
    ranges.push([index, end ? end.index : html.length]);
    index = end ? end.index + end[0].length : html.length;
  }

  return ranges;
}

/**
 * Whether `position` is in one of the ranges (sorted, no overlap). A binary search, because it runs for each marker and title.
 *
 * @param {[number, number][]} ranges
 * @param {number} position
 * @returns {boolean}
 */
function isInRanges(ranges, position) {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (position < ranges[mid][0]) high = mid - 1;
    else if (position >= ranges[mid][1]) low = mid + 1;
    else return true;
  }
  return false;
}

/**
 * What html[from, to) does to the nesting depth. Built on indexOf, because a regex for comments
 * is quadratic on a run of unclosed ones.
 *
 * @param {string} html
 * @param {number} from
 * @param {number} to
 * @returns {{depth: number, exitAt: number}|null} `depth` is the net change; `exitAt` is where a close tag
 *   first went above the start level, or -1. null: the markup cannot be read, so do not move it.
 */
function scanNesting(html, from, to) {
  let index = from;
  let depth = 0;

  while (index < to) {
    const open = html.indexOf('<', index);
    if (open === -1 || open >= to) break;

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close === -1 || close + 3 > to) return null;
      index = close + 3;
      continue;
    }

    const close = tagEnd(html, open);
    if (close === -1 || close >= to) return null;
    const inner = html.slice(open + 1, close);
    index = close + 1;

    if (inner.startsWith('/')) {
      if (!/^\/[a-zA-Z][\w:-]*\s*$/.test(inner)) continue; // not a close tag
      if (depth === 0) return { depth, exitAt: open };
      depth--;
      continue;
    }

    const name = /^([a-zA-Z][\w:-]*)/.exec(inner);
    if (!name) continue; // <!DOCTYPE …>, <?xml …>, or a stray '<'
    const tag = name[1].toLowerCase();

    // Before the self-closing branch: `<script/>` opens raw text.
    if (RAW_TEXT_ELEMENTS.has(tag)) {
      if (tag === 'plaintext') return null;
      const closeTag = new RegExp(`</${tag}\\s*>`, 'gi');
      closeTag.lastIndex = index;
      const end = closeTag.exec(html);
      if (!end || end.index + end[0].length > to) return null;
      index = end.index + end[0].length; // consumed whole, depth unchanged
      continue;
    }

    if (inner.endsWith('/') || VOID_ELEMENTS.has(tag)) continue;

    depth++;
  }

  return { depth, exitAt: -1 };
}

/**
 * True when only whitespace, comments and closing tags follow, as at the end of a document.
 *
 * @param {string} html
 * @param {number} from
 * @returns {boolean}
 */
function isStructuralTail(html, from) {
  let index = from;

  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open === -1) break;
    if (html.slice(index, open).trim() !== '') return false; // stray text

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close === -1) return false;
      index = close + 3;
      continue;
    }

    const close = tagEnd(html, open);
    if (close === -1) return false;
    if (!/^\/[a-zA-Z][\w:-]*\s*$/.test(html.slice(open + 1, close))) return false;
    index = close + 1;
  }

  return html.slice(index).trim() === '';
}

/**
 * Find each CV section as a [start, end) slice, from its marker comment to the next one.
 *
 * The markers set the extent, not the tags: a misread tag can then only fail the balance check,
 * and a section that fails stays where it is. Each slice must close all it opens and never rise above
 * its start level, so any two sections can change places. The name comes from the rendered title,
 * so a marker without one (`<!-- HEADER -->`, a cover letter) is no section.
 *
 * @param {string} html
 * @returns {{
 *   blocks: {key: string, start: number, end: number, title: string}[],
 *   ambiguous: Set<string>,
 *   unrecognized: Map<string, string>,
 * }} `blocks` can be moved, `ambiguous` holds keys whose extent is not clear,
 *   `unrecognized` maps key to title for sections the alias table does not know.
 */
function extractSectionBlocks(html) {
  const inert = rawTextRanges(html);
  const markers = [...html.matchAll(SECTION_MARKER_RE)]
    .filter(marker => !isInRanges(inert, marker.index));
  const blocks = [];
  const ambiguous = new Set();

  for (let i = 0; i < markers.length; i++) {
    const start = markers[i].index;
    const next = i + 1 < markers.length ? markers[i + 1].index : html.length;

    const title = findSectionTitle(html, start, next, inert);
    if (!title) continue;
    const text = normalizeSectionTitle(title);
    if (!text) continue;
    const key = sectionKey(text);

    const scan = scanNesting(html, start, next);
    if (!scan) {
      ambiguous.add(key);
      continue;
    }

    // No marker follows the last section, so it ends at the first close tag of its parent.
    // Only the end of the document may follow, else the scan stopped in the wrong place.
    const end = scan.exitAt === -1 ? next : scan.exitAt;
    const bounded = scan.exitAt === -1 ? scan : scanNesting(html, start, end);
    if (!bounded || bounded.depth !== 0 || (end !== next && !isStructuralTail(html, end))) {
      ambiguous.add(key);
      continue;
    }

    blocks.push({ key, start, end, title: displayTitle(title) });
  }

  // A title the alias table does not know can never match a name in cv.sections: keep it for the warning.
  const unrecognized = new Map();
  for (const block of blocks) {
    if (!CV_SECTION_KEYS.includes(block.key)) unrecognized.set(block.key, block.title);
  }

  return { blocks, ambiguous, unrecognized };
}

/**
 * Put the sections named in `cv.sections` of config/profile.yml in that order.
 * They change places only among themselves; every other section stays where the template has it.
 * Runs before validateCvSectionOrder(), which judges what is printed.
 *
 * @param {string} html
 * @param {string[]} order - Section keys, e.g. ['skills', 'education'].
 * @returns {string}
 */
export function reorderCvSections(html, order) {
  if (!Array.isArray(order) || order.length === 0) return html;
  if (order.length < 2) {
    // One name is no order: say so, or the person thinks the setting worked.
    console.warn(`⚠️  config/profile.yml cv.sections lists only "${displayTitle(order[0])}". An order needs at least two sections — one name states no relationship, so nothing was changed.`);
    return html;
  }

  // No early return without blocks: the loop below must still report ambiguous sections.
  const { blocks, ambiguous, unrecognized } = extractSectionBlocks(html);

  const byKey = new Map();
  for (const block of blocks) {
    if (!byKey.has(block.key)) byKey.set(block.key, block);
  }

  const chosen = [];
  const unresolved = [];
  const seen = new Set();
  for (const name of order) {
    // From a config file, so it needs the same cleaning as a title.
    const shown = displayTitle(name);
    if (seen.has(name)) {
      console.warn(`⚠️  config/profile.yml cv.sections lists "${shown}" more than once — keeping its first position.`);
      continue;
    }
    seen.add(name);
    if (!CV_SECTION_KEYS.includes(name)) {
      console.warn(`⚠️  config/profile.yml cv.sections lists "${shown}", which is not a CV section — ignoring it. Recognized: ${CV_SECTION_KEYS.join(', ')}.`);
      continue;
    }
    const block = byKey.get(name);
    if (block) {
      chosen.push(block);
    } else if (ambiguous.has(name)) {
      // It opens or closes elements outside itself.
      console.warn(`⚠️  config/profile.yml cv.sections lists "${shown}", but this CV's markup does not enclose that section on its own — leaving it in place, because moving it would leave tags unbalanced.`);
    } else {
      // Usually an optional section with no entries, which is no reason to warn.
      unresolved.push(name);
    }
  }

  // Warn when the CV also has titles the alias table does not know: one of them can be the section that was meant.
  // Which case it is cannot be known here, so the message says only what was found.
  const reportUnresolved = () => {
    if (unresolved.length === 0 || unrecognized.size === 0) return;
    const names = unresolved.map(name => `"${displayTitle(name)}"`).join(', ');
    const titles = [...unrecognized.values()].map(title => `"${title}"`).join(', ');
    console.warn(`⚠️  config/profile.yml cv.sections names ${names}, which matched no section in this CV. The CV also renders ${unrecognized.size} section title(s) the section-order alias table does not recognize (${titles}) — if one of those is the section you meant, its title needs an entry in SECTION_ALIASES in engine/lib/cv-section-aliases.mjs. Otherwise the name has no effect and can be dropped.`);
  };
  if (chosen.length < 2) {
    reportUnresolved();
    return html;
  }

  // The places are the ones the named sections have now. All blocks are balanced, so any of them fits in any place.
  const slots = [...chosen].sort((a, b) => a.start - b.start);

  let out = '';
  let cursor = 0;
  for (let i = 0; i < slots.length; i++) {
    out += html.slice(cursor, slots[i].start);
    out += html.slice(chosen[i].start, chosen[i].end);
    cursor = slots[i].end;
  }

  const reordered = out + html.slice(cursor);
  reportUnresolved();
  return reordered;
}

/**
 * Warn or throw when a PDF has more pages than its budget. The layout is never changed to make it fit.
 *
 * @param {number} pageCount - Pages in the rendered PDF.
 * @param {{ maxPages?: number, strictPages?: boolean, kind?: string }} [options]
 * @returns {void}
 */
export function enforcePageBudget(pageCount, { maxPages = 2, strictPages = false, kind = 'cv' } = {}) {
  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error(`Could not determine the rendered PDF page count (received ${pageCount}).`);
  }
  assertValidMaxPages(maxPages);
  if (pageCount <= maxPages) return;

  const actualLabel = 'pages';
  const allowedLabel = maxPages === 1 ? 'page' : 'pages';
  const isCover = kind === 'cover';
  const message =
    `${isCover ? 'Cover letter' : 'CV'} is ${pageCount} ${actualLabel}; the allowed maximum is ${maxPages} ${allowedLabel}. ` +
    (isCover
      ? 'Shorten the opening, the profile intro, or the achievements, then regenerate.'
      : 'Trim lower-priority bullets, older roles, secondary projects, or the competencies strip, then regenerate.');

  if (strictPages) {
    throw new Error(`${message} (strict page budget: ${isCover ? '--strict-pages' : '--strict-pages or cv.strict_pages'})`);
  }

  console.warn(`⚠️  ${message} Overflow is warning-only by default; use --strict-pages to reject it.`);
}

/**
 * Write a PDF over its page budget to the first free draft name next to the output path.
 * 'wx' fails when the file exists, so two renders never take the same name and no file is replaced.
 *
 * @param {string} outputPath - The PDF path the caller asked for.
 * @param {Buffer} pdfBuffer
 * @returns {string} The draft path that was written.
 */
function writeOverflowDraft(outputPath, pdfBuffer) {
  const draftBase = outputPath.replace(/\.pdf$/i, '');
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? `${draftBase}.overflow.pdf` : `${draftBase}.overflow-${n}.pdf`;
    try {
      writeFileSync(candidate, pdfBuffer, { flag: 'wx' });
      return candidate;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

/**
 * Throw unless a page budget is a positive integer.
 *
 * @param {unknown} maxPages
 * @returns {void}
 */
function assertValidMaxPages(maxPages) {
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error(`Invalid page budget "${maxPages}". Use a positive integer.`);
  }
}

/** Below this share of the page, a one-page CV looks as if there is not much to say. */
export const MIN_PAGE_FILL = 0.9;

/** Paper size in CSS px (96 per inch), by resolved page format. */
const PAPER_PX = { a4: { width: (210 / 25.4) * 96, height: (297 / 25.4) * 96 }, letter: { width: 8.5 * 96, height: 11 * 96 } };

/**
 * Lay the page out as page.pdf() did: print media, and the viewport is the paper without its margins, so lines wrap the same.
 *
 * @param {any} page - Playwright page that just painted the PDF.
 * @param {string} format - `a4` or `letter`.
 * @returns {Promise<number|null>} Height of the content box in px, or null when the page cannot be measured.
 */
export async function layOutAsPrinted(page, format) {
  const paper = PAPER_PX[String(format).toLowerCase()];
  if (!paper || typeof page?.evaluate !== 'function' || typeof page.setViewportSize !== 'function'
    || typeof page.emulateMedia !== 'function') return null;
  await page.emulateMedia({ media: 'print' });
  const margin = await page.evaluate((fallback) => {
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;visibility:hidden;padding:var(--page-margin, ${fallback});`;
    document.documentElement.appendChild(probe);
    const cs = getComputedStyle(probe);
    const px = ['Top', 'Right', 'Bottom', 'Left'].map((side) => parseFloat(cs[`padding${side}`]) || 0);
    probe.remove();
    return px;
  }, PDF_PAGE_MARGIN);
  const [width, height] = [between(paper.width, margin[1] + margin[3]), between(paper.height, margin[0] + margin[2])];
  if (width < 100 || height < 100) return null;
  await page.setViewportSize({ width, height });
  return height;
}

/**
 * Share of one page that the document fills, down to its lowest text or image. 1.4 is a second page 40% full.
 * null when it cannot be measured: a render never fails over this.
 *
 * @param {any} page - Playwright page that just painted the PDF.
 * @param {string} format - `a4` or `letter`.
 * @returns {Promise<number|null>} Rounded to 3 decimals, or null.
 */
export async function measurePageFill(page, format) {
  try {
    const height = await layOutAsPrinted(page, format);
    if (height === null) return null;
    const bottom = await page.evaluate(() => {
      let max = 0;
      // Hidden content has boxes but does not print. An element with display:contents has no box, so
      // checkVisibility() is always false for it while its text prints: ask the nearest parent with a box.
      const shown = (el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        if (typeof el.checkVisibility !== 'function') return style.visibility === 'visible';
        if (style.display !== 'contents') return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        let box = el.parentElement;
        while (box && getComputedStyle(box).display === 'contents') box = box.parentElement;
        return style.visibility === 'visible' && (!box || box.checkVisibility({ opacityProperty: true }));
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent.trim() || !shown(node.parentElement)) continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width > 0 && rect.height > 0) max = Math.max(max, rect.bottom);
        }
      }
      for (const el of document.querySelectorAll('img, svg, canvas')) {
        if (!shown(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) max = Math.max(max, rect.bottom);
      }
      return max + window.scrollY;
    });
    if (!Number.isFinite(bottom) || bottom <= 0) return null;
    return Math.round((bottom / height) * 1000) / 1000;
  } catch {
    return null;
  }
}

/** A second page with less than this on it looks like a page that ran over. */
const MIN_SECOND_PAGE = 0.35;

/**
 * The warning for a CV of one or two pages with too little on the last one, or ''.
 *
 * @param {number|null|undefined} fill
 * @param {{ pageCount:number, kind?:string }} ctx
 */
export function pageFillWarning(fill, { pageCount, kind = 'cv' }) {
  if (kind !== 'cv' || typeof fill !== 'number') return '';
  if (pageCount === 2) {
    if (fill >= 1 + MIN_SECOND_PAGE) return '';
    return `⚠️  Page fill: the second page is only ${Math.max(0, Math.round((fill - 1) * 100))}% used. Fill at least ${Math.round(MIN_SECOND_PAGE * 100)}% of it with proof from cv.md, never invented, or cut the CV to one page.`;
  }
  if (pageCount !== 1 || fill >= MIN_PAGE_FILL) return '';
  return `⚠️  Page fill: ${Math.round(fill * 100)}% of the page is used (aim for ${Math.round(MIN_PAGE_FILL * 100)}%+). Add one more relevant item from cv.md, never invented, or leave it and say why.`;
}

/** A last line narrower than this share of its column holds a word or two. */
const MIN_LAST_LINE = 0.15;

/**
 * Lines that waste space or read badly: longer than the template allows, a last line of a word or two,
 * a Markdown link printed as text. The first two are measured only where a template sets `--max-lines`.
 *
 * @param {any} page - Playwright page that just painted the PDF.
 * @param {string} format - `a4` or `letter`.
 * @param {{ text: string, rows: number, last: number }[]} [rows] - Filled with each measured line: its printed rows, and the share of the last one that has text on it.
 * @returns {Promise<string[]>} One warning per problem; [] when it cannot be measured.
 */
export async function findLineProblems(page, format, rows = []) {
  try {
    if (await layOutAsPrinted(page, format) === null) return [];
    const measured = await page.evaluate((minLastLine) => {
      const [found, all] = [[], []];
      const quote = (text) => {
        const line = text.trim().replace(/\s+/g, ' ');
        return `"${line.length > 60 ? `${line.slice(0, 60)}…` : line}"`;
      };
      // Custom properties inherit, so an element with the limit of its parent is not measured again.
      const limit = (el) => Number(getComputedStyle(el).getPropertyValue('--max-lines')) || 0;
      for (const el of document.body.querySelectorAll('*')) {
        const max = limit(el);
        if (!max || max === limit(el.parentElement)) continue;
        const range = document.createRange();
        const lines = [];
        // Text nodes only: the box of a block child would count as one more line.
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          range.selectNodeContents(texts.currentNode);
          for (const { left, right, top, height } of range.getClientRects()) {
            if (right === left) continue;
            const middle = top + height / 2;
            const line = lines.find((l) => Math.abs(l.middle - middle) < height / 2);
            if (line) Object.assign(line, { left: Math.min(line.left, left), right: Math.max(line.right, right) });
            else lines.push({ left, right, middle });
          }
        }
        const last = lines.at(-1);
        const share = last ? (last.right - last.left) / el.getBoundingClientRect().width : 0;
        if (last) all.push({ text: el.textContent.trim().replace(/\s+/g, ' '), rows: lines.length, last: Math.round(share * 100) / 100 });
        if (lines.length > max) {
          found.push(`${quote(el.textContent)} runs to ${lines.length} lines (limit ${max})`);
        } else if (lines.length > 1 && share < minLastLine) {
          found.push(`${quote(el.textContent)} ends on a line holding only a word or two`);
        }
      }
      // The target must look like an address, so that code such as Map[K](V) is left alone.
      for (const [link] of document.body.textContent.matchAll(/\[[^\n]{1,80}?\]\((?:[a-z]+:|[^\s()]*[./])[^\s)]*\)?/gi)) {
        found.push(`${quote(link)} printed as text: a link needs a full http(s) URL, no brackets in its label, and no link around it`);
      }
      return { found, all };
    }, MIN_LAST_LINE);
    rows.push(...(measured?.all ?? []));
    return measured?.found ?? [];
  } catch {
    return [];
  }
}

/** The letters of a page that would print as an empty box, because no font on this computer has them. Runs inside the page. */
export function notDrawn() {
  const paper = Object.assign(document.createElement('canvas'), { width: 80, height: 80 });
  const pen = paper.getContext('2d');
  pen.font = `40px ${getComputedStyle(document.body).fontFamily}`;
  const drawn = (letter) => { pen.clearRect(0, 0, 80, 80); pen.fillText(letter, 10, 60); return paper.toDataURL(); };
  const box = drawn('\u0378'); // no letter has this number
  return [...new Set(document.body.innerText.match(/[^\s\x20-\x7E\p{M}\p{Cc}\p{Cf}]/gu))].filter((letter) => drawn(letter) === box);
}

/** @param {string[]|undefined} problems - From findLineProblems(). */
function reportLineProblems(problems) {
  for (const problem of problems ?? []) console.warn(`⚠️  Line check: ${problem}`);
}

/**
 * Read the page count from the catalog of the PDF, so that text that looks like a page object is not counted.
 *
 * @param {Buffer} pdfBuffer
 * @returns {number}
 */
function countRenderedPdfPages(pdfBuffer) {
  const pdf = pdfBuffer.toString('latin1');
  const objects = new Map();
  const objectPattern = /(?:^|[\r\n])(\d+)\s+(\d+)\s+obj\b([\s\S]*?)\bendobj\b/g;

  for (const match of pdf.matchAll(objectPattern)) {
    const streamIndex = match[3].search(/\bstream(?:\r?\n|\r)/);
    const dictionary = streamIndex === -1 ? match[3] : match[3].slice(0, streamIndex);
    objects.set(`${match[1]} ${match[2]}`, dictionary);
  }

  const catalog = [...objects.values()].find((body) => /\/Type\s*\/Catalog\b/.test(body));
  const pagesRef = catalog?.match(/\/Pages\s+(\d+)\s+(\d+)\s+R\b/);
  const pages = pagesRef ? objects.get(`${pagesRef[1]} ${pagesRef[2]}`) : null;
  const count = pages && /\/Type\s*\/Pages\b/.test(pages)
    ? pages.match(/\/Count\s+(\d+)\b/)
    : null;
  const pageCount = count ? Number(count[1]) : 0;

  if (!Number.isInteger(pageCount) || pageCount < 1) {
    throw new Error('Could not determine the rendered PDF page count from its page tree.');
  }
  return pageCount;
}

/**
 * A path as the manifest stores it: relative to the workspace, with forward slashes. '' when unknown or outside it.
 *
 * @param {string} pathValue
 * @param {string} [rootDir]
 * @returns {string}
 */
export function workspaceRelativeManifestPath(pathValue, rootDir = currentWorkspaceRoot()) {
  if (!pathValue) return '';
  const rel = relative(rootDir, resolve(pathValue));
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return '';
  return rel.split(sep).join('/');
}

/** Whether a PDF path is inside its workspace, also after symlinks: the output folder can be a link to another place. */
export function isWorkspaceOutputPath(pathValue, rootDir = currentWorkspaceRoot()) {
  const root = resolve(rootDir);
  const candidate = resolve(pathValue);
  const lexical = relative(root, candidate);
  if (lexical === '' || lexical === '..' || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) {
    return false;
  }

  try {
    const canonicalRoot = realpathSync(root);
    const canonicalAnchor = realpathSync(nearestExistingPath(candidate));
    const canonical = relative(canonicalRoot, canonicalAnchor);
    return canonical === '' || (canonical !== '..' && !canonical.startsWith(`..${sep}`) && !isAbsolute(canonical));
  } catch {
    return false;
  }
}

export function injectPrintPageCss(html, format) {
  // page.pdf() runs with preferCSSPageSize, so this @page rule is the only place that sets the paper size.
  const pageSize = PAGE_CSS_SIZE[resolvePageFormat(format, { profilePath: workspaceProfilePath() })];
  // This rule comes last and wins, so it must read --page-margin: a fixed value would make style.margin do nothing.
  const pageStyle = `<style id="callback-page-setup">\n@page { size: ${pageSize}; margin: var(--page-margin, ${PDF_PAGE_MARGIN}); }\n</style>`;

  if (/<\/head>/i.test(html)) {
    // A replacer function, because `$` in a replacement string has a meaning.
    return html.replace(/<\/head>/i, () => `${pageStyle}\n</head>`);
  }

  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}\n<head>\n${pageStyle}\n</head>`);
  }

  return `${pageStyle}\n${html}`;
}

/** The kinds of document in data/pdf-index.tsv. */
export const ARTIFACT_KINDS = ['cv', 'cover'];

/**
 * Which kind of document a render makes. In order: the declared kind, the kind word in a standard name
 * (engine/lib/output-names.mjs), a `cv-` prefix, `cover` as the first or last word, else 'cv'.
 * The words are read only at the ends of the name, because a company or role can hold "cover".
 *
 * @param {string|undefined} explicit - A kind the caller declared, if any.
 * @param {string} [outputPath]
 * @returns {{kind: 'cv'|'cover'|null, source: 'declared'|'name'|'default'}}
 *   `kind` is null when `explicit` is not a known kind, so the caller can refuse it.
 */
export function resolveArtifactKind(explicit, outputPath) {
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    const declared = String(explicit).trim().toLowerCase();
    return ARTIFACT_KINDS.includes(declared)
      ? { kind: declared, source: 'declared' }
      : { kind: null, source: 'declared' };
  }

  const name = basename(outputPath || '').toLowerCase().replace(/\.[^.]*$/, '');
  const stdName = name.replace(/\.overflow(-\d+)?$/, '');
  // As parseOutputName() reads it, with the company first and the candidate last left out: they can hold "cover" too.
  // Not imported, because test fixtures copy a fixed list of files; tests/pdf-index-kind.test.mjs keeps the two in step.
  const stdHead = /^\d{3,}-(.+)-\d{4}-\d{2}-\d{2}(?:-(?:ats|canva))?$/.exec(stdName);
  const stdKinds = stdHead
    ? stdHead[1].split('-').slice(1, -1).filter((part) => part === 'cv' || part === 'cover')
    : [];
  if (stdKinds.length === 1) return { kind: stdKinds[0], source: 'name' };
  if (name.startsWith('cv-')) return { kind: 'cv', source: 'name' };
  if (/^cover([-_]|$)/.test(name) || /[-_]cover$/.test(name)) {
    return { kind: 'cover', source: 'name' };
  }
  return { kind: 'cv', source: 'default' };
}

/**
 * The report number in the output or input file name: three digits between `-` or `_`.
 * Never for an ATS version: indexed, it would replace the styled CV of that report.
 *
 * @param {string} [outputPath]
 * @param {string} [inputPath]
 * @returns {{reportNum: string, from: string}|null} The number and the path it came from.
 */
export function inferReportNumber(outputPath, inputPath) {
  for (const p of [outputPath, inputPath]) {
    const name = basename(p || '');
    if (!name) continue;
    if (/(^|[-_.])ats([-_.]|$)/i.test(name)) return null;
    const m = name.match(/[-_](\d{3})[-_]/);
    if (m) return { reportNum: m[1], from: p };
  }
  return null;
}

/**
 * Merge one row into the lines of the manifest. One row per report number and kind, so the CV
 * and the cover letter of a report stay side by side.
 *
 * @param {string[]} existingLines - Comments included.
 * @param {{reportNum: string, pdf: string, html: string, format: string, date: string, kind?: 'cv'|'cover'}} row
 * @returns {string[]} The rows to write, the new one last.
 */
export function applyManifestRow(existingLines, row) {
  // "008" and "8" are the same report.
  const normKey = (s) => (s || '').trim().replace(/^0+(?=\d)/, '');
  const incomingKind = row.kind === 'cover' ? 'cover' : 'cv';

  const kept = existingLines.filter((line) => {
    if (!line.trim() || line.startsWith('#')) return false;
    const fields = line.split('\t');
    if (fields[1] === row.pdf) return false;
    if (!row.reportNum || normKey(fields[0]) !== normKey(row.reportNum)) return true;
    // An old row has no kind: a new CV replaces it, a new cover letter leaves it alone.
    const existingKind = (fields[5] || '').trim();
    return incomingKind === 'cover'
      ? existingKind !== 'cover'
      : existingKind === 'cover';
  });

  kept.push([row.reportNum || '', row.pdf, row.html, row.format, row.date, incomingKind].join('\t'));
  return kept;
}

/**
 * Record a PDF in data/pdf-index.tsv: report, pdf, html, format, date, kind.
 * Other readers take the columns by position, so a new column goes last.
 */
async function updatePDFManifest(reportNum, pdfPath, htmlPath, format, kind) {
  const manifestPath = resolvePdfIndexPath(trackerPath);
  const toRel = (p) => relative(workspaceRoot, p).split(sep).join('/');
  const relPDF = toRel(pdfPath);
  const relHTML = workspaceRelativeManifestPath(htmlPath, workspaceRoot);
  const date = localToday();

  mkdirSync(dirname(manifestPath), { recursive: true });
  // Read and write under one lock: two renders at the same time would erase each other's row.
  return withPipelineLock(manifestPath, () => {
    const existing = existsSync(manifestPath)
      ? readFileSync(manifestPath, 'utf-8').split('\n')
      : [];
    const lines = applyManifestRow(existing, {
      reportNum,
      pdf: relPDF,
      html: relHTML,
      format,
      date,
      kind,
    });

    writeFileAtomic(
      manifestPath,
      '# report\tpdf\thtml\tformat\tdate\tkind - written by generate-pdf.mjs, do not edit\n' +
        lines.join('\n') + '\n'
    );
    return relPDF;
  });
}

/**
 * Voice check and fact check. Runs before the browser starts, so a rejected document leaves no PDF.
 *
 * @param {string} html - Normalized HTML, as it will be printed.
 * @param {string} label - Document name for the messages.
 * @param {string} [rawHtml] - HTML before normalization, where a long dash is still visible.
 * @returns {Promise<void>}
 */
async function runFactGate(html, label, rawHtml = html) {
  // Imported here, because test fixtures without a cv.md copy this file alone.
  const { assertFacts, printFactWarnings } = await import('./verify-cv-facts.mjs');
  const { voiceIssues, voiceTellMessage, voiceDashWarning, candidateOwnWords } = await import('./cv-voice.mjs');
  const inputs = factGateInputs();
  // article-digest.md backs facts, not wording, so it is not part of the person's own words.
  const cvPath = resolve(workspaceRoot, 'cv.md');
  const source = existsSync(cvPath) ? readFileSync(cvPath, 'utf-8') : '';
  const found = voiceIssues(rawHtml, `${source}\n${candidateOwnWords(workspaceRoot)}`);
  const voiceError = voiceTellMessage(found, label);
  if (voiceError) throw new Error(voiceError);
  const dashWarning = voiceDashWarning(found, label);
  if (dashWarning) console.warn(`⚠️  ${dashWarning}`);
  const factCheck = assertFacts(html, { label, ...inputs });
  // Before the verdict: without the config, "passed" covers numbers and facts only.
  if (factCheck.configMissing) {
    console.warn('⚠️  No config/cv-facts.json — forbidden/advisory phrase checks did not run.');
  }
  if (factCheck.verdict === 'warn') {
    console.warn(`⚠️  CV fact check warning: ${label}`);
    printFactWarnings(factCheck, console.warn);
  } else {
    console.log(`✅ Fact check passed: ${label}`);
  }
}

/**
 * The files for the fact check, from the workspace. The default of verify-cv-facts is the data root, which is another
 * folder when CALLBACK_TRACKER points outside it: the check would then read another cv.md than this render.
 *
 * @returns {{sourcePaths: string[], configPath: string}}
 */
function factGateInputs() {
  return {
    sourcePaths: [resolve(workspaceRoot, 'cv.md'), resolve(workspaceRoot, 'article-digest.md')],
    configPath: resolve(workspaceRoot, 'config', 'cv-facts.json'),
  };
}

/** Without this line, a render with no cv.md would look like one that passed the check. */
function warnFactGateNotRun() {
  console.warn(`⚠️  Fact check did not run: no cv.md at ${resolve(workspaceRoot, 'cv.md')} — this CV was not checked against your sources.`);
}

function printUsage(print) {
  print('Usage: node engine/generate-pdf.mjs <input.html> <output.pdf> [--format=letter|a4] [--report=NNN] [--kind=cv|cover] [--allow-reorder] [--max-pages=N] [--strict-pages] [--skip-fact-check]');
  print('This script only converts an already-built HTML file to PDF.');
  print('The input HTML is a CV template filled with content for one job; Callback');
  print('makes it when you ask for a CV on a job page.');
}

/** @returns {Promise<{outputPath: string, pageCount: number, size: number}>} */
async function generatePDF(args = process.argv.slice(2), launchBrowser = undefined) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    printUsage(console.log);
    return;
  }
  let skipFactCheck = false;

  // Empty, not 'cv': without --kind the kind comes from the file name.
  // Whether a flag was given is kept apart from its value, because `--kind=` gives ''.
  let kindFlag = '', kindSupplied = false, reportSupplied = false;
  // null: no flag, so config/profile.yml decides (engine/lib/page-format.mjs).
  let inputPath, outputPath, format = null, reportNum = '', allowReorder = false;
  let maxPages = 2, maxPagesInput = '2', maxPagesSupplied = false, strictPages = false;

  for (const arg of args) {
    if (arg.startsWith('--format=')) {
      format = arg.split('=')[1].toLowerCase();
    } else if (arg === '--format') {
      // A flag without its value is an error, not a missing flag: each one is emptied, so the checks below refuse it.
      format = '';
    } else if (arg.startsWith('--report=')) {
      reportSupplied = true;
      reportNum = arg.split('=')[1].trim();
    } else if (arg === '--report') {
      reportSupplied = true;
      reportNum = '';
    } else if (arg === '--kind') {
      kindSupplied = true;
      kindFlag = '';
    } else if (arg.startsWith('--kind=')) {
      kindSupplied = true;
      kindFlag = arg.slice('--kind='.length).trim();
    } else if (arg === '--max-pages') {
      maxPagesSupplied = true;
      maxPagesInput = '';
      maxPages = NaN;
    } else if (arg.startsWith('--max-pages=')) {
      maxPagesSupplied = true;
      maxPagesInput = arg.slice('--max-pages='.length);
      maxPages = Number(maxPagesInput);
    } else if (arg === '--allow-reorder') {
      allowReorder = true;
    } else if (arg === '--strict-pages') {
      strictPages = true;
    } else if (arg === '--skip-fact-check') {
      skipFactCheck = true;
    } else if (arg.startsWith('--')) {
      // Ignored in silence, an unknown flag would look obeyed.
      console.error(`Unknown option "${arg}".`);
      printUsage(console.error);
      process.exit(1);
    } else if (!inputPath) {
      inputPath = arg;
    } else if (!outputPath) {
      outputPath = arg;
    }
  }

  // resolveArtifactKind() takes an empty value for "not given" and guesses, so refuse an empty flag here.
  if (reportSupplied && !reportNum) {
    console.error('Invalid --report "". Use a numeric report number, e.g. --report=42.');
    process.exit(1);
  }

  if (kindSupplied && (!kindFlag || !resolveArtifactKind(kindFlag).kind)) {
    console.error(`Invalid --kind "${kindFlag}". Use: ${ARTIFACT_KINDS.join(', ')}`);
    process.exit(1);
  }

  if (!Number.isInteger(maxPages) || maxPages < 1) {
    console.error(`Invalid --max-pages "${maxPagesInput}". Use a positive integer, e.g. --max-pages=1 or --max-pages=2.`);
    process.exit(1);
  }

  const flagBudget = { maxPages, maxPagesSupplied, strictPages };
  const profileBudget = readCvPageBudget(workspaceProfilePath());

  // A typo in --format must not fall back to the size in the profile.
  if (format !== null) {
    const normalized = normalizePageFormat(format);
    if (!normalized) {
      console.error(`Invalid format "${format}". Use: ${[...PAGE_FORMATS].join(', ')}`);
      process.exit(1);
    }
    format = normalized;
  }
  format = resolvePageFormat(format, { profilePath: workspaceProfilePath() });

  if (!inputPath || !outputPath) {
    printUsage(console.error);
    process.exit(1);
  }

  // Printed, so that a wrong guess is seen.
  if (!reportSupplied) {
    const inferred = inferReportNumber(outputPath, inputPath);
    if (inferred) {
      reportNum = inferred.reportNum;
      console.warn(`⚠️  No --report given: using report ${inferred.reportNum} from the file name "${basename(inferred.from)}". Pass --report=NNN to set it explicitly.`);
    }
  }

  if (reportNum && !/^\d+$/.test(reportNum)) {
    console.error(`Invalid --report "${reportNum}". Use the numeric tracker/report number, e.g. --report=018`);
    process.exit(1);
  }

  inputPath = resolvePdfCliPath(inputPath);
  outputPath = resolvePdfCliPath(outputPath);

  // The workspace root is the limit, not process.cwd(): a crafted argument must not write in another folder.
  try {
    assertInsideWorkspace(inputPath, 'input');
  } catch (err) {
    console.error(`Refusing to write the PDF outside the tracker workspace: ${err.message}`);
    process.exit(1);
  }
  if (!isWorkspaceOutputPath(outputPath, workspaceRoot)) {
    console.error(`Refusing to write the PDF outside the tracker workspace: ${outputPath}`);
    process.exit(1);
  }

  console.log(`📄 Input:  ${inputPath}`);
  console.log(`📁 Output: ${outputPath}`);
  console.log(`📏 Format: ${format.toUpperCase()}`);
  let budget;
  try {
    budget = pageBudgetFor(resolveArtifactKind(kindFlag, outputPath).kind, flagBudget, profileBudget);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const budgetSource = budget.fromProfile.length > 0 ? ` — ${budget.fromProfile.join(' and ')} from config/profile.yml` : '';
  console.log(`📐 Page budget: ${budget.maxPages}${budget.strictPages ? ' (strict)' : ' (warning only)'}${budgetSource}`);

  let html = await readFile(inputPath, 'utf-8');
  let cvMarkdown = '';
  try {
    cvMarkdown = await readFile(resolve(workspaceRoot, 'cv.md'), 'utf-8');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  // Drop optional sections with a title and nothing under it. Here, because finished HTML can come from the agent
  // without a builder, and before the reorder, so the checks judge what is printed.
  html = stripEmptyRenderedSections(html);

  // The profile and cv.md come from the same workspace, never from the checkout.
  html = reorderCvSections(html, readCvSectionOrder(workspaceProfilePath()));

  validateCvSectionOrder(html, cvMarkdown, { allowReorder });
  validateCvExperienceOrder(html);
  validateLockedSections(html, cvMarkdown, readLockedSections(workspaceProfilePath(), sectionKey));

  const rawHtml = html;
  const normalized = normalizeTextForATS(html);
  html = normalized.html;
  reportAtsReplacements(normalized.replacements);

  // On the normalized HTML, because that is what prints.
  if (!skipFactCheck) {
    if (cvMarkdown) await runFactGate(html, basename(inputPath), rawHtml);
    else warnFactGateNotRun();
  }

  return await renderHtmlToPdf(html, outputPath, {
    format,
    baseDir: dirname(inputPath),
    reportNum,
    kind: kindFlag,
    inputPath,
    maxPages: budget.maxPages,
    strictPages: budget.strictPages,
    styleTokens: readStyleTokens(workspaceProfilePath()),
    launchBrowser,
  });

}

/**
 * The page budget for one document: a flag, else for a CV the values in config/profile.yml.
 * Throws when a CV would read a value that is set but not valid, so a typo does not print two pages in silence.
 *
 * @param {string|null} kind - From resolveArtifactKind().
 * @param {{maxPages: number, maxPagesSupplied: boolean, strictPages: boolean}} flags
 * @param {{maxPages?: number, strictPages?: boolean, invalid?: {key: string, message: string}[]}} profile - From readCvPageBudget().
 * @returns {{maxPages: number, strictPages: boolean, fromProfile: string[]}}
 */
function pageBudgetFor(kind, flags, profile = {}) {
  const budget = { maxPages: flags.maxPages, strictPages: flags.strictPages, fromProfile: [] };
  if (kind !== 'cv') return budget;
  const read = (profile.invalid || []).filter((p) =>
    (p.key === 'max_pages' && !flags.maxPagesSupplied) || (p.key === 'strict_pages' && !flags.strictPages));
  if (read.length > 0) {
    throw new Error(
      `Invalid page budget in config/profile.yml: ${read.map((p) => p.message).join('; ')}. ` +
      'Fix the value, or pass --max-pages / --strict-pages for this render.',
    );
  }
  if (!flags.maxPagesSupplied && profile.maxPages !== undefined) {
    budget.maxPages = profile.maxPages;
    budget.fromProfile.push('cv.max_pages');
  }
  if (!flags.strictPages && profile.strictPages === true) {
    budget.strictPages = true;
    budget.fromProfile.push('cv.strict_pages');
  }
  return budget;
}

/**
 * Put the fonts named by url('./fonts/...') into the HTML as data: URLs, so they load from any origin.
 * A missing font keeps its reference and warns.
 *
 * @param {string} html
 * @returns {Promise<string>}
 */
export async function inlineLocalFonts(html) {
  const FONT_REF = /url\(\s*(['"]?)\.\/fonts\/([^'")\s]+)\1\s*\)/g;
  const MIME = { woff2: 'font/woff2', woff: 'font/woff', otf: 'font/otf', ttf: 'font/ttf' };
  const fontsDir = resolve(CODE_ROOT, 'templates', 'fonts');
  const names = [...new Set([...html.matchAll(FONT_REF)].map((m) => m[2]))];
  const dataUrls = new Map();
  for (const name of names) {
    // `..` and absolute names (./fonts//etc/passwd) would leave templates/fonts/.
    const fontPath = resolve(fontsDir, name);
    const rel = relative(fontsDir, fontPath);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      console.warn(`⚠️  Font reference escapes templates/fonts/, keeping original reference: ${name}`);
      continue;
    }
    try {
      const buf = await readFile(fontPath);
      const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
      dataUrls.set(name, `url('data:${MIME[ext] || 'application/octet-stream'};base64,${buf.toString('base64')}')`);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      console.warn(`⚠️  Font file not found, keeping original reference: templates/fonts/${name}`);
    }
  }
  return html.replace(FONT_REF, (match, _quote, name) => dataUrls.get(name) || match);
}

export async function launchChromium(options = {}) {
  const { chromium } = await import('playwright');
  const { projectRoot, ...launchOptions } = options;
  return chromium.launch(browserLaunchOptions(launchOptions, { projectRoot, localContentOnly: true }));
}

/**
 * Render HTML to a PDF file.
 *
 * @param {string} html - Full HTML document.
 * @param {string} outputPath - Absolute path of the PDF.
 * @param {{
 *   format?: 'a4'|'letter',
 *   baseDir?: string,
 *   reportNum?: string,
 *   inputPath?: string,
 *   workspaceRoot?: string,
 *   maxPages?: number,
 *   strictPages?: boolean,
 *   launchBrowser?: (options: {headless: boolean}) => Promise<import('playwright').Browser>
 * }} [opts]
 * @returns {Promise<{outputPath: string, pageCount: number, size: number, draftPath?: string}>}
 *   `draftPath` is set when the PDF is over a budget that only warns: it is there, and outputPath was not written.
 */
export async function renderHtmlToPdf(html, outputPath, opts = {}) {
  const launchBrowser = opts.launchBrowser || ((options) => launchChromium({
    ...options,
    projectRoot: opts.workspaceRoot || getCallbackRoot(),
  }));
  let browser = null;
  try {
    browser = await launchBrowser({ headless: true });
    return await renderInPage(browser, html, outputPath, opts);
  } finally {
    if (browser) {
      await browser.close().catch((err) => {
        console.warn(`⚠️  Browser cleanup failed: ${err.message}`);
      });
    }
  }
}

// What the CV page may load. It runs from file://, and <iframe>, <embed> or <img> need no JavaScript to load a file:
// HTML shaped by a job post could put ~/.env into the PDF for the employer. So only the document itself, images, fonts
// and stylesheets under the folder of the CV (symlinks resolved), and candidate.photo load.
// Those types cannot paint the text of a file.
const LOCAL_ASSET_TYPES = new Set(['image', 'font', 'stylesheet']);

/**
 * Whether the PDF page may load one request.
 *
 * @param {{ url: string, resourceType?: string, isMainDocument?: boolean }} request
 * @param {{ mainDocUrl: string, baseDir: string, photoPath?: string | null }} scope - `baseDir` and `photoPath` are real paths.
 * @returns {boolean}
 */
export function pdfRequestAllowed({ url, resourceType = '', isMainDocument = true }, { mainDocUrl, baseDir, photoPath = null }) {
  if (url.startsWith('data:')) return true;
  if (!url.startsWith('file:')) return false;
  if (url === mainDocUrl) return isMainDocument;
  if (!LOCAL_ASSET_TYPES.has(resourceType)) return false;
  let real;
  try {
    real = realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
  if (resourceType === 'image' && photoPath && real === photoPath) return true;
  const rel = relative(baseDir, real);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

// The same rule as a second layer that the page enforces, should the route be bypassed.
export const RENDER_CSP = "default-src 'none'; img-src file: data:; font-src file: data:; "
  + "style-src 'unsafe-inline' file: data:; frame-src 'none'; child-src 'none'; object-src 'none'; "
  + "base-uri 'none'; form-action 'none'";

/** First in <head>, so that it covers all that follows. */
export function injectRenderCsp(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${RENDER_CSP}">`;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (tag) => `${tag}${meta}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${meta}</head>`);
  return `${meta}${html}`;
}

// The real path of candidate.photo when it is a local file. A relative one is looked for in the data root, then in the checkout.
function configuredPhotoPath(profilePath) {
  let value = '';
  try {
    const doc = loadYaml(readFileSync(profilePath, 'utf-8'));
    value = typeof doc?.candidate?.photo === 'string' ? doc.candidate.photo.trim() : '';
  } catch {
    return null;
  }
  if (!value || /^[a-z][a-z0-9+.-]+:/i.test(value)) return null;
  const candidates = isAbsolute(value) ? [value] : [resolve(getCallbackRoot(), value), resolve(CODE_ROOT, value)];
  for (const candidate of candidates) {
    try {
      return realpathSync(candidate);
    } catch {
      // try the next location
    }
  }
  return null;
}

/**
 * Render one document on an open browser. The page and the temporary HTML file are always removed.
 *
 * @param {import('playwright').Browser} browser
 * @param {string} html - Full HTML document.
 * @param {string} outputPath - Absolute path of the PDF.
 * @param {{
 *   format?: 'a4'|'letter',
 *   baseDir?: string,
 *   reportNum?: string,
 *   inputPath?: string,
 *   maxPages?: number,
 *   strictPages?: boolean,
 *   styleTokens?: object
 * }} [opts]
 * @returns {Promise<{outputPath: string, pageCount: number, size: number, pageFill?: number|null, lineProblems?: string[]}>}
 */
async function renderInPage(browser, html, outputPath, opts = {}) {
  const outputRoot = opts.workspaceRoot || workspaceRoot;
  const format = resolvePageFormat(opts.format, { profilePath: workspaceProfilePath(opts.workspaceRoot) });
  const requestedBaseDir = resolve(opts.baseDir || outputRoot);
  // The temporary HTML is written in baseDir, so a folder outside the workspace is replaced by the workspace root.
  const baseDir = isWorkspaceOutputPath(
    resolve(requestedBaseDir, '.callback-render-anchor'),
    outputRoot,
  ) ? requestedBaseDir : resolve(outputRoot);
  const reportNum = opts.reportNum || '';
  const inputPath = opts.inputPath || '';
  // Checked before the render: applyManifestRow() reads an unknown kind as 'cv' and would replace the row of the real CV.
  const { kind: artifactKind } = resolveArtifactKind(opts.kind, outputPath);
  if (!artifactKind) {
    throw new Error(`Invalid artifact kind "${opts.kind}". Use: ${ARTIFACT_KINDS.join(', ')}`);
  }
  // Also before the render: with a bad budget the PDF at outputPath would be replaced first and refused after.
  const budget = { maxPages: opts.maxPages ?? 2, strictPages: opts.strictPages ?? false, kind: artifactKind };
  assertValidMaxPages(budget.maxPages);

  if (!isWorkspaceOutputPath(outputPath, outputRoot)) {
    throw new Error(`Refusing to write the PDF outside the tracker workspace: ${outputPath}`);
  }

  mkdirSync(dirname(outputPath), { recursive: true });

  // The theme of config/profile.yml (`style:`) as CSS custom properties.
  const styleTokens = opts.styleTokens ?? readStyleTokens(workspaceProfilePath(opts.workspaceRoot));
  html = injectThemeStyle(html, styleTokens);

  html = injectPrintPageCss(html, format);
  html = await inlineLocalFonts(html);
  html = injectRenderCsp(html);

  // From a file:// address the page can load local images; from setContent() Chromium blocks them.
  const tmpHtmlPath = resolve(baseDir, `.callback-render-${randomUUID()}.html`);
  const { writeFile, unlink } = await import('fs/promises');
  await writeFile(tmpHtmlPath, html, 'utf-8');

  let page = null;
  let context = null;
  try {
    // This HTML holds text from job posts, which are not trusted: no scripts, no network.
    // javaScriptEnabled exists only on a context. A test double may have only newPage().
    context = browser.newContext
      ? await browser.newContext({ javaScriptEnabled: false })
      : null;
    page = context ? await context.newPage() : await browser.newPage();
    const mainDocUrl = pathToFileURL(tmpHtmlPath).href;
    if (page.route) {
      const scope = {
        mainDocUrl,
        baseDir: realpathSync(baseDir),
        photoPath: configuredPhotoPath(workspaceProfilePath(opts.workspaceRoot)),
      };
      await page.route('**/*', (route) => {
        const request = route.request();
        // A test double may have only url(): then a file: request is the document itself.
        const isMainDocument = typeof request.isNavigationRequest === 'function'
          && typeof request.frame === 'function' && typeof page.mainFrame === 'function'
          ? request.isNavigationRequest() && request.frame() === page.mainFrame()
          : true;
        const resourceType = typeof request.resourceType === 'function' ? request.resourceType() : '';
        return pdfRequestAllowed({ url: request.url(), resourceType, isMainDocument }, scope)
          ? route.continue()
          : route.abort();
      });
    }

    await page.goto(mainDocUrl, {
      waitUntil: 'load',
    });

    await page.evaluate(() => document.fonts.ready);

    // How full it is counts before its lines move apart: that is how much more could stand on it.
    let filled = null;
    const height = await layOutAsPrinted(page, format).catch(() => null);
    if (height !== null) {
      await page.evaluate(paint);
      const out = await page.evaluate(onOneRow); // the name and the contact details of a letter too
      if (out?.length) console.log(`🔗 No room for: ${JSON.stringify(out)}`);
    }
    const strange = await page.evaluate(notDrawn);
    if (strange?.length) throw new Error(`No font on this computer has these letters: ${strange.join(' ')}`);
    if (height !== null && artifactKind === 'cv') {
      filled = await measurePageFill(page, format);
      await page.evaluate(spread, height);
    }

    const pdfBuffer = await page.pdf({
      printBackground: true,
      margin: {
        top: '0',
        right: '0',
        bottom: '0',
        left: '0',
      },
      preferCSSPageSize: true,
    });

    const pageCount = countRenderedPdfPages(pdfBuffer);
    // A cover letter is meant to be short, and on a long CV an empty end says nothing.
    const pageFill = pageCount <= 2 ? filled : null;
    // At any length: on an overflow these are the lines to shorten first.
    const rows = [];
    const lineProblems = artifactKind === 'cv' ? await findLineProblems(page, format, rows) : [];
    if (rows.length) console.log(`📏 Rows: ${JSON.stringify(rows)}`);
    reportLineProblems(lineProblems);

    // A PDF over its budget never reaches outputPath, strict or not, and gets no row in the manifest:
    // it goes to a draft next to it, and the PDF that was there stays.
    if (pageCount > budget.maxPages) {
      const hadPrevious = existsSync(outputPath);
      const draftPath = writeOverflowDraft(outputPath, pdfBuffer);
      if (budget.strictPages) {
        try {
          enforcePageBudget(pageCount, budget);
        } catch (err) {
          err.message += ` Rejected draft: ${draftPath} (${hadPrevious ? 'the existing PDF was left unchanged' : 'nothing was written to the output path'}).`;
          throw err;
        }
      }
      enforcePageBudget(pageCount, budget);
      // The web app sees only the exit code and stderr, and reads "not delivered" from this line.
      console.warn(`⚠️  Overflow draft: ${draftPath} (${hadPrevious ? 'the existing PDF at the output path was left unchanged' : 'nothing was written to the output path'}). Trim and rerun to write ${outputPath}.`);
      console.log(`📊 Pages: ${pageCount}`);
      return { outputPath, draftPath, pageCount, size: pdfBuffer.length, lineProblems };
    }

    // Atomic, so the old PDF stays when the write fails halfway.
    writeFileAtomic(outputPath, pdfBuffer);

    console.log(`✅ PDF generated: ${outputPath}`);
    console.log(`📊 Pages: ${pageCount}`);
    if (pageFill !== null) console.log(`📐 Page fill: ${Math.round(pageFill * 100)}%`);
    const fillWarning = pageFillWarning(pageFill, { pageCount, kind: artifactKind });
    if (fillWarning) console.warn(fillWarning);
    console.log(`📦 Size: ${(pdfBuffer.length / 1024).toFixed(1)} KB`);

    try {
      await updatePDFManifest(reportNum, outputPath, inputPath, format, artifactKind);
      console.log(`🔗 Manifest: data/pdf-index.tsv updated${reportNum ? ` (report ${reportNum})` : ' (no --report given)'}`);
    } catch (err) {
      // The PDF is there: do not fail the run over the manifest.
      console.error(`⚠️  Manifest update failed: ${err.message}`);
    }

    return { outputPath, pageCount, size: pdfBuffer.length, pageFill, lineProblems };
  } finally {
    // A test double may have no close().
    if (page && typeof page.close === 'function') {
      await page.close().catch((err) => {
        console.warn(`⚠️  Page cleanup failed: ${err.message}`);
      });
    }
    if (context && typeof context.close === 'function') {
      await context.close().catch((err) => {
        console.warn(`⚠️  Context cleanup failed: ${err.message}`);
      });
    }
    await unlink(tmpHtmlPath).catch((err) => {
      if (err?.code !== 'ENOENT') {
        console.warn(`⚠️  Temporary HTML cleanup failed: ${err.message}`);
      }
    });
  }
}

const failed = (err) => console.error('❌ PDF generation failed:', err.message);

/** How long the browser of `--many` stays open for another page. */
const REST_MS = 10_000;

/**
 * Prints pages for the program that started this one (agent/printer.mjs), one after another in one browser. A message holds the arguments of one page,
 * and the answer what this script would have printed for it. It ends when no page came for a while, and with that program.
 */
function printMany() {
  const said = { stdout: '', stderr: '' };
  for (const [name, to] of [['log', 'stdout'], ['warn', 'stderr'], ['error', 'stderr']]) console[name] = (...words) => { said[to] += `${inWords(...words)}\n`; };
  const opening = launchChromium({ headless: true, projectRoot: getCallbackRoot() });
  const end = () => process.exit(); // Playwright ends its browser and clears its folder on the way out
  let rest = setTimeout(end, REST_MS);
  let last = opening;
  let left = 0;
  process.on('disconnect', end);
  process.on('message', ({ id, args }) => {
    clearTimeout(rest);
    left += 1;
    last = last.then(async () => {
      const browser = await opening;
      Object.assign(said, { stdout: '', stderr: '' });
      const code = await generatePDF(args, async () => ({ newContext: (options) => browser.newContext(options), close: async () => {} })).then(() => 0, (err) => { failed(err); return 1; });
      if (!browser.isConnected()) process.exit(1); // that is no fault of the page, so it is printed by a program of its own
      process.send({ id, code, ...said });
      left -= 1;
      if (!left) rest = setTimeout(end, REST_MS);
    });
  });
}

if (isMainModule(import.meta.url)) {
  if (process.argv[2] === '--many' && process.send) printMany();
  else generatePDF().catch((err) => { failed(err); process.exit(1); });
}

export { normalizeTextForATS, sectionKey };
