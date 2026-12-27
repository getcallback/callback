/**
 * small-board.mjs — the shared notion of a "small" ATS board.
 *
 * A resolved board that lists only a handful of postings is often the wrong
 * one (a vendor demo tenant, or a regional sub-board that is not the
 * company's main one). discover-ats.mjs flags it.
 */

/** Boards at or under this many postings are worth a second look, not an error. */
const SMALL_BOARD_JOBS = 5;

/**
 * Whether a posting count counts as a small board.
 *
 * @param {number} count
 * @returns {boolean}
 */
export function isSmallBoard(count) {
  return count <= SMALL_BOARD_JOBS;
}

/**
 * The one-line explanation shown next to a small board.
 * @param {number} count
 * @returns {string}
 */
export function smallBoardDetail(count) {
  return `only ${count} posting(s) — confirm this is the right board`;
}
