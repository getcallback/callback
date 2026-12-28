// Checks that the jobs in a finished CV stand newest first.

const MONTHS = new Map([
  ['jan', 1], ['feb', 2], ['mar', 3], ['apr', 4], ['may', 5], ['jun', 6],
  ['jul', 7], ['aug', 8], ['sep', 9], ['oct', 10], ['nov', 11], ['dec', 12],
]);
// Any element with the class job-period: a template may use another tag. The tag is read as HTML reads it: a `>` inside
// a quoted value (title="a > b") does not end it, and the class may stand in either quotes or in none.
const START_TAG_RE = /<([a-z][a-z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const ATTRIBUTE_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const DISPLAY_PERIOD_MAX = 60;

/** Later than any date. */
const STILL_HELD = Object.freeze({ year: Infinity, month: null });

/**
 * null when there is no year. The month is null when it is missing or in a language MONTHS does not know ("Dez 2022"):
 * it is left out, never guessed.
 *
 * @param {string} period - e.g. "Jan 2021 - Apr 2022", "09/2021 - 04/2022", "2005 - 2008".
 * @returns {{ year: number, month: number|null }|null} null when no year is found.
 */
export function parseExperienceStart(period) {
  return parsePeriod(period)?.start ?? null;
}

/**
 * One date alone is the start and the end. An open end ("2020 to present", "seit 2020") is a role still held.
 *
 * @param {string} period
 * @returns {{ start: { year: number, month: number|null }, end: { year: number, month: number|null } }|null}
 */
export function parsePeriod(period) {
  if (typeof period !== 'string') return null;
  // Word and PDF files write a range with any of these dashes. An entity for a dash becomes one too, before the other
  // entities become spaces.
  const text = period
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/&(?:[nm]dash|#821[12]|#x201[34]);/gi, '-')
    .replace(/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi, ' ')
    .trim();
  const year = text.match(/\b(19|20)\d{2}\b/);
  if (!year) return null;
  const before = text.slice(0, year.index);
  // "Jun - Aug 2022": the role started in the first of the two months.
  const range = before.match(/\b([a-z]{3})[a-z]*\.?\s*(?:[-\u2013\u2014]|\bto\b)\s*([a-z]+)\.?,?\s*$/i);
  // With days: "Jun 1 - Aug 31".
  const day = "(?:0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?";
  const dayRange = before.match(new RegExp(`\\b([a-z]{3})[a-z]*\\.?\\s+${day},?\\s*(?:[-\\u2013\\u2014]|\\bto\\b)\\s*([a-z]{3})[a-z]*\\.?\\s+${day},?\\s*$`, 'i'));
  // With a day on one side: "Jun 1 - Aug", "Jun - Aug 31".
  const dayRangeStart = before.match(new RegExp(`\\b([a-z]{3})[a-z]*\\.?\\s+${day},?\\s*(?:[-\\u2013\\u2014]|\\bto\\b)\\s*([a-z]{3})[a-z]*\\.?,?\\s*$`, 'i'));
  const dayRangeEnd = before.match(new RegExp(`\\b([a-z]{3})[a-z]*\\.?\\s*(?:[-\\u2013\\u2014]|\\bto\\b)\\s*([a-z]{3})[a-z]*\\.?\\s+${day},?\\s*$`, 'i'));
  const both = range ?? dayRange ?? dayRangeStart ?? dayRangeEnd;
  // "Jan 1, 2021", "March 15th 2021"
  const month = both
    ?? before.match(/\b([a-z]{3})[a-z]*\.?\s+(?:0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?,?\s*$/i)
    ?? before.match(/\b([a-z]{3})[a-z]*\.?,?\s*$/i);
  const first = month ? (MONTHS.get(month[1].toLowerCase()) ?? null) : null;
  const last = both ? (MONTHS.get(both[2].slice(0, 3).toLowerCase()) ?? null) : null;
  // "Nov - Feb 2023" passes New Year, so the year is that of the end.
  const crossed = first !== null && last !== null && first > last;
  const after = text.slice(year.index + year[0].length);
  const start = {
    year: Number(year[0]) - (crossed ? 1 : 0),
    month: first ?? numericMonth(before, after),
  };
  if (both) return { start, end: { year: Number(year[0]), month: last } };
  if (/\b(?:19|20)\d{2}\b/.test(after)) return { start, end: parsePeriod(after.replace(/^\s*-\s*/, '')).end };
  const short = after.match(/^\s*-\s*(1[3-9]|[2-9]\d)(?!\d)/); // "2019-20"
  if (short) return { start, end: { year: Math.floor(Number(year[0]) / 100) * 100 + Number(short[1]), month: null } };
  const open = /^\s*(?:-|(?:to|till|until|bis|hasta|au)\b)/i.test(after.replace(/^(?:[/.-]\d{1,2}){1,2}(?!\d)/, ''))
    || /^(?:since|from|seit|ab|depuis|desde)\b/i.test(text);
  return { start, end: open ? STILL_HELD : start };
}

/**
 * "09/2024", "09.2024" or "2024-09". "03/04/2024" stays unread: which number is the month depends on the country.
 *
 * @param {string} before - The period's text ahead of the year.
 * @param {string} after - The period's text after the year.
 * @returns {number|null}
 */
function numericMonth(before, after) {
  const monthFirst = before.match(/(?<![\d/.-])(0?[1-9]|1[0-2])[/.-]$/);
  if (monthFirst) return Number(monthFirst[1]);
  // A full date, so what follows the year is the end of the range ("09/15/2024-10/20/2024").
  if (/\d[/.-]$/.test(before)) return null;
  const yearFirst = after.match(/^[/.-](0?[1-9]|1[0-2])(?!\d)/);
  return yearFirst ? Number(yearFirst[1]) : null;
}

/**
 * The text comes from the CV and goes to a terminal, so control characters and marks that turn the direction of writing go
 * and the length has a limit. The same as displayTitle() in generate-pdf.mjs, which cannot be imported here (a circle).
 *
 * @param {string} text - Period text with its tags already stripped.
 * @returns {string}
 */
function displayPeriod(text) {
  const clean = text
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const points = [...clean];
  if (points.length <= DISPLAY_PERIOD_MAX) return clean;
  const kept = points.slice(0, DISPLAY_PERIOD_MAX - 1);
  while (kept.length > 0 && /\p{M}/u.test(kept[kept.length - 1])) kept.pop();
  return `${kept.join('')}…`;
}

/** An unknown month never decides. */
function isLater(a, b) {
  if (a.year !== b.year) return a.year > b.year;
  return a.month !== null && b.month !== null && a.month > b.month;
}

/**
 * The first role that began after the one above it, when no role above it ran at the same time and lasted as long.
 * So two roles held at once may stand in either order. 0 when there is none.
 *
 * @param {{ start: { year: number, month: number|null }, end: { year: number, month: number|null } }[]} roles
 * @returns {number}
 */
function firstOutOfOrder(roles) {
  return Math.max(0, roles.findIndex(({ start, end }, i) => i > 0 && isLater(start, roles[i - 1].start)
    && !roles.slice(0, i).some((above) => !isLater(end, above.end) && !isLater(start, above.end) && !isLater(above.start, end))));
}

/**
 * Newest first, only when their own order hides newer work. A role without a readable year keeps its place.
 *
 * @template T
 * @param {T[]} roles
 * @param {(role: T) => string} periodOf
 * @returns {T[]}
 */
export function newestFirst(roles, periodOf) {
  const dated = roles.map((role) => ({ role, ...parsePeriod(periodOf(role)) })).filter(({ start }) => start);
  if (!firstOutOfOrder(dated)) return roles;
  const newer = (a, b) => (a.year === b.year ? (b.month ?? 0) - (a.month ?? 0) : b.year - a.year);
  const sorted = dated.toSorted((a, b) => newer(a.end, b.end) || newer(a.start, b.start)).map(({ role }) => role);
  return roles.map((role) => (dated.some((entry) => entry.role === role) ? sorted.shift() : role));
}

function hasJobPeriodClass(attributes) {
  for (const [, name, doubleQuoted, singleQuoted, unquoted] of attributes.matchAll(ATTRIBUTE_RE)) {
    const value = doubleQuoted ?? singleQuoted ?? unquoted ?? '';
    if (name.toLowerCase() === 'class' && value.toLowerCase().split(/\s+/).includes('job-period')) return true;
  }
  return false;
}

/**
 * In the order of the page. An element that is never closed is skipped.
 *
 * @param {string} html - Rendered CV HTML.
 * @returns {string[]}
 */
function jobPeriodContents(html) {
  const contents = [];
  const tags = new RegExp(START_TAG_RE); // a fresh lastIndex for every call
  let tag;
  while ((tag = tags.exec(html)) !== null) {
    if (!hasJobPeriodClass(tag[2])) continue;
    // A nested element with the same tag name must not end this one.
    const sameTag = new RegExp(`<(/?)${tag[1]}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi');
    sameTag.lastIndex = tags.lastIndex;
    let depth = 1;
    let end;
    while (depth > 0 && (end = sameTag.exec(html)) !== null) {
      if (end[1]) depth--;
      else if (!end[2].trimEnd().endsWith('/')) depth++;
    }
    if (depth > 0) continue;
    contents.push(html.slice(tags.lastIndex, end.index));
    tags.lastIndex = sameTag.lastIndex;
  }
  return contents;
}

/**
 * A CV written for one job is tempted to put the most fitting role on top. That hides the newest one, and readers and
 * job sites expect the newest first. The summary, the competencies and the choice of bullets do that work.
 *
 * @param {string} html - Rendered CV HTML.
 * @returns {void}
 */
export function validateCvExperienceOrder(html) {
  if (typeof html !== 'string') return;

  const entries = [];
  for (const content of jobPeriodContents(html)) {
    // Until nothing changes: one pass can leave text that forms a new tag (`<scr<b>ipt>`).
    let text = content;
    let prev;
    do { prev = text; text = text.replace(/<[^>]*>/g, ''); } while (text !== prev);
    const raw = text.trim();
    const period = parsePeriod(raw);
    if (period !== null) entries.push({ shown: displayPeriod(raw), ...period });
  }
  const i = firstOutOfOrder(entries);
  if (!i) return;

  const order = entries.map(e => e.shown).join(' -> ');
  const message =
    `CV work experience is not in reverse-chronological order: "${entries[i].shown}" ` +
    `appears after "${entries[i - 1].shown}" but starts later. Rendered order: ${order}. ` +
    `Tailor via the summary, competencies, and bullet selection — not by reordering roles.`;
  throw new Error(`${message} List the roles newest-first and regenerate.`);
}
