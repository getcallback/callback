/**
 * The first meeting between a new person and their agent: their CV, a short talk, and one job ready.
 *
 * It is one file, data/first-meeting.json, saved at every step, so a closed window loses nothing.
 * What was said is kept as it was said. The facts are worked out from it here, each time they are
 * needed. When they agree with the last page, `settle` hands everything to the engine's own files.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot, getProfilePath, resolveTrackerPath, resolveTrackerPathForWrite } from '../engine/path-resolver.mjs';
import { NEW_TRACKER_CONTENT } from '../engine/tracker-parse.mjs';
import { homeCurrency, moneyIn, moneyOf, readPay, sayMoney } from '../web/src/lib/money.mjs';
import { setField } from '../web/src/lib/you/notes.mjs';
import { answersFor, contactFrom, isNew, longDate, notesFor, officeWords, placeName, readForm, RIGHTS, rightWords, rulesFor, TOLD, TRACKS } from '../web/src/lib/you/start.mjs';
import { avoidCompany } from './companies.mjs';
import { inHistory } from './contact.mjs';
import { addEmployers } from './employers.mjs';
import { approveFirstCv, DOUBTS_SELF } from './grow.mjs';
import { flat, newWording } from './grounding.mjs';
import { mark, viewSession } from './interview.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { marketOf } from './market.mjs';
import { withMore } from './person.mjs';
import { answerVisa } from './sponsor.mjs';
import { keepKinds } from './wishes.mjs';
import { addWork, startWorker, TRY_AGAIN_MS, waitFor } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const fileOf = (root) => path.join(root, 'data', 'first-meeting.json');
/** Both parts of the search for the first job, so the second waits for the first. */
const FIRST = 'first job';

/** How long the first job stays on the start page before that page only says they are set up. */
const NEW_FOR_MS = 2 * 864e5;
// shortcut: the best 100 employers of up to 349, because every match is read with their Claude account. "Look at more companies" in Settings has the rest.
const BEST_EMPLOYERS = 100;

/* The file */

export const loadMeeting = (root = getCallbackRoot()) => readJson(fileOf(root));

/** Read, change and write as one step: the app and two answers from Claude write this file. `edit` gets null before the first word. */
export async function change(edit, root = getCallbackRoot()) {
  const file = fileOf(root);
  const lock = await acquireDirLock(`${file}.lock`, { timeoutMs: 5_000, retryMs: 20, staleMs: 30_000, createParent: true });
  try {
    const before = loadMeeting(root);
    const changes = edit(before);
    if (!changes) return before;
    const after = { ...before, ...changes };
    writeWhole(file, JSON.stringify(after, null, 1));
    return after;
  } finally {
    releaseOrWarn(lock);
  }
}

/** Someone who has both of these did all this before, here or in the engine itself. */
const isSettled = (root = getCallbackRoot()) => existsSync(getProfilePath(root)) && existsSync(path.join(root, 'portals.yml'));

/** A step runs in its own process, so it finishes even if the window is closed. @param {string[]} names see first-ai.mjs */
export async function startSteps(names, root = getCallbackRoot()) {
  const log = openSync(path.join(root, 'data', 'first-meeting.log'), 'a');
  const child = spawn(process.execPath, [path.join(HERE, 'first-ai.mjs'), ...names], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root }, detached: true, stdio: ['ignore', log, log] });
  child.unref();
  return change((m) => ({ working: { ...m.working, ...Object.fromEntries(names.map((name) => [name, { ...m.working[name], ...mark(child.pid) }])) }, problems: { ...m.problems, ...Object.fromEntries(names.map((name) => [name, null])) } }), root);
}

/** The steps to start again by myself: one that a stop cut off, once, and one the account ran out for: a short question they sit and wait for, so I ask every few minutes. */
function cutOff(m) {
  if (!m || m.done) return [];
  const { working } = viewSession(m);
  return [...Object.keys(m.working).filter((name) => m.working[name] && !working[name] && !m.working[name].again),
    ...Object.entries(m.problems).filter(([name, problem]) => problem?.limit && !m.working[name] && Date.now() - Date.parse(problem.at) > Math.min(TRY_AGAIN_MS, waitFor(problem.resets, new Date(problem.at)))).map(([name]) => name)];
}

/** Carry on with the first meeting where a stop or a used-up account left it. */
export async function resumeMeeting(root = getCallbackRoot(), start = startSteps) {
  if (!cutOff(loadMeeting(root)).length) return;
  let names = [];
  // Taken under the lock, so two pages that ask at once do not both start it.
  await change((m) => { names = cutOff(m); return names.length ? { working: { ...m.working, ...Object.fromEntries(names.map((name) => [name, { ...mark(process.pid), again: true }])) } } : null; }, root);
  if (names.length) await start(names, root);
}

