// For readers that take a setting from portals.yml.

/**
 * A whole number between min and max, or `def` when `val` is no number.
 * @param {unknown} val
 * @param {number} def
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function intInRange(val, def, min, max) {
  if (val === undefined || val === null || typeof val === 'boolean' || String(val).trim() === '') return def;
  const n = Number(val);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

/**
 * How many pages to read: `max_pages` of the entry, never more than `most`, or `usual` when it has none.
 * @param {any} entry
 * @param {number} usual
 * @param {number} most
 * @returns {number}
 */
export function maxPagesOf(entry, usual, most) {
  const pages = entry?.max_pages;
  return Number.isInteger(pages) && pages > 0 ? Math.min(pages, most) : usual;
}

/** @param {string} text */
export const hasControlChar = (text) => [...text].some((c) => c < ' ' || c === '\u007f');
