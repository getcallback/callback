/**
 * engine/lib/output-names.mjs — the one filename standard for generated artifacts in
 * `output/`.
 *
 *   {NNN}-{company-slug}-{kind}-{candidate-slug}-{YYYY-MM-DD}[-{variant}].{ext}
 *   024-zep-cv-david-gitman-2026-11-07.pdf
 *
 * The report number leads, so a directory listing groups every artifact of one
 * application together and sorts in the same order as `reports/`.
 *
 * - `NNN` is the report number, zero-padded to three digits.
 * - `company-slug` is read from `reports/NNN-{slug}-{date}.md`, never derived
 *   again from the company name, so a CV and its cover letter cannot disagree
 *   with each other or with the report.
 * - `kind` is `cv` or `cover`.
 * - `candidate-slug` is the kebab-case name from `config/profile.yml`.
 * - `variant` is optional and comes from a closed list, so an alternate copy
 *   (`ats`, `canva`) never collides with the plain one.
 *
 * A file with no report number is not judged. Pure functions. No state.
 */

import { asciiFold } from './ascii-fold.mjs';

export const KINDS = Object.freeze(['cv', 'cover']);
export const VARIANTS = Object.freeze(['ats', 'canva']);

/** Kebab-case a free-text value: lowercase ASCII letters and digits, single dashes. */
export function kebab(value) {
  // asciiFold also maps the Latin letters NFKD leaves whole (ø, ß, ł, đ, æ),
  // so "Ørsted" is "orsted", not "rsted".
  return asciiFold(value).replace(/ /g, '-');
}

/** True for a YYYY-MM-DD string that is a real calendar date (not 2026-02-30). */
export function isRealDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const when = new Date(`${m[0]}T00:00:00Z`);
  return when.getUTCFullYear() === y && when.getUTCMonth() === mo - 1 && when.getUTCDate() === d;
}

/** Zero-pad a report number to three digits; throws on anything that is not a positive integer. */
export function padReportNum(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text) || Number(text) < 1) {
    throw new Error(`Invalid report number "${value}": expected a positive integer.`);
  }
  return text.padStart(3, '0');
}

/** The documented slug syntax: lowercase ASCII letters and digits, single dashes. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** True for a slug `kebab()` could have produced. */
export function isSlug(value) {
  return SLUG_RE.test(String(value ?? ''));
}

