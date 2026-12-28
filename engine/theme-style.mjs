#!/usr/bin/env node
/**
 * The look and the section order of the CV and the letter, from config/profile.yml: an update writes over the
 * templates, never over that file. The settings become CSS variables that the templates read with a default,
 * so a profile without a `style:` block changes nothing.
 *
 *   style:
 *     accent_color:     "#2563eb"
 *     secondary_color:  "#111827"
 *     tag_color:        "#0e7490"   # text of a competency tag
 *     tag_bg:           "#ecfeff"   # fill of a competency tag and of a project's tech line
 *     tag_border:       "#a5f3fc"
 *     font_family:      "Outfit, Inter, sans-serif"
 *     font_size:        "10pt"
 *     margin:           "0.5in"
 *     job_break_inside: "avoid"
 */
import { readFileSync, existsSync } from 'fs';
import { loadYaml } from './lib/yaml-document.mjs';
import { getProfilePath } from './path-resolver.mjs';

// A key that is not here is ignored.
const STYLE_VAR_MAP = {
  accent_color:     '--accent-color',
  secondary_color:  '--secondary-color',
  tag_color:        '--tag-color',
  tag_bg:           '--tag-bg',
  tag_border:       '--tag-border',
  font_family:      '--font-family',
  font_size:        '--font-size',
  margin:           '--page-margin',
  // May a job split across two pages? "avoid" or "auto". An entry longer than a page still splits, after a gap.
  job_break_inside: '--job-break-inside',
  // The same for a project. "avoid" stops the last word of a description from standing alone on the next page: Chromium
  // moves it there with the tech line. It leaves a gap that can cost a page, so it is not the default.
  project_break_inside: '--project-break-inside',
};

/**
 * {} when the file, the block or the YAML is not usable.
 * @param {string} [profilePath]
 * @returns {Record<string,string>}
 */
export function readStyleTokens(profilePath = getProfilePath()) {
  try {
    if (!existsSync(profilePath)) return {};
    const raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
    return styleTokensFrom(raw?.style);
  } catch {
    return {};
  }
}

/**
 * `cv.locked_sections`. Unlike the other readers it throws on a broken setting: a lock that does nothing must be seen.
 * @param {string} [profilePath]
 * @param {Function} [foldKey] - Optional function to fold keys, defaults to lowercase
 * @returns {string[]}
 */
export function readLockedSections(profilePath = getProfilePath(), foldKey = (s) => s.toLowerCase()) {
  if (!existsSync(profilePath)) return [];
  const raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const locked = raw?.cv?.locked_sections;
  if (locked === undefined || locked === null) return [];
  if (typeof locked === 'string') {
    const trimmed = locked.trim();
    if (!trimmed) {
      throw new TypeError(`Invalid cv.locked_sections in ${profilePath}: string cannot be empty`);
    }
    return [foldKey(trimmed)];
  }
  if (Array.isArray(locked)) {
    return locked.map((item, idx) => {
      if (typeof item !== 'string' || !item.trim()) {
        throw new TypeError(`Invalid cv.locked_sections[${idx}] in ${profilePath}: expected a non-empty string, got ${typeof item === 'string' ? 'empty string' : typeof item}`);
      }
      return foldKey(item.trim());
    });
  }
  throw new TypeError(`Invalid cv.locked_sections in ${profilePath}: expected a string or array of strings, got ${typeof locked}`);
}

/**
 * @param {unknown} style
 * @returns {Record<string,string>}
 */
export function styleTokensFrom(style) {
  const out = {};
  if (!style || typeof style !== 'object' || Array.isArray(style)) return out;
  for (const [key, cssVar] of Object.entries(STYLE_VAR_MAP)) {
    const v = style[key];
    if (typeof v === 'string' && v.trim()) out[cssVar] = v.trim();
  }
  return out;
}

/**
 * `cv.sections: [skills, education]`. A profile that cannot be read gives [], so it never stops a CV.
 * @param {string} [profilePath]
 * @returns {string[]}
 */
