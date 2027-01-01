/**
 * The first meeting between a new person and their agent: their CV, a short talk, and one job ready.
 *
 * It is one file, data/first-meeting.json, saved at every step, so a closed window loses nothing.
 * What was said is kept as it was said. The facts are worked out from it here, each time they are
 * needed. When they agree with the last page, `settle` hands everything to the engine's own files.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { startApart } from '../engine/lib/computer.mjs';
import { normalizeGithubUser } from '../engine/github-evidence.mjs';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath, resolveTrackerPath, resolveTrackerPathForWrite } from '../engine/path-resolver.mjs';
import { NEW_TRACKER_CONTENT } from '../engine/tracker-parse.mjs';
import { countWords } from '../web/src/lib/dictation.mjs';
import { homeCurrency, likely, moneyIn, moneyOf, namesPay, sayMoney } from '../web/src/lib/money.mjs';
import { aboutGoal, CROSSED, leavesPayToMe, LOWEST_WHY, lowestPicks, NO_FIGURE, noFigure, noPay, payGuess, payIn, shares, under } from '../web/src/lib/you/asked-pay.mjs';
import { RIGHT } from '../web/src/lib/you/doubts.mjs';
import { changeHistory } from '../web/src/lib/you/history.mjs';
import { readPasted, shortName } from '../web/src/lib/pasted.mjs';
import { hasLeft, noSuchDay, setField, startInFull, startWhen } from '../web/src/lib/you/notes.mjs';
import { typeset } from '../web/src/lib/typeset.mjs';
import { answersFor, BACK_AT_WORK, contactFrom, DREAM_ASKED, ENDED, isDay, isEmail, isNew, longDate, notesFor, officeWords, placeName, readForm, rightHint, RIGHTS, rightWords, rulesFor, TOLD, TRACKS, WHY_NOW } from '../web/src/lib/you/start.mjs';
import { fableAway } from './account.mjs';
import { avoidCompany } from './companies.mjs';
import { inHistory } from './contact.mjs';
import { datedJob, isDates, jobsOf } from './cv-text.mjs';
import { addEmployers } from './employers.mjs';
import { approveFirstCv } from './grow.mjs';
import { flat } from './grounding.mjs';
import { mark, resumeSteps, viewSession } from './interview.mjs';
import { readJson, readText, saveKit, writeWhole } from './kits.mjs';
import { marketOf } from './market.mjs';
import { answerTo, asOne, keepLines, keepMeeting, lineSaid, linesUnsaid, NO_PAY_HERE, shown } from './questions.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';
import { run } from './run.mjs';
import { ROUNDS } from './rounds.mjs';
import { answerVisa, sameCountry, wouldMove } from './sponsor.mjs';
import { setStatus } from './status.mjs';
import { askInTalk, queuePlan } from './talk.mjs';
import { keepKinds } from './wishes.mjs';
import { AT_MOST } from './unsaid.mjs';
import { toolsFor, withUsed } from './used.mjs';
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
export const isSettled = (root = getCallbackRoot()) => existsSync(getProfilePath(root)) && existsSync(path.join(root, 'portals.yml'));

/** A step runs in its own process, so it finishes even if the window is closed. @param {string[]} names see first-ai.mjs */
export async function startSteps(names, root = getCallbackRoot()) {
  const pid = startApart([path.join(HERE, 'first-ai.mjs'), ...names], path.join(root, 'data', 'first-meeting.log'), { cwd: root, env: { ...process.env, CALLBACK_ROOT: root } });
  return change((m) => ({ working: { ...m.working, ...Object.fromEntries(names.map((name) => [name, { ...m.working[name], ...mark(pid) }])) }, problems: { ...m.problems, ...Object.fromEntries(names.map((name) => [name, null])) } }), root);
}

/** Carry on with the first meeting where a stop, or Claude being away, left it. */
export async function resumeMeeting(root = getCallbackRoot(), start = startSteps) {
  const saved = loadMeeting(root);
  if (!saved?.source || saved.done) return;
  await oneCv(root);
  await resumeSteps(saved, (edit) => change(edit, root), (names) => start(names, root));
  // With another CV in place of the first one, the work and the place are known before anything is asked.
  let due = false;
  await change((m) => { due = planDue(m); return due ? { choosing: choosing(m) } : null; }, root);
  if (due) await start(['plan'], root);
}

/* The talk */

const pick = (value, name = value, about = '') => ({ value, name, about });
/** What a personal question is about, with its name in their notes. They are chosen by first-ai.mjs once the work and the place are known. */
export const PERSONAL = Object.freeze({ drains: 'Want less of', more: 'Want more of', break: 'After your break', wish: 'More exactly', level: 'Level', size: 'Company size', trade: 'Would trade', companies: 'Companies' });
/** Those of them that I choose. The others have a page of their own for everybody (`nextOf`), and stand in a meeting from before. */
export const CHOSEN = ['drains', 'more', 'break', 'wish'];
/** An older version had two questions written with the introduction, from the CV alone. A result was asked while they waited for the first job (talk.mjs), and a reason for moving or a gap days later, on Today (questions.mjs). */
const CAN_WAIT = ['leaving', 'gap', 'proof'];
/** More than one of these can be true of a person. */
const SEVERAL = /^(?:drains|trade|companies|more)$/;
const isPersonal = (id) => id.startsWith('you:');
/** The personal questions of this meeting, each with the name its answer is kept under. */
const personalOf = ({ intro, plan }) => [
  ...(intro?.questions ?? []).map((q, i) => ({ ...q, id: `own${i + 1}`, name: q.name || PERSONAL[q.kind] })),
  ...(plan?.questions ?? []).map((q) => ({ ...q, id: `you:${q.kind}`, name: PERSONAL[q.kind], many: SEVERAL.test(q.kind) })),
];
/** The questions I chose for the work and the place they want now. For another wish I choose again, and until then the old ones are not asked. */
const planOf = (m) => (m.plan && (m.plan.for === wishOf(m) || Object.keys(m.answers ?? {}).some(isPersonal)) ? m.plan : null);

