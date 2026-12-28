/**
 * The day where the person is. toISOString() gives the UTC day: on an evening in America that is already tomorrow, and
 * on a morning in Asia still yesterday. Only for "what day is it here": counting days stays on UTC midnight.
 */

/**
 * @param {Date} [now] - Instant to resolve; defaults to the current time.
 * @returns {string} Local calendar day, YYYY-MM-DD.
 */
export function localToday(now = new Date()) {
  const p = (n, width = 2) => String(n).padStart(width, '0');
  return `${p(now.getFullYear(), 4)}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}
