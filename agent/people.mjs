/** Who to write to about one job, and the first message to them. The search is told the employer and the job, and nothing about the user. They send each message themselves. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendContact } from '../engine/contact-extract.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { toWriters } from './before.mjs';
import { askClaude } from './claude.mjs';
import { companyKey, companyNamed, emptyCompany, loadCompanies } from './companies.mjs';
import { mistakenFor } from './corrections.mjs';
import { flat, guessedPronoun, inventedLink, problems, within } from './grounding.mjs';
import { loadPost, loadReads } from './job-reads.mjs';
import { loadKit, saveKit } from './kits.mjs';
import { writeMessage } from './message.mjs';
import { currentEmployers, knownAt, oneOf, personKey } from './network.mjs';
import { list, shape } from './schema.mjs';
import { whereToWrite } from '../web/src/lib/apply/where-to-write.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'people.md');
const text = (description) => ({ type: 'string', description });
const PEOPLE_SCHEMA = shape({ people: list(3, shape({
  name: text('Their full name'), title: text('What they do there, as the result says it'), role: { enum: ['lead', 'recruiter', 'peer'] },
  quote: text('Words copied from one search result, with their name in them and what they do there'), source: text('https address of the page those words belong to'),
  profile: { type: ['string', 'null'], description: 'https address of their LinkedIn profile, when a search result gave it' },
  why: text('Why this person, in one short sentence to the engineer'),
})) });

const plain = (words) => flat(words).normalize('NFKD').replace(/\p{M}/gu, '');
const PROFILE = /https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/\s?#"'()\]]+)/;
const whose = (link) => link?.match(PROFILE)?.[1].toLowerCase() ?? null;

/** Names that many companies share, or that are plain words, prove nothing alone. */
const SHARED = /^(?:.{1,3}|bank|first|american|united|national|global|general|open|scale|data|digital|new|one|next|smart|cloud|health|the)$/;
const LEGAL = /(?:[\s,]+(?:pvt|private|ltd|limited|inc|llc|llp|plc|corp|corporation|gmbh|co|technologies|india)\b\.?)+[\s)]*$/i;
const accents = (words) => words.normalize('NFKD').replace(/\p{M}/gu, '');
/** Is this company named in the words, or in the address? By as much of its name as tells it from others: "Quillstack", but "Bank of America". */
function names(company, quote, source) {
  // Either name of "Merck (MSD)" will do.
  const theirs = accents(company).split('(').map((called) => called.replace(/^the /i, '').replace(LEGAL, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter((parts) => parts.length);
  return !theirs.length || theirs.some((parts) => {
    const until = parts.findIndex((part) => !SHARED.test(part.toLowerCase()));
    const name = parts.slice(0, until < 0 ? parts.length : until + 1).join('[^\\p{L}\\p{N}]*');
    const [before, after] = ['(?<![\\p{L}\\p{N}])', '(?![\\p{L}\\p{N}])'];
    // "On" and "on" are not the same word. An address often goes on after the name, as in quillstackhq.com.
    return [...accents(quote).matchAll(new RegExp(before + name + after, 'giu'))].some(([hit]) => hit[0] !== hit[0].toLowerCase() || parts[0][0] === parts[0][0].toLowerCase())
      || new RegExp(before + name + (until < 0 ? after : ''), 'iu').test(source);
  });
}

/** Why this person cannot stand, or null. A name, a page or a profile that no search gave is a guess, and so is somebody at a company with a similar name. */
export function notProven({ name, quote, source, profile }, company, seen) {
  const words = plain(quote);
  return (!plain(seen).includes(words) && `the quote for ${name} is in no search result. Copy the words exactly.`)
    || (!personKey(name).split(' ').every((part) => words.includes(plain(part))) && `the quote for ${name} does not have their full name in it.`)
    || (!names(company, quote, source) && `nothing in the quote for ${name} or its address names ${company}. Show that they work there, or leave them out.`)
    || (profile && ![...seen.matchAll(new RegExp(PROFILE, 'g'))].some(([link]) => whose(link) === whose(profile)) && `no search result gave the profile ${profile}. Use the address a result gave, or null.`)
    || inventedLink(source, seen);
}

/** What the job is, without a word about the user: a summary of mine speaks to them. */
const workOnly = (summary) => (/\byours?\b/i.test(summary) ? '' : summary.replace(/^You(?: would|'d| will) /, ''));

/** Up to three people, the one to write to first at the top. What cannot be proven after a second look is left out. */
export async function findPeople({ company, title, url = '', place = '', summary = '', post = '' }, { root = getCallbackRoot(), ask = askClaude } = {}) {
  if (!companyKey(company)) return []; // the post names no employer, so anybody at all would pass for somebody there
  const { site, other } = mistakenFor(company, root);
  const says = whereToWrite(post);
  let proven = [];
  await ask({
    task: 'research', schema: PEOPLE_SCHEMA, exact: ['name', 'title', 'quote'], system: readFileSync(PROMPT, 'utf8'),
    prompt: `Employer: ${company}\nJob: ${title}${place ? `, ${place}` : ''}\n${workOnly(summary) && `What the job is: ${workOnly(summary)}\n`}${/^https?:/i.test(url) ? `Post: ${url}\n` : ''}${says ? `Whom the post says to write to:\n${within('post_says', says)}\n` : ''}${site ? `Their own site: ${site}\n` : ''}${other ? `Not this one, which has the same name: ${other}\n` : ''}Today: ${localToday()}`,
    check: ({ people }, attempt, seen) => {
      const wrong = people.map((person) => notProven(person, company, seen));
      proven = people.filter((_, i) => !wrong[i]).map(({ profile, ...person }) => ({ ...person, profile: profile?.match(PROFILE)?.[0] ?? null }));
      return attempt === 0 ? problems(...wrong, ...people.map(({ why, quote }) => guessedPronoun(why, quote))) : null; // better one person less than a stranger
    },
  });
  return [...new Map(proven.map((person) => [personKey(person.name), person])).values()];
}

const employer = (name, root) => companyNamed(loadCompanies([], root), name) ?? emptyCompany(name);

/** Is a stranger the one to write to here? Not where they work now or at a client of it, and not where somebody they know can put in a word. */
export function toLookFor(company, root = getCallbackRoot()) {
  const place = employer(company, root);
  return Boolean(companyKey(company)) && !place.client && !oneOf(currentEmployers(root))(company) && !knownAt(place, root).some((person) => person.can);
}

const TYPE = { lead: 'hiring-manager', recruiter: 'recruiter', peer: 'peer' };
const ROLE = { lead: 'They lead the team this job is in, as far as the web shows.', recruiter: 'They hire for this company.', peer: 'They would be a colleague in this job.' };

/** Whoever leads a team or hires there among the people they have saved, for when a new look finds nobody. */
export const savedAt = (company, root = getCallbackRoot()) => { const { people } = employer(company, root); return people.find((person) => person.type === TYPE.lead) ?? people.find((person) => person.type === TYPE.recruiter); };

/** Look on the web for who to write to about one job, and keep them with the people of the company. */
export async function lookAt(job, { root = getCallbackRoot(), ask } = {}) {
  const found = await findPeople(job, { root, ask });
  const known = new Set(employer(job.company, root).people.map((person) => personKey(person.name)));
  for (const { name, title, role, why, source, profile } of found.filter((person) => !known.has(personKey(person.name)))) {
    await appendContact({ name, company: job.company, type: TYPE[role], title, linkedin: profile ?? source, notes: `${why} Found on ${localToday()}.` }, path.join(root, 'data', 'contacts.tsv'));
  }
  return found;
}

/** The same for an application. Who they have written to already stays. */
export async function lookForPeople(n, kit, { root = getCallbackRoot(), ask } = {}) {
  const { place = '', summary = '' } = loadReads(root).get(kit.job_id)?.read ?? {};
  const found = await lookAt({ ...kit, place: kit.evaluation?.role?.place ?? place, summary, post: loadPost(kit.job_id, root) ?? '' }, { root, ask });
  return saveKit(n, ({ people }) => {
    const wrote = (people?.found ?? []).filter((person) => person.message);
    const names = new Set(wrote.map((person) => personKey(person.name)));
    return { people: { at: new Date().toISOString(), found: [...wrote, ...found.filter((person) => !names.has(personKey(person.name)))] } };
  }, root).people.found;
}

/** The first message to one of them, or to somebody the user names. `note`: what they want in it. */
export async function writeTo(n, kit, { name, title = '', note = '' }, { root = getCallbackRoot(), ask } = {}) {
  const found = kit.people?.found ?? [];
  const isThem = (person) => personKey(person.name) === personKey(name);
  const saved = employer(kit.company, root).people.find(isThem);
  const person = found.find(isThem) ?? (saved ? { name: saved.name, title: saved.title, role: Object.keys(TYPE).find((role) => TYPE[role] === saved.type) ?? null, why: '', source: saved.link, profile: saved.link.match(PROFILE)?.[0] ?? null } : { name: name.trim(), title: title.trim(), role: null, why: note.trim(), source: '', profile: null });
  // Of somebody they named, `why` is what they told me themselves, now or the last time.
  const told = [...new Set([note.trim(), person.role ? '' : person.why])].filter(Boolean).join('\n');
  const about = [ROLE[person.role], (person.role && person.why) || saved?.notes, person.quote && `A page about them says: "${person.quote}"`].filter(Boolean).join(' ');
  const { subject, note: invitation, body, doubts, at } = await writeMessage({
    job: kit, post: loadPost(kit.job_id, root) ?? '', purpose: 'intro', channel: 'LinkedIn', person: { name: person.name, title: person.title, notes: about }, note: told,
    others: found.filter((other) => other.message && !isThem(other)).map((other) => other.message.body).join('\n\n'), history: toWriters(kit.company, root, { n: String(Number(n)), ids: [kit.job_id] }), ...(ask && { ask }),
  });
  const message = { subject, note: invitation, body, doubts, at, sent: null };
  saveKit(n, ({ people }) => {
    const all = people?.found ?? [];
    return { people: { at: people?.at ?? null, found: all.some(isThem) ? all.map((other) => (isThem(other) ? { ...other, message } : other)) : [...all, { ...person, message }] } };
  }, root);
}

/** The user says it is sent, or takes that back. */
export function wroteTo(n, name, sent = true, root = getCallbackRoot()) {
  const found = loadKit(n, root)?.people?.found ?? [];
  if (!found.some((person) => person.name === name && person.message)) throw new Error('That message is not here any more. Write a new one.');
  saveKit(n, ({ people }) => ({ people: { ...people, found: people.found.map((person) => (person.name === name ? { ...person, message: { ...person.message, sent: sent ? localToday() : null } } : person)) } }), root);
}