/** What everybody is asked of their next job, on one page of taps and without Claude. What they leave open is not kept. */
const NEXT = { id: 'next', title: 'Your next job', why: 'Tap what you know. The rest can stay open.' };
/** What each size often brings and what it costs, always one beside the other. */
const SIZE_MEANS = ['More of the work is yours. Pay is often lower, and the company can close.', 'Some of both.', 'Pay is often higher, and most things are decided already. Your part is smaller.'];
const [SIZES, MATTERS] = [['Up to 50 people', '50 to 1,000 people', 'More than 1,000 people'], ['Pay', 'Learning', 'The people', 'Hours and family', 'The product', 'A safe job']];
function nextOf({ intro, details }) {
  const worked = intro?.jobs?.length || intro?.employer; // nobody leaves a first job to find it
  const first = !intro?.jobs?.length && isNew({ years: details?.years ?? intro?.years ?? null });
  const levels = first ? [['A job at once', 'A job'], ['An internship that can become a job'], ['Either a job at once or an internship that can become one', 'Either']] : [['A step up'], ['The same level'], ['Either a step up or the same level', 'Either']];
  return [
    ...(worked ? [{ id: 'next:leaving', kind: 'leaving', name: 'Why you look', ask: 'What makes you look now?', hint: 'An employer sees this only in what you read and send yourself.', many: true, box: 'In your own words', options: (intro.employer ? Object.keys(WHY_NOW).filter((one) => one !== BACK_AT_WORK) : [...new Set([ENDED, BACK_AT_WORK, ...Object.keys(WHY_NOW)])]).map((one) => pick(one)) }] : []), // without a job now, what is likely stands first
    { id: 'next:level', kind: 'level', name: 'Level', ask: first ? 'A job, or an internship first?' : 'A step up, or the same level?', options: levels.map(([value, name]) => pick(value, name)) },
    { id: 'next:size', kind: 'size', name: 'Company size', ask: 'How big may the company be?', many: true, options: SIZES.map((size, i) => pick(size, i ? size.replace(' people', '') : size, SIZE_MEANS[i])) },
    { id: 'next:matters', kind: 'trade', name: 'Matters most', ask: 'What matters most to you?', hint: 'Choose two. When a job cannot give you everything, these count first.', many: true, most: 2, options: MATTERS.map((one) => pick(one)) },
    { id: 'next:companies', kind: 'companies', name: 'Companies', ask: DREAM_ASKED, box: 'Its name, or what it makes', options: [] },
  ];
}
const small = (words) => words[0].toLowerCase() + words.slice(1);
/** What they tapped there, as a sentence that says no more than the page did. */
export function tappedWords(id, picked) {
  if (!picked.length) return '';
  if (id === 'next:size') return picked.length === SIZES.length ? 'Any size' : picked.map((size, i) => (i ? small(size) : size)).join(', or ');
  if (id !== 'next:matters') return picked.join(id === 'next:leaving' ? '. ' : ', ');
  const [one, others] = [picked.length === 1, MATTERS.filter((entry) => !picked.includes(entry)).map(small)];
  return `${picked.map((entry, i) => (i ? small(entry) : entry)).join(' and ')} ${one && picked[0] !== 'The people' && picked[0] !== 'Hours and family' ? 'matters' : 'matter'} most. For ${one ? 'this' : 'these'} I would take a little less of the others: ${others.slice(0, -1).join(', ')} or ${others.at(-1)}`;
}
/** They said it already, with the job titles they named or with their words about the company. */
const A_LEVEL = /\b(?:staff|principal|lead|head|director|manager|senior|junior|intern(?:ship)?|trainee|graduate|fresher|working student)\b/i;
const A_SIZE = /\b(?:start-?ups?|scale-?ups?|enterprises?|(?:small|mid|middle|medium|big|large)(?:er|gest)?(?:[- ]sized?)? (?:\w+ )?(?:compan(?:y|ies)|firms?|employers?)|\d[\d,.]* (?:people|employees))\b/i;

/** The kinds of work that somebody of one kind says yes to most, the nearest first. They stand next to the one I ticked. */
const NEAR = { ai: ['research', 'data', 'backend', 'forward'], research: ['ai', 'data'], forward: ['ai', 'fullstack', 'backend'], backend: ['fullstack', 'platform', 'data'], frontend: ['fullstack', 'mobile', 'backend'], fullstack: ['frontend', 'backend', 'mobile'], mobile: ['frontend', 'fullstack'], platform: ['backend', 'security'], data: ['ai', 'backend'], security: ['platform', 'backend'], testing: ['platform', 'backend'], embedded: ['platform', 'backend'], leading: ['backend', 'fullstack', 'platform'] };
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

/** An answer to a personal question, for the notes that every reader sees. When the pay was all of it, what I noted beside it stays. */
const wordsOf = (answer, country) => [withoutPay(answer), answer.read?.note ?? ''].map((words) => noPay(words, country)).find(Boolean) ?? '';

const withoutFigures = (all, country) => all.map((one) => ({ ...one, words: noPay(one.words, country) })).filter(({ words }) => words);

/** What the CV says about working where they live. Engineers from abroad are rare in India, and their CV says so. Anywhere else a silent CV proves nothing. */
const homeRight = (intro, country) => (country !== intro?.country ? null : intro.permit?.right ?? (country === 'India' ? 'free' : null));
/** The same for any country. What the CV says is not asked again. It is shown with the rest for them to agree to. */
const rightIn = (intro, country) => homeRight(intro, country) ?? intro?.rights?.find((one) => sameCountry(one.country, country))?.right ?? null;
/** Only there is a silent CV an answer. */
const plainlyFree = (intro, country) => country === 'India' && homeRight(intro, country) === 'free';

/** Everything said so far as facts. An answer to the question itself counts before a mention elsewhere, and a second answer to it before the first. */
export function factsOf(m) {
  const { intro = null, details = {} } = m;
  const answers = m.answers ?? {};
  const contact = { ...contactFrom(m.cv?.markdown ?? ''), ...details.contact };
  contact.github ||= githubOf(m); // their own address, as they typed it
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
  // What they never want holds as they wrote it until Claude has read it, because Claude can be away when they are done.
  const limits = [...all('rules'), ...(answers.never?.said && !answers.never.read ? [answers.never.said] : [])];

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
  const permits = Object.fromEntries(countries.map((name) => { const a = answers[`permit:${name}`]; return [name, a ? a.picked[0] ?? null : rightIn(intro, name)]; }));
  // The last day of their permit: what they gave beside that question, and until then what they or their CV said of it.
  const dayTold = first(`permit:${country}`, (a) => a.permit_ends)?.permit_ends ?? (country === intro?.country ? intro.permit?.ends : null) ?? null;
  const inWords = (id) => { const words = answers[id]?.said ? withoutPay(answers[id]) : ''; return words ? [{ words, on: answers[id].on }] : []; };
  const pay = (own, key, there = base) => { const a = first(own, (x) => x[key]); return a ? payIn(a[key], there)?.words ?? a[key] : ''; };
  const asked = [...nextOf(m), ...personalOf(m)];
  const told = (kind) => asked.filter((q) => q.kind === kind).flatMap(({ id, ask, name, about }) => {
    const words = [answers[id], answers[`${id}+`]].filter((a) => a && !a.skipped).flatMap((a) => [tappedWords(id, a.picked ?? []), a.said && wordsOf(a, country)]).filter(Boolean).join('. ');
    return words ? [{ words, on: answers[id].on, ask, name, about }] : [];
  });
  let [goal, floor] = [pay('pay', 'goal'), pay('lowest', 'floor')];
  // I cannot ask for less than the lowest they take, so what they said last counts for both. The last page shows it.
  if (answers.lowest && under(goal, floor, base)) { if (answers.lowest.at >= (answers.pay?.at ?? '')) goal = floor; else floor = goal; }
  // "55 at home, or 45k dollars for a job abroad" is two figures, and only one of them can be asked for by itself.
  // Without a goal in that answer it was about something else: "My friend gets 40 lakh, what is normal?"
  const aboutPay = answers.pay?.skipped || !answers.pay?.read?.goal ? '' : answers.pay.said ?? '';
  const payWords = moneyIn(aboutPay, homeCurrency(base)).filter((one) => one.sign || one.unit).length > ['goal', 'floor', 'current'].filter((key) => answers.pay?.read?.[key]).length ? aboutPay : '';
  // How long they need, or from when they can start. Their own words come before what the CV says.
  const ended = Boolean(answers['next:leaving']?.picked?.includes(ENDED)); // a CV can still name that job as the one of today, and its notice
  const when = first('start', (a) => a.left || typeof a.notice === 'number' || a.start) ?? { start: intro?.start, notice: ended && intro?.employer ? null : intro?.notice, left: ended };
  const left = Boolean(when.left) || when.notice === 0; // no job to leave, so no notice either
  return {
    contact, country, years: details.years ?? intro?.years ?? null, doctorate: intro?.doctorate ?? null,
    tracks: joinLists(before?.work, work?.work), titles: joinLists(before?.titles, work?.titles), own: before?.own ?? work?.own ?? null, remote: where?.remote === true, from, base, cities: where?.cities ?? [], permits, office: first('where', (a) => a.office_days)?.office_days ?? null,
    dayTold, permitEnds: /^(?:open|tied|need)$/.test(permits[country]) ? answers[`permit:${country}`]?.ends ?? dayTold?.on ?? null : null,
    goal, payWords, floor, current: details.current ? payIn(details.current, country)?.words ?? details.current : pay('', 'current', country),
    rules: limits.filter((rule) => noPay(rule, country)), avoid: all('avoid'), left, notice: when.notice ?? (left ? 0 : null), start: when.start || '',
    // Their own words about places hold more than a list of cities does ("Berlin only if it is great").
    wish: withoutFigures(['work', 'work+'].flatMap(inWords), country), place: withoutFigures(['where', 'where+'].flatMap(inWords), country),
    told: Object.fromEntries([...Object.keys(PERSONAL), 'leaving'].map((kind) => [kind, told(kind)])),
  };
}

