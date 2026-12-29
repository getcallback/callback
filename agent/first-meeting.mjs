/**
 * The first meeting between a new person and their agent: their CV, a short talk, and one job ready.
 *
 * It is one file, data/first-meeting.json, saved at every step, so a closed window loses nothing.
 * What was said is kept as it was said. The facts are worked out from it here, each time they are
 * needed. When they agree with the last page, `settle` hands everything to the engine's own files.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApart } from '../engine/lib/computer.mjs';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath, resolveTrackerPath, resolveTrackerPathForWrite } from '../engine/path-resolver.mjs';
import { NEW_TRACKER_CONTENT } from '../engine/tracker-parse.mjs';
import { countWords } from '../web/src/lib/dictation.mjs';
import { homeCurrency, likely, moneyIn, moneyOf, namesPay, readPay, sayMoney } from '../web/src/lib/money.mjs';
import { changeHistory } from '../web/src/lib/you/history.mjs';
import { hasLeft, noSuchDay, setField, startInFull, startWhen } from '../web/src/lib/you/notes.mjs';
import { answersFor, contactFrom, isDay, isEmail, isNew, longDate, notesFor, officeWords, placeName, readForm, rightHint, RIGHTS, rightWords, rulesFor, TOLD, TRACKS } from '../web/src/lib/you/start.mjs';
import { avoidCompany } from './companies.mjs';
import { inHistory } from './contact.mjs';
import { datedJob, isDates, jobsOf } from './cv-text.mjs';
import { addEmployers } from './employers.mjs';
import { approveFirstCv } from './grow.mjs';
import { flat } from './grounding.mjs';
import { mark, resumeSteps, viewSession } from './interview.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { marketOf } from './market.mjs';
import { answerTo, asOne, keepLines, keepMeeting, lineSaid, linesUnsaid, shown } from './questions.mjs';
import { run } from './run.mjs';
import { answerVisa, sameCountry, wouldMove } from './sponsor.mjs';
import { askInTalk, queuePlan } from './talk.mjs';
import { keepKinds } from './wishes.mjs';
import { AT_MOST } from './unsaid.mjs';
import { addWork, startWorker } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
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
  const pid = startApart([path.join(HERE, 'first-ai.mjs'), ...names], path.join(root, 'data', 'first-meeting.log'), { cwd: root, env: { ...process.env, CALLBACK_ROOT: root } });
  return change((m) => ({ working: { ...m.working, ...Object.fromEntries(names.map((name) => [name, { ...m.working[name], ...mark(pid) }])) }, problems: { ...m.problems, ...Object.fromEntries(names.map((name) => [name, null])) } }), root);
}

/** Carry on with the first meeting where a stop, or Claude being away, left it. */
export async function resumeMeeting(root = getCallbackRoot(), start = startSteps) {
  const saved = loadMeeting(root);
  if (saved && !saved.done) await resumeSteps(saved, (edit) => change(edit, root), (names) => start(names, root));
}

/* The talk */

const pick = (value, name = value, about = '') => ({ value, name, about });
/** What a question their CV raises is about. A result is asked while they wait for the first job (talk.mjs). That job needs no reason for moving or for a gap, so those two are asked days later, on Today (questions.mjs). */
export const KINDS = Object.freeze({ leaving: 'Why you would move', more: 'What you want more of', proof: 'A result', gap: 'A gap', companies: 'The company' });
const CAN_WAIT = ['leaving', 'gap', 'proof'];

const trackName = (id) => TRACKS.find((track) => track.id === id)?.name;

/** "remote" is from home, and "remote:Portugal" from there. */
const isRemote = (value) => /^remote\b/.test(value);
const remoteTick = (from, home) => (from === home ? 'remote' : `remote:${from}`);

/** What each question's ticks say, in the shape Claude gives what they typed. */
function ticked(id, picked, country) {
  const after = (prefix) => picked.filter((value) => value.startsWith(prefix)).map((value) => value.slice(prefix.length));
  if (id === 'work') return { work: picked.filter(trackName), own: after('own:')[0] ? { role: after('own:')[0], titles: [] } : null };
  if (id === 'where') return picked.length ? { remote: picked.some(isRemote), remote_from: picked.filter(isRemote).map((value) => value.slice('remote:'.length)), cities: after('city:') } : {};
  if (id === 'pay') return { goal: picked[0] };
  if (id === 'lowest') return { floor: picked[0] };
  if (id === 'never') return { rules: picked.filter((value) => !value.startsWith('avoid:')), avoid: after('avoid:') };
  if (id === 'start') return picked[0] === LEFT ? { left: true } : picked.length ? { notice: Number(picked[0]) } : {};
  return { country };
}

/** The answer was too vague, and the second question about it is still open. */
const waitsForMore = (answers, id) => Boolean(answers[id]?.read?.follow_up && !answers[`${id}+`]);

const joinLists = (a = [], b = []) => [...new Set([...a, ...b])];

/** "Only full-stack" takes the place of the work they named before. "Full-stack too", or full-stack on its own, comes on top of it. */
const takesPlace = (said) => /\binstead\b|\b(?:only|just)\b(?!\s+(?:if|when|in|at|for|with|from|on|as|remote))/i.test(said) && !/\b(?:too|also|as well|both)\b/i.test(said);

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

/** The pay in their answer, for a year. Null when there is none, or when I cannot tell what it comes to. */
const payIn = (words, country) => { const pay = words ? readPay(words, { home: homeCurrency(country), own: true }) : null; return pay?.low ? pay : null; };
/** Is the first pay under the second one? */
const under = (pay, other, country) => { const [a, b] = [pay, other].map((words) => payIn(words, country)); return Boolean(a && b && a.currency === b.currency && a.low < b.low); };

