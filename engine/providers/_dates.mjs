// @ts-check
// _dates.mjs — one way to read the date a job board gives, for every reader.
import { parseDate } from '../lib/parse-date.mjs';

// Nothing was posted before 1973, and `new Date` throws beyond the last one.
const FIRST_MS = 1e11;
const LAST_MS = 8.64e15;

// No clock at all, or one that ends the text: neither says which zone it means.
const NO_ZONE_RE = /^[^:Z]*$|(?<![+-]\d\d):\d\d(?:\.\d+)?(?:\s*[AP]M)?$/i;

/**
 * The time a board gives, in milliseconds, or undefined when there is none to trust.
 *
 * - A number is in seconds or in milliseconds: below 1e12 it can only be seconds, as milliseconds it is before 2001.
 * - A date or time without a zone is read as UTC, so the day does not depend on the computer.
 * - A day that does not exist (30 February), and a time around 1970 or before, are placeholders:
 *   the job stays without a date rather than looking years old.
 *
 * @param {unknown} value
 * @returns {number | undefined}
 */
export function toEpochMs(value) {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  let ms = NaN;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    ms = Number(text) < 1e12 ? Number(text) * 1000 : Number(text);
  } else if (!/^\d{4}-\d\d-\d\d/.test(text) || parseDate(text.slice(0, 10))) {
    ms = Date.parse(NO_ZONE_RE.test(text) ? `${text}${/\dT\d/.test(text) ? 'Z' : ' UTC'}` : text);
  }
  return ms >= FIRST_MS && ms <= LAST_MS ? Math.round(ms) : undefined;
}

/**
 * A short date in digits: `7/3/2026` (month first, unless `dayFirst`), `3.7.26` (day first), `2026-07-03`.
 * Two digits of a year are 20YY.
 *
 * @param {unknown} value
 * @param {boolean} [dayFirst]
 * @returns {number | undefined}
 */
export function parseShortDate(value, dayFirst = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  const [, a, separator, b, end] = /^(\d{1,2})([/.])(\d{1,2})\2(\d{2,4})$/.exec(text) ?? [];
  const [, year, month, day] = /^(\d{4})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})\.?$/.exec(text) ?? [];
  if (!a && !year) return undefined;
  const [y, m, d] = year ? [year, month, day] : separator === '.' || dayFirst ? [end, b, a] : [end, a, b];
  const iso = `${y.length === 2 ? `20${y}` : y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return parseDate(iso)?.getTime();
}
