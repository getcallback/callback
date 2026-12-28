// A job board with only a few postings is often the wrong one: a demo of the vendor, or a regional part of the company's board.

/** Boards at or under this many postings are worth a second look, not an error. */
const SMALL_BOARD_JOBS = 5;

/**
 * @param {number} count
 * @returns {boolean}
 */
export function isSmallBoard(count) {
  return count <= SMALL_BOARD_JOBS;
}

/**
 * @param {number} count
 * @returns {string}
 */
export function smallBoardDetail(count) {
  return `only ${count} posting(s) — confirm this is the right board`;
}