/** Everything said so far as facts. An answer to the question itself counts before a mention elsewhere, and a second answer to it before the first. */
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
      ...(boxes.cities && { cities: joinLists(boxes.cities, read.cities), remote: read.remote ?? boxes.remote, remote_from: read.remote_from?.length ? read.remote_from : boxes.remote_from }),
      ...(boxes.rules && { rules: joinLists(boxes.rules, read.rules), avoid: joinLists(boxes.avoid, read.avoid) }) };
  };
  const others = Object.keys(answers).sort((a, b) => answers[b].at.localeCompare(answers[a].at));
  /** The first answer that says something about it, the question's own ones first. */
  const first = (own, has) => [`${own}+`, own, ...others].map(said).find((a) => a && has(a)) ?? null;
  const all = (key) => [...new Set(Object.keys(answers).flatMap((id) => said(id)?.[key] ?? []))];

  const country = details.country || first('where', (a) => a.country)?.country || intro?.country || '';
  const work = first('work', (a) => a.work?.length || a.own || a.titles?.length);
  const before = answers['work+'] && !takesPlace(answers['work+'].said) ? said('work') : null;
  // Asked, and still no place to go by: remote, or an office where they live. The last page shows it.
  const where = first('where', (a) => a.remote === true || a.cities?.length) ?? (answers.where && !waitsForMore(answers, 'where') ? { remote: said('where')?.remote !== false, cities: [intro?.abroad?.country, intro?.city].filter(Boolean).slice(0, 1) } : null);
  // Every country they would work in, with what they said about a permit there. Without an answer it is null, and never guessed.
  const asHome = (name) => (!name || sameCountry(name, country) ? country : name); // "USA" on the last page, and "United States" in an answer
  const from = !where?.remote ? [] : where.remote_from?.length ? [...new Set(where.remote_from.map(asHome))] : [country];
  const atHome = from.includes(country) || where?.cities?.some((city) => [country, intro?.city, ...(intro?.cities ?? [])].includes(city));
  // A CV can open with a whole address, and somebody without a CV tells me where they live in another place. An employer needs the city and the country, and a form asks for the city by itself.
  if (!contact.location || (/\d/.test(contact.location) && intro?.city && country)) contact.location = [sameCountry(country, intro?.country ?? '') && intro?.city, country].filter(Boolean).join(', ');
  const abroad = where?.cities?.some((city) => [intro?.abroad?.country, ...(intro?.abroad?.cities ?? [])].includes(city));
  const countries = [...new Set([...(atHome && country ? [country] : []), ...from.filter(Boolean), ...(abroad ? [intro.abroad.country] : []), ...all('countries').map(asHome)])];
  // Pay is asked for in the money of the place they want to work in, and employers are looked for there.
  const base = from[0] ?? (countries.includes(country) ? country : countries[0]) ?? country;
  const permits = Object.fromEntries(countries.map((name) => { const a = answers[`permit:${name}`]; return [name, a ? a.picked[0] ?? null : plainlyFree(intro, name) ? 'free' : null]; }));
  // The last day of their permit: what they gave beside that question, and until then what they or their CV said of it.
  const dayTold = first(`permit:${country}`, (a) => a.permit_ends)?.permit_ends ?? (country === intro?.country ? intro.permit?.ends : null) ?? null;
  const inWords = (id) => { const words = answers[id]?.said ? withoutPay(answers[id]) : ''; return words ? [{ words, on: answers[id].on }] : []; };
  const pay = (own, key, there = base) => { const a = first(own, (x) => x[key]); return a ? payIn(a[key], there)?.words ?? a[key] : ''; };
  const told = (kind) => (intro?.questions ?? []).flatMap((q, i) => {
    const words = [answers[`own${i + 1}`], answers[`own${i + 1}+`]].filter((a) => a && !a.skipped).map((a) => a.said || a.picked?.[0]).filter(Boolean).join(' ');
    return q.kind === kind && words ? [{ words, on: answers[`own${i + 1}`].on, ask: q.ask, name: q.name, about: q.about }] : [];
  });
  let [goal, floor] = [pay('pay', 'goal'), pay('lowest', 'floor')];
  // I cannot ask for less than the lowest they take, so what they said last counts for both. The last page shows it.
  if (answers.lowest && under(goal, floor, base)) { if (answers.lowest.at > (answers.pay?.at ?? '')) goal = floor; else floor = goal; }
  // "55 at home, or 45k dollars for a job abroad" is two figures, and only one of them can be asked for by itself.
  // Without a goal in that answer it was about something else: "My friend gets 40 lakh, what is normal?"
  const aboutPay = answers.pay?.skipped || !answers.pay?.read?.goal ? '' : answers.pay.said ?? '';
  const payWords = moneyIn(aboutPay, homeCurrency(base)).filter((one) => one.sign || one.unit).length > ['goal', 'floor', 'current'].filter((key) => answers.pay?.read?.[key]).length ? aboutPay : '';
  // How long they need, or from when they can start. Their own words come before what the CV says.
  const when = first('start', (a) => a.left || typeof a.notice === 'number' || a.start) ?? { start: intro?.start };
  const left = Boolean(when.left) || when.notice === 0; // no job to leave, so no notice either
  return {
    contact, country, years: details.years ?? intro?.years ?? null, doctorate: intro?.doctorate ?? null,
    tracks: joinLists(before?.work, work?.work), titles: joinLists(before?.titles, work?.titles), own: before?.own ?? work?.own ?? null, remote: where?.remote === true, from, base, cities: where?.cities ?? [], permits, office: first('where', (a) => a.office_days)?.office_days ?? null,
    dayTold, permitEnds: /^(?:open|tied|need)$/.test(permits[country]) ? answers[`permit:${country}`]?.ends ?? dayTold?.on ?? null : null,
    goal, payWords, floor, current: details.current ? payIn(details.current, country)?.words ?? details.current : pay('', 'current', country),
    rules: all('rules'), avoid: all('avoid'), left, notice: when.notice ?? (left ? 0 : null), start: when.start || '',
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
/** My guesses at good pay are for one country, and say nothing about another. One too small for a year was meant in lakhs or thousands. */
export const guessesFor = (intro, country) => (sameCountry(intro.pay_in ?? intro.country ?? '', country) ? intro.pay.filter((amount) => likely(amount, amount, homeCurrency(country))) : []);
/** Above my highest guess by more than this, the pay they ask for is one that few jobs reach. */
const FAR_ABOVE = 1.25;
/** Three figures at and under the pay they asked for. */
const lowestPicks = (goal) => (goal ? shares(goal, [1, 0.9, 0.8]) : []).map((words, i) => pick(words, i ? words : `${words}, no less`));
/** My guesses for their years and place, never one under the lowest they would take. */
function payPicks(guesses, lowest, country) {
  const currency = homeCurrency(country);
  // A guess in money I have no name for would stand there as dollars.
  const over = (moneyOf(country) ? guesses : []).filter((amount) => !lowest || (lowest.currency === currency && amount >= lowest.low));
  return over.length || !lowest ? { options: over.map((amount) => pick(payGuess(amount, country))), hint: !over.length ? '' : `My own guess for work and experience like yours${country ? ` in ${placeName(country)}` : ''}.` }
    : { options: shares(lowest, [1.1, 1.2, 1.3]).map((words) => pick(words)), hint: 'A little above the lowest you would take.' };
}

/** What a limit rules out, without the "No" it starts with in their files: "six-day weeks". */
const ruledOut = (rule) => rule.replace(/^No (?=\S)/, '');
const capital = (words) => words && words[0].toUpperCase() + words.slice(1);

/** Words of theirs that I go by: the CV has them, or they told me since. */
const whoSaid = (m, quote) => (flat(m.source).includes(flat(quote)) ? 'Your CV says' : 'You told me');

/** The questions of this meeting, in order. One answered in passing is `known`: it is not asked, and what I took from it can still be changed. */
export function questionsOf(m) {
  const { intro } = m;
  if (!intro) return [];
  const answers = m.answers ?? {};
  const facts = factsOf(m);
  const { country: home, base } = facts;
  /** Where the CV itself says they want to go. It comes first, and home stays there to pick. */
  const abroad = intro.abroad?.country === home ? null : intro.abroad;
  const anywhere = (country) => pick(`city:${country}`, `Anywhere in ${placeName(country)}`);
  const [goals, cities] = [abroad ? [...abroad.cities.map((city) => pick(`city:${city}`, placeName(city))), anywhere(abroad.country)] : [], joinLists(facts.cities, intro.cities)];
  const [goal, floor] = [facts.goal, facts.floor].map((words) => payIn(words, base));
  // Asking for less than the lowest they gave: one of the two has to change.
  const crossed = under(facts.goal, facts.floor, base);
  const guessed = guessesFor(intro, base);
  // Someone paid too little asks for too little, and someone new can ask for more than anyone pays. They hear it once, here, and the choice stays theirs.
  const [least, most] = [Math.min(...guessed), Math.max(...guessed)];
  const said = goal?.currency !== moneyOf(base) || !guessed.length ? '' : goal.low < least ? `I guessed ${payGuess(least, base)} or more, so you may be asking for too little.`
    : goal.low > most * FAR_ABOVE ? `I guessed ${payGuess(least, base)} to ${payGuess(most, base)}, so many jobs may pay less than you ask for.` : '';
  const aboutGoal = said && `You said ${facts.goal}. For your years and place ${said} Your number stays. Go back if you want to change it. `;
  const guesses = payPicks(guessed, floor, base);
  // The example is one of the figures beside it. One from another stage of a career tells someone new that this is not for them.
  const example = `Such as ${guesses.options[0]?.name ?? (homeCurrency(base) === 'INR' ? (isNew(facts) ? '8 LPA' : '45 LPA') : sayMoney(isNew(facts) ? 50_000 : 95_000, homeCurrency(base)))}`;
  const list = [
    { id: 'work', name: 'Work', many: true, ask: 'What work should I look for?', why: `I ticked what I see in ${m.file === TOLD ? TOLD : 'your CV'}.`, box: 'Something else, or more exactly',
      options: [...(intro.own ? [pick(`own:${intro.own.role}`, intro.own.role)] : []), ...[...TRACKS].sort((a, b) => rank(intro.tracks, a.id) - rank(intro.tracks, b.id)).map((t) => pick(t.id, t.name, t.about))],
      suggested: [...(intro.own ? [`own:${intro.own.role}`] : []), ...intro.tracks.slice(0, intro.own ? 1 : 2)], needed: !intro.tracks.length && !intro.own },
    { id: 'where', name: 'Where', many: true, ask: 'Where do you want to work?', why: `${abroad ? `${whoSaid(m, abroad.quote)} “${abroad.quote}”, so I ticked that. ` : ''}Pick all you would say yes to. Then I start to look, and each search downloads about 110 MB.`, box: 'Another place, or more exactly',
      options: [...goals, ...[...new Set([abroad?.country, ...facts.from, home])].filter((name) => name !== undefined).map((name) => pick(remoteTick(name, home), name ? `Remote, from ${placeName(name)}` : 'Remote')), ...cities.map((city) => pick(`city:${city}`, placeName(city))).filter(({ value }) => !goals.some((goal) => goal.value === value)), ...(home && !cities.includes(home) ? [anywhere(home)] : [])],
      suggested: abroad ? [`city:${abroad.country}`] : ['remote', ...(intro.city ? [`city:${intro.city}`] : [])], needed: !home },
    ...Object.keys(facts.permits).map((country) => {
      const right = country === home ? homeRight(intro, home) : null;
      const said = (quote) => `${whoSaid(m, quote)} “${quote}”`;
      return { id: `permit:${country}`, name: 'Work permit', ask: `Do you need a work permit in ${placeName(country)}?`, box: '', options: RIGHTS.map(({ id, name }) => pick(id, name)), suggested: right ? [right] : [], needed: false,
        why: `${right && intro.permit ? `${said(intro.permit.quote)}, so I ticked what usually goes with that. ` : ''}Forms ask this. A citizen or a permanent resident needs none. ${rightHint(country)}`.trim(),
        ...(country === home && { day: { value: answers[`permit:${home}`]?.ends ?? facts.dayTold?.on ?? '', hint: facts.dayTold ? `${said(facts.dayTold.quote)}. Change the day if I have it wrong.` : 'Leave it empty if it has none. I tell you in time what has to happen before that day.' } }) };
    }),
    ...intro.questions.flatMap((q, i) => (CAN_WAIT.includes(q.kind) ? [] : [{ id: `own${i + 1}`, name: q.name || KINDS[q.kind], ask: q.ask, why: q.why, box: 'In your own words', options: q.options.map((o) => pick(o)), suggested: [], needed: false }])),
    { id: 'pay', name: 'Pay', ask: 'What pay should I ask for?', why: `For a year, before tax.${base === 'India' ? ' Fixed pay is the part without bonus or stock.' : ''} I write this when an application asks what you expect.`, box: guesses.options.length ? 'Another amount' : example,
      ...guesses, suggested: [], needed: false },
    { id: 'lowest', name: 'Lowest', ask: 'What is the lowest you would take?', why: crossed ? `You said ${facts.floor} before, and that is more than the pay you want me to ask for.` : `${aboutGoal}I skip jobs that pay less${aboutGoal ? ' than the lowest' : ''}. I never tell an employer.`, box: goal ? 'Another number' : example, options: lowestPicks(goal), suggested: [], needed: false },
    { id: 'never', name: 'Never', many: true, ask: 'Which jobs should I never show you?', why: intro.employer ? `I ticked ${intro.employer}, because it is the newest job on your CV.` : '', box: 'Anything else you do not want',
      options: [...(intro.employer ? [pick(`avoid:${intro.employer}`, `Jobs at ${intro.employer}`)] : []), ...rulesFor(home).map((rule) => pick(rule, capital(ruledOut(rule))))], suggested: intro.employer ? [`avoid:${intro.employer}`] : [], needed: false },
    { id: 'start', name: 'Can start', ask: 'When could you start a new job?', why: `Counted from the day you sign.${intro.employer ? ` If you still work at ${intro.employer}, that is your notice period.` : ''}`, box: 'Or a month, such as June 2027',
      options: [...(intro.employer ? [pick(LEFT, `I have already left ${intro.employer}`)] : []), ...STARTS.map((days) => pick(String(days), startWords(days)))], suggested: [], needed: false },
  ];
  const known = { where: facts.remote || facts.cities.length > 0, pay: Boolean(facts.goal), lowest: Boolean(facts.floor) && !crossed, start: facts.notice !== null || Boolean(facts.start), ...Object.fromEntries(Object.entries(facts.permits).map(([country, right]) => [`permit:${country}`, right === 'free'])) };
  // Without a pay to ask for, the lowest is only shown when they gave one.
  return list.filter((q) => q.id !== 'lowest' || answers.lowest || facts.floor || !answers.pay?.skipped).flatMap((q) => {
    const more = answers[q.id]?.read?.follow_up;
    // A second question about one answer, never a third. It goes when the answer has come up elsewhere since. "Is that normal?" came with an answer, and is still to be answered.
    const second = more && (answers[`${q.id}+`] || q.id === 'work' || !known[q.id] || settled(q.id, answers[q.id].read))
      ? [{ id: `${q.id}+`, name: q.name, follows: true, ask: more.ask, why: '', box: 'In your own words', options: more.options.filter((o) => q.id !== 'pay' || !under(o, facts.floor, base)).map((o) => pick(o)), suggested: [], needed: q.needed && !home }] : [];
    return [{ ...q, known: Boolean(!answers[q.id] && known[q.id]) }, ...second];
  });
}

/** Does the answer itself hold what its question asks? */
const settled = (id, read) => Boolean({ where: read.remote || read.cities?.length, pay: read.goal, lowest: read.floor, start: read.start || typeof read.notice === 'number' }[id]);

const rank = (order, id) => (order.includes(id) ? order.indexOf(id) : order.length);

/** The answer of someone whose CV still has a job they no longer have. */
const LEFT = 'left';
/** The days before they can start that I offer to tap. */
const STARTS = [0, 30, 60, 90];
const startWords = (days) => (days === 0 ? 'Now' : days % 30 ? `In ${days} days` : `In ${days / 30} ${days === 30 ? 'month' : 'months'}`);

const workWords = (facts) => [facts.own?.role, ...facts.tracks.map(trackName)].filter(Boolean).join(', ');
export const placeWords = ({ remote, from, cities, country, office }) => [[remote && (country ? `Remote from ${from.map(placeName).join(' or ')}` : 'Remote'), cities.length && cities.map((city) => (city === country ? `anywhere in ${placeName(country)}` : placeName(city))).join(' or ')].filter(Boolean).join(', or '), office && officeWords(office)].filter(Boolean).join(', ');

/** With only the lowest they take, or what they earn now. Their own words hold that figure, and the page says of this row that I write it when an application asks. */
const NO_GOAL = 'Not decided yet';

/** What I understood from one answer, for the notes above the question. */
function rowWords(m, id, facts = factsOf(m)) {
  const answer = m.answers?.[id];
  const [, country] = id.split('permit:');
  if (country) return `${rightWords({ where: placeName(country), ...RIGHTS.find((right) => right.id === facts.permits[country]) })}${facts.permitEnds && country === facts.country ? ` ${facts.permits[country] === 'need' ? 'The last day you gave me' : 'The last day of your permit'} is ${longDate(facts.permitEnds)}.` : ''}`;
  if (answer?.skipped) return { work: workWords(facts) || 'From your CV', pay: NO_GOAL, lowest: 'Not given', never: 'Nothing', start: 'Not decided yet' }[id] ?? 'Skipped';
  // Not understood yet, so their own words stand beside what they ticked.
  if (answer?.said && !answer.read) return [...questionsOf(m).find((q) => q.id === id).options.filter(({ value }) => answer.picked.includes(value)).map(({ name }) => name), answer.said].join(', ');
  const words = { work: [workWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), where: [placeWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), pay: facts.payWords ? `${facts.goal}. You said: “${facts.payWords}”` : facts.goal || (answer && (facts.floor || facts.current) ? NO_GOAL : ''), lowest: facts.floor && answer?.said && needsReading('lowest', answer.said, facts.base) ? `${facts.floor}. You said: “${answer.said}”` : facts.floor, never: capital([...facts.avoid.map((name) => `jobs at ${name}`), ...facts.rules.map(ruledOut)].join(', ')), start: capital(facts.start) || (facts.notice === null ? '' : startWords(facts.notice)) }[id];
  const told = [answer, m.answers[`${id}+`]].filter((a) => a && !a.skipped).map((a) => a.read?.note || a.said || (a.picked ?? []).join(', ')).filter(Boolean);
  // A question of theirs goes once the answer after it is there.
  return words || told.filter((part, i) => i === told.length - 1 || !part.endsWith('?')).join('. ') || (answer ? 'Nothing' : '');
}

/** The ticks of an answer, with those for what I understood from the words beside them. "Not remote" takes that tick away, and "remote, but not from Brazil" moves it. */
function ticksOf({ picked, read }, home) {
  const [kept, remote] = [picked.filter((value) => !isRemote(value)), read?.remote_from?.length ? read.remote_from.map((from) => remoteTick(from, home)) : picked.some(isRemote) ? picked.filter(isRemote) : ['remote']];
  return [...new Set([...kept, ...(read?.work ?? []), ...(read?.remote ?? picked.some(isRemote) ? remote : []), ...(read?.cities ?? []).map((city) => `city:${city}`)])];
}

/** Is there more in this answer than the ticks and a plain figure? Then Claude reads it. */
const needsReading = (id, said, country) => {
  if (!said) return false;
  // It goes on forms as it stands. A whole sentence may say more than an employer has to know, and a number of days less.
  if (id === 'start') { const when = startWhen(said); return when === null || startInFull(said) !== '' || (typeof when === 'string' && when.split(/\s+/).length > 6); }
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
    // A year of two or of five figures is a slip of the hand. Without a word from me they would think that I know the day.
    if (question.day && !skipped && given.ends && !(isDay(given.ends) && given.ends > '2000')) throw new Error('I need the whole day your permit ends: day, month and a year of four figures.');
    // An empty box is an answer only where a day stood in it.
    const ends = question.day && !skipped ? (isDay(given.ends) ? given.ends : given.ends === '' && question.day.value ? '' : undefined) : undefined;
    const before = m.answers[id];
    if (from !== undefined && (before?.at ?? null) !== from && JSON.stringify([before?.picked, before?.said, before?.ends]) !== JSON.stringify([picked, said, ends])) {
      const now = rowWords(m, id);
      throw Object.assign(new Error(`You answered this somewhere else too: “${now}”. I kept that one. To have the answer you gave here instead, press the button again.`), { now });
    }
    if (id.startsWith('start') && noSuchDay(said)) throw new Error(noSuchDay(said));
    if (id === 'start' && namesPay(said)) throw new Error('That reads like pay. Write when you can start, such as “in 2 months” or “June 2027”.');
    // The answers to a second question are plain words, so a tapped one is read like a typed one.
    if (question.follows) [picked, said] = [[], [...picked, said].filter(Boolean).join('. ')];
    if (skipped && question.needed) throw new Error('I cannot start looking without this one.');
    if (!skipped && question.needed && !said && !picked.length) throw new Error('I cannot start looking without this one.');
    steps = !skipped && needsReading(id, said, factsOf(m).base) ? [`answer:${id}`] : [];
    const own = id === 'pay' ? { goal: said } : id === 'lowest' ? { floor: said } : id === 'start' ? { left: hasLeft(said), [typeof startWhen(said) === 'number' ? 'notice' : 'start']: startWhen(said) } : null;
    // Nothing ticked under work or place, and nothing said, is the same as going by the CV.
    const empty = !said && !picked.length;
    const byCv = ((skipped || empty) && (id === 'work' || id === 'where')) || (skipped && id === 'never') ? question.suggested : null;
    const answer = { picked: byCv ?? picked, said, skipped: (skipped || empty) && !byCv, at: new Date().toISOString(), on: localToday(), read: said && !steps.length ? own : null, ...(ends !== undefined && { ends }) };
    const rest = { ...m.answers };
    delete rest[`${id}+`]; // it followed from the old answer
    return { answers: { ...rest, [id]: answer }, problems: { ...m.problems, [`answer:${id}`]: null } };
  }, root);
  return steps;
}

