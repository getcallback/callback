/** People who have seen their work, whom they named themselves, and a short note to each, also with no job in sight. One first note at a time, and the person sends each themselves. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { soFar } from './ask.mjs';
import { toSettle, untrue } from './claims.mjs';
import { askClaude } from './claude.mjs';
import { bannedPhrase, flat, guessedPronoun, isBlank, plainPauses, problems, tooWordy } from './grounding.mjs';
import { asOneStep, writeWhole } from './kits.mjs';
import { circleFile, currentEmployers, firstName, loadCircle, moveAsks, oneOf, personKey, STILL_FRESH } from './network.mjs';
import { forbiddenPhrases, hidePrivatePay, neverSay, privatePay, profileSections, readProfile, TEMPLATE, voice, whyLooking } from './person.mjs';
import { list, shape } from './schema.mjs';
import { plus } from './timeline.mjs';
import { knownOf, theirWords, wishes } from './told.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'circle.md');
/** This many are named at a time. More would be a mailing. Whoever a friend names comes on top. */
const AT_MOST = 10;
/** How long a friend gets before the one reminder. No job closes while they think, so it is longer than for a referral. */
const GIVE_A_FRIEND = 7;
const FIRST_WORDS = 120;
const REMINDER_WORDS = 70;

const change = (root, edit) => asOneStep(circleFile(root), () => { const next = edit(loadCircle(root)); writeWhole(circleFile(root), JSON.stringify(next, null, 1)); return next; });
const isThem = (name) => (person) => personKey(person.name) === personKey(name);
const tidy = (text, most) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, most);
const gone = (name) => new Error(`${name} is not on your list any more.`);
const thread = (draft) => (draft?.sent ? draft : draft?.last ?? null);

/** Puts someone on the list, or changes what they said about them. `was`: the name before. */
export function savePerson({ was = '', name, how, company }, root = getCallbackRoot()) {
  const said = { name: tidy(name, 80), how: tidy(how, 300), company: tidy(company, 100) };
  if (!personKey(said.name)) throw new Error('Tell me their name.');
  const old = was && !isThem(was)(said) ? loadCircle(root).find(isThem(was)) : null;
  const saved = change(root, (people) => {
    const before = was ? people.find(isThem(was)) : null;
    if (was && !before) throw gone(was);
    if (people.some((person) => person !== before && isThem(said.name)(person))) throw new Error(`${said.name} is on your list already. If this is somebody else, add their last name.`);
    if (!said.how && !before?.through) throw new Error('Tell me how you know each other. The note starts from that.');
    if (!before && people.filter(({ through }) => !through).length >= AT_MOST) throw new Error('Ten people are enough at a time. Take somebody off the list to add another.');
    const names = [...before?.was ?? [], ...(before ? [before.name] : [])].filter((one) => !isThem(said.name)({ name: one }));
    return before ? people.map((person) => (person === before ? { ...person, ...said, ...((names.length || before.was) && { was: names }) } : person.through === before.name ? { ...person, through: said.name } : person)) : [...people, { ...said, through: null, at: localToday(), draft: null }];
  });
  if (old) moveAsks(old.name, said.name, [...new Set([old.company, said.company])], root);
  return saved;
}

export const removePerson = (name, root = getCallbackRoot()) => change(root, (people) => people.filter((person) => !isThem(name)(person)));

const setDraft = (name, draft, root, more = []) => change(root, (people) => {
  if (!people.some(isThem(name))) throw gone(name);
  return [...people.map((person) => (isThem(name)(person) ? { ...person, draft } : person)), ...more.filter((one) => !people.some(isThem(one.name)))];
});

/** They say it is sent. */
export function markNoteSent(name, root = getCallbackRoot()) {
  const draft = loadCircle(root).find(isThem(name))?.draft;
  if (!draft) throw new Error('That note is not here any more. Write a new one.');
  setDraft(name, { ...draft, sent: draft.sent ?? localToday() }, root);
}

/** A note they would rather not send is thrown away. What they sent before it stays. */
export function leaveNote(name, root = getCallbackRoot()) {
  const draft = loadCircle(root).find(isThem(name))?.draft;
  if (draft && !draft.sent) setDraft(name, draft.last, root);
}