/* The talk */

const pick = (value, name = value, about = '') => ({ value, name, about });
/** What a question their CV raises is about. The first job needs no reason for moving or for a gap, so those two are asked days later, on Today (questions.mjs). */
export const KINDS = Object.freeze({ leaving: 'Why you would move', more: 'What you want more of', proof: 'A result', gap: 'A gap', companies: 'The company' });
const CAN_WAIT = ['leaving', 'gap'];

const trackName = (id) => TRACKS.find((track) => track.id === id)?.name;

/** What each question's ticks say, in the shape Claude gives what they typed. */
function ticked(id, picked, country) {
  const after = (prefix) => picked.filter((value) => value.startsWith(prefix)).map((value) => value.slice(prefix.length));
  if (id === 'work') return { work: picked.filter(trackName), own: after('own:')[0] ? { role: after('own:')[0], titles: [] } : null };
  if (id === 'where') return picked.length ? { remote: picked.includes('remote'), cities: after('city:') } : {};
  if (id === 'pay') return { goal: picked[0] };
  if (id === 'lowest') return { floor: picked[0] };
  if (id === 'never') return { rules: picked.filter((value) => !value.startsWith('avoid:')), avoid: after('avoid:') };
  return { country };
}

/** The answer was too vague, and the second question about it is still open. */
const waitsForMore = (answers, id) => Boolean(answers[id]?.read?.follow_up && !answers[`${id}+`]);

const joinLists = (a = [], b = []) => [...new Set([...a, ...b])];

/** An answer in their own words, without the part that holds their pay: these words go into notes that every writer reads. */
function withoutPay({ said, read }) {
  const pay = [read?.goal, read?.floor, read?.current].filter(Boolean).map(flat);
  if (!pay.length) return said;
  const [parts, breaks] = [0, 1].map((odd) => said.split(/([.;!?,]\s+|\n+|\s+(?:and|but)\s+)/i).filter((_, i) => i % 2 === odd));
  // A figure that runs over two parts is in neither of them, so then nothing is kept.
  if (pay.some((words) => !parts.some((part) => flat(part).includes(words)))) return '';
  return parts.reduce((kept, part, i) => (pay.some((words) => flat(part).includes(words)) ? kept : `${kept}${kept && breaks[i - 1]}${part}`), '').trim();
}

/** What the CV says about working where they live. Engineers from abroad are rare in India, and their CV says so. Anywhere else a silent CV proves nothing. */
const homeRight = (intro, country) => (country !== intro?.country ? null : intro.permit?.right ?? (country === 'India' ? 'free' : null));
/** Only there is the answer taken as given, and shown with the rest for them to agree to. */
const plainlyFree = (intro, country) => country === 'India' && homeRight(intro, country) === 'free';

/**
 * Everything said so far as facts. An answer to the question itself counts before a mention made
 * elsewhere, and a second answer to the same question counts before the first.
 */
/** The pay in their answer, for a year. Null when there is none, or when I cannot tell what it comes to. */
const payIn = (words, country) => { const pay = words ? readPay(words, { home: homeCurrency(country), own: true }) : null; return pay?.low ? pay : null; };
/** Is the first pay under the second one? */
const under = (pay, other, country) => { const [a, b] = [pay, other].map((words) => payIn(words, country)); return Boolean(a && b && a.currency === b.currency && a.low < b.low); };

