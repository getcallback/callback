// tests/plan-ics.test.mjs: the calendar file that plan-ics.mjs writes, which
// ics-interview.mjs (and any calendar) reads back.
//
// Run:  node --test tests/plan-ics.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendar, escapeText } from '../engine/plan-ics.mjs';
import { parseIcs } from '../engine/ics-interview.mjs';

const event = (uid, hour, minutes, summary, description) => {
  const startMs = Date.UTC(2026, 11, 2, hour);
  return { uid, startMs, endMs: startMs + minutes * 60000, summary, description };
};

test('the calendar reads back through ics-interview.mjs', () => {
  const text = buildCalendar([
    event('plan-1@callback', 9, 90, 'Prep: Lock your narrative (Northwind Grocers)', 'Timeline; why Northwind, in one line'),
    event('plan-2@callback', 11, 60, 'Prep: SQL window functions (Northwind Grocers)'),
  ], { now: Date.UTC(2026, 11, 1) });
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.equal(text.split('BEGIN:VEVENT').length - 1, 2);
  assert.match(text, /DTSTAMP:20261201T000000Z/);
  assert.match(text, /DTSTART:20261202T090000Z/);
  const { event: read } = parseIcs(text, { displayZone: 'Europe/Lisbon' });
  assert.equal(read.summary, 'Prep: Lock your narrative (Northwind Grocers)');
  assert.equal(read.durationMinutes, 90);
  assert.equal(read.display.start.time, '09:00');
});

test('the calendar rings an hour before, and with that alarm in it the event still reads back', () => {
  const text = buildCalendar([event('interview-1@callback', 9, 45, 'Interview: Northwind Grocers', 'Ask about the team')], { now: 0 });
  assert.match(text, /TRANSP:OPAQUE\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT1H\r\nDESCRIPTION:Interview: Northwind Grocers\r\nEND:VALARM\r\nEND:VEVENT\r\n/);
  const { event: read } = parseIcs(text, { displayZone: 'Europe/Lisbon' });
  assert.deepEqual([read.summary, read.durationMinutes], ['Interview: Northwind Grocers', 45]);
});

test('text is escaped and long lines are folded at 75 octets without splitting a character', () => {
  assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  const folded = (notes) => {
    const text = buildCalendar([event('plan-1@callback', 9, 90, 'Prep', notes)], { now: 0 });
    for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, line);
    assert.ok(text.replace(/\r\n /g, '').includes(`\r\nDESCRIPTION:${notes}\r\n`));
    return text.split('\r\n').slice(text.split('\r\n').findIndex((line) => line.startsWith('DESCRIPTION:')));
  };
  assert.ok(folded(`${'é'.repeat(60)} ${'项'.repeat(40)}`)[1].startsWith(' '), 'the long DESCRIPTION was not folded');
  // "DESCRIPTION:" is 12 octets: 63 more fill the line, one more folds it, and a
  // two-octet character that does not fit moves whole.
  assert.equal(folded('x'.repeat(63))[1], 'TRANSP:OPAQUE');
  assert.deepEqual(folded('x'.repeat(64)).slice(0, 2), [`DESCRIPTION:${'x'.repeat(63)}`, ' x']);
  assert.deepEqual(folded(`${'x'.repeat(62)}é`).slice(0, 2), [`DESCRIPTION:${'x'.repeat(62)}`, ' é']);
});