/* What the app shows */

const COPY = ['copy', 'introduce'];

/** Is something they corrected not in the CV yet? `fixed` counts what is (first-ai.mjs). */
const isBehind = ({ cv, fixes }) => fixes.length > (cv?.fixed ?? 0);

/** The steps to take again when they ask for it. */
export function stopped(m) {
  const { working, problems } = viewSession(m);
  return [...new Set([...Object.keys(problems).filter((name) => problems[name]), ...(m.cv && isBehind(m) && !working.copy ? ['copy'] : [])])];
}

/** The CV as they changed it by hand. On the last page, where I say so, that also settles a correction I could not put in. One I still put in goes into this text. */
export const writeCv = (markdown, root = getCallbackRoot()) => change((m) => {
  const { working, problems } = viewSession(m);
  const settled = m.agreed && !working.copy && !problems.copy?.limit;
  return { cv: { ...m.cv, markdown, check: [], ...(settled && { fixed: m.fixes.length }) }, ...(settled && { working: { ...m.working, copy: null }, problems: { ...m.problems, copy: null } }) };
}, root);

/** The jobs on their CV, with their dates. One without them stops every CV (cv.mjs), so I ask before I look for a job. */
const jobsOn = (m) => jobsOf(m.cv?.markdown ?? '').filter(({ role }) => role).map(({ company, role, dates }) => ({ company, role, dates }));

