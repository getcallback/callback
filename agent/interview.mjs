/**
 * Interview practice, plans and debriefs. Each is a file in data/interviews/, saved at every step, so a closed window or a used-up Claude account loses nothing.
 * kind: practice (questions and answers with the agent), real (what happened in a real interview) or plan (the days before one).
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { startApart } from '../engine/lib/computer.mjs';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { contentLines, findField, parseStories, splitStoryBlocks, STORY_FIELDS } from '../engine/lib/story-bank.mjs';
import { isBooked, loadApplications, stillAhead, wentQuiet } from './applications.mjs';
import { pickExercise, RULE, sameQuestion, weakSpots } from './exercise.mjs';
import { flat, saysNothing } from './grounding.mjs';
import { loadPost } from './job-reads.mjs';
import { loadLibrary, turnedDown } from './library.mjs';
import { pageText } from './cv-text.mjs';
import { cvOf, loadKit, openAnswers, readJson, readText, writeWhole } from './kits.mjs';
import { approvedCv, history, onBreak, readProfile, theirPay } from './person.mjs';
import { checksFor, runTests } from './interview-code.mjs';
import { namedPay, payToAsk } from './offer.mjs';
import { paysNamed } from './pay-range.mjs';
import { languageFor, languagesFor, levelOf, likelyRounds, panelFor, ROUNDS, roundFor, startWith, trackOf, TRACKS } from './rounds.mjs';
import { OLD } from './claude.mjs';
import { aboutTalk, dayWords, plus } from './timeline.mjs';
import { addWork, alive, isBack, listWork, TRY_AGAIN_MS, workId } from './work.mjs';
import { atWords } from '../web/src/lib/applications.mjs';
import { byQuestion } from '../web/src/lib/interviews/words.mjs';
import { settledOnPhone } from '../web/src/lib/offers.mjs';
import { waitWords } from '../web/src/lib/when-back.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export { LANGUAGES, languagesFor, ROUNDS, roundFor, roundsIn, TRACKS } from './rounds.mjs';

const ID = /^[\w-]{1,60}$/;
const dir = (root) => path.join(root ?? getCallbackRoot(), 'data', 'interviews');
const fileOf = (id, root) => path.join(dir(root), `${id}.json`);

/** Old files can hold the "[]" or "null" that Claude wrote for nothing. */
const cleaned = (turn) => (turn.feedback ? { ...turn, feedback: Object.fromEntries(Object.entries(turn.feedback).map(([part, value]) => [part, saysNothing(value) ? null : value])) } : turn);

export function loadSession(id, root) {
  const session = ID.test(id) ? readJson(fileOf(id, root)) : null;
  return session?.turns ? { ...session, turns: session.turns.map(cleaned) } : session;
}

function save(session, root) {
  writeWhole(fileOf(session.id, root), JSON.stringify(session, null, 1));
  return session;
}

/** Read, change and write as one step. The app and two answers from Claude write the same file, and none may undo another. */
export async function change(id, edit, root) {
  const lock = await acquireDirLock(`${fileOf(id, root)}.lock`, { timeoutMs: 5_000, retryMs: 20, staleMs: 30_000, createParent: true });
  try {
    const session = loadSession(id, root);
    return session && save({ ...session, ...edit(session) }, root);
  } finally {
    releaseOrWarn(lock);
  }
}

