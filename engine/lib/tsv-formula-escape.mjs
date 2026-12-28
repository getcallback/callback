// A cell that starts with `=`, `+`, `-` or `@` runs as a formula in a spreadsheet, so it is stored with a `'` in front.
// One that already starts with `'=` gets one more, and a reader takes exactly one away. Every reader of such a file must do that.

/**
 * @param {unknown} value
 * @returns {string} The cell as it is stored.
 */
export function escapeFormulaCell(value) {
  const cell = String(value ?? '');
  return /^'*[=+\-@]/.test(cell) ? `'${cell}` : cell;
}

/**
 * @param {unknown} value - A stored cell.
 * @returns {string} The value that was written.
 */
export function unescapeFormulaCell(value) {
  const cell = String(value ?? '');
  if (!cell.startsWith("'")) return cell;
  return cell.replace(/^'(?='*[=+\-@])/, '');
}
