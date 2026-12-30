/** The messages to someone they know: the first one, what comes after an answer, and one reminder when none comes. The person sends each themselves. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendContact } from '../engine/contact-extract.mjs';
import { findContactsByCompany } from '../engine/contact-lookup.mjs';
import { parseContacts } from '../engine/contacts.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { applicationsNow } from './applications.mjs';
import { toWriters } from './before.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { companyNamed, emptyCompany, loadCompanies } from './companies.mjs';
import { bannedPhrase, isBlank, plainPauses, problems, tooWordy } from './grounding.mjs';
import { loadPost } from './job-reads.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { loadKit, readText } from './kits.mjs';
import { idOf, keepAsk, knownAt, loadAsks, loadCircle, personKey, stepOf, whatFollows } from './network.mjs';
import { forbiddenPhrases, hidePrivatePay, neverSay, privatePay, profileSections, TEMPLATE, voice, whyLooking, yearsOfExperience } from './person.mjs';
import { dayWords } from './timeline.mjs';
import { didThere, knownOf, theirWords } from './told.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'ask.md');
const employer = (name, root) => companyNamed(loadCompanies([], root), name) ?? emptyCompany(name);

/** The job this is about: the application it was asked from, else the best open one there. */
async function jobAt(company, n, root) {
  const applications = await applicationsNow(root);
  const jobs = loadJobs(root, { years: yearsOfExperience() });
  const known = companyNamed(loadCompanies(jobs, root), company) ?? emptyCompany(company);
  const best = jobs.filter((job) => known.jobs.includes(job.id) && (['best', 'stretch', 'applied'].includes(viewOf(job)) || job.ask_first_person)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  const row = applications.find((entry) => (n ? entry.n === String(Number(n)) : entry.job_id === best?.id));
  if (!row) return best ? { ...best, applied: null } : null;
  return { n: row.n, id: row.job_id, url: row.url, title: row.title, applied: ['ready', 'looked'].includes(row.stage) ? null : row.unsent ? '' : row.applied === row.date ? 'They have applied.' : `They applied on ${dayWords(row.applied)}.` }; // `date` is the day of the study
}

const text = { type: 'string' };
const ASK_SCHEMA = { type: 'object', additionalProperties: false, required: ['message', 'forward', 'over'], properties: { message: text, forward: { type: ['string', 'null'] }, over: { type: 'boolean' } } };

const KIND = {
  view: 'A question about the work, to someone they have never really talked to.', hello: 'A greeting after years without contact, which says why it comes.', talk: 'Asking for a short talk, now that they have answered.',
  ask: 'Asking for a referral.', thanks: 'Thanking them for their answer about the referral.',
};
/** Only a message that asks for the referral, or thanks for it, may name one. */
const REFERS = /^(ask|thanks)$/;
/** They told me to ask for it, so I do, also after years. "He recommended me once" is no such wish. */
const WANTS_REFERRAL = /\b(?:refer|recommend) me\b|\bask\b[^.!?\n]*\breferral\b/i;
const REMINDER_WORDS = 70;

/** Everything they have sent this person, oldest first, with what came back. `answer`: what they said to the last one. */
export function soFar(before, answer) {
  const sent = [];
  for (let draft = before; draft; draft = draft.last) sent.unshift(draft);
  return sent.map((draft, i) => `They wrote on ${draft.sent}:\n${draft.message}\n\nWhat came back: ${(sent[i + 1] ? sent[i + 1].said : answer) || 'no answer.'}`).join('\n\n');
}

/** One message to one person they chose. `how`: how they know each other, in the user's words. Without it I ask for no favour. `last`: "years" when they have not been in touch for that long. `said`: what came back to the last one. `remind`: for silence. */
export async function writeAsk({ company, name, how = '', last = null, n = null, said = '', remind = false }, root = getCallbackRoot(), ask = askClaude) {
  const person = knownAt(employer(company, root), root).find((entry) => entry.name === name);
  if (!person) throw new Error(`${name} is not on your list of people there any more.`);
  const id = idOf(name, company, root);
  const saved = loadAsks(root)[id] ?? null;
  const follows = Boolean(said.trim()) || remind;
  const before = follows ? (saved?.sent ? saved : saved?.last) : null;
  if (follows && !before) throw new Error(`Send ${name} the first message before I write the next one.`);
  const next = before && whatFollows(before);
  if (before && !(remind ? next && !before.reminder : next)) throw new Error(`There is nothing more to ask ${name} for.`);
  const known = before ? before.how : how.trim();
  const step = remind ? stepOf(before) : before ? next.then : !known ? 'view' : (last === 'years' || (!last && person.old)) && !WANTS_REFERRAL.test(known) ? 'hello' : 'ask';
  const which = n ?? before?.n;
  const job = await jobAt(company, which, root);
  const did = didThere((which && loadKit(which, root)) || {}, root);
  const them = hidePrivatePay([whyLooking(root), profileSections(['Claims To Keep Out'], root), knownOf(root), did].filter(Boolean).join('\n\n'), root);
  const facts = theirWords(them);
  const stage = !job ? 'There is no open job there right now.' : `The job: ${job.title} at ${company}. ${job.applied ?? 'They have not applied yet.'}`;
  // With no job in sight they may have written to a friend already (circle.mjs), and this message goes on from there.
  const note = loadCircle(root).find((friend) => personKey(friend.name) === personKey(name))?.draft;
  const talked = before ? soFar(before, said.trim()) : note ? soFar(note.sent ? note : note.last, note.sent ? '' : note.said) : '';
  const prompt = `To: ${person.name}${person.title ? `, ${person.title}` : ''} at ${company}.\nThis message: ${KIND[step]}${remind ? ' It is a reminder, because the last one got no answer.' : ''}\n${stage}\n\n<how_they_know_each_other>\n${known || `Connected on LinkedIn. ${before ? 'They had never talked before these messages.' : 'They have never really talked.'}`}\n</how_they_know_each_other>${talked && `\n\n<so_far>\n${talked}\n</so_far>`}${toWriters(company, root, { n: job?.n, ids: job ? [job.id] : [] })}\n\n<post>\n${(job?.id && loadPost(job.id, root) || '').slice(0, 9000)}\n</post>`;
  const theirs = `${known} ${talked}`;
  const about = { own: `${facts}\n${known}`, said: `${facts} ${theirs} ${stage}`, given: `${facts} ${prompt}`, links: `${theirs} ${did}`, typed: theirs, secret: privatePay(root), company, to: `${job?.title ?? ''} ${name}`, root };
  const written = await ask({
    task: 'message', schema: ASK_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice(root)}\n</their_voice>\n\n<engineer>\n${them}\n</engineer>${neverSay(TEMPLATE, root)}`,
    check: ({ message, forward }) => {
      const all = `${message}\n${forward ?? ''}`;
      return problems(
        isBlank(message) && 'the message is empty. Write it.',
        tooWordy(message, 170),
        !REFERS.test(step) && /\brefer(ral|red|ring)?\b/i.test(all) && `this message is not the one that asks for a referral. ${step === 'view' ? 'They have never really talked, so ask about the work instead.' : 'That waits until they have answered.'}`,
        (step !== 'ask' || remind) && forward && 'only the message that asks for a referral has a `forward`. It must be null.',
        remind && message.split(/\s+/).length > REMINDER_WORDS && 'a reminder is two or three sentences.',
        bannedPhrase(all, [...forbiddenPhrases(root), ...TEMPLATE]), untrue(all, about),
      );
    },
  });
  // They have the link from the first message that spoke of the job.
  const link = job?.url && !remind && /^(view|ask)$/.test(step) && !talked.includes(job.url) ? `\n\n${job.url}` : '';
  const draft = {
    step, reminder: remind, over: Boolean(said.trim()) && written.over, name, company, n: job ? n ?? before?.n ?? null : null, message: `${plainPauses(written.message).trim()}${link}`,
    // What they can paste into the form is still good once they have said yes.
    forward: remind || step === 'thanks' ? (written.over ? null : before.forward) : written.forward && plainPauses(written.forward),
    doubts: toSettle(`${written.message}\n\n${written.forward ?? ''}`, about), how: known, said: remind ? '' : said.trim(), at: new Date().toISOString(), sent: null, last: before,
  };
  keepAsk(id, draft, root);
  return { company };
}

/** The user says it is sent. Someone they really know also joins their contacts, where the engine looks for people who can refer them. */
export async function markSent({ company, name }, root = getCallbackRoot()) {
  const id = idOf(name, company, root);
  const draft = loadAsks(root)[id];
  if (!draft) throw new Error('That message is not here any more. Write a new one.');
  const today = localToday();
  if (!/^(view|talk)$/.test(stepOf(draft))) {
    const contacts = path.join(root, 'data', 'contacts.tsv');
    const before = findContactsByCompany(parseContacts(readText(contacts)).contacts, company).find((entry) => personKey(entry.name) === personKey(name));
    const person = knownAt(employer(company, root), root).find((entry) => entry.name === name);
    await appendContact({ name: before?.name ?? name, company: before?.company ?? company, type: 'internal-referral', title: person?.title, linkedin: person?.link, notes: [before?.notes, `Wrote to them on ${today}`].filter(Boolean).join('. ') }, contacts);
  }
  keepAsk(id, { ...draft, name, company, sent: today }, root);
  return today;
}
