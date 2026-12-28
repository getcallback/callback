/**
 * engine/lib/output-names.mjs: how the files in `output/` are named.
 *
 *   {NNN}-{company-slug}-{cv|cover}-{candidate-slug}-{YYYY-MM-DD}[-{variant}].{ext}
 *
 * The number of the report comes first, so the files of one application stand together. The company comes
 * from the name of the report, so that a CV and its letter agree.
 */

import { asciiFold } from './ascii-fold.mjs';

/** Lowercase ASCII letters and digits with single dashes: "Ørsted" is "orsted". */
export function kebab(value) {
  return asciiFold(value).replace(/ /g, '-');
}
