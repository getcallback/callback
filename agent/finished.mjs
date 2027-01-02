/** What the agent finished each day, counted from the things themselves: a CV Claude was asked for five times is one CV. */
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { loadReads } from './job-reads.mjs';
import { readShared } from './kits.mjs';
import { loadAsks } from './network.mjs';

/** Every day since the first. */
const ALL = '1970-01-01';

/**
 * `since`: only from this day on, and then only what was written since is opened, because Today asks each time it is shown.
 * @returns {Record<string, { read?: number, researched?: number, studied?: number, studied_at?: string[], cvs?: number, letters?: number, messages?: number, practised?: number }>} by local day, as 2026-12-31. `studied_at`: the companies of the jobs I studied, as far as I still know them
 */
export function finishedByDay(root = getCallbackRoot(), { since = ALL } = {}) {
  const days = {};
  const add = (day, kind) => { days[day] ??= {}; days[day][kind] = (days[day][kind] ?? 0) + 1; };
  const on = (at, kind) => { if (!Number.isNaN(Date.parse(at))) add(localToday(new Date(at)), kind); };
  const names = (...folder) => (existsSync(path.join(root, ...folder)) ? readdirSync(path.join(root, ...folder)) : []);
  const from = Date.parse(`${since}T00:00`);
  const saved = (...folder) => names(...folder).filter((name) => name.endsWith('.json')).map((name) => path.join(root, ...folder, name)).filter((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs >= from).map((file) => readShared(file));

  for (const read of loadReads(root).values()) if (read.state === 'read' && !(Date.parse(read.at) < from)) on(read.at, 'read');
  for (const research of saved('data', 'research')) on(research?.at, 'researched');
  const cvs = new Set(names('output').map((name) => name.match(/^(\d+)-.+-cv-.+-(\d{4}-\d\d-\d\d)\.pdf$/)).filter(Boolean).map(([, n, day]) => `${day} ${n}`));
  for (const cv of cvs) add(cv.slice(0, 10), 'cvs');
  const kits = saved('data', 'applications');
  const companies = new Map(kits.map((kit) => [Number(kit?.n), kit?.company === '?' ? null : kit?.company])); // "?" when the post names nobody
  for (const [, n, day] of names('reports').map((name) => name.match(/^(\d+)-.+-(\d{4}-\d\d-\d\d)\.md$/)).filter(Boolean)) {
    add(day, 'studied');
    if (companies.get(Number(n))) (days[day].studied_at ??= []).push(companies.get(Number(n)));
  }
  for (const kit of kits) {
    // A letter has no date of its own. It is written right after the CV.
    const day = kit?.letter && kit.cv?.pdf?.match(/(\d{4}-\d\d-\d\d)\.pdf$/)?.[1];
    if (day) add(day, 'letters');
    for (const message of [...(kit?.messages ?? []), ...(kit?.people?.found ?? []).flatMap((person) => person.message ?? [])]) on(message.at, 'messages');
  }
  for (const newest of Object.values(loadAsks(root))) for (let draft = newest; draft; draft = draft.last) on(draft.at, 'messages');
  for (const session of saved('data', 'interviews')) if (session?.kind === 'practice' && session.turns?.some(({ answer }) => answer !== null)) on(session.at, 'practised');
  for (const day of Object.keys(days)) if (day < since) delete days[day];
  return days;
}
