/**
 * Reads the first event of an interview's .ics file and turns its times into instants. What it cannot read
 * comes back as a warning, never as a guess:
 *   - `...Z` is UTC; `;TZID=Area/City` is a time in that zone;
 *   - without a zone the time stays as written and is not converted;
 *   - `;VALUE=DATE` is a day, never a time;
 *   - a zone that is no IANA name (Outlook's "Eastern Standard Time") is read from the file's own
 *     VTIMEZONE, else it is `unknown-tzid`;
 *   - of a repeating event only the first date is read.
 */

import { readFileSync, existsSync } from 'fs';
import { loadYaml } from './lib/yaml-document.mjs';
import { getProfilePath } from './path-resolver.mjs';

/** RFC 5545: a line that starts with a space or tab continues the line before it. */
export function unfoldLines(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const out = [];
  for (const line of raw) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length > 0) {
      out[out.length - 1] += line.slice(1);
    } else {
      out.push(line);
    }
  }
  return out.filter((l) => l.length > 0);
}

/** One line as { name, params, value }. A quoted parameter may hold ':', ';' and ','. */
function parseContentLine(line) {
  let i = 0;
  const n = line.length;
  const readUntil = (stops) => {
    let s = '';
    let quoted = false;
    while (i < n) {
      const c = line[i];
      if (c === '"') { quoted = !quoted; s += c; i += 1; continue; }
      if (!quoted && stops.includes(c)) break;
      s += c;
      i += 1;
    }
    return s;
  };
  const name = readUntil([':', ';']).toUpperCase();
  const params = {};
  while (i < n && line[i] === ';') {
    i += 1;
    const key = readUntil(['=', ':', ';']).toUpperCase();
    let val = '';
    if (line[i] === '=') {
      i += 1;
      val = readUntil([':', ';']);
    }
    params[key] = val.replace(/^"(.*)"$/, '$1');
  }
  if (line[i] !== ':') return null;
  return { name, params, value: line.slice(i + 1) };
}