export function factsOf(m) {
  const { intro = null, details = {} } = m;
  const answers = m.answers ?? {};
  const contact = { ...contactFrom(m.cv?.markdown ?? ''), ...details.contact };
  const said = (id) => {
    const a = answers[id];
    if (!a || a.skipped) return null;
    const boxes = ticked(id.replace(/\+$/, ''), a.picked ?? []);
    const read = a.read ?? {};
    // "Not remote" in their own words counts more than a box I had ticked for them.
    return { ...read, ...Object.fromEntries(Object.entries(boxes).filter(([, value]) => value !== undefined && value !== null)),
      ...(boxes.work && { work: joinLists(boxes.work, read.work), own: boxes.own ?? read.own ?? null }),
      ...(boxes.cities && { cities: joinLists(boxes.cities, read.cities), remote: read.remote ?? boxes.remote }),
      ...(boxes.rules && { rules: joinLists(boxes.rules, read.rules), avoid: joinLists(boxes.avoid, read.avoid) }) };
  };
  const others = Object.keys(answers).sort((a, b) => answers[b].at.localeCompare(answers[a].at));
  /** The first answer that says something about it, the question's own ones first. */
  const first = (own, has) => [`${own}+`, own, ...others].map(said).find((a) => a && has(a)) ?? null;
  const all = (key) => [...new Set(Object.keys(answers).flatMap((id) => said(id)?.[key] ?? []))];

  const country = details.country || first('where', (a) => a.country)?.country || intro?.country || '';
  const work = first('work', (a) => a.work?.length || a.own);
  // Asked, and still no place to go by: remote, or an office where they live. The last page shows it.
  const where = first('where', (a) => a.remote === true || a.cities?.length) ?? (answers.where && !waitsForMore(answers, 'where') ? { remote: said('where')?.remote !== false, cities: intro?.city ? [intro.city] : [] } : null);
  // Every country they would work in, with what they said about a permit there. Without an answer it is null, and never guessed.
  const atHome = where?.remote || where?.cities?.some((city) => [country, intro?.city, ...(intro?.cities ?? [])].includes(city));
  const countries = [...new Set([...(atHome && country ? [country] : []), ...all('countries')])];
  const permits = Object.fromEntries(countries.map((name) => { const a = answers[`permit:${name}`]; return [name, a ? a.picked[0] ?? null : plainlyFree(intro, name) ? 'free' : null]; }));
  const inWords = (id) => { const words = answers[id]?.said ? withoutPay(answers[id]) : ''; return words ? [{ words, on: answers[id].on }] : []; };
  const pay = (own, key) => { const a = first(own, (x) => x[key]); return a ? payIn(a[key], country)?.words ?? a[key] : ''; };
  const told = (kind) => (intro?.questions ?? []).flatMap((q, i) => {
    const words = [answers[`own${i + 1}`], answers[`own${i + 1}+`]].filter((a) => a && !a.skipped).map((a) => a.said || a.picked?.[0]).filter(Boolean).join(' ');
    return q.kind === kind && words ? [{ words, on: answers[`own${i + 1}`].on, ask: q.ask, name: q.name, about: q.about }] : [];
  });
  let [goal, floor] = [pay('pay', 'goal'), pay('lowest', 'floor')];
  // I cannot ask for less than the lowest they take, so what they said last counts for both. The last page shows it.
  if (answers.lowest && under(goal, floor, country)) { if (answers.lowest.at > (answers.pay?.at ?? '')) goal = floor; else floor = goal; }
  // "55 at home, or 45k dollars for a job abroad" is two figures, and only one of them can be asked for by itself.
  const aboutPay = answers.pay?.skipped ? '' : answers.pay?.said ?? '';
  const payWords = moneyIn(aboutPay, homeCurrency(country)).filter((one) => one.sign || one.unit).length > ['goal', 'floor', 'current'].filter((key) => answers.pay?.read?.[key]).length ? aboutPay : '';
  // How long they need, or from when they can start. The last page and their own words come before what the CV says.
  const when = details.notice != null || details.start ? details : first('', (a) => typeof a.notice === 'number' || a.start) ?? { start: intro?.start };
  return {
    contact, country, years: details.years ?? intro?.years ?? null, doctorate: intro?.doctorate ?? null,
    tracks: work?.work ?? [], own: work?.own ?? null, remote: where?.remote === true, cities: where?.cities ?? [], permits, office: first('where', (a) => a.office_days)?.office_days ?? null,
    permitEnds: /^(?:open|tied)$/.test(permits[country]) ? first(`permit:${country}`, (a) => a.permit_ends)?.permit_ends.on ?? null : null,
    goal, payWords, floor, current: details.current ? payIn(details.current, country)?.words ?? details.current : pay('', 'current'),
    rules: all('rules'), avoid: all('avoid'), notice: when.start ? null : when.notice ?? null, start: when.start || '',
    // Their own words about places hold more than a list of cities does ("Berlin only if it is great").
    wish: inWords('work'), place: ['where', 'where+'].flatMap(inWords),
    told: Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, told(kind)])),
  };
}