/** When they were in one job. `was`: the dates it had, or an empty text. */
export async function dateJob({ company, role, was = '' }, said, root = getCallbackRoot()) {
  const dates = said.trim();
  if (!isDates(dates)) throw new Error('I cannot read dates in that. Write it like “Jul 2020 - Jul 2022”.');
  if (noSuchDay(dates)) throw new Error(noSuchDay(dates));
  await change((m) => {
    const markdown = datedJob(m.cv.markdown, { company, role }, dates, was);
    if (markdown === m.cv.markdown && dates !== was) throw new Error('Your CV was changed somewhere else too. Open this page again, then look at the dates.');
    return { cv: { ...m.cv, markdown } };
  }, root);
}

/** The lines of their jobs that do not say what they did, with what they said of them here. One they changed by hand since is no question any more. No other line takes the place of one with an answer. */
function linesOf({ cv, lines = [] }) {
  if (!cv) return [];
  const rows = cv.markdown.split(/\r?\n/);
  const at = ({ q, undo }) => rows.indexOf(undo?.line ?? q.to.was);
  const said = lines.filter((one) => at(one) >= 0);
  const open = linesUnsaid(cv.markdown).filter(({ id }) => !said.some(({ q }) => q.id === id)).map((q) => ({ q, answer: null, undo: null }));
  return [...said, ...open.slice(0, Math.max(0, AT_MOST - said.length))].sort((a, b) => at(a) - at(b));
}