/** Text escapes: \n and \N are a line break; \, \; and \\ are the character itself. */
function unescapeText(value) {
  return String(value ?? '').replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

function parseDuration(value) {
  const text = String(value ?? '').trim();
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(text);
  if (!m) return null;
  const [, sign, w, d, h, mi, s] = m;
  // "P" and "PT" have no length, and a time must follow a "T".
  if (w === undefined && d === undefined && h === undefined && mi === undefined && s === undefined) return null;
  if (/T$/i.test(text)) return null;
  const direction = sign === '-' ? -1 : 1;
  const days = direction * (Number(w || 0) * 7 + Number(d || 0));
  const timeMinutes = direction * Math.round(Number(h || 0) * 60 + Number(mi || 0) + Number(s || 0) / 60);
  const nominalMinutes = days * 1440 + timeMinutes;
  return Number.isFinite(nominalMinutes) ? { days, timeMinutes, nominalMinutes } : null;
}

/**
 * A DTSTART or DTEND value, or null when it cannot be read.
 * kind: 'date' (all-day) | 'utc' | 'zoned' | 'floating'
 */
export function parseIcsDate(value, params = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/i.exec(String(value ?? '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  // Date.UTC reads the years 0 to 99 as 1900 to 1999, and no real invite is that old.
  if (+y < 1000) return null;
  const base = { y: +y, mo: +mo, d: +d, h: +(h ?? 0), mi: +(mi ?? 0), s: +(s ?? 0), raw: value.trim() };
  if (mo === '00' || +mo > 12 || +d < 1 || base.h > 23 || base.mi > 59 || base.s > 60) return null;
  // Or 30 February would become a day in March.
  if (+d > new Date(Date.UTC(+y, +mo, 0)).getUTCDate()) return null;
  const isDateOnly = h === undefined || String(params.VALUE ?? '').toUpperCase() === 'DATE';
  if (isDateOnly) return { ...base, kind: 'date', tzid: null };
  if (z) return { ...base, kind: 'utc', tzid: null };
  if (params.TZID) return { ...base, kind: 'zoned', tzid: params.TZID };
  return { ...base, kind: 'floating', tzid: null };
}

/**
 * The first event of the file and the calendar's METHOD.
 * @returns {{ props: Array<{name:string, params:object, value:string}>, method: string|null } | null}
 */
function firstEvent(text) {
  const lines = unfoldLines(text);
  let depth = 0;
  let inEvent = false;
  let method = null;
  const props = [];
  for (const line of lines) {
    const p = parseContentLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (!inEvent && p.value.toUpperCase() === 'VCALENDAR') { method = null; continue; }
      if (!inEvent && p.value.toUpperCase() === 'VEVENT') { inEvent = true; depth = 0; continue; }
      if (inEvent) depth += 1;
      continue;
    }
    if (p.name === 'END') {
      if (inEvent && depth === 0 && p.value.toUpperCase() === 'VEVENT') return { props, method };
      if (inEvent) depth -= 1;
      continue;
    }
    if (!inEvent && p.name === 'METHOD') method = p.value.trim().toUpperCase();
    // What stands in a nested block, like an alarm, is not the event's.
    if (inEvent && depth === 0) props.push(p);
  }
  // A file that was cut off still gives what it had.
  return inEvent ? { props, method } : null;
}

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function parseUtcOffset(value) {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  // RFC 5545 3.3.14. A minute or second of 60 would still convert and hide a broken zone.
  const hour = Number(m[2]);
  const minute = Number(m[3]);
  const second = Number(m[4] ?? 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (hour * 60 + minute + second / 60);
}

// Rounded, because an offset with seconds is a fraction of a minute.
function offsetMinutesToMs(minutes) {
  return Math.round(minutes * 60000);
}

/**
 * One STANDARD or DAYLIGHT block, or null when it is not the yearly BYMONTH + BYDAY rule that Outlook,
 * Exchange and most others write.
 */
function parseObservance(props) {
  const get = (name) => props.find((p) => p.name === name)?.value;
  const start = parseIcsDate(get('DTSTART'));
  const from = parseUtcOffset(get('TZOFFSETFROM'));
  const to = parseUtcOffset(get('TZOFFSETTO'));
  if (!start || start.kind !== 'floating' || from === null || to === null) return null;
  // RDATE lists changes that are not read here. Taking only DTSTART would give a wrong time that looks right.
  if (props.some((p) => p.name === 'RDATE')) return null;
  const rrule = get('RRULE');
  if (!rrule) return { start, from, to, rule: null };
  const parts = Object.fromEntries(rrule.split(';').map((kv) => kv.split('=').map((x) => x.trim().toUpperCase())));
  const allowed = new Set(['FREQ', 'INTERVAL', 'BYMONTH', 'BYDAY', 'UNTIL', 'WKST']);
  if (parts.FREQ !== 'YEARLY' || (parts.INTERVAL ?? '1') !== '1' || Object.keys(parts).some((k) => !allowed.has(k))) return null;
  const day = /^([+-]?[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.exec(parts.BYDAY ?? '');
  const month = Number(parts.BYMONTH);
  if (!day || !Number.isInteger(month) || month < 1 || month > 12) return null;
  const until = parts.UNTIL ? parseIcsDate(parts.UNTIL) : null;
  if (parts.UNTIL && !until) return null;
  return { start, from, to, rule: { month, nth: Number(day[1]), weekday: WEEKDAYS.indexOf(day[2]), until } };
}

/** Every VTIMEZONE by its TZID, without those that have a block that cannot be read. */
function parseVtimezones(text) {
  const zones = new Map();
  let tzid = null;
  let blocks = null;
  let block = null;
  for (const line of unfoldLines(text)) {
    const p = parseContentLine(line);
    if (!p) continue;
    const value = p.value.trim().toUpperCase();
    if (p.name === 'BEGIN' && value === 'VTIMEZONE') { tzid = null; blocks = []; continue; }
    if (!blocks) continue;
    if (p.name === 'BEGIN' && (value === 'STANDARD' || value === 'DAYLIGHT')) { block = []; continue; }
    if (p.name === 'END' && block && (value === 'STANDARD' || value === 'DAYLIGHT')) { blocks.push(parseObservance(block)); block = null; continue; }
    if (p.name === 'END' && value === 'VTIMEZONE') {
      if (tzid && blocks.length > 0 && blocks.every(Boolean)) zones.set(tzid, blocks);
      blocks = null;
      continue;
    }
    if (block) block.push(p);
    else if (p.name === 'TZID') tzid = p.value.trim();
  }
  return zones;
}

/** When an observance starts in `year`, as the wall time in milliseconds read like UTC, or null. */
function onsetIn(obs, year) {
  const { start, rule } = obs;
  const at = (y, mo, d) => Date.UTC(y, mo - 1, d, start.h, start.mi, start.s);
  const first = at(start.y, start.mo, start.d);
  if (!rule) return first;
  let day;
  if (rule.nth > 0) {
    const firstWeekday = new Date(Date.UTC(year, rule.month - 1, 1)).getUTCDay();
    day = 1 + ((rule.weekday - firstWeekday + 7) % 7) + (rule.nth - 1) * 7;
  } else {
    const last = new Date(Date.UTC(year, rule.month, 0)).getUTCDate();
    const lastWeekday = new Date(Date.UTC(year, rule.month - 1, last)).getUTCDay();
    day = last - ((lastWeekday - rule.weekday + 7) % 7) + (rule.nth + 1) * 7;
  }
  if (day < 1 || day > new Date(Date.UTC(year, rule.month, 0)).getUTCDate()) return null;
  const onset = at(year, rule.month, day);
  if (onset < first) return null;
  if (rule.until) {
    const u = rule.until;
    // An UNTIL that is a date includes that whole day (RFC 5545 3.3.10).
    const untilMs = u.kind === 'date'
      ? Date.UTC(u.y, u.mo - 1, u.d + 1) - 1
      : Date.UTC(u.y, u.mo - 1, u.d, u.h, u.mi, u.s) + (u.kind === 'utc' ? offsetMinutesToMs(obs.from) : 0);
    if (onset > untilMs) return null;
  }
  return onset;
}

/**
 * A wall time as an instant by the file's own VTIMEZONE, with the rules of wallToInstant. Null when no
 * block covers the time.
 */
function vtimezoneToInstant(d, observances) {
  const wallMs = Date.UTC(d.y, d.mo - 1, d.d, d.h, d.mi, d.s);
  let best = null;
  for (const obs of observances) {
    // A rule may have ended years before the event, so walk back. The first start found is the latest one.
    const firstYear = obs.rule ? obs.start.y : d.y;
    for (let year = d.y; year >= firstYear; year -= 1) {
      const onset = onsetIn(obs, year);
      if (onset === null || onset > wallMs) continue;
      if (!best || onset > best.onset) best = { onset, obs };
      break;
    }
  }
  if (!best) return null;
  const { onset, obs } = best;
  // In the hour that spring skips, the offset from before it applies (RFC 5545 3.3.5).
  const fromMs = offsetMinutesToMs(obs.from);
  const toMs = offsetMinutesToMs(obs.to);
  const appliedMs = wallMs < onset + (toMs - fromMs) ? fromMs : toMs;
  return wallMs - appliedMs;
}

export function isValidZone(zone) {
  if (typeof zone !== 'string' || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function machineZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function zoneParts(ms, zone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  });
  const o = {};
  for (const p of fmt.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}

function offsetMs(ms, zone) {
  const o = zoneParts(ms, zone);
  const asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** A wall time as an instant, or null when it is out of range. */
export function wallToInstant(d, zone) {
  const guess = Date.UTC(d.y, d.mo - 1, d.d, d.h, d.mi, d.s);
  // Both sides of a clock change, which need not be an hour apart.
  // Intl throws outside of +/-8.64e15 milliseconds.
  const inRange = ms => Math.abs(ms) <= 8.64e15;
  const samples = [guess - 86400000, guess, guess + 86400000];
  if (!samples.every(inRange)) return null;
  const offsets = new Set(samples.map(ms => offsetMs(ms, zone)));
  const candidates = [...offsets].map(offset => guess - offset);
  if (!candidates.every(inRange)) return null;
  const matches = candidates.filter(ms => ms + offsetMs(ms, zone) === guess);
  // Two matches: the hour comes twice, take the first. None: the hour is skipped, take the offset from
  // before it (RFC 5545 3.3.5).
  return matches.length ? Math.min(...matches) : Math.max(...candidates);
}

/** { date: 'YYYY-MM-DD', time: 'HH:MM', abbr, zone } */
export function formatInZone(ms, zone) {
  const o = zoneParts(ms, zone);
  return { date: `${o.year}-${o.month}-${o.day}`, time: `${o.hour}:${o.minute}`, abbr: o.timeZoneName, zone };
}

const pad = (n) => String(n).padStart(2, '0');
const wallString = (d) => `${d.y}-${pad(d.mo)}-${pad(d.d)}T${pad(d.h)}:${pad(d.mi)}:${pad(d.s)}`;

function zonedInstant(t, vtimezones) {
  if (isValidZone(t.tzid)) return wallToInstant(t, t.tzid);
  const observances = vtimezones.get(t.tzid);
  return observances ? vtimezoneToInstant(t, observances) : null;
}

function addCalendarDays(t, days, vtimezones) {
  const target = new Date(Date.UTC(t.y, t.mo - 1, t.d + days));
  // Date.UTC would read the year 99 as 1999, see parseIcsDate.
  if (Number.isNaN(target.getTime()) || target.getUTCFullYear() < 1000) return null;
  return zonedInstant({
    ...t, y: target.getUTCFullYear(), mo: target.getUTCMonth() + 1, d: target.getUTCDate(),
  }, vtimezones);
}

/** The time as the file states it, and its instant when no guess is needed for it. */
function describeTime(t, warnings, label, vtimezones = new Map()) {
  if (!t) return null;
  const out = { raw: t.raw, kind: t.kind, tzid: t.tzid, local: t.kind === 'date' ? `${t.y}-${pad(t.mo)}-${pad(t.d)}` : wallString(t), utc: null, epochMs: null };
  if (t.kind === 'utc') {
    out.epochMs = Date.UTC(t.y, t.mo - 1, t.d, t.h, t.mi, t.s);
  } else if (t.kind === 'zoned') {
    out.epochMs = zonedInstant(t, vtimezones);
    if (out.epochMs === null) {
      out.kind = 'unknown-tzid';
      warnings.push({ code: 'unknown-tzid', message: `${label} TZID "${t.tzid}" is not an IANA time zone this tool can read; the time is shown as written and not converted.` });
    }
  } else if (t.kind === 'floating') {
    warnings.push({ code: 'floating-time', message: `${label} has no time zone (floating); it is shown as written and not converted.` });
  }
  if (out.epochMs !== null) out.utc = new Date(out.epochMs).toISOString().replace('.000Z', 'Z');
  return out;
}

const URL_RE = /https?:\/\/[^\s<>"'\\)\]]+/gi;
const MEETING_HOST_RE = /(zoom\.us|zoomgov\.com|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com|gotomeeting\.com|goto\.com|whereby\.com|bluejeans\.com|chime\.aws|hirevue\.com|calendly\.com)/i;

/** The first link that looks like a meeting, else the first link, else null. */
export function findMeetingUrl(...texts) {
  const urls = [];
  for (const t of texts) {
    for (const m of String(t ?? '').matchAll(URL_RE)) urls.push(m[0].replace(/[.,;:!?]+$/, ''));
  }
  return urls.find((u) => MEETING_HOST_RE.test(u)) ?? urls[0] ?? null;
}

function personName(prop) {
  const cn = prop?.params?.CN;
  const name = cn ? unescapeText(cn).trim() : '';
  // Names only: an address in the CN is never given out.
  if (!name || /^mailto:/i.test(name) || /\S+@\S+/.test(name)) return null;
  return name;
}

/**
 * @param {string} text
 * @param {{displayZone?: string}} [opts]
 * @returns {{event: object|null, warnings: Array<{code:string,message:string}>}}
 */
export function parseIcs(text, { displayZone } = {}) {
  const warnings = [];
  const ev = firstEvent(text);
  if (!ev) {
    warnings.push({ code: 'no-vevent', message: 'No VEVENT found in the input.' });
    return { event: null, warnings };
  }
  const get = (name) => ev.props.find((p) => p.name === name);
  const text_ = (name) => { const p = get(name); return p ? unescapeText(p.value).trim() || null : null; };

  // A cancellation has the same start and end as the invite it cancels.
  const cancelled = ev.method === 'CANCEL' || text_('STATUS')?.toUpperCase() === 'CANCELLED';
  if (cancelled) warnings.push({ code: 'cancelled', message: 'This .ics cancels the event.' });
  if (get('RRULE')) warnings.push({ code: 'rrule-ignored', message: 'RRULE present and ignored; only the first occurrence is read.' });

  const vtimezones = parseVtimezones(text);
  const dtstartProp = get('DTSTART');
  const startDate = dtstartProp ? parseIcsDate(dtstartProp.value, dtstartProp.params) : null;
  const start = describeTime(startDate, warnings, 'DTSTART', vtimezones);
  if (!start) warnings.push({ code: 'no-start', message: dtstartProp ? `DTSTART "${dtstartProp.value}" is not readable.` : 'No DTSTART.' });

  const dtendProp = get('DTEND');
  const durProp = get('DURATION');
  let end = describeTime(dtendProp ? parseIcsDate(dtendProp.value, dtendProp.params) : null, warnings, 'DTEND', vtimezones);
  if (dtendProp && !end) warnings.push({ code: 'bad-end', message: `DTEND "${dtendProp.value}" is not readable.` });

  let durationMinutes = null;
  if (start && end) {
    if (start.kind === 'date' || end.kind === 'date') {
      if (start.kind === 'date' && end.kind === 'date') {
        durationMinutes = Math.round((Date.UTC(+end.local.slice(0, 4), +end.local.slice(5, 7) - 1, +end.local.slice(8, 10))
          - Date.UTC(+start.local.slice(0, 4), +start.local.slice(5, 7) - 1, +start.local.slice(8, 10))) / 60000);
      }
    } else if (start.epochMs !== null && end.epochMs !== null) {
      durationMinutes = Math.round((end.epochMs - start.epochMs) / 60000);
    } else if (start.kind === end.kind && start.tzid === end.tzid && start.kind !== 'zoned') {
      // Neither end has a zone, so the difference still holds.
      durationMinutes = Math.round((Date.parse(`${end.local}Z`) - Date.parse(`${start.local}Z`)) / 60000);
    } else if (start.tzid && start.tzid === end.tzid) {
      // Both ends have the same unknown zone.
      durationMinutes = Math.round((Date.parse(`${end.local}Z`) - Date.parse(`${start.local}Z`)) / 60000);
    }
  } else if (start && !end && durProp) {
    const duration = parseDuration(durProp.value);
    durationMinutes = duration?.nominalMinutes ?? null;
    if (duration && start.epochMs !== null) {
      let epochMs = start.epochMs + durationMinutes * 60000;
      if (start.kind === 'zoned' && duration.days !== 0) {
        // Days are calendar days, added before the hours (RFC 5545 3.3.6).
        const calendarEnd = addCalendarDays(startDate, duration.days, vtimezones);
        epochMs = calendarEnd === null ? NaN : calendarEnd + duration.timeMinutes * 60000;
      }
      const endDate = new Date(epochMs);
      if (Number.isNaN(endDate.getTime())) {
        durationMinutes = null;
      } else {
        durationMinutes = Math.round((epochMs - start.epochMs) / 60000);
        end = { raw: null, kind: 'derived', tzid: start.tzid, local: null, utc: endDate.toISOString().replace('.000Z', 'Z'), epochMs };
      }
    }
    if (durationMinutes === null) warnings.push({ code: 'bad-duration', message: `DURATION "${durProp.value}" is not readable.` });
  } else if (start && !end) {
    warnings.push({ code: 'no-end', message: 'No DTEND or DURATION; the length is not stated in the .ics.' });
  }
  if (durationMinutes !== null && durationMinutes < 0) {
    warnings.push({ code: 'negative-duration', message: 'End is before start; length left unstated.' });
    durationMinutes = null;
  }

  const allDay = start?.kind === 'date';
  const zone = displayZone ?? machineZone();
  let display = null;
  if (start && start.epochMs !== null && !allDay) {
    display = { zone, start: formatInZone(start.epochMs, zone), end: end && end.epochMs !== null ? formatInZone(end.epochMs, zone) : null };
  }

  const organizerProp = get('ORGANIZER');
  const attendees = ev.props.filter((p) => p.name === 'ATTENDEE').map(personName).filter(Boolean);
  const organizer = personName(organizerProp);

  const strip = (t) => (t ? { raw: t.raw, kind: t.kind, tzid: t.tzid, local: t.local, utc: t.utc } : null);
  return {
    event: {
      summary: text_('SUMMARY'),
      location: text_('LOCATION'),
      meetingUrl: findMeetingUrl(text_('LOCATION'), text_('DESCRIPTION'), text_('URL')),
      organizer,
      attendees,
      allDay,
      cancelled,
      start: strip(start),
      end: strip(end),
      durationMinutes: allDay ? null : durationMinutes,
      display,
    },
    warnings,
  };
}

/** --tz, else the profile's location.timezone when it is an IANA name, else this computer's zone. */
export function resolveDisplayZone(tzFlag, warnings = []) {
  if (tzFlag !== undefined) {
    if (isValidZone(tzFlag)) return { zone: tzFlag, source: '--tz' };
    warnings.push({ code: 'display-zone-invalid', message: `--tz "${tzFlag}" is not an IANA time zone; using the next fallback.` });
  }
  try {
    const path = getProfilePath();
    if (path && existsSync(path)) {
      const tz = loadYaml(readFileSync(path, 'utf-8'))?.location?.timezone;
      if (typeof tz === 'string' && tz.trim()) {
        if (isValidZone(tz.trim())) return { zone: tz.trim(), source: 'profile' };
        warnings.push({ code: 'display-zone-invalid', message: `config/profile.yml location.timezone "${tz}" is not a time zone name Intl knows (e.g. America/Toronto); using the machine zone.` });
      }
    }
  } catch (e) {
    warnings.push({ code: 'profile-unreadable', message: `config/profile.yml could not be read (${e.message}); using the machine zone.` });
  }
  return { zone: machineZone(), source: 'machine' };
}