/** My guesses at good pay are for one country, and say nothing about another. One too small for a year was meant in lakhs or thousands. */
export const guessesFor = (intro, country) => (sameCountry(intro.pay_in ?? intro.country ?? '', country) ? intro.pay.filter((amount) => likely(amount, amount, homeCurrency(country))) : []);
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
  const said = aboutGoal(facts.goal, guessed, base);
  const guesses = payPicks(guessed, floor, base);
  // The example is one of the figures beside it. One from another stage of a career tells someone new that this is not for them.
  const example = `Such as ${guesses.options[0]?.name ?? (homeCurrency(base) === 'INR' ? (isNew(facts) ? '8 LPA' : '45 LPA') : sayMoney(isNew(facts) ? 50_000 : 95_000, homeCurrency(base)))}`;
  const mine = personalOf({ intro, plan: planOf(m) }).filter(({ kind }) => !CAN_WAIT.includes(kind));
  // A page about a permit that I did not see coming takes the place of the one that tells me least.
  const spare = intro.questions?.length ? mine.length : Math.max(1, roomFor(m) - Number(!asksPermit(intro) && Object.keys(facts.permits).some((country) => rightIn(intro, country) === null)));
  const personal = mine.filter(({ id }, i) => i < spare || answers[id]);
  // A page of its own for somebody with a notice to serve, and one more line of taps for everybody else.
  const start = { id: 'start', name: 'Can start', ask: 'When could you start a new job?', why: '', box: 'Or a month, such as June 2027', suggested: [], needed: false };
  const inDays = (days) => pick(String(days), startWords(days));
  const used = toolsFor(facts.tracks.length ? facts.tracks : intro.tracks, m.cv?.markdown ?? '');
  const nearest = [...intro.tracks, ...intro.tracks.flatMap((id) => NEAR[id] ?? [])];
  const list = [
    { id: 'work', name: 'Work', many: true, ask: 'What work should I look for?', why: `I ticked what I see in ${m.file === TOLD ? TOLD : 'your CV'}.`, box: 'Something else, or more exactly',
      options: [...(intro.own ? [pick(`own:${intro.own.role}`, intro.own.role)] : []), ...[...TRACKS].sort((a, b) => rank(nearest, a.id) - rank(nearest, b.id)).map((t) => pick(t.id, t.name, t.about))],
      suggested: [...(intro.own ? [`own:${intro.own.role}`] : []), ...intro.tracks.slice(0, intro.own ? 1 : 2)], needed: !intro.tracks.length && !intro.own },
    ...(asksUsed(m) && used.all.length ? [{ id: 'used', name: 'What you use', many: true, ask: 'Which of these have you used?', why: `${used.theirs.length ? 'I ticked what you told me. ' : ''}Employers look for these words. Tick only what you could talk about.`, box: 'Something else', options: [...new Set([...used.all, ...(answers.used?.picked ?? [])])].map((tool) => pick(tool)), suggested: used.theirs, needed: false }] : []),
    { id: 'where', name: 'Where', many: true, ask: 'Where do you want to work?', why: `${abroad ? `${whoSaid(m, abroad.quote)} “${abroad.quote}”, so I ticked that. ` : ''}${home && home === intro.country && intro.lives_there === false ? `I take it that you live in ${[intro.city, placeName(home)].filter(Boolean).join(', ')}. If not, write where. ` : ''}Pick all you would say yes to${home ? '' : ', and write which country you live in'}. Then I start to look, and each search downloads about 110 MB.`, box: home ? 'Another place, or more exactly' : 'The country you live in, and any other place',
      options: [...goals, ...[...new Set([abroad?.country, ...facts.from, home])].filter((name) => name !== undefined).map((name) => pick(remoteTick(name, home), name ? `Remote, from ${placeName(name)}` : 'Remote')), ...cities.map((city) => pick(`city:${city}`, placeName(city))).filter(({ value }) => !goals.some((goal) => goal.value === value)), ...(home && !cities.includes(home) ? [anywhere(home)] : [])],
      suggested: abroad ? [`city:${abroad.country}`] : ['remote', ...(intro.city ? [`city:${intro.city}`] : [])], needed: !home },
    ...Object.keys(facts.permits).map((country) => {
      const right = rightIn(intro, country);
      return { id: `permit:${country}`, page: PERMITS, row: capital(placeName(country)), name: 'Work permit', ask: `Do you need a work permit in ${placeName(country)}?`, box: '', options: RIGHTS.map(({ id, name }) => pick(id, name)), suggested: right ? [right] : [], needed: false,
        why: `${PERMITS.why} ${rightHint(country)}`.trim(), hint: rightHint(country),
        ...(country === home && { day: { value: answers[`permit:${home}`]?.ends ?? facts.dayTold?.on ?? '', hint: facts.dayTold ? `${whoSaid(m, facts.dayTold.quote)} “${facts.dayTold.quote}”. Change the day if I have it wrong.` : 'Leave it empty if it has none. I tell you in time what has to happen before that day.' } }) };
    }),
    { id: 'pay', name: 'Pay', ask: 'What pay should I ask for?', why: `For a year, before tax.${base === 'India' ? ' Fixed pay is the part without bonus or stock.' : ''} I write this when an application asks what you expect.`, box: guesses.options.length ? 'Another amount' : example,
      ...guesses, suggested: [], needed: false, guessed, base },
    // Asked on the same page as the pay. Only when their two figures do not agree, or in a meeting from before, is it a page of its own.
    { id: 'lowest', within: 'pay', name: 'Lowest', ask: 'What is the lowest you would take?', why: crossed ? `You said ${facts.floor} before, and that is more than the pay you want me to ask for.` : said ? `You said ${facts.goal}. ${said} Go back if you want to change it. ${LOWEST_WHY.replace('less.', 'less than the lowest.')}` : LOWEST_WHY, box: goal ? 'Another number' : example, options: lowestPicks(goal, answers.lowest?.picked?.[0]), suggested: [], needed: false },
    { id: 'never', name: 'Never', many: true, optional: true, ask: 'Which jobs should I never show you?', why: intro.employer ? `I ticked ${intro.employer}, because it is the newest job on your CV.` : '', box: 'Anything else you do not want',
      options: [...(intro.employer ? [pick(`avoid:${intro.employer}`, `Jobs at ${intro.employer}`)] : []), ...limitsFor(m, home).map((rule) => pick(rule, capital(ruledOut(rule))))], suggested: intro.employer ? [`avoid:${intro.employer}`] : [], needed: false },
    ...(intro.employer ? [{ ...start, why: `Counted from the day you sign. If you still work at ${intro.employer}, that is your notice period.`, options: [pick(LEFT, `I have already left ${intro.employer}`), ...STARTS.map(inDays)] }] : []),
    ...[...nextOf(m), ...(intro.employer ? [] : [{ ...start, options: STARTS.filter((days) => days !== 60).map(inDays) }])].map(({ kind: _, ...row }) => ({ box: '', ...row, why: '', page: NEXT, suggested: [], needed: false })),
    ...personal.map(({ id, name, ask, why, options, many }) => ({ id, name, ask, why, box: 'In your own words', options: options.map((o) => pick(o)), ...(many && { many }), suggested: [], needed: false })),
  ];
  const known = { 'next:leaving': facts.told.leaving.length > 0, where: facts.remote || facts.cities.length > 0, pay: Boolean(facts.goal), lowest: Boolean(facts.floor) && !crossed, start: facts.notice !== null || Boolean(facts.start), ...Object.fromEntries(Object.keys(facts.permits).map((country) => [`permit:${country}`, rightIn(intro, country) !== null])),
    'next:level': facts.told.level.length > 0 || A_LEVEL.test([...facts.titles, facts.own?.role].join(' ')), 'next:size': facts.told.size.length > 0 || A_SIZE.test([...facts.wish, ...facts.place].map(({ words }) => words).concat(facts.rules).join(' ')), 'next:matters': facts.told.trade.length > 0, 'next:companies': facts.told.companies.length > 0 };
  // Without a pay to ask for, the lowest is only shown when they gave one.
  return [...leadRows(m, known, list), ...list].filter((q) => q.id !== 'lowest' || answers.lowest || facts.floor || !answers.pay?.skipped).flatMap((q) => {
    const more = answers[q.id]?.read?.follow_up;
    // A second question about one answer, never a third. It goes when the answer has come up elsewhere since. "Is that normal?" came with an answer, and is still to be answered.
    const second = more && (answers[`${q.id}+`] || q.id === 'work' || !known[q.id] || settled(q.id, answers[q.id].read))
      ? [{ id: `${q.id}+`, name: q.name, follows: true, ask: more.ask, why: '', box: 'In your own words', options: more.options.filter((o) => q.id !== 'pay' || !under(o, facts.floor, base)).map((o) => pick(o)), suggested: [], needed: q.needed && !home }] : [];
    return [{ ...q, known: Boolean(answers[q.id] ? answers[q.id].lead : known[q.id]) }, ...second];
  });
}

