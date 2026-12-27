// _config-utils.mjs — shared config-parsing helpers for provider plugins.
// Files prefixed with _ are never loaded as providers by scan.mjs (see
// _registry.mjs).

/**
 * Clamp a runtime integer into [min, max], falling back to `def` for NaN, so
 * a stray portals.yml value cannot produce an empty (e.g. size=0) or
 * pathological query.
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
 * How many pages of a board to read: `max_pages` of the entry when it is a whole
 * number above 0, never more than `most`; else `usual`.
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