/** What they did in one of these lines. Without a `value` it is as it was. */
export const sayLine = ({ id, value = null, words = '' }, root = getCallbackRoot()) => change((m) => {
  const lines = linesOf(m);
  const one = lines.find(({ q }) => q.id === id);
  const answer = one && value !== null ? answerTo(one.q, { value, words }) : null;
  const line = answer && lineSaid(one.q, answer);
  const markdown = one && changeHistory(m.cv.markdown, one.undo?.line ?? one.q.to.was, line ?? one.q.to.was);
  if (!markdown) throw new Error('Your CV was changed somewhere else too. Open this page again, then look at the line.');
  return { cv: { ...m.cv, markdown }, lines: [...(m.lines ?? []).filter(({ q }) => q.id !== id), ...(answer ? [{ q: one.q, answer, undo: { line } }] : [])] };
}, root);

/** Where the meeting is, for the screen. */
export function viewMeeting(root = getCallbackRoot()) {
  const m = loadMeeting(root);
  if (!m || (m.done && Date.now() - Date.parse(m.done) > NEW_FOR_MS)) return { moment: isSettled(root) ? 'settled' : 'cv', found: existsSync(path.join(root, 'cv.md')) };
  const { working, problems } = viewSession(m);
  const facts = factsOf(m);
  const questions = questionsOf(m).map((q) => {
    const answer = m.answers[q.id];
    const known = { where: { picked: [...facts.from.map((from) => remoteTick(from, facts.country)), ...facts.cities.map((city) => `city:${city}`)] }, pay: { said: facts.goal }, lowest: { said: facts.floor }, start: facts.start ? { said: facts.start } : { picked: [String(facts.notice)] } }[q.known && q.id] ?? (q.known && { picked: q.suggested });
    return { ...q, answered: Boolean(answer) || q.known, at: answer?.at ?? null, picked: [], said: '', ...known, ...(answer && { picked: ticksOf(answer, facts.country), said: answer.said }), words: rowWords(m, q.id, facts), pending: Boolean(working[`answer:${q.id}`]), problem: problems[`answer:${q.id}`]?.message ?? null, limit: Boolean(problems[`answer:${q.id}`]?.limit), final: Boolean(problems[`answer:${q.id}`]?.final) };
  });
  const open = questions.some((q) => !q.answered);
  const reading = COPY.some((step) => working[step]);
  // Both parts can be there a moment before the step that wrote them ends. Until they have said something, that is still the first reading.
  const moment = m.done ? 'job' : !m.cv || !m.intro || (!m.agreed && reading && !m.fixes.length) ? 'reading' : !m.agreed ? 'introduction' : open ? 'talk' : 'plan';
  const [jobs, lines] = [jobsOn(m), linesOf(m)];
  const missing = [!facts.contact.full_name && 'name', !isEmail(facts.contact.email) && 'email', !facts.country && 'country', facts.years === null && 'years', ...jobs.map(({ dates }, i) => !dates && `dates-${i}`)].filter(Boolean);
  return {
    moment, first: m.first, file: m.file, count: m.words, copied: Boolean(m.cv), introduced: Boolean(m.intro),
    reading, problem: COPY.map((step) => problems[step]).find(Boolean) ?? null, behind: m.cv && isBehind(m) ? { working: working.copy ?? false, problem: problems.copy ?? null } : null,
    cv: m.cv && { markdown: m.cv.markdown, street: withoutStreet(m, facts) }, intro: m.intro && { text: m.intro.text, proof: m.intro.proof, unsure: doubtsOf(m), again: Boolean(m.fixes?.some(({ earlier }) => !earlier)) }, questions,
    facts: { contact: facts.contact, country: facts.country, years: facts.years, doctorate: facts.doctorate, current: facts.current }, jobs, missing, unsaid: lines.length ? asOne(lines.map(shown)) : null,
  };
}