const isFirst = (draft) => draft?.step === 'look' && !draft.reminder;
/** The first note that is written and has not gone out. No other one is written before it has. */
const firstWaiting = (people) => people.find(({ draft }) => isFirst(draft) && !draft.sent) ?? null;
const canRemind = (draft) => Boolean(draft?.sent) && isFirst(draft);
const hadTheirTime = ({ sent }, today) => today >= plus(sent, GIVE_A_FRIEND);

/** The list for the screen. `colleague`: they work where the person works now. `remind`: they have had their time, and no reminder yet. */
export function circle(root = getCallbackRoot(), today = localToday()) {
  const people = loadCircle(root);
  const now = oneOf(currentEmployers(root));
  return {
    first: firstWaiting(people)?.name ?? null,
    people: people.map(({ draft, ...person }) => ({ ...person, colleague: Boolean(person.company) && now(person.company), remind: canRemind(draft) && hadTheirTime(draft, today), draft: draft && { ...draft, last: draft.last ? { sent: draft.last.sent } : null } })),
  };
}

/** Whom I may ask about: a first note or its reminder has had its time, and they said nothing since. */
export const waitingFriends = (root = getCallbackRoot(), today = localToday()) => loadCircle(root).filter(({ draft }) => draft?.sent && draft.step === 'look' && !draft.over && hadTheirTime(draft, today) && today <= plus(draft.sent, STILL_FRESH));

/**
 * The one thing about these people that Today can say: name them, send the note that is ready, or write to the next. Null once a note went out today, and when everybody has one.
 * Somebody at the company they work for now is theirs to pick, so I never put them forward. `acted`: the last day they did something here.
 */
export function friendStep(root = getCallbackRoot(), day = localToday()) {
  const people = loadCircle(root);
  const acted = people.flatMap(({ at, draft }) => [at, draft && localToday(new Date(draft.at)), thread(draft)?.sent]).filter(Boolean).sort().at(-1) ?? null;
  const ready = people.find(({ draft }) => draft && !draft.sent);
  if (ready) return { is: 'ready', person: ready, acted };
  if (people.some(({ draft }) => draft?.sent === day)) return null;
  if (!people.length) return { is: 'name', acted };
  const now = oneOf(currentEmployers(root));
  const next = people.find(({ company, draft }) => !draft && !(company && now(company)));
  return next ? { is: 'write', person: next, acted } : null;
}

const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };
const FIRST_SCHEMA = shape({ subject: text, message: text });
const ANSWER_SCHEMA = shape({ subject: text, message: text, forward: maybe, over: { type: 'boolean' }, jobs: list(5, shape({ company: maybe, title: maybe, url: maybe })), people: list(5, shape({ name: text, company: maybe })) });

/** Whoever and whatever is read out of an answer has to stand in it. `self`: the name of the engineer. */
function notSaid({ jobs, people }, { said, person, self }) {
  const has = (words) => !words || flat(said).includes(flat(words));
  return problems(
    ...jobs.flatMap(({ company, title, url }) => [company, title, url].filter((words) => !has(words) && !(words === company && flat(words) === flat(person.company))).map((words) => `"${words}" in \`jobs\` is not in what came back.`)),
    ...people.flatMap(({ name, company }) => [name, company].filter((words) => !has(words)).map((words) => `"${words}" in \`people\` is not in what came back.`)),
    people.some(({ name }) => [person.name, self].some((one) => one && isThem(name)({ name: one }))) && 'the reader and the engineer do not belong in `people`.',
  );
}

/**
 * One note to one person on the list. `said`: what came back to the last one. `remind`: for silence.
 * Returns the links to the jobs they named, for the list of jobs.
 */
