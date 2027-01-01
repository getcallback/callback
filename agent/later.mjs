/** Jobs the person keeps for later, in data/later.json: the id of each, and the day they put it aside. A job stays there until they bring it back, say no to it or apply, also when its post closes. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { asOneStep, readJson, writeWhole } from './kits.mjs';

const fileOf = (root) => path.join(root, 'data', 'later.json');
/** So many days before its post closes, a job comes back by itself: time to get the application ready and to ask one question. */
const BACK_DAYS = 3;
const dayOf = (date) => date.toLocaleDateString('en-CA');

/** @param {string[]} ids every id of the job @param {boolean} on */
export const keepForLater = (ids, on, root = getCallbackRoot(), now = new Date()) => asOneStep(fileOf(root), () => {
  const others = Object.entries(readJson(fileOf(root)) ?? {}).filter(([id]) => !ids.includes(id));
  writeWhole(fileOf(root), JSON.stringify(Object.fromEntries([...others, ...(on ? [[ids[0], dayOf(now)]] : [])]), null, 1));
});

/** For each job: "aside" when they keep it for later, "back" once its post is about to close, or null. One they put aside today stays aside today, however soon it closes. */
export function laterOn(root = getCallbackRoot(), now = new Date()) {
  const kept = readJson(fileOf(root)) ?? {};
  const [today, soon] = [dayOf(now), dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + BACK_DAYS))];
  return ({ ids, read }) => {
    const since = ids.map((id) => kept[id]).find(Boolean);
    return !since ? null : since < today && read?.closes_on >= today && read.closes_on <= soon ? 'back' : 'aside';
  };
}

/** What Today and my alerts may speak of: what they keep for later waits on Jobs, in silence, until its post is about to close. `jobs` come with their `view`. What they have sent goes on as ever. */
export function exceptLater({ jobs, applications }, root = getCallbackRoot(), now = new Date()) {
  const later = laterOn(root, now);
  const aside = new Set(jobs.flatMap((job) => (later(job) === 'aside' ? job.ids : [])));
  return {
    jobs: jobs.map((job) => (aside.has(job.ids[0]) && job.view !== 'applied' ? { ...job, view: 'later' } : job)),
    applications: applications.filter(({ stage, job_id: id }) => !(/^(ready|looked)$/.test(stage) && aside.has(id))),
  };
}