/** Each new introduction and each new copy finds something more to ask. After two answers what is still open waits for the questions that come later, or they never get past it. */
export const askedEnough = (fixes = []) => fixes.filter(({ earlier }) => !earlier).length >= 2;
/** What I could not work out, on their CV or in my copy of it. One box answers all of it. */
export const doubtsOf = ({ intro, cv, fixes }) => [...(!askedEnough(fixes) ? intro?.unsure ?? [] : []).map(({ what }) => what), ...(cv?.check ?? [])];

/** What they are told when I leave their street out. */
const withoutStreet = (m, { contact }) => (['', contact.location].includes(contactFrom(m.cv.markdown).location) ? null : `Your CV gives your street. I will take it out and write only “${contact.location}”, because an employer needs no more before an offer.`);

/* Their files */

const marketIn = (country) => marketOf({ location: { country } });

const EMPTY_LIST = '# Pipeline — Pending URLs\n\n## Pending\n\n## Processed\n';
const putNew = (root, file, text) => {
  const full = path.join(root, file);
  if (!existsSync(full)) writeWhole(full, text); // half of one, after a full disk, would stay for good
};

/** The facts in the shape both writers take. @returns {{ want?: object, error?: string }} */
export function wantOf(m) {
  const facts = factsOf(m);
  const { contact, told } = facts;
  // "In 1 month", from someone with no job to leave, is a start and no notice period.
  const later = (facts.left || !m.intro?.employer) && facts.notice > 0 && (facts.notice === 30 ? '1 month after you sign' : `${facts.notice} days after you sign`);
  return readForm({
    name: contact.full_name, email: contact.email, phone: contact.phone, linkedin: contact.linkedin, github: contact.github, portfolio: contact.portfolio_url, location: contact.location,
    country: facts.country, permits: facts.permits, permitEnds: facts.permitEnds, cities: facts.cities, remote: facts.remote, from: facts.from, base: facts.base, tracks: facts.tracks, titles: facts.titles, own: facts.own, working: Boolean(m.intro?.employer) && !facts.left, years: facts.years ?? '', doctorate: facts.doctorate,
    goal: facts.goal, payWords: facts.payWords, floor: facts.floor, current: facts.current, notice: facts.left ? 0 : later ? null : facts.notice, start: facts.start || later, office: facts.office, rules: facts.rules,
    more: [...facts.wish, ...told.more], companies: told.companies, place: facts.place, proof: m.intro?.proof, corrected: corrections(m, facts.country),
  });
}

