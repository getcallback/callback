/** Queue the best jobs nobody has prepared yet, one per company before any second one. */
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { normalizeCompany } from '../engine/tracker-utils.mjs';
import { loadPost, postChangedAt } from './job-reads.mjs';
import { byRank, loadJobs, viewOf } from './jobs.mjs';
import { holdsUp, loadKit } from './kits.mjs';
import { laterOn } from './later.mjs';
import { yearsOfExperience } from './person.mjs';
import { isFresh } from './quality.mjs';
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

/** What it is worth that a job was put up in the last week, in points of the score. Employers choose among the people who came in the first days, and yet a much better job of last week goes first. */
const FRESH_IS_WORTH = 0.3;

/** They asked for this application, so it was not me who chose the job. Work that is done leaves the list after a month, and then nobody knows any more. `ids`: every id of the job. */
export const askedFor = (ids, root = getCallbackRoot()) => listWork(root).some(({ kind, subject, input }) => kind === 'prepare' && !input?.auto && ids.includes(subject));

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
  const worth = (job) => job.score + (isFresh(job) ? FRESH_IS_WORTH : 0);
  good.sort((a, b) => worth(b) - worth(a));
  // One about to close cannot wait. After that, those I have compared with each other go in that order.
  const [closing, rest] = [good.filter((job) => job.closing), good.filter((job) => !job.closing)].map(byRank);
  // Started jobs take their company's first turn, so its second job waits for the other companies.
  const inOrder = [...closing, ...rest];
  const picked = onePerCompanyFirst([...inOrder.filter(started), ...inOrder.filter((job) => !started(job))]).filter((job) => !started(job) && only(job) && loadPost(job.id, root)).slice(0, limit);
  for (const job of picked) addWork({ kind: 'prepare', subject: job.id, label: `${job.company}: application`, input: { auto: true } }, root);
  if (picked.length) start(root);
  return picked;
}
