/** Open the jobs on the list again, so nobody applies to one that is gone: the best every day, the rest in turn. Look at the posts of applications that wait for an answer or a talk, and say what changed in them. Then ask employers' own sites which hiring pages are theirs, and look there for the jobs I know only from a job board. Uses no Claude. */
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { createKeyedLimiter } from '../engine/providers/_http.mjs';
import { buildLocationFilter } from '../engine/scan.mjs';
import { namesPay, readPay } from '../web/src/lib/money.mjs';
import { areasWith, placeName } from '../web/src/lib/place-names.mjs';
import { loadApplications } from './applications.mjs';
import { inParallel } from './claude.mjs';
import { flat } from './grounding.mjs';
import { cleanPost, loadPost, loadReads, saveNote } from './job-reads.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { loadKit, saveKit } from './kits.mjs';
import { isOnline } from './online.mjs';
import { findOwners } from './owners.mjs';
import { wherePerson, yearsOfExperience } from './person.mjs';
import { describes, factsIn, fetchPost, jobReader } from './read-jobs.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { titleKey } from '../engine/lib/same-job.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { postSigns } from './signs.mjs';
import { daysFrom } from './timeline.mjs';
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

/** A line above a post that says one fact of it, such as "Location: Pune". The page's own data writes it with stars. */
const LABEL = /^(\*\*)?(Location|Additional locations|Work model|Remote|Pay range|Pay|Salary):(?:\*\*)? *(\S.*)$/;
/** A figure a year that is no pay. */
const SAVINGS = /401\s?\(?k|\bpension|\bretirement/i;
/** The part of a place that names the city: "411001" and "12 MG Road" do not. */
const cityIn = (place) => { const parts = place.split(/\s*,\s*/); return parts.find((part) => !/\d/.test(part)) ?? parts[0]; };
/** "Pune, Chennai, Mumbai" is three places, and "Pune, Maharashtra, India" is one. */
const eachPlace = (place) => { const parts = place.split(/\s*,\s*/); return parts.filter((part) => areasWith(part).length).length > 1 ? parts : [place]; };
/**
 * What stands above and in a post that code can hold against another copy of it, or null without those lines.
 * `form`: who read it. `data` is what the page says of itself for Google, `system` is the answer of a hiring system, which has no title above its facts, and `page` is the words on a screen: there the first line can be a button, and a pay can be the one of a job beside it.
 */
function factsAbove(text) {
  const lines = text.split('\n').map((line) => line.trim()).filter(Boolean);
  const head = lines.slice(0, 12);
  const said = head.flatMap((line) => { const [whole, stars, name, value] = line.match(LABEL) ?? []; return whole ? [{ stars, name, value }] : []; });
  if (!said.length) return null;
  const form = said[0].stars ? 'data' : /^[A-Z][\w ]{1,30}: \S/.test(lines[0]) ? 'system' : 'page';
  const of = (names) => said.filter(({ name }) => names.test(name)).map(({ value }) => value);
  const places = of(/ocation/).slice(0, form === 'page' ? 1 : undefined).flatMap((value) => value.split(/\s*[|;·]\s*/)).filter(Boolean).flatMap(eachPlace);
  const [model = of(/^Remote$/).length ? 'Remote' : places.join().match(/\bremote\b|\bhybrid\b/i)?.[0] ?? null] = of(/^Work model$/);
  const pays = form === 'page' ? [] : lines.filter((line) => namesPay(line) && !SAVINGS.test(line)).map((line) => readPay(line)).filter((pay) => pay?.low);
  return { form, head, title: form === 'system' ? null : lines[0].replace(/^#+ */, ''), places, model, pays: new Map(pays.map(({ low, high, currency, words }) => [[low, high, currency].join(), words])) }; // by the year, so one pay is the same by the month
}
const wordsIn = (place) => new Set(flat(place).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((word) => placeName(word)));
const within = (a, b) => { const all = wordsIn(b); return [...wordsIn(a)].every((word) => all.has(word)); };
/** Every city a place is in or beside, by its main name. */
const areasOf = (place) => { const city = cityIn(place); return [city, ...city.split(' ')].flatMap(areasWith); };
/** "Pune" and "Pune, Maharashtra, India" are one place, and so are "Delhi NCR" and "New Delhi, India". */
const isPlace = (a) => (b) => within(a, b) || within(b, a) || within(cityIn(a), b) || within(cityIn(b), a) || areasOf(a).some((area) => areasOf(b).includes(area));
const WAYS = { hybrid: /hybrid/i, remote: /remote/i, office: /on-?\s?site|office|in.person/i };
const wayOf = (model) => Object.keys(WAYS).find((way) => WAYS[way].test(model ?? '')) ?? null;

/**
 * What is not as it was in a post that matters to somebody who applied: its title or level, its pay and its place, each with what it `was` and what it `is`. When in doubt it says nothing, because one false alarm costs more trust than many a change that nobody hears of.
 * @param {string} before the post as I saved it @param {string} now the post as it stands today @param {{ title?: string, theirs?: string[] }} them the title they applied to, and the cities and the country they can work in
 */
export function postChanges(before, now, { title = '', theirs = [] } = {}) {
  const [was, is] = [before, now].map(factsAbove);
  if (!was || !is || was.form !== is.form) return []; // read in two ways, one post has two forms
  const [gone, fresh] = [[was, is], [is, was]].map(([one, other]) => [...one.pays].filter(([key]) => !other.pays.has(key)).map(([, words]) => words));
  const where = ({ places, model }) => [...places, !(model && places.some((place) => place.toLowerCase().includes(model.toLowerCase()))) && model?.toLowerCase()].filter(Boolean).join(', ');
  const [old, fits] = [titleKey(title), (line) => titleKey(line).split(' ')];
  const retitled = was.title && is.title && titleKey(was.title) === old && titleKey(is.title) !== old
    && (is.form === 'data' || (!is.head.some((line) => titleKey(line) === old) && fits(is.title).filter((word) => old.split(' ').includes(word)).length > fits(is.title).length / 2));
  const left = was.places.filter((place) => !is.places.some(isPlace(place)));
  const lostTheirs = theirs.map((place) => buildLocationFilter({ allow: [place] })).some((suits) => left.some(suits) && !is.places.some(suits));
  const remote = ({ places }) => /\bremote\b/i.test(places.join());
  const moved = (is.places.length && left.length && (left.length === was.places.length || lostTheirs)) || (is.places.length && remote(was) && !remote(is) && wayOf(is.model) !== 'remote') || (wayOf(was.model) && wayOf(is.model) && wayOf(was.model) !== wayOf(is.model));
  return [
    retitled && { what: 'title', was: was.title, is: is.title },
    fresh.length && gone.length && { what: 'pay', was: gone.join(' and '), is: fresh.join(' and ') },
    moved && { what: 'place', was: where(was), is: where(is) },
  ].filter(Boolean);
}

const APPLIED_DAYS = 3;
const APPLIED_EACH_MORNING = 60;
/** The applications whose post is worth another look: they wait for an answer or for a talk, and I have not opened it for three days. The longest unopened first. */
function appliedDue(root, reads, today) {
  const last = ({ kit, id }) => kit?.post_now?.tried ?? reads.get(id)?.tried ?? reads.get(id)?.opened ?? '';
  return loadApplications(root).filter((a) => /^(applied|interview)$/.test(a.stage) && !a.signed_with && !a.scam && /^https?:/.test(a.url))
    .map((a) => { const kit = loadKit(a.n, root); const id = kit?.job_id ?? a.job_id; return { a, kit, id, url: reads.get(id)?.url ?? a.url }; })
    .filter((one) => !one.kit?.out_since && !refusesSoftware(one.url) && !(last(one) && Math.abs(daysFrom(localToday(new Date(last(one))), today)) < APPLIED_DAYS))
    .sort((a, b) => last(a).localeCompare(last(b))).slice(0, APPLIED_EACH_MORNING);
}

/** Look at the posts they applied to, one after the other. The post as I saved it stays as it is, because that is the one they applied to. */
export async function recheckApplied({ root = getCallbackRoot(), open = fetchPost, reach = isOnline, step = () => {}, today = localToday() } = {}) {
  const due = appliedDue(root, loadReads(root), today);
  const { cities, country } = wherePerson(root);
  for (const [i, { a, id, url }] of due.entries()) {
    step(`Checking the posts you applied to: ${i + 1} of ${due.length}`);
    const post = await open(url, a.title);
    if (!post.closed && !post.text && !(await reach())) break; // without internet I have looked at none of them
    const saved = loadPost(id, root);
    const now = post.closed ? { on: today, closed: post.closed, changes: [] } : post.text ? { on: today, closed: null, changes: saved ? postChanges(saved, cleanPost(post.text), { title: a.title, theirs: [...cities, country].filter(Boolean) }) : [] } : {}; // a page that would not load says nothing about the job
    saveKit(a.n, ({ post_now: before }) => ({ post_now: { ...before, ...now, tried: new Date().toISOString() } }), root, { quiet: true });
  }
  return due.length;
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