/** What they answered or put right on the introduction. Not all of it is for a CV, such as a layoff, and pay they named is no part of it. */
const corrections = ({ fixes }, country) => fixes.map(({ words, on, asked = [] }) => ({ on, ask: asked.join(' '), words: words.split(/(?<=[.!?])\s+|\n+/).filter((part) => !moneyIn(part, homeCurrency(country)).some((one) => one.sign || one.unit)).join(' ') })).filter(({ words }) => words);

/** Write one person's setup into a folder, through the engine's own writer. A file that is already there is left alone. */
export async function writeSetup(root, m, want) {
  putNew(root, 'cv.md', `${m.cv.markdown.trim()}\n`);
  const { profile, brief } = notesFor(want);
  putNew(root, 'modes/_profile.md', profile);
  putNew(root, 'modes/_brief.md', brief);
  putNew(root, 'data/pipeline.md', EMPTY_LIST);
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
  // Taken from where they live, and not from their CV or from them. You says so until they answer.
  const guessed = plainlyFree(m.intro, want.country) && !m.intro.permit && !m.answers?.[`permit:${want.country}`];
  // `work_in`: every country they would work in. Their cities alone do not say it, and a permit is only there once they answered.
  const { start } = m.answers ?? {};
  const left = m.intro?.employer && start && !start.skipped && (start.picked.includes(LEFT) || hasLeft(start.said));
  const fields = [['location', 'work_in', Object.keys(want.permits)], ...(market ? [['language', 'modes_dir', market]] : []), ...Object.entries(permits).map(([name, value]) => ['location', name, value]), ...(guessed ? [['location', 'permit_guessed', true]] : []), ...(wouldMove(m.source ?? '') ? [['location', 'willing_to_relocate', true]] : []), ...(want.permitEnds ? [['location', 'permit_ends', want.permitEnds]] : []), ...(want.doctorate !== null ? [['candidate', 'doctoral_years', want.doctorate]] : []), ...(want.start ? [['cover_letter', 'start_from', want.start]] : []), ...(left ? [['cover_letter', 'left_company', m.intro.employer]] : [])];
  writeWhole(file, fields.reduce((made, [section, name, value]) => setField(made, section, name, value), text));
}