/** Limits to pick from. Those for this one person come last, because they arrive while they may be reading the others. One they ticked stays, also when I would not offer it any more. */
const limitsFor = (m, home) => [...rulesFor(home), ...(planOf(m)?.limits ?? []), ...(m.answers?.never?.picked ?? []).filter((value) => !value.startsWith('avoid:'))].filter((rule, i, all) => all.findIndex((other) => flat(other) === flat(rule)) === i);

/** They told me about themselves, and it named no list of skills. */
const asksUsed = ({ file, cv, answers }) => file === TOLD && Boolean(answers?.used || (cv && !/^## Skills/m.test(cv.markdown)));

const PERMITS = { id: 'permits', title: 'Do you need a work permit in these countries?', why: 'Forms ask this. A citizen or a permanent resident needs none.' };
/** Will I ask about a permit? As far as their CV can tell. */
const asksPermit = (intro) => rightIn(intro, intro.abroad?.country ?? intro.country) === null;
/** So many questions are enough for most people. What everybody is asked comes first, and what is left goes to the personal ones: two at most, and one at least. */
const AT_BEST = 7;
/** How many personal questions there is room for, by what the CV says alone. */
export function roomFor(m) {
  const { intro } = m;
  const own = 5 + Number(asksUsed(m)) + Number(asksPermit(intro)) + Number(Boolean(intro.employer) && !intro.start && typeof intro.notice !== 'number');
  const room = intro.questions?.length ? intro.questions.filter(({ kind }) => !CAN_WAIT.includes(kind)).length : Math.max(1, Math.min(2, AT_BEST - own));
  return room;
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
/** One word for every question they went past, so the last page can put them together. */
const LEFT_OPEN = 'Left open';

/** What I understood from one answer, for the notes above the question. */
function rowWords(m, id, facts = factsOf(m)) {
  const answer = m.answers?.[id];
  const [, country] = id.split('permit:');
  if (country) return `${rightWords({ where: placeName(country), ...RIGHTS.find((right) => right.id === facts.permits[country]) })}${facts.permitEnds && country === facts.country ? ` ${facts.permits[country] === 'need' ? 'The last day you gave me' : 'The last day of your permit'} is ${longDate(facts.permitEnds)}.` : ''}`;
  if (id.startsWith('lead:')) { const { options } = questionsOf(m).find((q) => q.id === id); const right = options.filter(({ value }) => answer?.picked.includes(value)).length; return right ? `${right} of ${options.length} right` : 'Nothing right'; }
  if (id.startsWith('next:')) {
    const said = answer ? [id === 'next:matters' ? answer.picked.map((one, i) => (i ? small(one) : one)).join(' and ') : tappedWords(id, answer.picked), noPay(answer.said, facts.country)].filter(Boolean).join('. ') : facts.told[nextOf(m).find((row) => row.id === id).kind].map(({ words }) => words).join('. ') || (id === 'next:level' ? 'From the job titles you gave me' : 'From what you told me');
    return said || LEFT_OPEN;
  }
  if (answer?.skipped) return { work: workWords(facts) || 'From your CV', pay: facts.floor || facts.current ? NO_GOAL : LEFT_OPEN, lowest: facts.floor || null, never: 'Nothing' }[id] ?? LEFT_OPEN;
  // Not understood yet, so their own words stand beside what they ticked.
  if (answer?.said && !answer.read) return [...questionsOf(m).find((q) => q.id === id).options.filter(({ value }) => answer.picked.includes(value)).map(({ name }) => name), answer.said].join(', ');
  const words = { work: [workWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), where: [placeWords(facts), !answer?.skipped && answer?.read?.note].filter(Boolean).join('. '), pay: facts.payWords ? `${facts.goal}. You said: “${facts.payWords}”` : facts.goal || (answer && (facts.floor || facts.current) ? NO_GOAL : ''), lowest: facts.floor && answer?.said && needsReading('lowest', answer.said, facts.base) ? `${facts.floor}. You said: “${answer.said}”` : facts.floor, never: capital([...facts.avoid.map((name) => `jobs at ${name}`), ...facts.rules.map(ruledOut)].join(', ')), start: capital(facts.start) || (facts.notice === null ? '' : startWords(facts.notice)) }[id];
  const told = [answer, m.answers[`${id}+`]].filter((a) => a && !a.skipped).flatMap((a) => [(a.picked ?? []).join(', '), a.read?.note || a.said]).filter(Boolean);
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
  if (id.startsWith('next:') || id === 'used') return false;
  if (id !== 'pay' && id !== 'lowest') return true;
  const pay = payIn(said, country);
  return !pay || /\d/.test(pay.rest) || pay.rest.split(/\s+/).filter((word) => /[a-z]{4,}/i.test(word) && !/^(fixed|base|about|around|year|yearly|month|monthly|annual|euros?|dollars|gross|total)$/i.test(word)).length > 0;
};

/** The work and the place as they gave them. The personal questions follow from both. */
export const wishOf = ({ answers = {} }) => JSON.stringify(['work', 'where'].map((id) => [answers[id]?.picked, answers[id]?.said]));
/** Is it time to choose the personal questions? Once I know the work and the place, and once more when one of those changes before any of them has an answer. Nothing waits for it, and the talk ends as well without it. */
export function planDue(m) {
  const { answers = {}, intro, plan, problems, agreed, done } = m;
  if (done || !agreed || !intro || intro.questions?.length || !answers.work || viewSession(m).working.plan || problems?.plan) return false;
  // Another window has just asked for it, and it has not begun.
  if (m.choosing?.for === wishOf(m) && Date.now() - Date.parse(m.choosing.at) < 15_000) return false;
  if (plan) return plan.for !== wishOf(m) && !Object.keys(answers).some(isPersonal);
  const { remote, cities } = factsOf(m);
  return Boolean(answers.where) || remote || cities.length > 0;
}
/** Said in the same step that finds it due, so two windows never start it twice. */
const choosing = (m) => ({ for: wishOf(m), at: new Date().toISOString() });

/** Keep an answer, or all of one page: with the lowest they would take (`lowest`), or `rows` of answers. All of it is kept, or nothing. Returns the steps Claude has to take: to understand it, and to choose the personal questions once there is enough to choose them from. */
export async function saveAnswer({ lowest, rows, ...answer }, root = getCallbackRoot()) {
  const all = rows ?? (lowest ? [answer, { id: 'lowest', skipped: !lowest.said && !lowest.picked?.length, ...lowest }] : [answer]);
  let steps = [];
  await change((before) => {
    if (lowest) {
      const [goal, floor] = all.map(({ picked, said }) => said || picked?.[0]);
      if (under(goal, floor, factsOf(before).base)) throw new Error(CROSSED);
      // Without a pay to ask for, the lowest is no question any more. So that one is kept first.
      if (!goal) all.reverse();
    }
    steps = [];
    const given = all.reduce((now, one) => { const { step, ...changes } = withAnswer(now, one); steps.push(...step); return { ...now, ...changes }; }, before);
    const { step: more = [], ...taken } = all.some(({ id }) => id.startsWith('lead:')) ? takeLeads(given) : {};
    steps.push(...more);
    const m = { ...given, ...taken };
    const due = planDue(m);
    if (due) steps.push('plan');
    const tools = m.answers.used !== before.answers.used && before.cv && withUsed(before.cv.markdown, m.answers.used, before.answers.used);
    return { answers: m.answers, problems: m.problems, fixes: m.fixes, ...(tools && { cv: { ...before.cv, markdown: tools } }), ...(due && { choosing: choosing(m) }) };
  }, root);
  return steps;
}

/** The meeting with one answer more, as it was given. `from`: when the answer their window started from was given. A later one, from another window, is not written over unseen. `asked`: the question as it stood there. */
function withAnswer(m, { id, skipped = false, from, asked, ...given }) {
  const question = questionsOf(m).find((q) => q.id === id);
  // `now`: the page looks again.
  if (!question) throw Object.assign(new Error('I do not need that answer any more, so I did not keep it.'), { now: null });
  if (asked !== undefined && asked !== typeset(question.ask)) throw Object.assign(new Error('I changed this question while you were answering. Your words are still here. Read it once more, then press the button again.'), { now: null });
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
  // A sentence with a pay in it stays out of their notes. When that is all they wrote, they have to know.
  if (id.startsWith('next:') && said && !noPay(said, factsOf(m).country)) throw new Error(NO_PAY_HERE);
  // The answers to a second question are plain words, so a tapped one is read like a typed one.
  if (question.follows) [picked, said] = [[], [...picked, said].filter(Boolean).join('. ')];
  if (question.needed && (skipped || (!said && !picked.length))) throw new Error('I cannot start looking without this one.');
  const isPay = id === 'pay' || id === 'lowest';
  if (isPay && !picked.length && noFigure(said) && !(id === 'pay' && leavesPayToMe(said))) throw new Error(NO_FIGURE);
  // The figure they typed is the one they mean, and not one they tapped before it.
  if (isPay && picked.length && payIn(said, factsOf(m).base)) picked = [];
  if (question.most) picked = picked.slice(0, question.most);
  const step = !skipped && needsReading(id, said, factsOf(m).base) ? [`answer:${id}`] : [];
  const own = id === 'pay' ? { goal: said } : id === 'lowest' ? { floor: said } : id === 'start' ? { left: hasLeft(said), [typeof startWhen(said) === 'number' ? 'notice' : 'start']: startWhen(said) } : null;
  // Nothing ticked under work or place, and nothing said, is the same as going by the CV.
  const empty = !said && !picked.length;
  const byCv = ((skipped || empty) && (id === 'work' || id === 'where')) || (skipped && id === 'never') ? question.suggested : null;
  const answer = { picked: byCv ?? picked, said, skipped: (skipped || empty) && !byCv, at: new Date().toISOString(), on: localToday(), read: said && !step.length ? own : null, ...(ends !== undefined && { ends }) };
  // Back and then Next with nothing changed is no new answer: Claude has read this one, and what I asked about it stays.
  const same = (ticks) => isDeepStrictEqual([ticks, before.said, before.skipped, before.ends], [answer.picked, said, answer.skipped, answer.ends]);
  if (before && !before.lead && (before.read || !step.length) && (same(before.picked) || same(ticksOf(before, factsOf(m).country)))) return { step: [], answers: m.answers, problems: m.problems };
  const rest = { ...m.answers };
  delete rest[`${id}+`]; // it followed from the old answer
  return { step, answers: { ...rest, [id]: answer }, problems: { ...m.problems, [`answer:${id}`]: null, ...(/^(?:work|where)$/.test(id) && { plan: null }) } };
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

/** Said once, on the page after it happened. */
function lostFable({ answers }, root) {
  const away = fableAway(root);
  return away && !Object.values(answers).some(({ at }) => at > away) ? 'Fable is not available right now, so Opus asks the rest.' : null;
}

/** Where the meeting is, for the screen. */
export function viewMeeting(root = getCallbackRoot()) {
  const m = loadMeeting(root);
  if (!m?.source || (m.done && Date.now() - Date.parse(m.done) > NEW_FOR_MS)) return { moment: isSettled(root) ? 'settled' : 'cv', found: existsSync(path.join(root, 'cv.md')), door: doorOf(m), more: m?.more?.profile?.file ?? null };
  const { working, problems } = viewSession(m);
  const facts = factsOf(m);
  const questions = questionsOf(m).map((q) => {
    const [answer, words] = [m.answers[q.id], rowWords(m, q.id, facts)];
    const known = { where: { picked: [...facts.from.map((from) => remoteTick(from, facts.country)), ...facts.cities.map((city) => `city:${city}`)] }, pay: { said: facts.goal }, lowest: { said: facts.floor }, start: facts.start ? { said: facts.start } : { picked: [String(facts.notice)] } }[q.known && q.id] ?? (q.known && { picked: q.suggested });
    return { ...q, answered: Boolean(answer) || q.known, at: answer?.at ?? null, picked: [], said: '', ...known, ...(answer && { picked: ticksOf(answer, facts.country), said: answer.said }), words, open: words === LEFT_OPEN, pending: Boolean(working[`answer:${q.id}`]), problem: problems[`answer:${q.id}`]?.message ?? null, limit: Boolean(problems[`answer:${q.id}`]?.limit), final: Boolean(problems[`answer:${q.id}`]?.final) };
  });
  const open = questions.some((q) => !q.answered);
  const reading = COPY.some((step) => working[step]);
  // Both parts can be there a moment before the step that wrote them ends. Until they have said something, that is still the first reading.
  const moment = m.done ? 'job' : !m.cv || !m.intro || (!m.agreed && (reading || working.door) && !m.fixes.length) ? 'reading' : !m.agreed ? 'introduction' : open ? 'talk' : 'plan';
  const [jobs, lines] = [jobsOn(m), linesOf(m)];
  const planning = !m.done && !m.intro?.questions?.length && !planOf(m) && !problems.plan;
  const missing = [!facts.contact.full_name && 'name', !isEmail(facts.contact.email) && 'email', !facts.country && 'country', facts.years === null && 'years', ...jobs.map(({ dates }, i) => !dates && `dates-${i}`)].filter(Boolean);
  return {
    moment, door: doorOf(m), first: m.first, file: m.file, count: m.words, copied: Boolean(m.cv), introduced: Boolean(m.intro),
    reading, problem: COPY.map((step) => problems[step]).find(Boolean) ?? null, behind: m.cv && isBehind(m) ? { working: working.copy ?? false, problem: problems.copy ?? null } : null,
    cv: m.cv && { markdown: (m.done && readText(path.join(root, 'cv.md'))) || m.cv.markdown, street: withoutStreet(m, facts) }, intro: m.intro && { text: m.intro.text, proof: m.intro.proof, unsure: doubtsOf(m), again: Boolean(m.fixes?.some(({ earlier, right, lead }) => !earlier && !right && !lead)) }, questions,
    // They can still be asked something that is not on this list.
    planning, more: moreOf(m, problems.leads), aside: lostFable(m, root), pages: m.intro && { waiting: Number(Boolean(working.leads)) + (planning ? roomFor(m) : 0) + Number(asksPermit(m.intro) && (!m.answers.where || questions.some((q) => q.id === 'where' && q.pending)) && !questions.some((q) => q.page === PERMITS && !q.known)) },
    facts: { contact: facts.contact, country: facts.country, years: facts.years, doctorate: facts.doctorate, current: facts.current }, jobs, missing, unsaid: lines.length ? asOne(lines.map(shown)) : null,
  };
}

/** Each new introduction and each new copy finds something more to ask. After two answers what is still open waits for the questions that come later, or they never get past it. */
export const askedEnough = (fixes = []) => fixes.filter(({ earlier, right, lead }) => !earlier && !right && !lead).length >= 2;
/** What I could not work out, on their CV or in my copy of it. One box answers all of it. */
export const doubtsOf = ({ intro, cv, fixes = [] }) => [...(!askedEnough(fixes) ? intro?.unsure ?? [] : []).map(({ what }) => what), ...(cv?.check ?? [])].filter((doubt) => !fixes.some(({ right, asked }) => right && asked.includes(doubt)));

/** What they answered or put right on the introduction, each with what I asked. "That is right" changes nothing in the CV, so nobody waits for Claude to read it again. Returns the steps Claude has to take. */
export async function putRight(answers, root = getCallbackRoot()) {
  let steps = [];
  await change((m) => {
    // The same answer from another window, while the first one is not in their CV yet, is said once.
    const told = ({ words, asked }) => m.fixes.some((fix) => fix.words === words && (!asked || fix.asked?.includes(asked)) && (fix.right || !fix.on));
    const fixes = answers.filter((one) => !told(one)).map(({ words, asked }) => ({ words, asked: asked ? [asked] : [], ...(asked && words === RIGHT && { right: true, on: localToday() }) }));
    const settled = fixes.every(({ right }) => right);
    steps = !settled || (!fixes.length && COPY.some((step) => viewSession(m).problems[step])) ? COPY : [];
    return fixes.length ? { fixes: [...m.fixes, ...fixes], ...(settled && m.cv && !isBehind(m) && { cv: { ...m.cv, fixed: m.fixes.length + fixes.length } }) } : null;
  }, root);
  return steps;
}

/** What they are told when I leave their street out. */
const withoutStreet = (m, { contact }) => (['', contact.location].includes(contactFrom(m.cv.markdown).location) ? null : `Your CV gives your street. I will take it out and write only “${contact.location}”, because an employer needs no more before an offer.`);

/* What else they gave me to read: their LinkedIn page, their GitHub, and what another AI knows about them. All of it is a lead, and none of it counts before they tick it. */

/** The question that each kind of lead answers. `done`, work they did, is the one that goes into their CV. */
export const LEAD_FOR = Object.freeze({ work: 'work', where: 'where', pay: 'pay', lowest: 'lowest', never: 'never', start: 'start', leaving: 'next:leaving', level: 'next:level', size: 'next:size', matters: 'next:matters', companies: 'next:companies' });
const LEADS = { id: 'leads', title: 'I read more about you', why: 'Tick what is right, and I ask you less. What you leave stays out.' };
/** "45 LPA" alone could also be what they earn now. */
const PAY_LEAD = { pay: ', as what you want to earn', lowest: ', as the least you would take' };
/** Where each of them comes from, in the order they stand on the page. */
const FROM = { profile: 'On LinkedIn', github: 'On GitHub', ai: 'From your AI' };
const githubOf = ({ more }) => (more?.github ? `github.com/${more.github}` : '');

/** Before their CV is there. Version 1.9.1 cannot open a meeting without one, and takes one that is long over for none, so whoever goes back to it can begin. */
const NOT_BEGUN = { done: new Date(0).toISOString() };

/** Keep one of them before they give me their CV. An empty one takes it back. @param {{ profile?: { file: string, text: string } | null, github?: string, ai?: string }} given */
export async function setMore({ github, ...given }, root = getCallbackRoot()) {
  const login = github && normalizeGithubUser(github);
  if (github && !login) throw new Error('I cannot read that GitHub address. Write it like github.com/your-name.');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  await change((m) => (m?.source ? null : { ...NOT_BEGUN, more: { ...m?.more, ...given, ...(github !== undefined && { github: login || '' }) } }), root);
}
const hasMore = ({ more }) => Boolean(more?.profile || more?.github || more?.ai);

/** The page where they tick what is right. What I know from their CV, or from an answer of their own since, is no question any more. `list`: the questions of this meeting. */
function leadRows({ leads, answers = {} }, known, list) {
  const open = (leads ?? []).filter(({ about }) => { const id = LEAD_FOR[about]; return !id || (list.some((q) => q.id === id) && (answers[id] ? answers[id].lead : !known[id])); });
  return Object.entries(FROM).map(([from, name]) => ({ id: `lead:${from}`, page: LEADS, name, ask: name, why: '', box: '', many: true, optional: true, suggested: [], needed: false, options: open.filter((lead) => lead.from === from).map(({ id, about, says, guess }) => pick(id, `${says}${PAY_LEAD[about] ?? ''}${guess ? ' (your AI guessed this)' : ''}`)) })).filter(({ options }) => options.length);
}

/** What they ticked there counts as said by them. A wish answers its question, and work goes into their CV with its next copy. */
function takeLeads(m) {
  const ticked = m.leads.filter(({ id }) => Object.keys(m.answers).some((row) => row.startsWith('lead:') && m.answers[row].picked.includes(id)));
  const words = Object.fromEntries(Object.entries(LEAD_FOR).map(([about, id]) => [id, ticked.filter((lead) => lead.about === about).map(({ says }) => says).join('. ')]));
  // One they left out this time goes again, and one that is as it was stays understood.
  let now = { ...m, answers: Object.fromEntries(Object.entries(m.answers).filter(([id, { lead, said }]) => !lead || said === words[id])) };
  const step = [];
  for (const [id, said] of Object.entries(words)) {
    const question = said && !now.answers[id] && questionsOf(now).find((q) => q.id === id);
    if (!question || (id === 'lowest' && under(words.pay, said, factsOf(now).base))) continue;
    try {
      const { step: reads, ...changes } = withAnswer(now, { id, said, picked: id === 'never' ? question.suggested : [] }); // the employer they have now stays out of the search
      step.push(...reads);
      now = { ...now, ...changes, answers: { ...changes.answers, [id]: { ...changes.answers[id], lead: true } } };
    } catch { /* words I cannot use, such as a day that does not exist: then I ask */ }
  }
  const copying = Boolean(viewSession(m).working.copy);
  let { fixes } = m;
  for (const { id, says } of m.leads.filter(({ about }) => about === 'done')) {
    const last = fixes.findLast(({ lead }) => lead === id);
    const right = ticked.some((lead) => lead.id === id);
    if (right === Boolean(last && !last.out)) continue;
    // One that is not in their CV yet needs no second word to take it back.
    fixes = last && !last.on && !copying ? fixes.filter((fix) => fix !== last) : [...fixes, right ? { words: says, asked: ['What is right of what I read about you elsewhere?'], lead: id } : { words: `Take this out again, it is not right: ${says}`, asked: [], lead: id, out: true }];
  }
  if (fixes.length > m.fixes.length && !copying) step.push('copy'); // the copy I am at goes on with it
  return { answers: now.answers, problems: now.problems, fixes, step };
}

/** How far I am with it. `problem`: what I could not read, for them to know that I ask instead. */
const moreOf = (m, problem) => (hasMore(m) ? { read: Boolean(m.leads), problem: problem && !problem.limit ? `I could not read what else you gave me, so I ask you instead. ${problem.message}` : m.more.shut ? 'I could not open your GitHub page, so I go by the rest.' : null } : null);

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
    more: [...facts.wish, ...told.wish, ...told.more], leaving: told.leaving, level: [...told.level, ...told.break], size: told.size, drains: told.drains, trade: told.trade, companies: told.companies, liked: likedOf(m), place: facts.place, proof: m.intro?.proof, corrected: corrections(m, facts.country),
  });
}

/** The posts on the last page that they said yes to, each as the few words I kept of it (first-look.mjs). */
const likedOf = ({ posts = {} }) => Object.values(posts).filter(({ want }) => want).flatMap(({ words, on }) => (words ? [{ words, on, ask: 'Which of these jobs would you take?' }] : []));

/** What they answered or put right on the introduction. Not all of it is for a CV, such as a layoff, and pay they named is no part of it. */
const corrections = ({ fixes }, country) => fixes.filter(({ lead, out, on }) => !lead || (!out && !on)).map(({ words, on, asked = [] }) => ({ on, ask: asked.join(' '), words: noPay(words, country) })).filter(({ words }) => words);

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
  const ended = want.notice === 0 && m.answers?.['next:leaving']?.picked?.includes(ENDED);
  const left = m.intro?.employer && (ended || (start && !start.skipped && (start.picked.includes(LEFT) || hasLeft(start.said))));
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
const theirCv = (m) => Object.entries({ location: factsOf(m).contact.location, github: factsOf(m).contact.github, ...m.details?.contact }).reduce((text, [key, value]) => inHistory(text, key === 'full_name' ? 'name' : key, value), m.cv.markdown);

/** They agree with the last page: hand everything to the files the engine reads, and go and find the job. `without`: they go on without a correction that is not in their CV. */
export async function settle({ start = startWorker, without = false } = {}, root = getCallbackRoot()) {
  await oneCv(root); // what they changed under You since this page was drawn stays
  const said = loadMeeting(root);
  if (!said?.cv || !said.agreed) throw new Error('Give me your CV first.');
  if (said.done) return said;
  if (isBehind(said) && !without) throw Object.assign(new Error('I have not put what you corrected into your CV yet.'), { now: null }); // `now`: the page looks again
  const m = { ...said, cv: { ...said.cv, markdown: theirCv(said) } };
  const { want, error } = wantOf(m);
  if (!want) throw new Error(error);
  const undated = jobsOn(m).find(({ dates }) => !dates);
  if (undated) throw new Error(`Tell me when you were at ${undated.company}. Employers look for that first, so I cannot write a CV without it.`);
  await clearDoor(root, m);
  const names = !existsSync(path.join(root, 'portals.yml')); // their search has every name I know, so I never offer them (the question `names`)
  await writeSetup(root, m, want);
  const asked = (all, ask) => all.map((one) => ({ ...one, ask: one.ask || ask }));
  keepMeeting([...asked(want.more, 'What work should I look for?'), ...want.level, ...want.size, ...want.drains, ...want.trade, ...want.companies, ...want.liked, ...asked(want.place, 'Where do you want to work?'), ...asked(want.corrected, 'What is not right in how I introduce you?'),
    ...(want.payWords ? [{ ask: 'What pay should I ask for?', words: want.payWords }] : [])], root);
  const lines = linesOf(m);
  keepLines(lines, root);
  putStart(root);
  for (const name of factsOf(m).avoid) await avoidCompany(name, root);
  const { base, remote, cities, tracks } = factsOf(m);
  await addEmployers({ country: base, remote, cities, tracks, limit: BEST_EMPLOYERS }, { root }).catch((err) => console.error('no employers added:', err.message));
  // The You page offers this again, so it must not undo a setup that worked.
  if (!existsSync(path.join(root, 'data', 'cv-approved.json'))) await approveFirstCv(root, m.cv.markdown).catch((err) => console.error('no approved CV:', err.message));
  const saved = await change(() => ({ done: new Date().toISOString(), names }), root);
  // An older version wondered about results when it read their CV, and those are there to be asked at once. The rest is chosen while I look.
  const since = (about) => lines.find(({ q, undo }) => undo?.line && q.quote === about)?.undo.line ?? about; // a line that says what they did by now
  askInTalk((m.intro.questions ?? []).filter(({ kind }) => kind === 'proof').map(({ ask, about }) => ({ ask, line: since(about), kind: 'changed', quick: true })), root);
  queuePlan(root);
  addWork({ kind: 'first', subject: FIRST }, root);
  if (saved.door?.kind === 'interview' && !saved.door.n) await openDoor(root, start).catch((err) => console.error('The interview was not set up:', err));
  start(root);
  return saved;
}

/** The house rules, the voice guide and the tracker start as the engine's own. */
function putStart(root) {
  for (const [file, template] of [['modes/_custom.md', 'modes/_custom.template.md'], ['voice-dna.md', 'templates/voice-dna.template.md']]) putNew(root, file, readFileSync(path.join(HERE, '..', template), 'utf8'));
  if (!existsSync(resolveTrackerPath(root))) putNew(root, path.relative(root, resolveTrackerPathForWrite(root)), NEW_TRACKER_CONTENT);
}

/* The other two doors: an interview that is coming, and a job they want. It is kept here (`door`) before they give me their CV. */

const oneLine = (words) => String(words ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
/** What they came with. Null takes it back. */
export async function setDoor({ kind, company, title, on = null, time = null, round = null, post = '' }, root = getCallbackRoot()) {
  if (isSettled(root)) throw new Error('You are already set up. Add it on the Jobs page or under Interviews.');
  const { url, text } = readPasted(String(post ?? ''));
  const them = { company: oneLine(company), title: oneLine(title) };
  if (kind === 'interview') {
    if (![them.company, them.title].every((words) => /[\p{L}\p{N}]/u.test(words))) throw new Error('Tell me the company and the title of the job.');
    if (!isDay(on) || on < localToday()) throw new Error('Tell me the day of the interview, today or later.');
  }
  if (kind === 'job' && !url && !text) throw new Error('Give me its link, or paste the whole post.');
  const refuses = !text && url && refusesSoftware(url);
  if (refuses) throw new Error(`${refuses} does not let software read its pages. Open the post yourself, copy all of it and paste the text here.`);
  if (text) {
    const checked = (await import('../engine/capture-jd.mjs')).validatePastedText(text);
    if (!checked.ok) throw new Error(checked.error.replaceAll('posting', 'post'));
  }
  mkdirSync(path.join(root, 'data'), { recursive: true });
  await change((m) => (m?.door?.n ? null : { ...(!m?.source && NOT_BEGUN), door: kind === 'interview' ? { kind, ...them, on, time: /^\d\d:\d\d$/.test(time ?? '') ? time : null, round: Object.hasOwn(ROUNDS, round ?? '') ? round : null, url, text } : kind === 'job' ? { kind, url, text } : null }), root);
}

/** The same for the page. */
const doorOf = (m) => (m?.door ? (({ kind, company = '', title = '', on = null, time = null, round = null, url, text, n = null, name = null, problem = null }) => ({ kind, company, title, on, time, round, post: [url, text].filter(Boolean).join('\n'), n, name, problem: problem ?? m.problems?.door?.message ?? null }))(m.door) : null);

/** What I set up for an interview before the rest of this meeting. Only their CV and what I noted from it is in their own folder, and their profile waits here (person.mjs), so everything else in the app still begins with the meeting. */
const DOOR = path.join('data', 'door');
const NOTED = ['modes/_profile.md', 'modes/_brief.md'];
const NOT_GIVEN = 'not-given@example.com';

/** Somebody with an interview goes straight from their CV to preparing for it. What I need to know for that is in the CV, and what they look for can wait. */
export async function openDoor(root = getCallbackRoot(), start = startWorker) {
  const m = loadMeeting(root);
  const { door } = m;
  if (door?.kind !== 'interview' || door.n || !m.cv || !m.intro) return;
  let cv;
  if (!isSettled(root)) {
    const [facts, at] = [factsOf(m), new Date().toISOString()];
    const likely = questionsOf(m).find(({ id }) => id === 'work').suggested;
    const early = { ...m, answers: { work: { picked: likely.length ? likely : [`own:${door.title}`], said: '', at }, where: { picked: [], said: '', at }, ...m.answers }, details: { ...m.details, contact: { ...facts.contact, email: isEmail(facts.contact.email) ? facts.contact.email : NOT_GIVEN }, years: facts.years ?? 0 } };
    const { want } = wantOf(early);
    if (!want) return; // I do not know the country yet, and that is one of the first things I ask
    const dir = path.join(root, DOOR);
    rmSync(dir, { recursive: true, force: true });
    await writeSetup(dir, early, want);
    const profile = getProfilePath(dir);
    writeWhole(profile, [facts.years === null && ['years_of_experience', ''], !isEmail(facts.contact.email) && ['email', '']].filter(Boolean).reduce((text, [name, value]) => setField(text, 'candidate', name, value), readText(profile)));
    cv = existsSync(path.join(root, 'cv.md')) ? undefined : m.cv.markdown.trim();
    for (const name of ['cv.md', ...NOTED, 'data/pipeline.md']) putNew(root, name, readText(path.join(dir, name)));
    putStart(root);
  }
  const { recordTalk } = await import('./evaluate.mjs');
  const n = await recordTalk({ company: door.company, title: door.title }, root);
  await setStatus(root, '--report', n, 'Interview');
  // The round is there before the day, because the day is what the plan is made for.
  if (door.round) saveKit(n, { interview: { minutes: null, link: null, round: door.round, round_name: null, with: [], notes: [] } }, root);
  (await import('./reply.mjs')).setInterview(n, { date: door.on, time: door.time }, root);
  if (door.url || door.text) addWork({ kind: 'add', subject: door.url.slice(-70) || `${door.text.length} ${door.text.slice(0, 60)}`, label: `Reading ${shortName(door.url, door.text)}`, input: { url: door.url, text: door.text, n } }, root);
  await change((now) => ({ door: { ...now.door, n, ...(cv !== undefined && { cv, fixed: now.cv?.fixed ?? 0 }) } }), root);
  start(root);
}

/** Once the interview is set up, their CV is in use beside this meeting. What is changed here goes there, and what is changed there comes here (`door.cv`: as both had it last). */
const oneCv = (root) => change((m) => {
  if (m?.door?.cv === undefined || !m.cv) return null;
  const file = path.join(root, 'cv.md');
  const [theirs, mine] = [readText(file).trim(), m.cv.markdown.trim()];
  if (theirs === mine) return m.door.cv === mine ? null : { door: { ...m.door, cv: mine, fixed: m.cv.fixed } };
  // Both changed: theirs stays, and what they put right here is put in once more.
  if (theirs && theirs !== m.door.cv) return { cv: { ...m.cv, markdown: theirs, ...(mine !== m.door.cv && { fixed: m.door.fixed }) }, door: { ...m.door, cv: theirs } };
  writeWhole(file, `${mine}\n`);
  return { door: { ...m.door, cv: mine, fixed: m.cv.fixed } };
}, root);

/** The meeting is over, so what I noted from the CV alone makes room for all they said. A file that was changed since is theirs and stays. */
function clearDoor(root, m) {
  const dir = path.join(root, DOOR);
  if (!existsSync(dir)) return;
  if (m.door?.cv !== undefined) writeWhole(path.join(root, 'cv.md'), `${m.cv.markdown.trim()}\n`);
  for (const name of NOTED) if (readText(path.join(root, name)) === readText(path.join(dir, name))) rmSync(path.join(root, name), { force: true });
  rmSync(path.join(root, 'data', 'read-for.json'), { force: true }); // or the posts of the first look are read once more for all they said here (read-jobs.mjs)
  rmSync(dir, { recursive: true, force: true });
}

/** Their CV has arrived, in any form. In place of an earlier one it changes nothing they told me themselves. Only the questions that CV raised are gone with it, and "I have already left" the company it named. */
export async function begin({ text, file = null }, root = getCallbackRoot(), start = startSteps) {
  if (isSettled(root)) throw new Error('You are already set up. Change your CV on the You page.');
  mkdirSync(path.join(root, 'data'), { recursive: true });
  const { answers, door, more, leads } = await change((before) => ({ at: new Date().toISOString(), source: text, file, words: countWords(text), cv: null, intro: null, plan: null, agreed: null, door: before?.door ? { ...before.door, ...(before.door.n && { cv: readText(path.join(root, 'cv.md')).trim() }) } : null, more: before?.more ?? null, leads: before?.leads ?? null, fixes: (before?.fixes ?? []).map((fix) => ({ ...fix, earlier: true })), answers: Object.fromEntries(Object.entries(before?.answers ?? {}).filter(([id, { picked }]) => !/^own\d/.test(id) && !isPersonal(id) && !picked?.includes(LEFT))), details: before?.details ?? {}, done: null, first: null, working: {}, problems: {} }), root);
  return start([...COPY, ...(hasMore({ more }) && !leads ? ['leads'] : []), ...(door?.kind === 'interview' && !door.n ? ['door'] : []), ...Object.keys(answers).filter((id) => answers[id].said && !answers[id].read).map((id) => `answer:${id}`)], root);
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
