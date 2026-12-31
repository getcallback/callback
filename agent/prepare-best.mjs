/** Queue the best jobs nobody has prepared yet, one per company before any second one. */
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { loadPost, postChangedAt } from './job-reads.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { holdsUp, loadKit } from './kits.mjs';
import { laterOn } from './later.mjs';
import { yearsOfExperience } from './person.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { addWork, listWork, startWorker } from './work.mjs';

/** @param {object[]} jobs best first */
export function onePerCompanyFirst(jobs) {
  const seen = new Map();
  return jobs.map((job, order) => {
    const key = normalizeCompany(job.company);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return { job, order, turn: seen.get(key) };
  }).sort((a, b) => a.turn - b.turn || a.order - b.order).map(({ job }) => job);
}

/** A job I only studied is still to be written for, unless the study speaks against it. */
export const isStarted = (kit) => Boolean(kit) && !(kit.evaluation && holdsUp(kit) && !kit.cv && !kit.letter);

/** They asked for this application, so it was not me who chose the job. Work that is done leaves the list after a month, and then nobody knows any more. `ids`: every id of the job. */
export const askedFor = (ids, root = getCallbackRoot()) => listWork(root).some(({ kind, subject, input }) => kind === 'prepare' && !input?.auto && ids.includes(subject));

/** What I write by myself in one day. */
export const PREPARE_A_DAY = 3;
/** One that a close study says no to gives its place to the next. Each study costs a part of their Claude plan, so there is an end to it. */
const STUDY_A_DAY = 6;
/** With this many written and not sent, one more only makes the pile harder to start on. */
const READY_AT_MOST = 6;
/** Written, and nothing keeps them from sending it. */
export const isReady = ({ stage, doubt, after }) => stage === 'ready' && !doubt && !after;
/**
 * For how many more jobs I may write now by myself. What I am still on counts as written.
 * Whoever asks also looks whether they are away, have signed or are on a break: then it is none.
 * @param {object[]} applications
 * @param {string} [since] what I chose from this moment on counts. As long as nobody says another, that is today
 */
export function roomToPrepare(applications, root = getCallbackRoot(), since = new Date(`${localToday()}T00:00`).toISOString()) {
  const all = listWork(root).filter(({ kind }) => kind === 'prepare');
  const mine = all.filter(({ input, addedAt }) => input?.auto && !input.pressed && addedAt >= since);
  const written = applications.filter(isReady).length + all.filter(({ status }) => /^(queued|running|waiting)$/.test(status)).length;
  return Math.max(0, Math.min(PREPARE_A_DAY - mine.filter(({ result }) => result?.stopped !== true).length, STUDY_A_DAY - mine.length, READY_AT_MOST - written));
}

/** `only`: which of them may be picked. */
export function prepareBest({ limit = 25, root = getCallbackRoot(), start = startWorker, only = () => true } = {}) {
  const today = new Date().toLocaleDateString('en-CA');
  const asked = listWork(root).filter((item) => item.kind === 'prepare' && (item.status !== 'failed' || item.stopped || item.final));
  // What failed for good, such as a post that Claude refuses, fails again until the post itself is another one.
  const changed = (job, { endedAt }) => job.ids.some((id) => postChangedAt(id, root) > Date.parse(endedAt));
  const started = (job) => asked.some((item) => job.ids.includes(item.subject) && !(item.final && changed(job, item))) || Boolean(job.tracked?.report && isStarted(loadKit(job.tracked.report, root)));
  const later = laterOn(root);
  // A job I could not find at the employer waits for the person to say so, and one they keep for later waits until its post is about to close.
  const good = loadJobs(root, { years: yearsOfExperience() }).filter((job) => viewOf(job) === 'best' && job.trust.verdict === 'verified' && job.score >= WORTH_APPLYING && !(job.read?.closes_on < today) && later(job) !== 'aside');
  // Started jobs take their company's first turn, so its second job waits for the other companies.
  const picked = onePerCompanyFirst([...good.filter(started), ...good.filter((job) => !started(job))]).filter((job) => !started(job) && only(job) && loadPost(job.id, root)).slice(0, limit);
  for (const job of picked) addWork({ kind: 'prepare', subject: job.id, label: `${job.company}: application`, input: { auto: true } }, root);
  if (picked.length) start(root);
  return picked;
}