/** Without a place on their CV, versions before 1.8 wrote that they live in the first city they picked for work, and a form says so to an employer. What they told me stands instead, until they say it under You, which puts it in their history too. */
export function liveAsTold(root = getCallbackRoot()) {
  const m = loadMeeting(root);
  if (!m?.done || contactFrom(readText(path.join(root, 'cv.md'))).location) return;
  const { contact, cities, country } = factsOf(m);
  const [file, picked] = [getProfilePath(root), [cities[0], country].filter(Boolean).join(', ')];
  const text = readText(file);
  if (contact.location !== picked && loadYaml(text)?.candidate?.location === picked) writeWhole(file, setField(text, 'candidate', 'location', contact.location));
}

/** What they put right about themselves on the last page goes on the CV too. */
const theirCv = (m) => Object.entries({ location: factsOf(m).contact.location, ...m.details?.contact }).reduce((text, [key, value]) => inHistory(text, key === 'full_name' ? 'name' : key, value), m.cv.markdown);

/** They agree with the last page: hand everything to the files the engine reads, and go and find the job. `without`: they go on without a correction that is not in their CV. */
export async function settle({ start = startWorker, without = false } = {}, root = getCallbackRoot()) {
  const said = loadMeeting(root);
  if (!said?.cv || !said.agreed) throw new Error('Give me your CV first.');
  if (said.done) return said;
  if (isBehind(said) && !without) throw Object.assign(new Error('I have not put what you corrected into your CV yet.'), { now: null }); // `now`: the page looks again
  const m = { ...said, cv: { ...said.cv, markdown: theirCv(said) } };
  const { want, error } = wantOf(m);
  if (!want) throw new Error(error);
  const undated = jobsOn(m).find(({ dates }) => !dates);
  if (undated) throw new Error(`Tell me when you were at ${undated.company}. Employers look for that first, so I cannot write a CV without it.`);
  const names = !existsSync(path.join(root, 'portals.yml')); // their search has every name I know, so I never offer them (the question `names`)
  await writeSetup(root, m, want);
  const asked = (all, ask) => all.map((one) => ({ ...one, ask: one.ask || ask }));
  keepMeeting([...asked(want.more, 'What work should I look for?'), ...want.companies, ...asked(want.place, 'Where do you want to work?'), ...asked(want.corrected, 'What is not right in how I introduce you?'),
    ...(want.payWords ? [{ ask: 'What pay should I ask for?', words: want.payWords }] : [])], root);
  const lines = linesOf(m);
  keepLines(lines, root);
  // The house rules, the voice guide and the tracker start as the engine's own.
  for (const [file, template] of [['modes/_custom.md', 'modes/_custom.template.md'], ['voice-dna.md', 'templates/voice-dna.template.md']]) putNew(root, file, readFileSync(path.join(HERE, '..', template), 'utf8'));
  if (!existsSync(resolveTrackerPath(root))) putNew(root, path.relative(root, resolveTrackerPathForWrite(root)), NEW_TRACKER_CONTENT);
  for (const name of factsOf(m).avoid) await avoidCompany(name, root);
  const { base, remote, cities, tracks } = factsOf(m);
  await addEmployers({ country: base, remote, cities, tracks, limit: BEST_EMPLOYERS }, { root }).catch((err) => console.error('no employers added:', err.message));
  // The You page offers this again, so it must not undo a setup that worked.
  if (!existsSync(path.join(root, 'data', 'cv-approved.json'))) await approveFirstCv(root, m.cv.markdown).catch((err) => console.error('no approved CV:', err.message));
  const saved = await change(() => ({ done: new Date().toISOString(), names }), root);
  // The results I wondered about when I read their CV are there to be asked at once. The rest is chosen while I look.
  const since = (about) => lines.find(({ q, undo }) => undo?.line && q.quote === about)?.undo.line ?? about; // a line that says what they did by now
  askInTalk(m.intro.questions.filter(({ kind }) => kind === 'proof').map(({ ask, about }) => ({ ask, line: since(about), kind: 'changed', quick: true })), root);
  queuePlan(root);
  addWork({ kind: 'first', subject: FIRST }, root);
  start(root);
  return saved;
}

/** Their CV has arrived, in any form. In place of an earlier one it changes nothing they told me themselves. Only the questions that CV raised are gone with it, and "I have already left" the company it named. */
export async function begin({ text, file = null }, root = getCallbackRoot(), start = startSteps) {
  if (isSettled(root)) throw new Error('You are already set up. Change your CV on the You page.');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  const { answers } = await change((before) => ({ at: new Date().toISOString(), source: text, file, words: countWords(text), cv: null, intro: null, agreed: null, fixes: (before?.fixes ?? []).map((fix) => ({ ...fix, earlier: true })), answers: Object.fromEntries(Object.entries(before?.answers ?? {}).filter(([id, { picked }]) => !/^own\d/.test(id) && !picked?.includes(LEFT))), details: before?.details ?? {}, done: null, first: null, working: {}, problems: {} }), root);
  return start([...COPY, ...Object.keys(answers).filter((id) => answers[id].said && !answers[id].read).map((id) => `answer:${id}`)], root);
}

/** The CV they already had here, for someone who used the engine before. */
export const beginAgain = (root = getCallbackRoot()) => begin({ text: readText(path.join(root, 'cv.md')), file: 'cv.md' }, root);

/** The kind of work and the place are known, so I can look while we talk. */
export function startLooking(m, root = getCallbackRoot()) {
  if (m.done || !lookFor(m)) return;
  addWork({ kind: 'look', subject: FIRST }, root);
  startWorker(root);
}

/** What a search needs, as one line that changes when the search has to, with the work first. Null while something is missing. */
export function lookFor(m) {
  if (!m.answers?.work) return null;
  const { tracks, titles, own, remote, from, cities, country } = factsOf(m);
  return (tracks.length || own || titles.length) && country && (remote || cities.length) ? JSON.stringify([[tracks, titles, own?.role ?? null], remote, cities, country, from]) : null;
}
