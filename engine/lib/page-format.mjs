/**
 * page-format.mjs: the paper size, for every script that prints. The page and the sheet must agree, or
 * a CV laid out for Letter is printed on A4 and nobody sees it.
 *
 * An explicit choice wins, then `page_format` in config/profile.yml, then DEFAULT_PAGE_FORMAT.
 */
import { existsSync, readFileSync } from 'node:fs';
import { loadYaml } from './yaml-document.mjs';

export const PAGE_FORMATS = new Set(['a4', 'letter']);

/** When nobody has chosen. */
export const DEFAULT_PAGE_FORMAT = 'letter';

const PROFILE_PAGE_FORMAT_KEY = 'page_format';

/** How wide the HTML lays out the page. It must fit PAGE_CSS_SIZE. */
export const PAGE_WIDTHS = { a4: '210mm', letter: '8.5in' };

/** CSS `@page { size: … }` keyword per format. */
export const PAGE_CSS_SIZE = { a4: 'A4', letter: 'Letter' };

/**
 * One value, in any letter case, or null. The caller decides whether null is an error or means the next choice.
 *
 * @param {unknown} value
 * @returns {'a4'|'letter'|null}
 */
export function normalizePageFormat(value) {
  if (typeof value !== 'string') return null;
  const lower = value.trim().toLowerCase();
  return PAGE_FORMATS.has(lower) ? lower : null;
}

/**
 * `page_format` as the profile has it. A missing or broken file means that nothing is chosen: it must
 * never stop a render. `profilePath` has no default, because a relative one could read another person's
 * file.
 */
function readProfileSetting(profilePath) {
  try {
    if (!profilePath || !existsSync(profilePath)) return undefined;
    const doc = loadYaml(readFileSync(profilePath, 'utf-8'));
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return undefined;
    return doc[PROFILE_PAGE_FORMAT_KEY];
  } catch {
    return undefined;
  }
}

/**
 * @param {unknown} [explicit] - A `--format` flag or a payload's `page_format`.
 * @param {{profilePath?: string}} [opts]
 * @returns {'a4'|'letter'}
 */
export function resolvePageFormat(explicit, { profilePath } = {}) {
  return normalizePageFormat(explicit) ?? normalizePageFormat(readProfileSetting(profilePath)) ?? DEFAULT_PAGE_FORMAT;
}
