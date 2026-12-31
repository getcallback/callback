// @ts-check
// Writes a calendar file (.ics, RFC 5545). The times are UTC, so it needs no VTIMEZONE.

// A line holds at most 75 bytes, not letters, and a letter of several bytes is never split. The space at the start of the
// next line counts too.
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

/** RFC 5545: these four must be escaped. */
export function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** For example 20261202T090000Z. */
function utcStamp(ms) {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * The text of the calendar.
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
    // An hour is enough to read the plan once more, and it rings on the phone too when the calendar is there.
    lines.push('TRANSP:OPAQUE', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT1H', `DESCRIPTION:${escapeText(e.summary)}`, 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
