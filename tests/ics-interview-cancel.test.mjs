import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs } from '../engine/ics-interview.mjs';

const calendar = (calProps, eventProps) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', ...calProps,
  'BEGIN:VEVENT',
  'UID:prescreen-1-example-co',
  'SUMMARY:Prescreen with Example Co',
  'DTSTART:20261105T190000Z',
  'DTEND:20261105T194500Z',
  ...eventProps,
  'END:VEVENT', 'END:VCALENDAR',
].join('\r\n');

for (const [label, calProps, eventProps] of [
  ['METHOD:CANCEL', ['METHOD:CANCEL'], ['SEQUENCE:1']],
  ['STATUS:CANCELLED', ['METHOD:REQUEST'], ['STATUS:CANCELLED']],
]) {
  test(`a ${label} invite is cancelled`, () => {
    const { event, warnings } = parseIcs(calendar(calProps, eventProps), { displayZone: 'UTC' });
    assert.equal(event.cancelled, true);
    assert.ok(warnings.some((w) => w.code === 'cancelled'), 'cancelled warning');
  });
}

test('a confirmed invite is not cancelled', () => {
  const { event, warnings } = parseIcs(calendar(['METHOD:REQUEST'], ['STATUS:CONFIRMED']), { displayZone: 'UTC' });
  assert.equal(event.cancelled, false);
  assert.deepEqual(warnings, []);
});

test('a METHOD:CANCEL in an earlier calendar does not cancel the next one', () => {
  const earlier = ['BEGIN:VCALENDAR', 'METHOD:CANCEL', 'BEGIN:VTODO', 'SUMMARY:Old task', 'END:VTODO', 'END:VCALENDAR'].join('\r\n');
  const { event } = parseIcs(`${earlier}\r\n${calendar([], [])}`, { displayZone: 'UTC' });
  assert.equal(event.cancelled, false);
});