/** A figure in the words I ask with. Without "fixed", an employer in India takes one for the whole package. */
const figure = (amount, currency, covers) => `${sayMoney(amount, currency)}${covers === 'fixed' ? ' fixed' : ''}`;
/** Round figures at these shares of a pay they gave. */
const shares = ({ low: amount, currency, covers }, parts) => { const step = currency === 'INR' ? 1e5 : 1e3; return [...new Set(parts.map((share) => figure(Math.round((amount * share) / step) * step, currency, covers)))]; };
/** One of my guesses, in the words I offer it with. */
export const payGuess = (amount, country) => { const currency = homeCurrency(country); return figure(amount, currency, currency === 'INR' && 'fixed'); };
/** Three figures at and under the pay they asked for. */
const lowestPicks = (goal) => (goal ? shares(goal, [1, 0.9, 0.8]) : []).map((words, i) => pick(words, i ? words : `${words}, no less`));
/** My guesses for their years and place, never one under the lowest they would take. */
function payPicks(guesses, lowest, country) {
  const currency = homeCurrency(country);
  // A guess in money I have no name for would stand there as dollars.
  const over = (moneyOf(country) ? guesses : []).filter((amount) => !lowest || (lowest.currency === currency && amount >= lowest.low));
  return over.length || !lowest ? { options: over.map((amount) => pick(payGuess(amount, country))), hint: !over.length ? '' : `This is my own guess, of what good employers${country ? ` in ${placeName(country)}` : ''} pay for work and experience like yours. It is not a survey.` }
    : { options: shares(lowest, [1.1, 1.2, 1.3]).map((words) => pick(words)), hint: 'These are a little above the lowest you would take.' };
}

/** What a limit rules out, without the "No" it starts with in their files: "six-day weeks". */
const ruledOut = (rule) => rule.replace(/^No (?=\S)/, '');
const capital = (words) => words && words[0].toUpperCase() + words.slice(1);

/** The questions of this meeting, in order. One answered in passing is `known`: it is not asked, and what I took from it can still be changed. */
export function questionsOf(m) {
  const { intro } = m;
  if (!intro) return [];
  const answers = m.answers ?? {};
  const facts = factsOf(m);
  const home = facts.country;
  const cities = joinLists(facts.cities, intro.cities);
  const [goal, floor] = [facts.goal, facts.floor].map((words) => payIn(words, home));
  // Asking for less than the lowest they gave: one of the two has to change.
  const crossed = under(facts.goal, facts.floor, home);
  // Someone paid too little asks for too little. The guesses are for their years and place, so they hear it once, here, and the choice stays theirs.
  const least = Math.min(...intro.pay);
  const tooLittle = goal?.currency === moneyOf(home) && goal.low < least ? `You said ${facts.goal}. For your years and place I guessed ${figure(least, goal.currency, goal.currency === 'INR' && 'fixed')} or more, so you may be asking for too little. Go back if you want to change that. ` : '';
  const guesses = payPicks(intro.pay, floor, home);
  // The example is one of the figures beside it. One from another stage of a career tells someone new that this is not for them.
  const example = guesses.options[0]?.name ?? (homeCurrency(home) === 'INR' ? (isNew(facts) ? '8 LPA' : '45 LPA') : sayMoney(isNew(facts) ? 50_000 : 95_000, homeCurrency(home)));
  const list = [
    { id: 'work', name: 'Work', many: true, ask: 'What work should I look for?', why: 'I ticked what I see in your CV. Change it, or say it in your own words.', box: 'Something else, or more exactly',
      options: [...(intro.own ? [pick(`own:${intro.own.role}`, intro.own.role)] : []), ...[...TRACKS].sort((a, b) => rank(intro.tracks, a.id) - rank(intro.tracks, b.id)).map((t) => pick(t.id, t.name, t.about))],
      suggested: [...(intro.own ? [`own:${intro.own.role}`] : []), ...intro.tracks.slice(0, intro.own ? 1 : 2)], needed: !intro.tracks.length && !intro.own },
    { id: 'where', name: 'Where', many: true, ask: 'Where do you want to work?', why: 'Pick all you would say yes to. I start looking as soon as I know this. The first search downloads about 30 MB, and the full one after it about 100 MB.', box: 'Remote, or Berlin if it is great',
      options: [pick('remote', home ? `Remote, from ${placeName(home)}` : 'Remote'), ...cities.map((city) => pick(`city:${city}`, placeName(city))), ...(home && !cities.includes(home) ? [pick(`city:${home}`, `Anywhere in ${placeName(home)}`)] : [])],
      suggested: ['remote', ...(intro.city ? [`city:${intro.city}`] : [])], needed: !home },
    ...Object.keys(facts.permits).map((country) => {
      const right = country === home ? homeRight(intro, home) : null;
      return { id: `permit:${country}`, name: 'Work permit', ask: `Do you need a work permit in ${placeName(country)}?`, box: '', options: RIGHTS.map(({ id, name }) => pick(id, name)), suggested: right ? [right] : [], needed: false,
        why: `${right && intro.permit ? `${flat(m.source).includes(flat(intro.permit.quote)) ? 'Your CV says' : 'You told me'} “${intro.permit.quote}”, so I ticked what usually goes with that. ` : ''}Forms ask this, and only you know. A citizen or a permanent resident needs none.` };
    }),
    ...intro.questions.flatMap((q, i) => (CAN_WAIT.includes(q.kind) ? [] : [{ id: `own${i + 1}`, name: q.name || KINDS[q.kind], ask: q.ask, why: q.why, box: 'In your own words', options: q.options.map((o) => pick(o)), suggested: [], needed: false }])),
    { id: 'pay', name: 'Pay', ask: 'What pay should I ask for?', why: `For a year, before tax${home === 'India' ? ', and say if you mean fixed pay, the part without bonus or stock' : ''}. I write this when an application asks what you expect.`, box: example,
      ...guesses, suggested: [], needed: false },
    { id: 'lowest', name: 'Lowest', ask: 'What is the lowest you would take?', why: crossed ? `You said ${facts.floor} before, and that is more than the pay you want me to ask for.` : `${tooLittle}I skip jobs that pay less${tooLittle ? ' than the lowest' : ''}. I never write this in an application.`, box: goal ? 'Another number' : example, options: lowestPicks(goal), suggested: [], needed: false },
    { id: 'never', name: 'Never', many: true, ask: 'Which jobs should I never show you?', why: 'I skip jobs like these.', box: 'Anything else you do not want',
      options: [...(intro.employer ? [pick(`avoid:${intro.employer}`, `Jobs at ${intro.employer}, where you work now`)] : []), ...rulesFor(home).map((rule) => pick(rule, capital(ruledOut(rule))))], suggested: intro.employer ? [`avoid:${intro.employer}`] : [], needed: false },
  ];
  const known = { where: facts.remote || facts.cities.length > 0, pay: Boolean(facts.goal), lowest: Boolean(facts.floor) && !crossed, ...Object.fromEntries(Object.entries(facts.permits).map(([country, right]) => [`permit:${country}`, right === 'free'])) };
  // Without a pay to ask for, the lowest is only shown when they gave one.
  return list.filter((q) => q.id !== 'lowest' || answers.lowest || facts.floor || !answers.pay?.skipped).flatMap((q) => {
    const more = answers[q.id]?.read?.follow_up;
    // A second question about one answer, never a third. It goes when the answer has come up since.
    const second = more && (answers[`${q.id}+`] || !(known[q.id] && q.id !== 'work'))
      ? [{ id: `${q.id}+`, name: q.name, follows: true, ask: more.ask, why: '', box: 'In your own words', options: more.options.map((o) => pick(o)), suggested: [], needed: q.needed && !home }] : [];
    return [{ ...q, known: Boolean(!answers[q.id] && known[q.id]) }, ...second];
  });
}

