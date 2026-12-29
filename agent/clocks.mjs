/**
 * A time as the clock of this computer says it. People travel with their computer, so a time they saved keeps its moment and the zone
 * it was said in, and is worked out again each time it is read. Kits.mjs needs this, so it may import nothing from node_modules.
 */
import { formatInZone } from '../engine/ics-interview.mjs';
import { localToday } from '../engine/lib/local-today.mjs';

/** A time zone by the name this computer has for it. Without one, the zone of the computer itself. */
export const zoneOf = (zone) => new Intl.DateTimeFormat('en', { timeZone: zone ?? undefined }).resolvedOptions().timeZone;

/** Node still gives some cities their old name, also where the zone was asked for by the new one. */
const NOW_CALLED = { Calcutta: 'Kolkata', Katmandu: 'Kathmandu', Kiev: 'Kyiv', Rangoon: 'Yangon', Saigon: 'Ho Chi Minh City' };
/** "London", for Europe/London. */
export const placeOf = (zone) => { const city = zone.split('/').at(-1).replaceAll('_', ' '); return NOW_CALLED[city] ?? city; };

/** What the clock in that zone says at that moment, "14:30 in Lisbon", or null when it says the same as this one. */
function clockThere(starts, zone) {
  const [here, there] = [undefined, zone].map((one) => formatInZone(starts, one));
  if (here.date === there.date && here.time === there.time) return null;
  const day = new Date(starts).toLocaleDateString('en-GB', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' });
  return `${there.time}${there.date === here.date ? '' : ` on ${day}`} ${zone.includes('/') ? `in ${placeOf(zone)}` : zone.replace(/^(?=[+-])/, 'UTC')}`;
}

/** Older files do not say in which zone a time was saved, only how far its clock was from UTC: "+05:30". */
function offsetOf({ on, at, starts }) {
  const minutes = Math.round((Date.parse(`${on}T${at}Z`) - Date.parse(starts)) / 60_000);
  return `${minutes < 0 ? '-' : '+'}${new Date(Math.abs(minutes) * 60_000).toISOString().slice(11, 16)}`;
}

/** A saved call or test, as the clock of this computer has it now. A day without an hour stays the day they were told. */
export function onThisClock(one) {
  if (!one.starts) return one;
  const starts = new Date(one.starts);
  const [on, at] = [localToday(starts), starts.toTimeString().slice(0, 5)]; // formatInZone() takes twenty times as long, and a page reads the times of every application
  if (!one.at) return { ...one, on }; // due by the end of a day
  const zone = one.zone ?? (one.there || (on === one.on && at === one.at) ? null : offsetOf(one));
  return { ...one, on, at, ...(zone && { zone, there: clockThere(starts.getTime(), zone) }) };
}
