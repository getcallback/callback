/**
 * The jobs the first look left out by their title alone, kept with the reason in data/job-reads.jsonl. The person can have
 * any of them read, and once what they want has changed, the next look weighs the newer ones a second time.
 */
import path from 'node:path';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { extractCellUrl } from '../engine/tracker-parse.mjs';
import { readNotes } from '../web/src/lib/you/notes.mjs';
import { readSearch } from '../web/src/lib/you/search.mjs';
import { jobId, loadReads } from './job-reads.mjs';
import { avoider, passedIds } from './jobs.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { wherePerson } from './person.mjs';
import { plus } from './timeline.mjs';

const AT_ONCE = 50;
const AGAIN_DAYS = 30;

/** Newest first. A job they said no to themselves stays gone, one in the tracker has its own place, and one with `to` only gave way to the employer's own post. */
function everyOne(root) {
  const known = passedIds(readText(path.join(root, 'data', 'pipeline.md')));
  for (const { url } of loadTrackerRows(root).rows) known.add(jobId(extractCellUrl(url) || ''));
  const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')));
  return [...loadReads(root).values()].filter((job) => job.state === 'dropped' && !job.to && !known.has(job.id) && !avoids(job.company, job.url)).sort((a, b) => b.at.localeCompare(a.at));
}

/** The newest of them that have every word of `query`, for the Jobs page, and how many there are. */
export function leftOut(root = getCallbackRoot(), query = '') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = everyOne(root).filter(({ title, company, place }) => { const text = `${title} ${company} ${place ?? ''}`.toLowerCase(); return words.every((word) => text.includes(word)); });
  return { total: found.length, jobs: found.slice(0, AT_ONCE).map(({ id, title, company, place, why }) => ({ id, title, company, place, why })) };
}

/** The kinds of work and the places they want, their limits and years, and the words the search uses. They are saved from more than one screen, so they are compared here and not watched there. */
function wants(root) {
  const { roles, places: flexible, rules, years } = readNotes(readText(getProfilePath(root)), readText(path.join(root, 'modes', '_profile.md')));
  const { titles, places } = readSearch(loadYaml(readText(path.join(root, 'portals.yml'))) ?? {});
  return { roles, flexible, rules, years, ...wherePerson(root), titles, places };
}

/** The jobs to weigh once more in this look, because what they want has changed since the last one. With nothing kept about that one, as after the update that brought this, it counts as changed: older rules left them out. `done` is for when the look is over, so one that was cut off does it again. */
export function secondLook(root = getCallbackRoot()) {
  const file = path.join(root, 'data', 'looked-for.json');
  const now = JSON.stringify(wants(root));
  const changed = JSON.stringify(readJson(file)) !== now;
  const from = plus(localToday(), -AGAIN_DAYS);
  return {
    jobs: changed ? everyOne(root).filter(({ posted, at }) => (posted || at) >= from).map(({ id, url, company, title, place, posted }) => ({ id, url, company, title, place, posted })) : [],
    done: () => { if (changed) writeWhole(file, now); },
  };
}
