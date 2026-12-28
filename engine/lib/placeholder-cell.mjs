/**
 * Whether a company cell names nobody: `?` is an employer that is not told, `—` and `-` mean no data, and so does a missing cell.
 * Never match on one: a `?` stands in almost every mail, and as a key it is '', which callers take for a broken row.
 * Imports nothing, because reply-matcher.mjs must not touch the disk.
 *
 * @param {unknown} value - Raw cell text.
 * @returns {boolean} true when the cell carries no letter and no digit.
 */
export function isPlaceholderCompany(value) {
  return !/[\p{L}\p{N}]/u.test(String(value ?? ''));
}