export async function writeNote({ name, said = '', remind = false }, root = getCallbackRoot(), ask = askClaude) {
  const people = loadCircle(root);
  const person = people.find(isThem(name));
  if (!person) throw gone(name);
  const answer = said.trim();
  const before = answer || remind ? thread(person.draft) : null;
  if ((answer || remind) && !before) throw new Error(`Send ${name} the first note before I write the next one.`);
  if (before?.over || (remind && !canRemind(before))) throw new Error(`There is nothing more to ask ${name} for.`);
  if (!before && thread(person.draft)) throw new Error(`You have written to ${name} already. Tell me what they said, and I continue from there.`);
  const other = before ? null : firstWaiting(people);
  if (other && other !== person) throw new Error(`Your note to ${other.name} has not gone out yet. Send that one first, or leave it, and then I write this one.`);
  const met = person.how || `They have never met. ${person.through} gave the engineer this name.`;
  const know = person.how && person.through ? `${person.how}\n${person.through} gave the engineer this name.` : met;
  const kind = remind ? 'A reminder, because the first note got no answer.' : before ? 'The note after they answered.' : person.how ? 'The first note to someone who has seen their work.' : 'The first note to someone they have never met, whose name a friend gave them.';
  const them = hidePrivatePay([whyLooking(root), profileSections(['Claims To Keep Out'], root), knownOf(root)].join('\n\n'), root);
  const facts = theirWords(them);
  const talked = before ? soFar(before, answer) : '';
  const wants = wishes(root);
  const prompt = `To: ${person.name}${person.company ? `, who works at ${person.company} now` : '. Where they work now is not known'}.\nThis note: ${kind}\n\n<how_they_know_each_other>\n${know}\n</how_they_know_each_other>\n\n<what_they_look_for>\n${wants || 'They have not said.'}\n</what_they_look_for>${talked && `\n\n<so_far>\n${talked}\n</so_far>`}`;
  const theirs = `${know} ${talked}`;
  const about = { own: `${facts}\n${know}`, said: `${facts} ${wants} ${theirs}`, given: `${facts} ${prompt}`, links: `${facts} ${theirs}`, typed: `${wants} ${theirs}`, secret: privatePay(root), company: person.company, to: `${person.name} ${person.through ?? ''}`, root };
  const { full_name: self, email, linkedin } = readProfile(root).candidate ?? {};
  const written = await ask({
    task: 'message', schema: before && !remind ? ANSWER_SCHEMA : FIRST_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\n\n<their_voice>\n${voice(root)}\n</their_voice>\n\n<engineer>\n${them}\n</engineer>${neverSay(TEMPLATE, root)}`,
    check: ({ subject, message, forward = null, jobs = [], people: named = [] }) => {
      const all = `${subject}\n${message}\n\n${forward ?? ''}`;
      const words = message.split(/\s+/).length;
      return problems(
        isBlank(message) && 'the message is empty. Write it.',
        tooWordy(message, 170),
        (!before || remind) && (message.match(/[?？؟]/g) ?? []).length > 1 && 'it asks more than one thing. Keep the one question that is easiest to answer.',
        !before && /\brefer(?:ral|red|ring)?\b/i.test(all) && 'the first note asks for no referral. That waits until they have answered.',
        !before && words > FIRST_WORDS && `it has ${words} words. A first note fits on one screen, in ${FIRST_WORDS} words at most.`,
        remind && words > REMINDER_WORDS && 'a reminder is two or three sentences.',
        notSaid({ jobs, people: named }, { said: answer, person, self }),
        bannedPhrase(all, [...forbiddenPhrases(root), ...TEMPLATE]), guessedPronoun(all, about.given), untrue(all, about),
      );
    },
  });
  const { forward = null, over = false, jobs = [], people: named = [] } = written;
  // Whoever gets these lines has never heard of them, and answers only when the lines say where.
  const reach = [email, linkedin?.replace(/^(?:https?:\/\/)?(?:www\.)?|\/$/gi, '')].filter(Boolean).join(', ');
  const draft = {
    step: remind || !before ? 'look' : 'answer', reminder: remind, over, subject: plainPauses(written.subject), message: plainPauses(written.message).trim(), forward: over || !forward ? null : [plainPauses(forward).trim(), reach].filter(Boolean).join('\n'),
    doubts: toSettle(`${written.message}\n\n${forward ?? ''}`, about), said: answer, jobs, people: named.map((one) => one.name), at: new Date().toISOString(), sent: null, last: before,
  };
  // A name becomes the next person. What the friend said about them stays with the friend.
  setDraft(name, draft, root, named.map((one) => ({ name: tidy(one.name, 80), how: '', company: tidy(one.company, 100), through: person.name, at: localToday(), draft: null })));
  const had = new Set((person.draft?.jobs ?? []).map(({ url }) => url));
  return { friend: person.name, links: jobs.map(({ url }) => url).filter((url) => /^https?:\/\//.test(url ?? '') && !had.has(url)) };
}

/** "Noor", or the whole name when it does not read like a first name. */
export const shortName = (name) => firstName(name) ?? name;
