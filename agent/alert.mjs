/**
 * A job alert email that the person brings. LinkedIn, Naukri and others let no software in, but the email is the person's own, and it names the jobs. Claude reads it once, and the code looks for each job at its employer.
 * No link in it is opened, because one that only counts clicks can lead to a site that says no. The one exception is an address that is the employer's own or a hiring system's.
 * An alert is one file in data/alerts/. Each step is saved there, so it goes on after a restart, and the words of the email go once they are read.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { appendPendingRow } from '../engine/capture-jd.mjs';
import { boardOfPosting } from '../engine/confirm-at-employer.mjs';
import { unmarked } from '../engine/posting-guard.mjs';
import { addJob, cell, NO_CV } from './add.mjs';
import { askClaude, awayIn, claudeIsAway, inParallel } from './claude.mjs';
import { loadNameBook } from './companies.mjs';
import { employerFinder } from './confirm.mjs';
import { withoutLinks } from './email.mjs';
import { citiesIn } from './employers.mjs';
import { flat, problems } from './grounding.mjs';
import { jobId, loadReads } from './job-reads.mjs';
import { avoider, loadJobs } from './jobs.mjs';
import { asOneStep, readJson, readText, writeWhole } from './kits.mjs';
import { isOnline, NO_LINE } from './online.mjs';
import { yearsOfExperience } from './person.mjs';
import { prepareBest } from './prepare-best.mjs';
import { A_LOOK, bestToRead, fetchPost, jobReader, profileNotes, sortTitles, waitingJobs } from './read-jobs.mjs';
import { refusedJobSite, refusesSoftware } from '../engine/lib/refused.mjs';
import { titleKey } from '../engine/lib/same-job.mjs';
import { list, shape } from './schema.mjs';
import { isJobBoard, loadKnown, ownPage } from './trust.mjs';

const PROMPT = new URL('./prompts/alert.md', import.meta.url);
const KEPT_FOR_DAYS = 30;
/** More of one alert than this is written up when they ask for it. */
const PREPARED = 3;
const maybe = { type: ['string', 'null'] };
const ALERT = shape({ kind: { enum: ['alert', 'post', 'other'] }, jobs: list(100, shape({ title: { type: 'string', minLength: 1 }, company: maybe, place: maybe, pay: maybe, link: { type: ['integer', 'null'] } })) });

const folder = (root) => path.join(root, 'data', 'alerts');
const fileOf = (id, root) => path.join(folder(root), `${id}.json`);
const ID = /^[a-f0-9]{12}$/;
export const loadAlert = (id, root) => (ID.test(id) ? readJson(fileOf(id, root)) : null);
/** Newest first. */
export const loadAlerts = (root) => (existsSync(folder(root)) ? readdirSync(folder(root)) : []).filter((name) => name.endsWith('.json')).map((name) => loadAlert(name.slice(0, -5), root)).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at));

const change = (id, root, step) => asOneStep(fileOf(id, root), () => {
  const now = loadAlert(id, root);
  const next = { ...now, ...step(now) };
  writeWhole(fileOf(id, root), JSON.stringify(next, null, 1));
  return next;
});
const settle = (id, key, now, root) => change(id, root, ({ jobs }) => ({ jobs: jobs.map((job) => (job.key === key ? { ...job, ...now } : job)) }));

const hash = (words) => createHash('sha256').update(words).digest('hex').slice(0, 12);
/** The site a link is on, when it is one that people know by name. */
const siteOf = (url) => refusesSoftware(url) || null;

const isJobPlace = (url) => Boolean(refusedJobSite(url) || isJobBoard(url) || boardOfPosting(url));
/** The page of one job carries its number. */
const isOneJob = (url) => isJobPlace(url) && /\d{5}/.test(url);
/** A list says less than this about each of its jobs, and a post that links to others says more. */
const WORDS_A_JOB = 30;
/** Whether an email or pasted words look like a list of jobs: links to two places where jobs stand, and the way out that every alert has, or without that end three jobs in few words. When I am wrong here, whoever reads it notices, and hands it on. */
export const looksLikeAlert = ({ text: words, links }) => (jobsLinked(links) > 2 && words.split(/\s+/).length < jobsLinked(links) * WORDS_A_JOB) || /unsubscribe|job alert|e-?mail (?:preferences|settings)|abbestellen|abmelden|desuscri|darse de baja|descadastr|cancelar (?:a )?(?:inscri|assinatura|subscri)|se d[ée]sabonner|सदस्यता|अनसब्सक्राइब/i.test(words)
  && new Set(links.filter(isJobPlace)).size > 1;
