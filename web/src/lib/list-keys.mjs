/** Where a key goes in a list, by the number of the row. `components/ui/pick-list.tsx` does the rest. */

import { searchable } from "./search.mjs";

/** After this the next letter starts a new name, as in Finder. */
export const PAUSE_MS = 1000;

/**
 * The row a key leads to, or undefined when it is not a key for walking.
 * @param {string} key @param {number} at where they are @param {number} rows how many there are @param {number} inSight how many of them the list shows at once
 */
export function rowFor(key, at, rows, inSight) {
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows - 1, PageDown: at + inSight, PageUp: at - inSight }[key];
  return to === undefined ? undefined : Math.max(0, Math.min(rows - 1, to));
}

/**
 * The next row with a name that begins with what they typed, round to the start, or -1. The first letter leaves the row they are on, and the
 * letters after it can stay there. One letter again and again goes through all that begin with it.
 * @param {string} typed @param {number} at @param {readonly string[][]} names what each row can be called by
 * @returns {number}
 */
export function rowNamed(typed, at, names) {
  const start = searchable(typed);
  const from = start.length === 1 ? at + 1 : at;
  for (let step = 0; step < names.length; step += 1) {
    const row = (from + step) % names.length;
    if (names[row].some((name) => searchable(name).startsWith(start))) return row;
  }
  return /^(.)\1+$/u.test(start) ? rowNamed(start[0], at, names) : -1;
}
