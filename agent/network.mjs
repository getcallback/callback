/** Who the user already knows at a company: people they have a history with, and the LinkedIn connections they may have added. And where each message to them stands. */
import { readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { companyTokens, fillerTokens, matchCompany, parseConnections, plainExport } from '../engine/linkedin-join.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { parsePeriod } from '../engine/cv-experience-order.mjs';
import { loadCompanies, loadNameBook } from './companies.mjs';
import { goesOn, jobsOf } from './cv-text.mjs';
import { nameIn } from './grounding.mjs';
import { asOneStep, readJson, readText, writeWhole } from './kits.mjs';
import { approvedCv, isBreak, noNotice, profileSections, readProfile } from './person.mjs';
import { plus } from './timeline.mjs';
export { firstName } from '../web/src/lib/their-language.mjs';

const file = (root, name) => path.join(root, 'data', name);

/** Keep the user's own export where the engine looks for it, without the email addresses in it. Returns how many people it holds. */
export function saveConnections(csv, root = getCallbackRoot()) {
  const { connections, quality } = parseConnections(csv);
  if (quality.noHeader) throw new Error('That is not the connections file. In what LinkedIn sent you, it is the one called Connections.csv.');
  if (!connections.length) throw new Error('That file has no one in it with a company next to their name.');
  writeWhole(file(root, 'Connections.csv'), plainExport(csv));
  return connections.length;
}

export const forgetConnections = (root = getCallbackRoot()) => rmSync(file(root, 'Connections.csv'), { force: true });

const same = (a, b) => ['exact', 'strong'].includes(matchCompany(a, b));
/** Two names `matchCompany` calls the same share one of these, so thousands of people can be looked up instead of compared one by one. */
const keysOf = ({ key, distinctive }) => [key && `is ${key}`, distinctive.length && `has ${[...new Set(distinctive)].sort().join(' ')}`].filter(Boolean);

/** The people who have seen their work, whom they named themselves, each with the note to them (circle.mjs). */
export const circleFile = (root) => file(root, 'circle.json');
export const loadCircle = (root) => readJson(circleFile(root)) ?? [];

/** Read again only when the file changes: every company page and the whole job list ask. `at`: the people by the keys of where they work. */
let read = { stamp: '', connections: [], at: new Map() };
function loadConnections(root) {
  const target = file(root, 'Connections.csv');
  const stat = statSync(target, { throwIfNoEntry: false });
  if (!stat) return null;
  const stamp = `${target} ${stat.mtimeMs} ${stat.size}`;
  if (read.stamp !== stamp) {
    const { connections } = parseConnections(readFileSync(target, 'utf8'));
    read = { stamp, connections, at: Map.groupBy(connections.flatMap((person) => keysOf(person.tokens).map((key) => ({ key, person }))), ({ key }) => key) };
  }
  return { at: localToday(stat.mtime), total: read.connections.length };
}

/** Every job on their CV, in both of its files. */
const jobsHeld = (root) => [...(approvedCv(root)?.experience ?? []), ...jobsOf(readText(path.join(root, 'cv.md'))).filter((job) => job.role)];
/** The jobs they have now. One at a company they told me they have left is not one, whatever their CV still says. */
export function presentJobs(root = getCallbackRoot()) {
  const profile = readProfile(root);
  const left = oneOf(noNotice(profile) ? [profile.cover_letter.left_company].filter((name) => typeof name === 'string') : []);
  return jobsHeld(root).filter((job) => goesOn(job.dates) && !left(job.company));
}
/** Where they work now. Nobody there is ever suggested: a manager could hear of it. */
export const currentEmployers = (root = getCallbackRoot()) => [...new Set(presentJobs(root).map((job) => job.company))];

/**
 * For many companies at once: the years they worked at one, or null. Both years are null when the CV does not say them. Not where they work now, nor a company that their limits name.
 * It is said as a fact, so it takes more than `same`: the general words count too, or "Tata Capital" would be "Tata Technologies".
 * @returns {(name: string) => { from: number, to: number } | { from: null, to: null } | null}
 */
export function workedAt(root = getCallbackRoot()) {
  const filler = (tokens) => fillerTokens(tokens).sort().join(' ');
  const isIt = (a, b) => same(a, b) && filler(a) === filler(b);
  const limits = profileSections(['Dealbreakers (hard no)'], root);
  const now = oneOf(currentEmployers(root));
  const NO_YEARS = { start: { year: Infinity }, end: { year: Infinity } };
  const past = jobsHeld(root).filter((job) => job.company && !isBreak(job) && !NO_COMPANY.test(job.company))
    .map(({ company, dates }) => ({ company, tokens: companyTokens(company), period: parsePeriod(dates) ?? NO_YEARS }))
    .filter(({ company, tokens: { distinctive } }) => distinctive.length && ![company, distinctive.join(' ')].some((words) => nameIn(words).test(limits)));
  return (name) => {
    const tokens = companyTokens(name);
    const times = past.filter((job) => isIt(job.tokens, tokens)).map(({ period: { start, end } }) => [start.year, end.year]).sort(([, a], [, b]) => b - a);
    if (!times.length || now(name)) return null;
    // Two titles one after the other are one time there. After years somewhere else, only the last time is said.
    const [from, to] = times.reduce(([first, last], [began, ended]) => (ended >= first ? [Math.min(first, began), last] : [first, last]));
    return Number.isFinite(to) ? { from, to } : { from: null, to: null };
  };
}

/** Where a stranger may have been too: their past employers and schools, newest first. */
export function pastPlaces(root = getCallbackRoot()) {
  const { experience = [], education = [] } = approvedCv(root) ?? {};
  const now = oneOf(currentEmployers(root));
  return [...new Set([...experience.map((job) => job.company).filter((company) => !now(company)), ...education.map((school) => school.org)])].filter(Boolean).slice(0, 3);
}

// Titles only sort the list: anyone who works there can be asked.
const HIRES = /recruit|talent|\bhr\b|human resources|people (ops|operations|partner|team)|staffing|sourcer/i;
const BUILDS = /engineer|developer|scientist|architect|\bsd[et]\b|\bswe\b|\bml\b|\bai\b|\bdata\b|software|tech|\bcto\b|programmer|devops|\bsre\b|product/i;
/** Someone who does the work can vouch for the user, so they come first. */
const canOf = ({ title }) => (HIRES.test(title) ? 'hire' : BUILDS.test(title) ? 'refer' : null);
const closest = (a, b) => ['refer', 'hire', null].indexOf(canOf(a)) - ['refer', 'hire', null].indexOf(canOf(b));

/** "Imrán Vale, PhD" and "IMRAN VALE" are one person. Accents go from Latin letters only: in Hindi they are vowels. */
export const personKey = (name) => name.split(',')[0].normalize('NFKD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').toLowerCase().replace(/[\s.]+/g, ' ').trim();
const HISTORY = /^(internal-referral|interviewer)$/;

/** For many companies at once: gives the people they know at one from `loadCompanies`, each once, whoever has seen their work first (`how`), then whoever can help most. None at a client, or where they work now. */
function knower(root) {
  const at = loadConnections(root) ? read.at : new Map();
  const mine = currentEmployers(root).map(companyTokens);
  // Somebody who was only named to them is nobody they know yet.
  const friends = loadCircle(root).filter(({ company, how }) => company && how).map((friend) => ({ ...friend, tokens: companyTokens(friend.company) }));
  const worksNow = new Map(friends.flatMap(({ name, was = [], tokens }) => [name, ...was].map((one) => [personKey(one), tokens])));
  const asked = friends.length ? loadAsks(root) : {};
  return ({ name, also = [], client, people = [] }) => {
    const names = [name, ...also].map(companyTokens);
    if (client || names.some((tokens) => mine.some((other) => same(tokens, other)))) return [];
    // They told me where this friend works now, and an old export still has the company before it. Whoever has a message from them there stays.
    const left = (person) => { const now = worksNow.get(personKey(person.name)); return now && !names.some((tokens) => same(tokens, now)) && !asked[idOf(person.name, name, root)]; };
    const connected = [...new Set(names.flatMap((tokens) => keysOf(tokens).flatMap((key) => at.get(key) ?? []).map(({ person }) => person).filter((person) => same(tokens, person.tokens) && !left(person))))]
      .sort((a, b) => String(b.connectedOn ?? '').localeCompare(String(a.connectedOn ?? '')) || a.name.localeCompare(b.name));
    const known = new Map();
    const add = (person) => { const key = personKey(person.name); if (!known.has(key)) known.set(key, person); };
    for (const { name: who, title, linkedin, connectedOn } of connected) add({ name: who, title, link: /^https:\/\//.test(linkedin) ? linkedin : '', since: connectedOn });
    for (const { name: who, type, title, link } of people) if (HISTORY.test(type)) add({ name: who, title, link, since: null });
    for (const { name: who, was = [], how } of friends.filter(({ tokens }) => names.some((other) => same(tokens, other)))) {
      // Under a name they had before, they are still one person: LinkedIn and the notes of an old message keep that one.
      const keys = [who, ...was].map(personKey);
      const found = keys.map((key) => known.get(key)).find(Boolean);
      for (const key of keys) known.delete(key);
      known.set(keys[0], { title: '', link: '', since: null, ...found, name: was.length ? who : found?.name ?? who, how, ...(was.length && { was }) });
    }
    return [...known.values()].sort((a, b) => Number(Boolean(b.how)) - Number(Boolean(a.how)) || closest(a, b));
  };
}

/** The people they know at a company from `loadCompanies`, with the message to each. `old`: they may not have spoken for years. `follows`: what can come after the last message that went out. */
export function knownAt(company, root = getCallbackRoot()) {
  const drafts = loadAsks(root);
  return knower(root)(company).map((person) => {
    const draft = drafts[idOf(person.name, company.name, root)] ?? null;
    return { ...person, can: canOf(person), old: longAgo(person.since), draft: draft && { ...draft, step: stepOf(draft), last: draft.last ? { sent: draft.last.sent } : null, follows: whatFollows(draft.sent ? draft : draft.last) } };
  });
}

/** The names of the people they know where each job is, by the job's id. A job with nobody is not in it. */
export function knownByJob(jobs, root = getCallbackRoot()) {
  if (!loadConnections(root) && !loadCircle(root).length && !/\t(internal-referral|interviewer)\t/.test(readText(file(root, 'contacts.tsv')))) return new Map();
  const known = knower(root);
  return new Map(loadCompanies(jobs, root).filter((company) => company.jobs.length).flatMap((company) => {
    const names = known(company).map((person) => person.name);
    return names.length ? company.jobs.map((id) => [id, names]) : [];
  }));
}

/** The other people saved for a company, each once: nobody they know already, and nobody twice. */
export function othersAt(company, root = getCallbackRoot()) {
  const seen = new Set(knownAt(company, root).flatMap(({ name, was = [] }) => [name, ...was].map(personKey)));
  return company.people.filter((person) => !seen.has(personKey(person.name)) && seen.add(personKey(person.name)));
}

/** Of these companies, the ones where they know someone, in the order given. */
export function whereTheyKnowSomeone(companies, root = getCallbackRoot()) {
  const loaded = loadConnections(root);
  if (!loaded) return null;
  const known = knower(root);
  return { ...loaded, companies: companies.map((company) => ({ name: company.name, people: known(company).map((person) => person.name) })).filter(({ people }) => people.length) };
}

/** Is a name one of these companies? The same rule as `matchCompany`, once for all of them. @param {string[]} names @returns {(name: string) => boolean} */
export function oneOf(names) {
  const keys = new Set(names.flatMap((name) => keysOf(companyTokens(name))));
  return (name) => keysOf(companyTokens(name)).some((key) => keys.has(key));
}
/** The first of these companies that goes by a name, by the same rule. A long list is read once, however many names are looked up. @template T @param {T[]} list @param {(company: T) => string[]} namesOf @returns {(name: string) => T | undefined} */
export function firstNamed(list, namesOf) {
  const at = new Map();
  list.forEach((company, i) => { for (const key of namesOf(company).flatMap((name) => keysOf(companyTokens(name)))) if (!at.has(key)) at.set(key, i); });
  return (name) => list[Math.min(...keysOf(companyTokens(name)).map((key) => at.get(key) ?? Infinity))];
}
/** What people write where a company belongs, and places to learn. */
const NO_COMPANY = /\b(?:self.?employed|freelanc\w*|stealth|confidential|student|unemployed|career break|looking for|open to|universit\w*|college|institute|school|academy)\b/i;

/** The companies where they know this many people or more, one of them in work like theirs. As LinkedIn names them, most people first. */
export function whereMostWork(least, root = getCallbackRoot()) {
  if (!loadConnections(root)) return [];
  const known = knower(root);
  // A company under two spellings shares a key, so it counts once, under the spelling most people use.
  const seen = new Set();
  const names = [...Map.groupBy(read.connections, ({ tokens }) => tokens.key).values()].sort((a, b) => b.length - a.length).filter(([{ tokens }]) => {
    const keys = keysOf(tokens);
    const once = !keys.some((key) => seen.has(key));
    for (const key of keys) seen.add(key);
    return once;
  });
  return names.filter(([{ company }]) => !NO_COMPANY.test(company)).map(([{ company }]) => ({ name: company, people: known({ name: company }) }))
    .filter(({ people }) => people.length >= least && people.some((person) => canOf(person) === 'refer')).sort((a, b) => b.people.length - a.people.length).map(({ name, people }) => ({ name, people: people.length }));
}

/* Where a message to one of them stands. One at a time, and the person sends each themselves. */

/**
 * What an answer to each message leads to. view: one question about the work, to someone they have never really talked to. hello: a greeting after years.
 * talk: a short talk, once that stranger answered. ask: the referral. thanks: for what they did, and who is hiring.
 */
const LEADS_TO = { view: 'talk', hello: 'ask', talk: 'ask', ask: 'thanks', thanks: null };
/** How long someone gets to answer, or to put in a word. A referral mostly counts when it comes before the application. */
export const GIVE_THEM = 3;
/** Nobody is asked about a message older than this. */
export const STILL_FRESH = 21;
/** Connected longer ago than this, they may not have spoken for years. */
const LONG_AGO = 2 * 365;

const asksFile = (root) => file(root, 'referrals.json');
export function loadAsks(root) {
  const kept = Object.entries(readJson(asksFile(root)) ?? {});
  const keyOf = kept.length ? loadNameBook(root) : null;
  // An update can change how the key of a company is made, and what they wrote to somebody there stays with that person.
  return Object.fromEntries(kept.map(([id, draft]) => [draft.company ? `${id.slice(0, id.indexOf(', '))}, ${keyOf(draft.company)}` : id, draft]));
}
export const keepAsk = (id, draft, root) => asOneStep(asksFile(root), () => writeWhole(asksFile(root), JSON.stringify({ ...loadAsks(root), [id]: draft }, null, 1)));
/** The messages to someone at a company follow them to their new name. */
export function moveAsks(was, name, companies, root) {
  const [from, to] = [was, name].map((one) => companies.filter(Boolean).map((company) => idOf(one, company, root)));
  if (!from.some((id) => loadAsks(root)[id])) return;
  asOneStep(asksFile(root), () => writeWhole(asksFile(root), JSON.stringify(Object.fromEntries(Object.entries(loadAsks(root)).map(([id, draft]) => (from.includes(id) ? [to[from.indexOf(id)], { ...draft, name }] : [id, draft]))), null, 1)));
}
/** Merck in the job and MSD in the notes are one place, so a draft is kept under the company's key. */
export const idOf = (name, company, root) => `${personKey(name)}, ${loadNameBook(root)(company)}`;
/** The company's key in the id of a draft. */
export const placeOf = (id) => id.slice(id.indexOf(', ') + 2);
/** The keys of the companies where someone they know has had a message from them. */
export const placesAsked = (root) => new Set(Object.entries(loadAsks(root)).filter(([, draft]) => draft.sent || draft.last).map(([id]) => placeOf(id)));
/** The day the last message went out to someone they know at each company, or came back from there, by the company's key. */
export const wroteThere = (root) => new Map(Object.entries(loadAsks(root)).map(([id, { sent, said, at, last }]) => [placeOf(id), [sent, said && localToday(new Date(at)), last?.sent].filter(Boolean).sort().at(-1)]).filter(([, day]) => day).sort(([, a], [, b]) => a.localeCompare(b)));
/** The first day a message went out to somebody they know at each company, by the company's key. */
export function firstWroteThere(root) {
  const keyOf = loadNameBook(root);
  const days = new Map();
  const threads = [...Object.entries(loadAsks(root)).map(([id, draft]) => [placeOf(id), draft]), ...loadCircle(root).map(({ company, draft }) => [keyOf(company), draft])];
  for (const [place, newest] of threads) for (let draft = place ? newest : null; draft; draft = draft.last) if (draft.sent && !(days.get(place) <= draft.sent)) days.set(place, draft.sent);
  return days;
}
const longAgo = (since) => !since || plus(since, LONG_AGO) <= localToday();
/** An older draft says only how they know each other. */
export const stepOf = (draft) => draft.step ?? (draft.how ? 'ask' : 'view');

/** What can come after a message they have sent, or null. `over`: what came back closed the door. `remind`: they have waited long enough, and have not reminded them yet. */
export function whatFollows(draft, today = localToday()) {
  const then = draft?.sent && !draft.over ? LEADS_TO[stepOf(draft)] : null;
  return then && { then, remind: !draft.reminder && today >= plus(draft.sent, GIVE_THEM) };
}

/** The messages that have had their time, and nothing was said about since. */
export function waitingAsks(root = getCallbackRoot(), today = localToday()) {
  return Object.entries(loadAsks(root)).filter(([, draft]) => draft.company && whatFollows(draft, today) && today >= plus(draft.sent, GIVE_THEM) && today <= plus(draft.sent, STILL_FRESH)).map(([id, draft]) => ({ ...draft, id, step: stepOf(draft) }));
}

/** Take back what I wrote after their last message, as long as it has not gone out. */
export function backToSent(id, root = getCallbackRoot()) {
  const draft = loadAsks(root)[id];
  if (draft?.last && !draft.sent) keepAsk(id, draft.last, root);
}
