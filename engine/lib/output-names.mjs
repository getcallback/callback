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
 */

import { asciiFold } from './ascii-fold.mjs';

/** Kebab-case a free-text value: lowercase ASCII letters and digits, single dashes. */
export function kebab(value) {
  // asciiFold also maps the Latin letters NFKD leaves whole (ø, ß, ł, đ, æ),
  // so "Ørsted" is "orsted", not "rsted".
  return asciiFold(value).replace(/ /g, '-');
}