export function readCvSectionOrder(profilePath = getProfilePath()) {
  try {
    if (!existsSync(profilePath)) return [];
    const raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
    return cvSectionOrderFrom(raw?.cv);
  } catch {
    return [];
  }
}

/**
 * Whether a name is a real section is decided in generate-pdf.mjs, which has the list.
 * @param {unknown} cv
 * @returns {string[]}
 */
export function cvSectionOrderFrom(cv) {
  if (!cv || typeof cv !== 'object' || Array.isArray(cv)) return [];
  const sections = cv.sections;
  if (!Array.isArray(sections)) return [];
  return sections
    .filter(v => typeof v === 'string')
    .map(v => v.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * `cv.max_pages: 1` and `cv.strict_pages: true`. {} when the file cannot be read.
 * @param {string} [profilePath]
 * @returns {{maxPages?: number, strictPages?: boolean, invalid?: {key: string, message: string}[]}}
 */
export function readCvPageBudget(profilePath = getProfilePath()) {
  try {
    if (!existsSync(profilePath)) return {};
    const raw = loadYaml(readFileSync(profilePath, 'utf-8')) || {};
    return cvPageBudgetFrom(raw?.cv);
  } catch {
    return {};
  }
}

/**
 * A value that cannot be used is named in `invalid`, so a typo does not quietly become the default of 2 pages.
 * An empty key counts as not set, and "1" in quotes as a number.
 * @param {unknown} cv
 * @returns {{maxPages?: number, strictPages?: boolean, invalid?: {key: string, message: string}[]}}
 */
function cvPageBudgetFrom(cv) {
  if (!cv || typeof cv !== 'object' || Array.isArray(cv)) return {};
  const budget = {};
  const invalid = [];
  if (cv.max_pages != null) {
    const value = typeof cv.max_pages === 'string' && /^\s*\d+\s*$/.test(cv.max_pages)
      ? Number(cv.max_pages)
      : cv.max_pages;
    if (Number.isInteger(value) && value >= 1) budget.maxPages = value;
    else invalid.push({ key: 'max_pages', message: `cv.max_pages "${cv.max_pages}" is not a positive integer` });
  }
  if (cv.strict_pages != null) {
    if (typeof cv.strict_pages === 'boolean') budget.strictPages = cv.strict_pages;
    else invalid.push({ key: 'strict_pages', message: `cv.strict_pages "${cv.strict_pages}" is not true or false` });
  }
  if (invalid.length > 0) budget.invalid = invalid;
  return budget;
}

/**
 * A value with `; { } < >` is dropped: it could end the rule or the tag. '' when nothing is left.
 * @param {Record<string,string>} tokens
 * @returns {string}
 */
export function buildThemeStyleBlock(tokens) {
  const entries = Object.entries(tokens || {})
    .filter(([, v]) => typeof v === 'string' && v.trim() && !/[;{}<>]/.test(v));
  // Every template defines --font-family, so a rule cannot see from it whether the person chose a font. This second name
  // exists only then: the Arabic rule keeps its own fonts and still lets the chosen one lead.
  const font = entries.find(([cssVar]) => cssVar === '--font-family');
  if (font) entries.push(['--font-family-override', font[1]]);
  const decls = entries
    .map(([cssVar, v]) => `${cssVar}: ${v.trim()};`)
    .join(' ');
  if (!decls) return '';
  return `<style id="callback-dynamic-theme">:root { ${decls} }</style>`;
}

/**
 * Before </head>, after the :root of the template, because the later declaration wins.
 * @param {string} html
 * @param {Record<string,string>} tokens
 * @returns {string}
 */
export function injectThemeStyle(html, tokens) {
  const block = buildThemeStyleBlock(tokens);
  if (!block) return html;
  // A function, not a string: in a string replacement a `$'` in a font name would paste the rest of the page in here.
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${block}\n</head>`);
  return `${block}\n${html}`;
}
