/** Open the jobs on the list again, so nobody applies to one that is gone: the best every day, the rest in turn. Then ask employers' own sites which hiring pages are theirs, and look there for the jobs I know only from a job board. Uses no Claude. */
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { createKeyedLimiter } from '../engine/providers/_http.mjs';
import { inParallel } from './claude.mjs';
import { loadPost, loadReads, saveNote } from './job-reads.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { isOnline } from './online.mjs';
import { findOwners } from './owners.mjs';
import { yearsOfExperience } from './person.mjs';
import { describes, factsIn, fetchPost, jobReader } from './read-jobs.mjs';
import { refusesSoftware } from './refused.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { postSigns } from './signs.mjs';
import { isJobBoard, saidOf } from './trust.mjs';

const AT_ONCE = 6;
const ON_ONE_SITE = 2;
/** About a third of a full list, in ten minutes or less. */
const EACH_MORNING = 400;
const SHOWN = new Set(['best', 'stretch', 'weak', 'unread']);
const best = (job) => viewOf(job) === 'best' && job.score >= WORTH_APPLYING;

/** The jobs to open again: the ones good enough to apply to first, then the rest, the longest unopened first. */
export function dueForRecheck(jobs, reads, { hours = 20, now = Date.now() } = {}) {
  const last = ({ id }) => { const { tried, opened, checked, at } = reads.get(id); return Date.parse(tried ?? opened ?? checked ?? at); };
  const due = jobs.filter((job) => SHOWN.has(viewOf(job)) && /^https?:/.test(job.url) && !refusesSoftware(job.url) && Math.abs(now - last(job)) > hours * 3_600_000); // a day that has not come yet is from a clock that was once wrong
  return [...due.filter(best), ...due.filter((job) => !best(job)).sort((a, b) => last(a) - last(b))];
}

const overMoneyOrContact = ({ kind }) => /^(?:money|contact|mailbox)$/.test(kind);
/** Posts read before I looked for a sign get looked through once, from the text I kept. A job I called fake over money or an address is never opened again, so those words get another look here. */
function lookThrough(root) {
  for (const [id, entry] of loadReads(root)) {
    const doubts = entry.signs?.filter(overMoneyOrContact);
    if (entry.state !== 'read' || doubts?.length === 0) continue;
    const text = loadPost(id, root);
    if (doubts) {
      // The text I kept lacks what was hidden on the page, so the words that made the sign are read too.
      const now = postSigns([text, ...doubts.map(({ quote }) => quote)].join('\n'), entry).filter(overMoneyOrContact);
      if (JSON.stringify(now) !== JSON.stringify(doubts)) saveNote(id, { signs: [...entry.signs.filter((sign) => !overMoneyOrContact(sign)), ...now] }, root);
    } else if (text) saveNote(id, { ...factsIn(text, entry), ...(!describes(text, entry.title) && { state: 'unread', empty: true, why: "The page does not describe the job" }) }, root);
  }
}

export async function recheck({ hours, root = getCallbackRoot(), open = fetchPost, reach = isOnline, step = () => {} } = {}) {
  lookThrough(root);
  const reads = loadReads(root);
  const due = dueForRecheck(loadJobs(root, { years: yearsOfExperience() }).filter(({ id }) => reads.has(id)), reads, { hours }).slice(0, EACH_MORNING);
  const closed = [];
  const line = createKeyedLimiter({ perKey: ON_ONE_SITE, total: AT_ONCE });
  let done = 0;
  await Promise.all(due.map((job) => line.run(new URL(job.url).hostname, async () => {
    const entry = reads.get(job.id);
    const post = await open(job.url, entry.title);
    const now = new Date().toISOString();
    if (post.closed) {
      const gone = { state: 'closed', trust: { verdict: 'closed', reasons: [post.closed] } };
      saveNote(job.id, { tried: now, opened: now, ...gone }, root);
      if (saidOf({ ...entry, ...gone }) !== 'open') closed.push(job);
    } else if (post.text) {
      // They told me it was open, and now I see it too. From here it can close like any other.
      const back = entry.state === 'closed' && { ...(loadReads(root).get(job.id).said === 'open' && { said: null }), state: entry.read ? 'read' : 'unread', tries: 0 };
      saveNote(job.id, { tried: now, opened: now, ...back, ...(entry.read && factsIn(post.text, entry)), ...(post.url && { url: post.url, listed: entry.listed ?? entry.url }), ...(post.posted && { posted: post.posted }) }, root);
    } else if (await reach()) saveNote(job.id, { tried: now }, root); // a page that would not load says nothing about the job
    done += 1;
    step(`Checking jobs are still open: ${done} of ${due.length}, ${closed.length} closed`);
  })));
  return { checked: due.length, closed };
}

/** Ask employers' own sites about the hiring pages whose address leaves a doubt. */
export function askEmployers({ root = getCallbackRoot(), ...how } = {}) {
  const doubts = loadJobs(root, { years: yearsOfExperience() }).filter((job) => !job.own && SHOWN.has(viewOf(job)) && /^https?:/.test(job.url) && !isJobBoard(job.url));
  return findOwners(doubts, { root, ...how });
}

const LOOK_AGAIN_DAYS = 7;
const EMPLOYERS_AT_ONCE = 3;
const EMPLOYERS_EACH_MORNING = 120;

/** Jobs whose only link is a job board's, best first, that I have not looked for at the employer this week. */
const dueAtEmployer = (jobs, reads, now = Date.now()) => jobs.filter((job) => {
  const entry = reads.get(job.id);
  return entry?.state === 'read' && !job.own && ['best', 'stretch', 'weak'].includes(viewOf(job)) && !(now - Date.parse(entry.looked) < LOOK_AGAIN_DAYS * 86_400_000);
});

/** Swap in the employer's own link where there is one. The earlier reading still holds, so nothing is read again. */
export async function findEmployers({ root = getCallbackRoot(), step = () => {}, ...how } = {}) {
  const reads = loadReads(root);
  const due = dueAtEmployer(loadJobs(root, { years: yearsOfExperience() }), reads).slice(0, EMPLOYERS_EACH_MORNING);
  const readJob = jobReader(root, how);
  let [done, found] = [0, 0];
  await inParallel(due, EMPLOYERS_AT_ONCE, async ({ id }) => {
    const { read, score, trust, state, tries, why, ...job } = reads.get(id);
    const now = await readJob(job, { pasted: loadPost(id, root), reading: { read, score } });
    if (now.id !== id) found += 1;
    done += 1;
    step(`Looking for employers' own links: ${done} of ${due.length}, ${found} found`);
  });
  return { looked: due.length, found };
}
