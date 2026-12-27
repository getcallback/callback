// @ts-check
/**
 * plan-ics.mjs: writes a calendar file (.ics, RFC 5545) that any calendar can
 * read. Times are written as UTC, so no VTIMEZONE block is needed.
 */

// RFC 2425 line folding at 75 octets — counted in BYTES (Buffer.byteLength),
// not JS characters, and never splitting a multibyte UTF-8 sequence: for..of
// iterates code points, and a code point whose bytes would cross the budget
// moves whole onto the continuation line (so a fold before a 3-byte CJK char
// may close a physical line at 73-74 octets — that is correct, not a bug).
// Continuation lines start with a single space that counts toward the budget.
function foldLine(line) {
  if (Buffer.byteLength(line, 'utf-8') <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, 'utf-8');
    if (curBytes + chBytes > 75) {
      out.push(cur);
      cur = ' ';
      curBytes = 1;
    }
    cur += ch;
    curBytes += chBytes;
  }
  out.push(cur);
  return out.join('\r\n');
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma, newline. */
export function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Epoch ms as an RFC 5545 UTC date-time, e.g. 20261202T090000Z. */
export function utcStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * The calendar text, CRLF line endings, lines folded.
 *
 * @param {Array<{uid: string, startMs: number, endMs: number, summary: string, description?: string}>} events
 * @param {{ now?: number }} [opts]
 */
export function buildCalendar(events, { now = Date.now() } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//callback//plan-ics//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART:${utcStamp(e.startMs)}`,
      `DTEND:${utcStamp(e.endMs)}`,
      `SUMMARY:${escapeText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push('TRANSP:OPAQUE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