const rank = (order, id) => (order.includes(id) ? order.indexOf(id) : order.length);

const workWords = (facts) => [facts.own?.role, ...facts.tracks.map(trackName)].filter(Boolean).join(', ');
export const placeWords = ({ remote, cities, country, office }) => [[remote && (country ? `Remote from ${placeName(country)}` : 'Remote'), cities.length && cities.map((city) => (city === country ? `anywhere in ${placeName(country)}` : placeName(city))).join(' or ')].filter(Boolean).join(', or '), office && officeWords(office)].filter(Boolean).join(', ');

/** What I understood from one answer, for the notes above the question. */
function rowWords(m, id, facts = factsOf(m)) {
  const answer = m.answers?.[id];
  const [, country] = id.split('permit:');
  if (country) return `${rightWords({ where: placeName(country), ...RIGHTS.find((right) => right.id === facts.permits[country]) })}${facts.permitEnds && country === facts.country ? ` Its last day is ${longDate(facts.permitEnds)}.` : ''}`;
  if (answer?.skipped) return { work: workWords(facts) || 'From your CV', pay: 'Not decided yet', lowest: 'Not given', never: 'Nothing' }[id] ?? 'Skipped';
  // Not understood yet, so their own words stand beside what they ticked.
  if (answer?.said && !answer.read) return [...questionsOf(m).find((q) => q.id === id).options.filter(({ value }) => answer.picked.includes(value)).map(({ name }) => name), answer.said].join(', ');
  const words = { work: [workWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), where: [placeWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), pay: facts.payWords ? `${facts.goal}. You said: “${facts.payWords}”` : facts.goal, lowest: facts.floor, never: capital([...facts.avoid.map((name) => `jobs at ${name}`), ...facts.rules.map(ruledOut)].join(', ')) }[id];
  const told = [answer, m.answers[`${id}+`]].filter((a) => a && !a.skipped).map((a) => a.read?.note || a.said || (a.picked ?? []).join(', ')).filter(Boolean);
  return words || told.join('. ') || (answer ? 'Nothing' : '');
}