const jobsLinked = (links) => new Set(links.filter(isOneJob)).size;

const idOf = (mails) => hash(mails.map((mail) => flat(withoutLinks(mail.text))).sort().join('\n'));
/** They gave me these words before, and I found then that they are an alert. */
export const isKept = (mail, root) => loadAlert(idOf([mail]), root) !== null;

/** Keep what they brought, to be read by `readAlert`. The same emails given again are one alert, with what I found then. @param {{ text: string, links: string[] }[]} mails @returns {string} its id */
export function keepAlert(mails, root) {
  const all = [...new Map(mails.map((mail) => [flat(withoutLinks(mail.text)), mail])).values()];
  const id = idOf(all);
  const now = Date.now();
  for (const old of loadAlerts(root)) if (now - Date.parse(old.at) > KEPT_FOR_DAYS * 86_400_000) rmSync(fileOf(old.id, root), { force: true });
  if (!loadAlert(id, root)) writeWhole(fileOf(id, root), JSON.stringify({ id, at: new Date(now).toISOString(), from: [...new Set(all.flatMap(({ links }) => links.map(siteOf)).filter(Boolean))].slice(0, 5), mails: all, jobs: [] }, null, 1));
  return id;
}

/** What is wrong with the list, or null. Whatever is not in the email was made up. */
export function checkAlert({ kind, jobs }, { text: words, links }) {
  const all = flat(words);
  return problems(
    kind === 'alert' && !jobs.length && 'you call it an alert and list no job. List its jobs, or say `other`.',
    ...jobs.flatMap((job) => ['title', 'company', 'place', 'pay'].filter((part) => job[part] && !all.includes(flat(job[part]))).map((part) => `the ${part} "${job[part]}" is not in the email. Copy it as it stands there, or leave it out.`)),
    ...jobs.filter(({ link }) => link !== null && !links[link - 1]).map(({ link, title }) => `"${title}" has link ${link}, and the links go from 1 to ${links.length}.`),
  );
}

/** One call for the whole email. What is still not in it after that is left out. */
async function jobsIn(mail, ask) {
  const { kind, jobs } = await ask({
    task: 'read_alert', system: readFileSync(PROMPT, 'utf8'), schema: ALERT, exact: ['title', 'company', 'place', 'pay'],
    prompt: `<email>\n${unmarked('email', mail.text)}\n</email>`,
    check: (data, attempt) => (attempt < 2 ? checkAlert(data, mail) : null),
  });
  const all = flat(mail.text);
  const real = (part) => (part && all.includes(flat(part)) ? part : null);
  return { kind, jobs: jobs.filter(({ title, company }) => real(title) && (!company || real(company))).map(({ title, company, place, pay, link }) => ({ title, company, place: real(place), pay: real(pay), link: mail.links[link - 1] ?? null })) };
}

/** The city a place begins with: "Bengaluru, Karnataka, India (Hybrid)" is in Bengaluru, and half the country is in India. */
const cityOf = (place) => citiesIn(place ?? '').join(' ') || (place ?? '').replace(/\([^)]*\)/g, ' ').split(/[,·|/]/)[0].trim();
const apart = (a, b) => {
  const [one, two] = [cityOf(a), cityOf(b)].map(flat);
  return Boolean(one && two) && !one.split(' ').some((word) => word.length > 2 && two.includes(word));
};
/** Whether two of them are one job. A place that only one of them says keeps nothing apart. */
const isSame = (keyOf) => (a, b) => titleKey(a.title) === titleKey(b.title)
  && (Boolean(a.link && b.link && jobId(a.link) === jobId(b.link)) || (Boolean(a.company && b.company) && keyOf(a.company) === keyOf(b.company) && !apart(a.place, b.place)));

