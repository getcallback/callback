/** The best jobs side by side. Each was scored alone, so here they are compared with each other: which one the person should look at first, and why, in one sentence. The order is kept in data/shortlist.json, and jobs.mjs puts the list in it. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { askClaude } from './claude.mjs';
import { fullWords } from './full-words.mjs';
import { problems, within } from './grounding.mjs';
import { bestFirst, groupOf, lastOrder, loadJobs, viewOf } from './jobs.mjs';
import { writeWhole } from './kits.mjs';
import { laterOn } from './later.mjs';
import { yearsOfExperience } from './person.mjs';
import { saidOfJobs } from './read-jobs.mjs';
import { loadResearch } from './research.mjs';
import { list, shape } from './schema.mjs';
import { comesClose, isAway } from './today.mjs';
import { factsOf, LINE, named, theirsOf, wrongWhy } from './why-here.mjs';
import { listWork } from './work.mjs';

/** As many as one answer can weigh with care. Three of the places are for near misses. */
const MOST = 15;
const NEAR_MISSES = 3;
/** With fewer there is nothing to compare. */
const LEAST = 3;
const LAST_TRY = 2; // askClaude asks three times, and after that only the sentence that is wrong is left out
const fileOf = (root) => path.join(root, 'data', 'shortlist.json');

const SCHEMA = shape({ order: list(MOST, shape({ n: { type: 'integer', description: 'The number of the job' }, why_here: { type: 'string', description: `What this job is to them, in one sentence of at most ${LINE} characters` } })) });

/** The jobs to compare, by the rule alone: an order from before must not decide who is in the next one. What they keep for later is decided on later. */
function candidates(root) {
  const later = laterOn(root);
  const jobs = loadJobs(root, { years: yearsOfExperience(root) }).map((job) => ({ ...job, view: viewOf(job) })).filter((job) => job.read?.fit && later(job) !== 'aside').sort(bestFirst);
  const near = jobs.filter(comesClose).slice(0, NEAR_MISSES);
  return [...jobs.filter(({ view }) => view === 'best').slice(0, MOST - near.length), ...near];
}
/** All of what an order is made from: the jobs, what is known of each, and what they told me. `made_from`: the same again needs no new one. */
function toWeigh(root) {
  const [jobs, isNamed, said] = [candidates(root), named(root), saidOfJobs(root)];
  const facts = jobs.map((job) => factsOf(job, isNamed(job), loadResearch(job.company, root)));
  return { jobs, facts, said, made_from: createHash('sha256').update(JSON.stringify([facts, said])).digest('hex') };
}

/** Is there a new order to make? By myself I make one a day, and none while they are away. `again`: they pressed the button, so once more is fine. */
export function toCompare(root = getCallbackRoot(), { again = false } = {}) {
  const last = lastOrder(root);
  const isToday = (at) => Boolean(at) && localToday(new Date(at)) === localToday();
  if (!again && (isAway(root) || isToday(last?.at) || listWork(root).some((item) => item.kind === 'shortlist' && item.status === 'done' && isToday(item.endedAt)))) return false;
  const { jobs, made_from } = toWeigh(root);
  return jobs.length >= LEAST && last?.made_from !== made_from;
}

/** Compare the best jobs and keep the order. Returns how many, or null when there is nothing new to compare. */
export async function makeShortlist(root = getCallbackRoot(), { ask = askClaude } = {}) {
  const at = new Date().toISOString(); // a job read again while I compare is not the one I compare
  const { jobs, facts, said, made_from } = toWeigh(root);
  if (jobs.length < LEAST || lastOrder(root)?.made_from === made_from) return null;
  const about = { others: jobs.map(({ company }) => company), theirs: theirsOf(root) };
  const wrong = ({ n, why_here: why }) => wrongWhy(why, facts[n - 1], { ...about, n });
  const { order } = await ask({
    task: 'shortlist', schema: SCHEMA, system: readFileSync(path.join(import.meta.dirname, 'prompts', 'shortlist.md'), 'utf8'),
    prompt: `${within('engineer', said)}\n\n<jobs>\n${facts.map(({ name, marks, lines }, i) => `<job n="${i + 1}">\n${name}\n${marks}\n${lines}\n</job>`).join('\n')}\n</jobs>\n\nPut all ${jobs.length} in order, the one they should look at first on top.`,
    check: ({ order: given }, attempt = 0) => (given.length !== jobs.length || new Set(given.map(({ n }) => n)).size !== jobs.length || given.some(({ n }) => !jobs[n - 1]) ? `give each of the numbers 1 to ${jobs.length} once.` : attempt < LAST_TRY ? problems(...given.map(wrong)) : null),
  });
  const placed = order.map((one) => ({ ...one, job: jobs[one.n - 1] })).sort((a, b) => groupOf(a.job) - groupOf(b.job));
  writeWhole(fileOf(root), JSON.stringify({ at, made_from, jobs: placed.map(({ job, ...one }) => ({ id: job.id, score: job.score, why_here: wrong(one) ? null : fullWords(one.why_here.trim()) })) }, null, 1));
  return { compared: jobs.length };
}