/** The ticks of an answer, with those for what I understood from the words beside them. "Not remote" takes that tick away. */
const ticksOf = ({ picked, read }) => [...new Set([...picked, ...(read?.work ?? []), ...(read?.remote ? ['remote'] : []), ...(read?.cities ?? []).map((city) => `city:${city}`)])].filter((value) => value !== 'remote' || read?.remote !== false);

/** Is there more in this answer than the ticks and a plain figure? Then Claude reads it. */
const needsReading = (id, said, country) => {
  if (!said) return false;
  if (id !== 'pay' && id !== 'lowest') return true;
  const pay = payIn(said, country);
  return !pay || /\d/.test(pay.rest) || pay.rest.split(/\s+/).filter((word) => /[a-z]{4,}/i.test(word) && !/^(fixed|base|about|around|year|yearly|month|monthly|annual|euros?|dollars|gross|total)$/i.test(word)).length > 0;
};

/** Keep an answer as it was given. Returns the steps Claude has to take to understand it. `from`: when the answer their window started from was given. A later one, from another window, is not written over unseen. */
export async function saveAnswer({ id, skipped = false, from, ...given }, root = getCallbackRoot()) {
  let steps = [];
  await change((m) => {
    const question = questionsOf(m).find((q) => q.id === id);
    if (!question) throw new Error('That question is no longer open.');
    let { picked = [], said = '' } = given;
    const before = m.answers[id];
    if (from !== undefined && (before?.at ?? null) !== from && JSON.stringify([before?.picked, before?.said]) !== JSON.stringify([picked, said])) {
      const now = rowWords(m, id);
      throw Object.assign(new Error(`You answered this somewhere else too: “${now}”. I kept that one. To have the answer you gave here instead, press the button again.`), { now });
    }
    // The answers to a second question are plain words, so a tapped one is read like a typed one.
    if (question.follows) [picked, said] = [[], [...picked, said].filter(Boolean).join('. ')];
    if (skipped && question.needed) throw new Error('I cannot start looking without this one.');
    if (!skipped && question.needed && !said && !picked.length) throw new Error('I cannot start looking without this one.');
    const { country } = factsOf(m);
    steps = !skipped && needsReading(id, said, country) ? [`answer:${id}`] : [];
    const own = id === 'pay' ? { goal: said } : id === 'lowest' ? { floor: said } : null;
    // Nothing ticked under work or place, and nothing said, is the same as going by the CV.
    const empty = !said && !picked.length;
    const byCv = ((skipped || empty) && (id === 'work' || id === 'where')) || (skipped && id === 'never') ? question.suggested : null;
    const answer = { picked: byCv ?? picked, said, skipped: (skipped || empty) && !byCv, at: new Date().toISOString(), on: localToday(), read: said && !steps.length ? own : null };
    const rest = { ...m.answers };
    delete rest[`${id}+`]; // it followed from the old answer
    return { answers: { ...rest, [id]: answer }, problems: { ...m.problems, [`answer:${id}`]: null } };
  }, root);
  return steps;
}

/* What the app shows */

const COPY = ['copy', 'introduce'];

/** Where the meeting is, for the screen. Nothing here is kept: it is worked out from the file each time. */
export function viewMeeting(root = getCallbackRoot()) {
  const m = loadMeeting(root);
  if (!m || (m.done && Date.now() - Date.parse(m.done) > NEW_FOR_MS)) return { moment: isSettled(root) ? 'settled' : 'cv', found: existsSync(path.join(root, 'cv.md')) };
  const { working, problems } = viewSession(m);
  const facts = factsOf(m);
  const questions = questionsOf(m).map((q) => {
    const answer = m.answers[q.id];
    const known = { where: { picked: [...(facts.remote ? ['remote'] : []), ...facts.cities.map((city) => `city:${city}`)] }, pay: { said: facts.goal }, lowest: { said: facts.floor } }[q.known && q.id] ?? (q.known && { picked: q.suggested });
    return { ...q, answered: Boolean(answer) || q.known, at: answer?.at ?? null, picked: [], said: '', ...known, ...(answer && { picked: ticksOf(answer), said: answer.said }), words: rowWords(m, q.id, facts), pending: Boolean(working[`answer:${q.id}`]), problem: problems[`answer:${q.id}`]?.message ?? null, limit: Boolean(problems[`answer:${q.id}`]?.limit) };
  });
  const open = questions.some((q) => !q.answered);
  const moment = m.done ? 'job' : !m.cv || !m.intro ? 'reading' : !m.agreed ? 'introduction' : open ? 'talk' : 'plan';
  const missing = [!facts.contact.full_name && 'name', !/^\S+@\S+\.\S+$/.test(facts.contact.email) && 'email', !facts.country && 'country', facts.years === null && 'years'].filter(Boolean);
  return {
    moment, first: m.first, file: m.file, count: m.words, copied: Boolean(m.cv), introduced: Boolean(m.intro),
    reading: COPY.some((step) => working[step]), problem: COPY.map((step) => problems[step]).find(Boolean) ?? null,
    cv: m.cv, intro: m.intro && { text: m.intro.text, proof: m.intro.proof, unsure: m.intro.unsure }, questions,
    facts: { contact: facts.contact, country: facts.country, years: facts.years, doctorate: facts.doctorate, current: facts.current, notice: facts.notice, start: facts.start }, missing, market: KNOWS[marketIn(facts.country)] ?? null,
  };
}

