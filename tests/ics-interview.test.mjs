/**
 * tests/ics-interview.test.mjs — ics-interview.mjs
 *
 * Synthetic .ics fixtures only.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { parseIcsDate, parseIcs, resolveDisplayZone, unfoldLines, wallToInstant } from '../engine/ics-interview.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nics-interview.mjs — reading an invite file');

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) pass(label);
  else fail(`${label} — expected ${e}, got ${a}`);
}

const ics = (...lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const TOR = 'America/Toronto';

// 0. Calendar-impossible dates are unreadable, not rolled into the next month
eq('date: Feb 30 is unreadable', parseIcsDate('20260230T190000Z'), null);
eq('date: Apr 31 is unreadable', parseIcsDate('20260431'), null);
eq('date: Feb 29 in a non-leap year is unreadable', parseIcsDate('20270229T100000'), null);
eq('date: Feb 29 in a leap year is readable', parseIcsDate('20280229T100000Z')?.kind, 'utc');
eq('date: year 0000 is unreadable, not remapped to 1900', parseIcsDate('00000229T000000Z'), null);
eq('date: year 0099 is unreadable', parseIcsDate('00990115T100000Z'), null);
eq('date: year 1000 is readable', parseIcsDate('10000115T100000Z')?.kind, 'utc');
eq('date: Dec 31 is readable', parseIcsDate('20261231')?.kind, 'date');

// 1. TZID start/end, converted to a display zone
{
  const { event, warnings } = parseIcs(ics(
    'SUMMARY:Prescreen with Example Co',
    'DTSTART;TZID=America/Toronto:20261105T140000',
    'DTEND;TZID=America/Toronto:20261105T144500',
    'ORGANIZER;CN=Jane Doe:mailto:jane@example.com',
    'ATTENDEE;CN="Sam Lee";ROLE=REQ-PARTICIPANT:mailto:sam@example.com',
  ), { displayZone: 'Asia/Tokyo' });
  eq('TZID: no warnings', warnings, []);
  eq('TZID: UTC instant (EST = UTC-5)', event.start.utc, '2026-11-05T19:00:00Z');
  eq('TZID: original TZID kept', event.start.tzid, TOR);
  eq('TZID: duration from DTEND', event.durationMinutes, 45);
  eq('TZID: same instant in display zone', [event.display.start.date, event.display.start.time, event.display.end.time], ['2026-11-06', '04:00', '04:45']);
  eq('TZID: organizer name only', event.organizer, 'Jane Doe');
  eq('TZID: attendee names only', event.attendees, ['Sam Lee']);
}

// 2. UTC Z time, and the same instant as TZID gives the same epoch
{
  const { event } = parseIcs(ics('DTSTART:20261105T190000Z', 'DTEND:20261105T194500Z'), { displayZone: TOR });
  eq('UTC: instant', event.start.utc, '2026-11-05T19:00:00Z');
  eq('UTC: shown in Toronto', event.display.start.time, '14:00');
  eq('UTC: duration', event.durationMinutes, 45);
}

// 3. DST: summer date uses EDT (UTC-4)
eq('DST: July wall time is UTC-4', new Date(wallToInstant({ y: 2026, mo: 7, d: 1, h: 10, mi: 0, s: 0 }, TOR)).toISOString(), '2026-07-01T14:00:00.000Z');

// 4. DURATION instead of DTEND
{
  const { event } = parseIcs(ics('DTSTART:20261105T190000Z', 'DURATION:PT1H30M'), { displayZone: 'UTC' });
  eq('DURATION: minutes', event.durationMinutes, 90);
  eq('DURATION: end derived', event.end.utc, '2026-11-05T20:30:00Z');
  const lengthOf = (value) => parseIcs(ics('DTSTART:20261105T190000Z', `DURATION:${value}`), { displayZone: 'UTC' });
  eq('DURATION: days and hours', lengthOf('P1DT2H').event.durationMinutes, 1560);
  eq('DURATION: day only', lengthOf('P1D').event.durationMinutes, 1440);
  for (const value of ['soon', 'PT', 'P1DT', 'P']) {
    const { event: unread, warnings } = lengthOf(value);
    eq(`DURATION: "${value}" is not readable, and says so`, [unread.durationMinutes, warnings.map((w) => w.code)], [null, ['bad-duration']]);
  }
}

// 5. All-day: reported as a date, never a time
{
  const { event } = parseIcs(ics('SUMMARY:On-site day', 'DTSTART;VALUE=DATE:20261105', 'DTEND;VALUE=DATE:20261106'), { displayZone: TOR });
  eq('all-day: flag', event.allDay, true);
  eq('all-day: no display time', event.display, null);
  eq('all-day: no minutes', event.durationMinutes, null);
  eq('all-day: no instant', event.start.utc, null);
}

// 6. Missing DTEND and DURATION: length not stated, never guessed
{
  const { event, warnings } = parseIcs(ics('DTSTART:20261105T190000Z'), { displayZone: 'UTC' });
  eq('no end: duration null', event.durationMinutes, null);
  eq('no end: warning', warnings.map((w) => w.code), ['no-end']);
}

// 7. Unknown TZID: reported, not assumed
{
  const { event, warnings } = parseIcs(ics('DTSTART;TZID=Eastern Standard Time:20261105T140000', 'DTEND;TZID=Eastern Standard Time:20261105T150000'), { displayZone: 'UTC' });
  eq('unknown TZID: warning', warnings.map((w) => w.code), ['unknown-tzid', 'unknown-tzid']);
  eq('unknown TZID: no instant', event.start.utc, null);
  eq('unknown TZID: no display conversion', event.display, null);
  eq('unknown TZID: kept as written', [event.start.local, event.start.tzid], ['2026-11-05T14:00:00', 'Eastern Standard Time']);
}

// 8. Floating time: reported as floating, not converted
{
  const { event, warnings } = parseIcs(ics('DTSTART:20261105T140000', 'DTEND:20261105T150000'), { displayZone: 'UTC' });
  eq('floating: kind', event.start.kind, 'floating');
  eq('floating: warning', warnings.map((w) => w.code), ['floating-time', 'floating-time']);
  eq('floating: duration still computed', event.durationMinutes, 60);
  eq('floating: no instant', event.start.utc, null);
}

// 9. Folded lines (CRLF and LF + tab), escaped text, meeting URL
{
  const folded = ics(
    'SUMMARY:Interview\\, round 1\\; panel',
    'DESCRIPTION:Join here: https://example.zoom.us/j/12345?pwd=abc',
    ' def and bring a laptop.\\nSecond line',
    'LOCATION:Zoom',
    'DTSTART:20261105T190000Z',
    'DTEND:20261105T200000Z',
  );
  const { event } = parseIcs(folded, { displayZone: 'UTC' });
  eq('unfold: join continuation', unfoldLines(['A:1', ' 2', '\t3', 'B:x'].join('\r\n')), ['A:123', 'B:x']);
  eq('unescape: comma and semicolon', event.summary, 'Interview, round 1; panel');
  eq('folded URL rejoined mid-token', event.meetingUrl, 'https://example.zoom.us/j/12345?pwd=abcdef');
}

// 10. LF-only input behaves like CRLF
{
  const { event } = parseIcs(ics('DTSTART:20261105T190000Z', 'DTEND:20261105T194500Z').replace(/\r\n/g, '\n'), { displayZone: 'UTC' });
  eq('LF input: duration', event.durationMinutes, 45);
}

// 11. First VEVENT only, nested VALARM ignored, RRULE ignored with a note
{
  const body = [
    'BEGIN:VCALENDAR', 'BEGIN:VEVENT',
    'SUMMARY:First', 'DTSTART:20261105T190000Z', 'DTEND:20261105T200000Z', 'RRULE:FREQ=WEEKLY',
    'BEGIN:VALARM', 'TRIGGER:-PT15M', 'DESCRIPTION:Reminder text', 'END:VALARM',
    'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Second', 'DTSTART:20270101T100000Z', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const { event, warnings } = parseIcs(body, { displayZone: 'UTC' });
  eq('first VEVENT only', event.summary, 'First');
  eq('RRULE ignored with warning', warnings.map((w) => w.code), ['rrule-ignored']);
}

// 12. No VEVENT
{
  const { event, warnings } = parseIcs('BEGIN:VCALENDAR\r\nEND:VCALENDAR', {});
  eq('no VEVENT: null event', event, null);
  eq('no VEVENT: warning', warnings.map((w) => w.code), ['no-vevent']);
}

// 13. Names only: addresses never emitted
{
  const { event } = parseIcs(ics(
    'DTSTART:20261105T190000Z',
    'ORGANIZER;CN=jane@example.com:mailto:jane@example.com',
    'ATTENDEE;CN="mailto:x@example.com":mailto:x@example.com',
    'ATTENDEE;CN=Sam Lee:mailto:sam@example.com',
  ), { displayZone: 'UTC' });
  eq('names only: address-like organizer CN dropped', event.organizer, null);
  eq('names only: address-like attendee CN dropped', event.attendees, ['Sam Lee']);
}

// 14. Display zone: the profile's when it is a real time zone name, else this machine's, and it says why
{
  const dir = mkdtempSync(join(tmpdir(), 'ics-interview-'));
  const saved = process.env.CALLBACK_PROFILE;
  try {
    mkdirSync(join(dir, 'config'));
    process.env.CALLBACK_PROFILE = join(dir, 'config', 'profile.yml');
    const zoneFor = (timezone) => {
      writeFileSync(process.env.CALLBACK_PROFILE, `location:\n  timezone: "${timezone}"\n`);
      const warnings = [];
      return [resolveDisplayZone(undefined, warnings).source, warnings.map((w) => w.code)];
    };
    eq('zone: the profile zone is used', zoneFor('Asia/Tokyo'), ['profile', []]);
    eq('zone: a name that is no zone is reported, not trusted', zoneFor('Pacific Standard Time'), ['machine', ['display-zone-invalid']]);
  } finally {
    if (saved === undefined) delete process.env.CALLBACK_PROFILE; else process.env.CALLBACK_PROFILE = saved;
    rmSync(dir, { recursive: true, force: true });
  }
}