/** The job on their list that this one is, by its link or by who, what and where. */
const onList = (mine, same) => (job) => mine.find((entry) => (job.link && entry.ids.includes(jobId(job.link))) || same(job, { ...entry, place: `${entry.city ?? ''} ${entry.listed_in ?? ''}`.trim() || null }) || same(job, { ...entry, title: entry.listed ?? entry.title, place: entry.city }));
const companiesIn = (...lists) => lists.flat().map(({ company }) => company).filter(Boolean);

const LEFT = `I look for the best ${A_LOOK} at a time, so I left this one.`;
const UNNAMED = 'The email does not say who the employer is, so I cannot look it up.';

/**
 * Read an alert and look for its jobs. Each one ends in a `state`:
 * known (on their list before), left (not worth a look, with `why`), added (found at the employer and read), closed, or missing (they have to open it themselves).
 */
export async function readAlert(id, { root, step = () => {}, ask = askClaude, open = fetchPost, find, askSite, reach = isOnline, start } = {}) {
  if (!existsSync(path.join(root, 'modes', '_brief.md'))) throw new Error(NO_CV);
  const given = loadAlert(id, root);
  if (!given) throw Object.assign(new Error('I no longer have this email. Give it to me again.'), { final: true });
  for (const [i, mail] of given.mails.entries()) {
    step(given.mails.length > 1 ? `Reading email ${i + 1} of ${given.mails.length}` : 'Reading the email');
    let { kind, jobs } = await jobsIn(mail, ask);
    if (kind === 'post') {
      try {
        const { job, known } = await addJob({ text: withoutLinks(mail.text) }, { root, step, ask, open, find, reach });
        jobs = [{ ...jobs[0], ...(({ company, title }) => ({ company, title }))(loadReads(root).get(job)), state: known ? 'known' : 'added', job }];
      } catch (err) {
        if (claudeIsAway(err)) throw err; // anything else means that it was no whole post, and then its jobs are looked for like the rest
      }
    }
    change(id, root, (now) => {
      const same = isSame(loadNameBook(root, companiesIn(now.jobs, jobs)));
      const all = [...now.jobs];
      for (const job of jobs) if (!all.some((one) => same(one, job))) all.push({ key: hash(JSON.stringify([job.title, job.company, job.place, job.link])), ...job });
      return { mails: now.mails.filter(({ text: words }) => words !== mail.text), jobs: all };
    });
  }

  find ??= employerFinder(root, { open });
  const added = new Set();
  // They can ask for one that I left while I look for the others.
  for (let todo; (todo = loadAlert(id, root).jobs.filter(({ state }) => !state)).length;) await lookFor(todo);
  if (added.size) prepareBest({ limit: PREPARED, root, ...(start && { start }), only: (job) => job.ids.some((one) => added.has(one)) });
  const { jobs } = loadAlert(id, root);
  return { alert: id, jobs: jobs.length, added: jobs.filter(({ state }) => state === 'added').length };

  async function lookFor(todo) {
    const end = (job, now) => settle(id, job.key, now, root);
    const mine = loadJobs(root, { years: yearsOfExperience(root) });
    const waiting = waitingJobs(readText(path.join(root, 'data', 'pipeline.md')));
    const keyOf = loadNameBook(root, companiesIn(mine, waiting, todo));
    const same = isSame(keyOf);
    const listed = onList(mine, same);
    const before = new Map();
    for (const job of todo) {
      const one = listed(job);
      if (one) before.set(job.key, one);
    }
    // One that has closed can be open again, so it is looked for like a new one.
    const isKnown = (job) => before.has(job.key) && before.get(job.key).trust.verdict !== 'closed';
    for (const job of todo.filter(isKnown)) end(job, { state: 'known', job: before.get(job.key).id });
    let rest = todo.filter((job) => !isKnown(job));

    const avoids = avoider(readText(path.join(root, 'data', 'blacklist.md')), keyOf);
    const leave = (job, why) => { end(job, { state: 'left', why }); rest = rest.filter((one) => one !== job); };
    for (const job of rest.filter(({ wanted }) => !wanted)) if (job.company && avoids(job.company, '')) leave(job, 'You told me that you do not want to work there.');
    const unasked = rest.filter(({ wanted }) => !wanted).map((job) => ({ ...job, id: job.key, company: job.company ?? '', place: job.place ?? '' }));
    if (unasked.length) {
      step(unasked.length === 1 ? 'Looking at the title' : `Looking at ${unasked.length} titles`);
      const dropped = await sortTitles(unasked, profileNotes(root), { ask });
      const kept = unasked.filter(({ id: key }) => !dropped.has(key));
      const best = new Set((await bestToRead({ waiting: kept }, A_LOOK, { ask })).map(({ id: key }) => key));
      for (const job of rest.filter(({ wanted }) => !wanted)) if (dropped.has(job.key)) leave(job, dropped.get(job.key)); else if (!best.has(job.key)) leave(job, LEFT);
    }

    const readJob = jobReader(root, { ask, open, find, askSite, reach });
    const known = loadKnown(root);
    let done = 0;
    const count = () => step(rest.length === 1 ? `Looking for ${rest[0].title}` : `Looked for ${done} of ${rest.length} jobs`);
    count();
    await inParallel(rest, 3, async (job) => {
      const { company, title, place } = job;
      // The link itself is opened only when its own address says whose it is.
      const direct = waiting.find((entry) => same(job, entry))?.url ?? (job.link && !refusesSoftware(job.link) && (boardOfPosting(job.link) || ownPage(job.link, company, known).own) ? job.link : null);
      const page = direct ? await open(direct, title) : {};
      const there = page.text || page.closed ? { url: direct, ...page } : company ? await find({ company, title, place: cityOf(place) }) : { why: UNNAMED };
      if (there.text) {
        const at = jobId(there.url);
        const read = loadReads(root).get(at);
        if (read?.state === 'read') end(job, { state: 'known', job: at });
        else {
          await appendPendingRow(path.join(root, 'data', 'pipeline.md'), `- [ ] ${there.url} | ${cell(company)} | ${cell(title)}`, there.url);
          const kept = await readJob({ id: at, url: there.url, company: company ?? '', title, place: there.place || (place ?? ''), posted: there.posted ?? null, opened: new Date().toISOString(), added: true }, { pasted: there.text });
          added.add(kept.id);
          end(job, { state: kept.state === 'closed' ? 'closed' : 'added', job: kept.id });
        }
      } else if (there.closed) end(job, { state: 'closed', why: null });
      else if (!(await reach())) throw awayIn(NO_LINE); // without internet I have not looked
      else if (before.has(job.key)) end(job, { state: 'closed', job: before.get(job.key).id });
      else end(job, { state: 'missing', why: `${there.why}.`.replace(/\.\.$/, '.'), ...(there.careers && { careers: there.careers }) });
      done += 1;
      count();
    });
  }
}