/** Newest first. What is no session is passed over, such as the copy "… 2.json" that Finder or iCloud leaves here. */
export function listSessions(root) {
  let names;
  try {
    names = readdirSync(dir(root));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return names.filter((name) => name.endsWith('.json')).map((name) => loadSession(name.slice(0, -5), root)).filter((session) => typeof session?.at === 'string').sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * The round that is ahead with a company: the one their message named, or else the one they made a plan for. A plan I made by myself knows no more than I do.
 * It is ahead until they tell me how it went, even on its own day. One they gave no name to may have been that one.
 */
function roundAhead(sessions, { round, on } = {}) {
  const over = (one, day) => sessions.some((s) => s.kind === 'real' && s.date >= day && [one, null, 'full'].includes(s.round));
  if (round && round !== 'full' && on >= localToday() && !over(round, on)) return round;
  return sessions.findLast((s) => s.kind === 'plan' && !s.auto && s.date >= localToday() && !over(s.round, s.date))?.round ?? null;
}

/**
 * The practice to carry on with for each application: the newest they stopped partway, when it is for the round that is ahead.
 * With no such round known, it is any since the last interview they told me about. One that never got its first question has nothing to carry on with.
 * @param {object[]} sessions newest first
 * @param {{ n: string, interview_round?: string | null, interview_on?: string | null }[]} applications
 */
export function halfDone(sessions, applications = []) {
  const found = [...new Set(sessions.flatMap((s) => s.job?.n ?? []).map(String))].map((n) => {
    const mine = sessions.filter((s) => String(s.job?.n) === n);
    const { interview_round: round, interview_on: on } = applications.find((a) => a.n === n) ?? {};
    const ahead = roundAhead(mine, { round, on });
    const met = mine.findIndex((s) => s.kind === 'real');
    const open = (ahead || met < 0 ? mine : mine.slice(0, met)).find((s) => s.kind === 'practice' && !s.ended && s.turns.length && (!ahead || s.round === ahead));
    return [n, open?.id];
  });
  return new Map(found.filter(([, id]) => id));
}

export function removeSession(id, root) {
  if (!loadSession(id, root)) return false;
  rmSync(fileOf(id, root));
  return true;
}

const WEIGHTS = { answered: 0.4, proof: 0.35, structure: 0.15, length: 0.1 };

/** An answer that misses the question, or gets something wrong, cannot be rescued by being well told. */
export function answerScore(scores, wrong = null) {
  const total = Object.entries(WEIGHTS).reduce((sum, [part, weight]) => sum + scores[part] * weight, 0);
  return Math.round(Math.min(total, scores.answered + 0.9, wrong ? 2.9 : 5) * 10) / 10;
}

const BETWEEN = { no: [0, 2.9], close: [3, 3.9], yes: [4, 5] };
/** How a session went: the last try at each question counts, and the debrief has the last word. */
export function sessionScore({ turns = [], debrief }) {
  const last = byQuestion(turns.filter((turn) => turn.feedback)).map((tries) => tries.at(-1).feedback.score);
  if (!last.length) return null;
  const [least, most] = BETWEEN[debrief?.move_on] ?? [0, 5];
  return Math.min(most, Math.max(least, Math.round((last.reduce((a, b) => a + b, 0) / last.length) * 10) / 10));
}

// An hour is no claim: "2:50", "3 am", "2 in the morning".
const HOUR = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\b)?|\d{1,2}(?:\s?[ap]\.?m\b|\s?o['’]clock\b| (?:in the (?:early )?(?:morning|afternoon|evening)|at night)\b)`;
// "1 in 9" is one figure, and the number in "GPT-4", "p99" or "k8s" is part of a name.
const FIGURE = String.raw`(?:\d+ (?:in|out of) (?=\d))?\$?\d(?:[\d,.]*\d)?[%+]?[a-z]*`;
const NUMBER = new RegExp(String.raw`(?<![\p{L}\d.,:]|\p{L}-)(?:(?<hour>${HOUR})|(?<figure>${FIGURE})(?:[ -]+(?!(?:after|an?|and|as|at|because|before|but|by|for|from|if|in|instead|is|it|of|on|or|per|since|so|than|that|the|then|to|was|when|where|which|while|who|with)\b)[a-z]+)?)`, 'giu');
export const TO_CONFIRM = '[number to confirm]';

/** "3 percent" and "3%" are one figure. */
const signs = (text) => flat(text).replace(/(\d) ?per ?cent\b/g, '$1%');
/** `story` with `tell` in place of each number their CV does not have next to the same word. */
function eachUnconfirmed(story, known, tell) {
  const facts = signs(known);
  const has = (found) => new RegExp(`(?<!\\d[.,]?)${signs(found).replace(/[$+.]/g, '\\$&')}(?!\\d)`).test(facts);
  return story.replace(NUMBER, (found, ...rest) => { const { hour, figure } = rest.at(-1); return hour || has(found) ? found : tell(found, figure); });
}

/** Numbers in `story` that their CV does not have next to the same word. */
export function unconfirmedNumbers(story, known) {
  const found = new Set();
  eachUnconfirmed(story, known, (whole) => { found.add(whole); return whole; });
  return [...found];
}

/** Text that is safe to hand to a model writing answers: a number only the story has is taken out. */
export const withoutUnconfirmed = (story, known) => eachUnconfirmed(story, known, (whole, figure) => TO_CONFIRM + whole.slice(figure.length));

const storyFile = (root) => path.join(root ?? getCallbackRoot(), 'interview-prep', 'story-bank.md');

export function loadStories(root) {
  const known = history(root);
  return parseStories(readText(storyFile(root))).map(({ line, ...story }) => ({
    ...story, unconfirmed: unconfirmedNumbers(['title', 'situation', 'task', 'action', 'result', 'reflection'].map((part) => story[part]).join('\n'), known),
  }));
}

/** A plan of their own, when they keep one there. Callback does not write it. */
export const practicePlan = (root) => readText(path.join(root ?? getCallbackRoot(), 'interview-prep', 'practice-plan.md'));

function reportSection(n, letter, root) {
  const folder = path.join(root ?? getCallbackRoot(), 'reports');
  let names = [];
  try {
    names = readdirSync(folder);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const name = names.find((file) => file.startsWith(`${String(n).padStart(3, '0')}-`));
  const section = name && readText(path.join(folder, name)).split(/^(?=## )/m).find((part) => part.startsWith(`## ${letter}`));
  // The old table of stories is eight columns wide and repeats the story bank.
  return section ? section.split('\n').slice(1).filter((line) => !line.startsWith('|')).join('\n').trim() : '';
}

/** The kind of work they look for, and how far along they are. */
function person(root) {
  const { candidate, target_roles: roles, location } = readProfile(root);
  return { track: (roles?.primary ?? []).map(trackOf).find(Boolean) ?? 'backend', years: candidate?.years_of_experience ?? 3, india: /^india$/i.test(location?.country ?? ''), away: onBreak(approvedCv(root)) };
}

/** Who they are when there is no job: the kind of work they picked now, picked last time, or look for. */
function someone(track, root) {
  const me = person(root);
  const kind = [track, listSessions(root).find((s) => s.kind === 'practice' && !s.job)?.track].find((id) => TRACKS[id]) ?? me.track;
  return { track: kind, level: kind === 'leading' ? 'manager' : levelOf('', me.years) };
}

const MEETS_ON = /\b(?:(?:Microsoft|MS) (Teams)|(?:on|over|via|by|same|a|an|the) (Teams)(?= (?:link|call|meeting|invite|video))|(?:on|over|via) (Teams)\b|(Google Meet|Zoom|Webex|Skype|WhatsApp)\b)/i;
const APPS = { teams: 'Microsoft Teams', 'google meet': 'Google Meet', zoom: 'Zoom', webex: 'Webex', skype: 'Skype', whatsapp: 'WhatsApp' };
/** The app they meet in, as the newest invitation that names one says. For a page that has no link to it. */
export function meetsOn(replies = []) {
  const said = replies.filter(({ kind, scam }) => kind === 'interview' && !scam).map(({ text }) => text?.match(MEETS_ON)?.slice(1).find(Boolean)).find(Boolean);
  return said ? APPS[said.toLowerCase()] : null;
}

/** What the company said on a call after its letter. Whoever plays it in a practice knows that too, or it goes back to the older figures. */
const sinceLetter = (phone) => (phone ? `\n\nSaid by the company on a call after this letter, and not in writing yet:\n${[...phone.terms.map(({ what, says, letter }) => `${what}: ${says}${letter ? `, and no longer ${letter}` : ''}.`), ...phone.also].map((line) => `- ${line}`).join('\n')}` : '');

/** One application, with everything known about its interviews. `n` is the report number. */
export function loadTarget(n, root) {
  const entry = loadApplications(root).find((application) => application.n === String(Number.parseInt(n, 10)));
  if (!entry) return null;
  const kit = loadKit(entry.n, root);
  const { track, years } = person(root);
  // Once they signed with this company, no talk with it is ahead.
  const hired = /^hired$/i.test(entry.status);
  const next = hired || (kit?.interview?.told && kit.interview.told === kit.interview_on) ? null : kit?.interview; // one they told me about is behind them
  const asks = payToAsk(kit, entry.row, root);
  // The pay this company has from them. The plan is written while the answer to an invitation waits to be sent, so the figure in it counts too.
  const inDraft = paysNamed(kit?.messages?.[0]?.body, asks?.currency);
  const told_pay = asks && [theirPay(namedPay(kit, entry.row, root) ?? '', asks.currency), ...inDraft].some((pay) => pay?.low === asks.low) ? asks.words : inDraft.at(-1)?.words ?? null;
  return {
    // The round their own message named, until its day has passed.
    booked: next?.on >= localToday() && next.round !== 'full' ? next.round : null,
    booked_on: next?.on ?? null,
    // The day they meet, until the talk has begun. Without its hour, until the evening.
    day: !hired && isBooked(kit) && entry.interview_on >= localToday() && !entry.signed_with && entry.stage !== 'closed' && !(next?.on === entry.interview_on && Date.parse(next.starts) < Date.now()) ? entry.interview_on : null,
    unnamed: next?.on >= localToday() && !next.round,
    // What the people do whom they meet next, when a message said so.
    panel: next && !next.off && !(next.on < localToday()) ? next.roles ?? [] : [],
    // Their own sentences about what happens in it: none when their message does not say, null when I have read no message about it.
    they_wrote: aboutTalk(kit)?.interview.says ?? null, app: meetsOn(kit?.replies),
    // What they corrected, then what the title says. A plain "Software Engineer" is the work they look for.
    track: kit?.track ?? trackOf(entry.title) ?? track, level: levelOf(entry.title, years), told_rounds: kit?.told_rounds ?? '',
    n: entry.n, job_id: entry.job_id, company: entry.company, title: entry.title, status: entry.status,
    rounds: kit?.evaluation?.interview.rounds ?? [], questions: kit?.evaluation?.interview.questions ?? [], gaps: kit?.evaluation?.gaps ?? [],
    // An offer I have read, for the call about it, and a test I have checked, for the talk about it.
    offer: /^offer$/i.test(entry.status) && kit?.offer ? { text: kit.offer.text + sinceLetter(entry.offer?.phone), open: [...kit.offer.promised.filter((p) => p.state !== 'in the offer').map((p) => p.promise), ...(kit.offer.disagree ?? []).map((one) => one.says), ...(kit.offer.settle ?? []).map((s) => s.what)].filter((what) => !settledOnPhone(entry.offer?.phone)({ what })) } : null,
    asks, told_pay, with: next?.with ?? [],
    ask_first: kit?.evaluation?.ask_first ?? [],
    // What lies in front of the interviewer: the page and the letter for this job, and what its first reader doubted.
    cv: pageText(cvOf(kit, root)), letter: [kit?.letter, ...openAnswers(kit).map((a) => `On the form: ${a.question}\n${a.answer}`)].filter(Boolean).join('\n\n'), doubts: kit?.cv?.review ? [...kit.cv.review.doubts.map(({ doubt }) => doubt), `They would ask first: ${kit.cv.review.first_question}`] : [],
    test: kit?.test?.check ? { brief: kit.test.brief, ...kit.test.check } : null,
    research: kit?.research ?? null, notes: kit?.evaluation ? '' : reportSection(entry.n, 'F)', root), post: (entry.job_id && loadPost(entry.job_id, root)) || '',
  };
}

/** The rounds to practise: the likely ones in order with where I learned each, all the others, and the one to start with. For a job, or for a kind of work. */
export function roundsFor({ target = null, track = null }, root) {
  const who = target ?? someone(track, root);
  const mine = listSessions(root).filter((s) => !target || s.job?.n === target.n).reverse();
  const booked = target && roundAhead(mine.toReversed(), { round: target.booked, on: target.booked_on });
  const carry = target && mine.find((s) => s.id === halfDone(mine.toReversed(), [{ n: target.n, interview_round: target.booked, interview_on: target.booked_on }]).get(target.n));
  const held = mine.filter((s) => target && s.kind === 'real' && s.round && s.round !== 'full').map((s) => ({ id: s.round, date: s.date }));
  const practised = mine.filter((s) => s.kind === 'practice' && s.ended).map((s) => ({ round: s.round, score: sessionScore(s) })).filter((s) => s.score !== null);
  const { india, away } = person(root);
  const likely = likelyRounds({ ...who, india, away, held, told: who.told_rounds, wrote: target?.they_wrote ?? [], study: target?.rounds, reports: target?.research?.interviews });
  const theirs = { last: lastLanguage(root), cv: history(root), track: who.track };
  const library = loadLibrary();
  const show = (id) => {
    const { ask, who: _, ...about } = roundFor(id, { ...who, offer: target?.offer });
    const round = { ...about, panel: panelFor(target ?? {}, id), turned_down: turnedDown({ round: id, company: target?.company }, library) };
    return round.code ? { ...round, language: languageFor(round, theirs), languages: languagesFor(round) } : round;
  };
  const start = target?.offer ? { id: 'pay', why: 'They made you an offer, so this is the talk that is left.' } : carry && !booked ? { id: carry.round, why: 'You stopped partway through it.' } : startWith(likely, { booked, unnamed: target?.unnamed, wrote: target?.they_wrote, held: held.map((round) => round.id), practised });
  return {
    track: who.track, level: who.level, likely: likely.map((round) => ({ ...round, ...show(round.id) })), others: Object.keys(ROUNDS).filter((id) => !likely.some((round) => round.id === id)).map(show),
    start, carry_on: carry?.round === start.id ? carry.id : null,
  };
}

const at = ({ company }) => (company && company !== '?' ? ` at ${company}` : '');
/** Where a weak spot came from, or how it went last. */
const lastTime = ({ day, well, at: { real, round, job } }, who) => (well ? `It went well on ${dayWords(day)}, so this is to keep it.` : real ? `This went badly in your interview${at(job)} on ${dayWords(day)}.` : `It was weak in your practice on ${dayWords(day)} (${roundFor(round, who).name}${job ? at(job).replace(/^ at /, ', ') : ''}).`);

/**
 * The short exercise for a day with nothing urgent, in words, or null. One a day, none while an interview or an offer is ahead, because those have a practice of their own, and none once they signed.
 * @param {object[]} applications from applicationsNow
 */
export function exerciseNow(applications, root, day = localToday()) {
  if (applications.some((a) => a.signed_with || stillAhead(a, day) || (a.stage === 'offer' && !/hired/i.test(a.status)))) return null;
  const sessions = listSessions(root).map((s) => ({ ...s, score: sessionScore(s) }));
  // One they have met already can invite them again before one that has not answered yet.
  const jobs = applications.filter((a) => /^(applied|interview)$/.test(a.stage) && !a.scam && !wentQuiet(a, day)).sort((a, b) => Number(b.stage === 'interview') - Number(a.stage === 'interview') || (b.applied ?? '').localeCompare(a.applied ?? ''));
  let last = null;
  const targetOf = (n) => (last?.n === n ? last : (last = loadTarget(n, root)));
  const found = pickExercise({ sessions, jobs, day, open: (n) => applications.some((a) => a.n === n && a.stage !== 'closed'), roundsOf: (n) => { const { likely } = roundsFor({ target: targetOf(n) }, root); return { likely, held: likely.filter((round) => round.held).map(({ id }) => id) }; } });
  if (!found) return null;
  const { id = null, spot, round, n, why } = found;
  const target = n ? targetOf(n) : null;
  const who = { ...(target ?? someone(null, root)), short: true };
  const { name, minutes, questions, code } = roundFor(round, who);
  const place = target ? `${target.title}${at(target)}` : null;
  return {
    id, n, round, spot: spot?.what ?? null, minutes,
    title: spot?.what ?? (place ? `${name}, for ${place}` : name),
    why: id ? 'You stopped in the middle of it. I kept your place.' : spot ? `${lastTime(spot, who)} ${RULE}` : `${why} ${code ? 'You write code and say what you are thinking.' : `About ${questions} questions, spoken or typed.`}`,
  };
}

/** The day that what this exercise was about comes back, or null once it is over. */
export const comesBack = ({ spot }, root) => weakSpots(listSessions(root)).find(({ what }) => sameQuestion(what, spot))?.due ?? null;

/** The round to practise after a real interview. When they did not say which one it was and none is booked, I cannot tell what comes next, so it is a mix of everything. */
function roundAfter({ round, date, job, track, level }, root) {
  const target = job.n && loadTarget(job.n, root);
  if ((!round || round === 'full') && !(target?.booked && target.booked_on > date)) return 'full';
  if (target) return roundsFor({ target }, root).start.id;
  return startWith(likelyRounds({ ...person(root), track, level, held: [{ id: round, date }] }), { held: [round] }).id;
}

export const mark = (pid) => ({ pid, at: new Date().toISOString() });
/** The time it began says nothing: a computer that slept for hours goes on with the same step when it wakes up. */
const running = (work) => Boolean(work) && alive(work.pid, /\bnode\b.*(first|interview)-ai/);

/** The name their stories have for one a debrief offered, or null. The source holds the session, so a new title does not lose it. An old story can have only the title. */
function keptAs({ id, debrief }, root) {
  const stories = debrief?.new_story ? loadStories(root) : [];
  return (stories.find((story) => story.source.includes(id)) ?? stories.find((story) => story.title === titleLine(debrief.new_story.title)))?.title ?? null;
}

/** The queue makes the plan (`tasks.mjs`), so its item says how far it is. */
function planState({ plan, at, planned_at: made, job }, root) {
  const item = listWork(root).find(({ id }) => id === workId('plan', job.n));
  const working = /^(?:queued|running)$/.test(item?.status);
  const problem = working || (plan && !(made < at)) ? null
    : item?.status === 'waiting' ? { limit: true, error: item.error, message: waitWords(item.error) }
      : { limit: false, message: (item?.status === 'failed' && item.error) || 'I stopped before I finished.', ...(item?.final && { final: true }) };
  return { working: { plan: working }, problems: { plan: problem } };
}

/** The session as the app shows it: what is running now, and what stopped before it finished. */
export function viewSession(session, root) {
  if (session.kind === 'plan') return { ...session, ...planState(session, root), score: null, kept: null };
  const working = {};
  const problems = { ...session.problems };
  for (const [name, work] of Object.entries(session.working)) {
    working[name] = running(work);
    if (work && !working[name]) problems[name] = { limit: false, message: 'I stopped before I finished.' };
  }
  // In a practice without stops I read each answer while they go on, and show nothing of it before the end.
  const later = session.straight && !session.ended;
  // The tests and the interviewer's own solution stay here. `runs` is the language I can run their answer in.
  const turns = session.turns?.map(({ checks: _, ...turn }, i) => ({ ...turn, ...(later && { feedback: null, ran: null, cannot: null }), runs: checksFor(session.turns, i).language }));
  return { ...session, ...(turns && { turns, next: session.next && { question: session.next.question } }), working, problems, score: sessionScore({ ...session, turns }), kept: keptAs(session, root) };
}

/**
 * Go on with what a stop cut off, once, and with what Claude was away for, once it is back. They sit and look at it, so I ask every few minutes at the latest. `patient`: nobody looks, so I wait until Claude is back.
 * @param {object} saved a session, or the first meeting @param {(edit: (now: object) => object | null) => Promise<unknown>} write @param {(names: string[]) => Promise<unknown>} start
 */
export async function resumeSteps(saved, write, start, { patient = false } = {}) {
  const { working } = viewSession(saved);
  const same = (now, name) => JSON.stringify([now.working[name], now.problems[name]]) === JSON.stringify([saved.working[name], saved.problems[name]]);
  const over = ({ at = 0, ...problem }) => (!patient && problem.error !== OLD && Date.now() - Date.parse(at) > TRY_AGAIN_MS) || isBack({ ...problem, endedAt: at });
  const names = [];
  for (const [name, work] of Object.entries(saved.working)) {
    const problem = saved.problems[name];
    if (work ? !working[name] && !work.again : problem?.limit && await over(problem)) names.push(name);
  }
  if (!names.length) return;
  let mine = [];
  // Taken under the lock, so two pages that ask at once do not both start it.
  await write((now) => { mine = names.filter((name) => same(now, name)); return { working: { ...now.working, ...Object.fromEntries(mine.map((name) => [name, { ...mark(process.pid), again: true, held: now.problems[name]?.held }])) } }; });
  if (mine.length) await start(mine);
}
export const resumeSession = async (id, root = getCallbackRoot(), start = startSteps, how) => { const saved = loadSession(id, root); return saved && saved.kind !== 'plan' && resumeSteps(saved, (edit) => change(id, edit, root), (names) => start(id, names, root), how); };

/* What the app asks for. These return at once; the caller starts the steps that follow. */

export const freshTurn = ({ question, tests, follow_up, shown = null, pattern = null, checks = null, real = null, by = null }, again = false) => ({ question, real, by, shown, pattern, tests, checks, follow_up, again, asked_at: new Date().toISOString(), answer: null, code: null, seconds: null, spent: null, feedback: null });

const newId = () => `${localToday()}-${randomBytes(3).toString('hex')}`;
const jobOf = (target) => target && { n: target.n, company: target.company, title: target.title };

/** The newest practice comes first in the list. Its last answer is at the end. */
const lastLanguage = (root) => listSessions(root).map((s) => s.turns?.findLast((t) => t.code && t.code.language !== 'SQL')).find(Boolean)?.code.language;

/** `story` is the title of a saved story they want to practise telling. `short`: one short exercise, about `spot` when it is there: something that went badly before. `track` is the kind of work, when there is no job. `write` is the language they picked for code. `after` is the real interview it follows, in place of a round. */
export function startPractice({ round: picked, after = null, n = null, story = null, short = false, spot = null, track = null, write = null }, root) {
  const held = after && loadSession(after, root);
  const round = held ? roundAfter(held, root) : picked;
  if (!ROUNDS[round]) throw new Error('Pick a round to practise.');
  const target = n ? loadTarget(n, root) : null;
  if (n && !target) throw new Error('That application is no longer on your list. Pick another one, or practise without a job.');
  if (round === 'full' && !target) throw new Error('The whole interview needs a job. Pick one, or pick a single round.');
  const who = { ...(target ? { track: target.track, level: target.level, ...(round === 'pay' && target.offer && { offer: true }) } : someone(track, root)), ...(short && { short }) };
  const { code, ...rules } = roundFor(round, who);
  const language = !code ? null : languagesFor(rules).includes(write) ? write : languageFor(rules, { last: lastLanguage(root), cv: history(root), track: who.track });
  return save({ id: newId(), kind: 'practice', at: new Date().toISOString(), round, ...who, language, story, ...(spot && { spot }), ...(held && { after }), job: jobOf(target), turns: [], next: null, wants_next: true, ended: null, debrief: null, working: {}, problems: {} }, root);
}

/** `straight`: no stop after an answer, and all feedback at the end. A practice they have begun to answer stays as it is. */
export const choosePace = (id, straight, root) => change(id, (s) => (s.turns.some((t) => t.answer !== null) ? {} : { straight }), root);

/** `seconds` they spoke for, and `spent` on the question in all. `code` is { language, text }. Nobody says over 5 words a second: then most of it was typed, or said before they left the page, and the time says nothing. */
export function saveAnswer(id, { text: said, seconds: spoke = null, spent = null, code = null }, root) {
  const seconds = spoke && (said.match(/\S+/g)?.length ?? 0) <= spoke * 5 ? spoke : null;
  return change(id, (s) => ({ turns: s.turns.map((t, i) => (i === s.turns.length - 1 ? { ...t, answer: said, seconds, spent, code } : t)), next: null, ...(s.straight && { wants_next: true }), ...(code && { language: code.language }) }), root);
}

/** Run what they have so far on the examples on the screen. Nothing is saved. Null when I cannot run that language here. */
export async function runExamples(id, { language, text }, root) {
  const { turns } = loadSession(id, root);
  const checks = checksFor(turns, turns.length - 1);
  if (language !== checks.language) return null;
  const { runCases } = await import('./run-code.mjs'); // only here, so opening the app does not load a browser
  return runTests(text, { ...checks, cases: checks.cases.filter((test) => test.shown) }, (job) => runCases(job, { spareMs: 2 * 60_000 })); // they change a line and press again
}

/** They are writing code in `language`: start what runs it, so that they do not wait for it later. */
export const getReady = async (language) => (await import('./run-code.mjs')).getReady(language);

/** Show the next question, or note that they are waiting for it. */
export const nextQuestion = (id, root) => change(id, (s) => (s.next ? { turns: [...s.turns, freshTurn(s.next)], next: null } : { wants_next: true }), root);
export const answerAgain = (id, root) => change(id, (s) => ({ turns: [...s.turns, freshTurn(s.turns.at(-1), true)] }), root);
/** Every answer they sent stays, also one I could not read: it is read with the summary. What Claude was away for is over too, and no question comes after the end. */
export const finish = (id, root) => change(id, (s) => ({ ended: new Date().toISOString(), turns: s.turns.filter((t) => t.answer !== null), next: null, wants_next: false, problems: { ...s.problems, question: null, feedback: null } }), root);

export function startReal({ n = null, company = '', round = null, date, told }, root) {
  const target = n ? loadTarget(n, root) : null;
  const { track, level } = target ?? someone(null, root);
  if (!target && !company.trim()) throw new Error('Say which company it was.');
  return save({ id: newId(), kind: 'real', at: new Date().toISOString(), date, round: ROUNDS[round] ? round : null, track, level, told, job: jobOf(target) ?? { n: null, company: company.trim(), title: '' }, debrief: null, working: {}, problems: {} }, root);
}

export const planId = (n) => `plan-${String(n).padStart(3, '0')}`;

/** Save what the plan is for, and queue the writing of it. The caller starts the worker. `auto`: I chose the round and the hours, not they. */
export function startPlan({ n, date, round, hours, notes = '', auto = false }, root) {
  const target = loadTarget(n, root);
  if (!target) throw new Error('That application is no longer on your list. Pick another one to plan for.');
  const id = planId(target.n);
  const before = loadSession(id, root);
  // The days up to another date are no plan for this one.
  const session = save({ ...before, plan: before?.date === date ? before.plan : null, id, kind: 'plan', at: new Date().toISOString(), job: jobOf(target), date, round, hours, notes, auto, working: {}, problems: {} }, root);
  addWork({ kind: 'plan', subject: target.n, label: `${target.company}: your practice plan`, input: auto ? { auto } : null }, root);
  return session;
}

/**
 * The plan for the interview that is ahead with this company, or null when I know of none. It makes itself once for each day, so one that failed waits for them to press.
 * When the interview moves, what they said themselves about the first plan holds for the next one. The caller starts the worker.
 */
export function planAhead(n, root) {
  const target = loadTarget(n, root);
  const before = target && loadSession(planId(target.n), root);
  // They can still be waiting for the call when its hour comes, so what to read stays until it is over.
  if (!target?.day) return before?.date === localToday() && isBooked(loadKit(target.n, root)) ? before : null;
  const { day } = target;
  const named = target.booked_on === day ? target.booked : null;
  // A round I guessed gives way to the one the company has named since, and a plan from before they said what happens is written again.
  const { kept, interview } = aboutTalk(loadKit(target.n, root)) ?? {};
  if (before?.date === day && !(before.auto && named && before.round !== named) && !(interview?.says.length && kept > before.at)) return before;
  const theirs = before && !before.auto && before.date >= localToday() ? before : null;
  const hours = theirs?.hours ?? (day <= plus(localToday(), 1) ? 1 : 2);
  return startPlan({ n: target.n, date: day, round: named ?? theirs?.round ?? roundsFor({ target }, root).start.id, hours, notes: theirs?.notes, auto: !theirs }, root);
}

/** What other companies have put on the days until this talk: a talk with them, or a test that is due. Such a day has less room for practice. @returns {{ date: string, what: string }[]} */
export function otherDates(n, until, root) {
  const today = localToday();
  return loadApplications(root).filter((entry) => entry.n !== n && entry.stage !== 'closed' && !entry.signed_with && !entry.scam).flatMap(({ company, interview_on: on, interview_at: time, interview_there: there, ahead, test }) => [
    ...(on > today || (on === today && ahead) ? [{ date: on, what: `You meet ${company}${time ? ` at ${atWords(time, there)}` : ''}.` }] : []),
    ...(test?.on ? [{ date: test.on, what: `The test for ${company} is due.` }] : []),
  ]).filter(({ date }) => date >= today && date <= until).sort((a, b) => a.date.localeCompare(b.date));
}

/** They had this talk before the day I planned for, so the plan ends with it and asks for no more practice. */
export function planIsOver(n, date, root) {
  const plan = loadSession(planId(n), root);
  if (plan?.date > date) save({ ...plan, date }, root);
}

/** I know more about this interview since I planned for it by myself, so that plan is made again. */
export function planAgain(n, root) {
  const { auto, date, round, hours, notes } = loadSession(planId(n), root) ?? {};
  if (auto && date >= localToday()) startPlan({ n, date, round, hours, notes, auto }, root);
}

/* The story bank is theirs. Only the two buttons that say so write to it. */

const oneLine = (value) => value.replace(/\s*\n\s*/g, ' ').trim();
const writeStories = (content, root) => writeWhole(storyFile(root), content);

/** One story, with the lines of the file it is in. */
function findStory(title, root) {
  const content = readText(storyFile(root));
  const block = splitStoryBlocks(content).blocks.find((b) => b.title === title);
  return block ? { block, content, lines: content.split('\n') } : null;
}
const hasStory = (title, root) => parseStories(readText(storyFile(root))).some((story) => story.title === title);

/** Several lines stay several where a story reads them back as they are, so not with a title or another label in them. */
const readsBack = (text) => parseStories(`### x\n**Action:** ${text}`)[0]?.action === text;

/** Change one part of one story, and nothing else in the file. */
export function editStory({ title, part, text: value }, root) {
  if (!STORY_FIELDS[part] || part === 'source' || part === 'tags' || !oneLine(value)) return false;
  const found = findStory(title, root);
  if (!found) return false;
  const { block, content, lines } = found;
  const shown = contentLines(content).slice(block.line, block.end);
  const old = findField(shown, STORY_FIELDS[part]);
  const given = value.replace(/\r\n?/g, '\n').trim();
  if (old?.text === given) return true;
  const text = old?.end - old?.at > 1 && readsBack(given) ? given : oneLine(given);
  const [from, many] = old ? [block.line + old.at, old.end - old.at] : [block.line, 0];
  // A comment or code between their lines is on no screen, so it stays, under the new text.
  const hidden = lines.slice(from, from + many).flatMap((line, i) => (shown[old.at + i].trim() ? line.match(/<!--[^]*?(?:-->|$)/g) ?? [] : [line]));
  const end = lines[block.line - 1].endsWith('\r') ? '\r' : '';
  lines.splice(from, many, ...`${old?.label ?? `**${STORY_FIELDS[part][0]}:**`} ${text}`.split('\n').map((line) => line + end), ...(hidden.some((line) => line.trim()) ? hidden : []));
  writeStories(lines.join('\n'), root);
  return true;
}

/** Square brackets mark the theme in front of a title, so a title has none. */
const titleLine = (text) => oneLine(text).replace(/[[\]]/g, '');

/** Give a story another title. Resolves to the title it has now, or null when it is gone or another story has that title. */
export function renameStory(title, to, root) {
  const found = findStory(title, root);
  const next = titleLine(to);
  if (!found || !next || (next !== title && hasStory(next, root))) return null;
  const { block, lines } = found;
  lines[block.line - 1] = `### ${block.theme ? `[${block.theme}] ` : ''}${next}`;
  writeStories(lines.join('\n'), root);
  return next;
}

export function removeStory(title, root) {
  const found = findStory(title, root);
  if (!found) return false;
  const { block, lines } = found;
  // By the lines as they stand, because code that is never closed hides the stories under it, and those stay.
  const next = lines.findIndex((line, i) => i >= block.line && /^(?:#{1,3}\s|\s*\|)/.test(line));
  lines.splice(block.line - 1, (next < 0 ? lines.length : next) - block.line + 1);
  writeStories(lines.join('\n'), root);
  return true;
}

/** Resolves to the title it was kept under, or null when another story has that title. */
export function addStory(story, source, root) {
  const content = readText(storyFile(root));
  const title = titleLine(story.title);
  if (hasStory(title, root)) return null;
  const start = content || readText(path.join(HERE, '..', 'templates', 'story-bank.template.md'));
  const block = [
    `### [${titleLine(story.theme)}] ${title}`, `**Source:** ${oneLine(source)}`, `**S (Situation):** ${oneLine(story.situation)}`, `**T (Task):** ${oneLine(story.task)}`,
    `**A (Action):** ${oneLine(story.action)}`, `**R (Result):** ${oneLine(story.result)}`, `**Reflection:** ${oneLine(story.reflection)}`, `**Best for questions about:** ${oneLine(story.good_for)}`,
  ].join('\n');
  writeStories(`${start.trimEnd()}\n\n${block}\n`, root);
  return title;
}

/* A step runs in its own process, so it finishes even if the app is closed. */

/** @param {('question' | 'feedback' | 'debrief')[]} names */
export async function startSteps(id, names, root = getCallbackRoot()) {
  const pid = startApart([path.join(HERE, 'interview-ai.mjs'), id, ...names], path.join(dir(root), 'steps.log'), { cwd: root });
  return change(id, (s) => ({ working: { ...s.working, ...Object.fromEntries(names.map((name) => [name, { ...(s.working[name]?.again && s.working[name]), ...mark(pid) }])) }, problems: { ...s.problems, ...Object.fromEntries(names.map((name) => [name, null])) } }), root);
}