/* Their files */

/** What the engine's rules for a country's job market cover (agent/market.mjs), in a sentence for the person. */
const KNOWS = {
  'modes/in': 'I know how pay, notice periods and bonds work in India.',
  'modes/at': 'I know how the 14 salaries, the trial month and all-in contracts work in Austria.',
  'modes/sg': 'I know how work passes, CPF and monthly pay work in Singapore.',
};
const marketIn = (country) => marketOf({ location: { country } });

const EMPTY_LIST = '# Pipeline — Pending URLs\n\n## Pending\n\n## Processed\n';
const putNew = (root, file, text) => {
  const full = path.join(root, file);
  if (existsSync(full)) return;
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text, { flag: 'wx' });
};

/** The facts in the shape both writers take. @returns {{ want?: object, error?: string }} */
export function wantOf(m, timezone = 'UTC') {
  const facts = factsOf(m);
  const { contact, told } = facts;
  // "In 1 month", from someone with no job to leave, is a start and no notice period.
  const later = !m.intro?.employer && facts.notice > 0 && (facts.notice === 30 ? '1 month after an offer' : `${facts.notice} days after an offer`);
  return readForm({
    name: contact.full_name, email: contact.email, phone: contact.phone, linkedin: contact.linkedin, github: contact.github, portfolio: contact.portfolio_url, location: contact.location,
    country: facts.country, permits: facts.permits, permitEnds: facts.permitEnds, cities: facts.cities, remote: facts.remote, timezone, tracks: facts.tracks, own: facts.own, years: facts.years ?? '', doctorate: facts.doctorate,
    goal: facts.goal, payWords: facts.payWords, floor: facts.floor, current: facts.current, notice: later ? null : facts.notice, start: later || facts.start, office: facts.office, rules: facts.rules,
    more: [...facts.wish, ...told.more], companies: told.companies, place: facts.place, proof: m.intro?.proof,
  });
}

/** The results they told me. "Not sure exactly" is said to me, and what follows it is for an employer: "around 6,000 to 7,000". */
const resultsOf = (m) => factsOf(m).told.proof.map((p) => ({ ...p, words: p.words.split(/(?<=[,.;])\s+/).filter((part) => !DOUBTS_SELF.test(part) || /\d/.test(part)).join(' ').replace(/[\s,;]+$/, '') })).filter(({ words }) => words);