/**
 * Every alert with what its jobs are today, newest first. `now`: the job on their list. One I could not find is there once they pasted its post. `unread`: emails I have still to read.
 * @param {object[]} mine their jobs, each with its `view`
 */
export function alertsNow(root, mine) {
  const alerts = loadAlerts(root);
  const listed = onList(mine, isSame(loadNameBook(root, companiesIn(mine, alerts.flatMap(({ jobs }) => jobs)))));
  return alerts.map(({ mails, jobs, ...alert }) => ({
    ...alert, unread: mails.length,
    jobs: jobs.map((job) => {
      const one = job.job ? mine.find(({ ids }) => ids.includes(job.job)) : job.state && listed(job);
      return { ...job, site: siteOf(job.link), state: one && /^(missing|left)$/.test(job.state) ? 'added' : job.state ?? null, now: one ? { id: one.id, view: one.view, score: one.score, words: one.words, application: one.tracked?.report ?? null } : null };
    }),
  }));
}

/** Look for one that I left out, because they asked. False: it is not there to look for. */
export function lookAnyway(id, key, root) {
  if (!loadAlert(id, root)?.jobs.some((job) => job.key === key && job.state === 'left')) return false;
  settle(id, key, { state: undefined, why: undefined, wanted: true }, root);
  return true;
}