/** Write one person's setup into a folder, through the engine's own writer. A file that is already there is left alone. */
export async function writeSetup(root, m, want) {
  putNew(root, 'cv.md', `${m.cv.markdown.trim()}\n`);
  const { profile, brief } = notesFor(want);
  putNew(root, 'modes/_profile.md', profile);
  putNew(root, 'modes/_brief.md', brief);
  putNew(root, 'data/pipeline.md', EMPTY_LIST);
  // A result they told me is theirs to use on a CV, in a letter and in an interview.
  const proof = resultsOf(m);
  if (proof.length) putNew(root, 'article-digest.md', `# Results they told their agent\n\n${proof.map((p) => `## ${p.name} -- said by them on ${p.on}\n\nAsked: ${p.ask}\n\n- ${withMore(p.about, p.words)}`).join('\n\n')}\n`);
  const [hadProfile, hadList] = ['config/profile.yml', 'portals.yml'].map((name) => existsSync(path.join(root, name)));
  const writing = run(process.execPath, [path.join(HERE, '..', 'engine/onboard-write.mjs'), '--answers', '-', '--target', root], { env: { ...process.env, CALLBACK_ROOT: root } });
  writing.child.stdin.end(JSON.stringify(answersFor(want)));
  await writing;
  const list = path.join(root, 'portals.yml');
  if (!hadList) writeWhole(list, keepKinds(readFileSync(list, 'utf8'), m.cv.markdown));
  if (hadProfile) return;
  // What the writer does not ask for. The template says 30 days for everyone: say theirs, or nothing.
  const file = getProfilePath(root);
  const text = readFileSync(file, 'utf8').replace(/^ {2}notice_period_days: .*$/m, want.notice === null ? '  # notice_period_days: 30' : `  notice_period_days: ${want.notice}`);
  const market = marketIn(want.country);
  const permits = Object.entries(want.permits).filter(([, right]) => right).reduce((place, [country, right]) => answerVisa(place, country, right), { authorized_in: [], needs_visa_in: [], needs_sponsorship: false });
  const fields = [...(market ? [['language', 'modes_dir', market]] : []), ...Object.entries(permits).map(([name, value]) => ['location', name, value]), ...(want.permitEnds ? [['location', 'permit_ends', want.permitEnds]] : []), ...(want.doctorate !== null ? [['candidate', 'doctoral_years', want.doctorate]] : []), ...(want.start ? [['cover_letter', 'start_from', want.start]] : [])];
  writeWhole(file, fields.reduce((made, [section, name, value]) => setField(made, section, name, value), text));
}

/** What they put right about themselves on the last page goes on the CV too. So does what they told me about a line of it, when they had no CV and I wrote this one for them. */
function theirCv(m) {
  const cv = Object.entries(m.details?.contact ?? {}).reduce((text, [key, value]) => inHistory(text, key === 'full_name' ? 'name' : key, value), m.cv.markdown);
  if (m.file !== TOLD) return cv;
  const lines = cv.split('\n');
  for (const result of resultsOf(m)) {
    const at = !result.about ? -1 : lines.findIndex((line) => /^[-*] /.test(line) && !newWording([result.about], [line], 0).length);
    if (at >= 0) lines[at] = lines[at].match(/^[\s•*-]*/)[0] + withMore(lines[at], result.words);
  }
  return lines.join('\n');
}

/** They agree with the last page: hand everything to the files the engine reads, and go and find the job. */
export async function settle({ timezone = 'UTC', start = startWorker } = {}, root = getCallbackRoot()) {
  const said = loadMeeting(root);
  if (!said?.cv || !said.agreed) throw new Error('Give me your CV first.');
  if (said.done) return said;
  const m = { ...said, cv: { ...said.cv, markdown: theirCv(said) } };
  const { want, error } = wantOf(m, timezone);
  if (!want) throw new Error(error);
  await writeSetup(root, m, want);
  // The house rules, the voice guide and the tracker start as the engine's own.
  for (const [file, template] of [['modes/_custom.md', 'modes/_custom.template.md'], ['voice-dna.md', 'templates/voice-dna.template.md']]) putNew(root, file, readFileSync(path.join(HERE, '..', template), 'utf8'));
  if (!existsSync(resolveTrackerPath(root))) putNew(root, path.relative(root, resolveTrackerPathForWrite(root)), NEW_TRACKER_CONTENT);
  for (const name of factsOf(m).avoid) await avoidCompany(name, root);
  const { country, remote, cities, tracks } = factsOf(m);
  await addEmployers({ country, remote, cities, tracks, limit: BEST_EMPLOYERS }, { root }).catch((err) => console.error('no employers added:', err.message));
  // The You page offers this again, so it must not undo a setup that worked.
  if (!existsSync(path.join(root, 'data', 'cv-approved.json'))) await approveFirstCv(root, m.cv.markdown).catch((err) => console.error('no approved CV:', err.message));
  const saved = await change(() => ({ done: new Date().toISOString() }), root);
  addWork({ kind: 'first', subject: FIRST }, root);
  start(root);
  return saved;
}

/** Their CV has arrived, in any form. */
export async function begin({ text, file = null }, root = getCallbackRoot()) {
  if (isSettled(root)) throw new Error('You are already set up. Change your CV on the You page.');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  await change(() => ({ at: new Date().toISOString(), source: text, file, words: text.split(/\s+/).length, cv: null, intro: null, agreed: null, fixes: [], answers: {}, details: {}, done: null, first: null, working: {}, problems: {} }), root);
  return startSteps(COPY, root);
}

/** The CV they already had here, for someone who used the engine before. */
export const beginAgain = (root = getCallbackRoot()) => begin({ text: readText(path.join(root, 'cv.md')), file: 'cv.md' }, root);

/** The kind of work and the place are known, so I can look while we talk. */
export function startLooking(m, root = getCallbackRoot()) {
  if (m.done || !lookFor(m)) return;
  addWork({ kind: 'look', subject: FIRST }, root);
  startWorker(root);
}

/** What a search needs, as one line that changes when the search has to. Null while something is missing. */
export function lookFor(m) {
  if (!m.answers?.work) return null;
  const { tracks, own, remote, cities, country } = factsOf(m);
  return (tracks.length || own) && country && (remote || cities.length) ? JSON.stringify([tracks, own?.role ?? null, remote, cities, country]) : null;
}
