/**
 * What I tell them when Callback is not in front of them: what is worth it, in which words, at which hours, and how it gets on the screen.
 * The rule `tell` in follows.mjs asks here what to say now. The morning says what it found through here too, so that both keep to the same three a day.
 * Would a good agent phone for this? If not, it waits until they open Callback.
 */
import { statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { plist } from '../desktop/plist.mjs';
import { appFile, MAC, PORT, setupState, showToast, WIN } from '../engine/lib/computer.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { clock, clockAt, unnamed, unsaved } from '../web/src/lib/applications.mjs';
import { onDay } from '../web/src/lib/interviews/words.mjs';
import { whoAnswers } from '../web/src/lib/whose.mjs';
import { listSessions } from './interview.mjs';
import { asOneStep, readJson, readText, seeKit, writeWhole } from './kits.mjs';
import { run } from './run.mjs';
import { signedFor } from './settle.mjs';
import { lastCall, screenNow } from './today.mjs';
import { listWork, workDir } from './work.mjs';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** From nine in the evening until eight in the morning I say nothing, and what comes up then I say at eight, if it is still true. */
const [NIGHT, DAY] = [21, 8];
/** One before an interview does not count: that is the one they would never forgive me. */
const EACH_DAY = 3;
/** An alert is not repeated within this many days. */
const SAID_FOR_DAYS = 14;
/** What happened longer ago than this is no news. A weekend with the computer off is shorter. */
const NEWS_FOR_MS = 72 * HOUR_MS;
const BEFORE_MS = HOUR_MS;
/** How long a talk takes when nobody named it, in minutes. */
const [A_CALL, AN_INTERVIEW] = [45, 75];
/** The page in front of them asks for my work at least every 15 seconds, and says that it is in front. */
const LOOKING_MS = 45_000;
/** One that could not be shown is tried again after this long, and not every half a minute. */
const AGAIN_MS = 30 * MINUTE_MS;

const toldFile = (root) => path.join(root, 'data', 'told.json');
/** `said`: what I said, by day. `waits`: what the morning found, for the app to say. `failed`: when the last one could not be shown, and whether they had said no to alerts. */
const load = (root) => readJson(toldFile(root)) ?? {};
const change = (root, how) => asOneStep(toldFile(root), () => { const was = load(root); writeWhole(toldFile(root), `${JSON.stringify({ ...was, ...how(was) }, null, 1)}\n`); });
const lately = (said, today) => said.filter(({ on }) => Date.parse(today) - Date.parse(on) < SAID_FOR_DAYS * 24 * HOUR_MS);
/** What I said these last days. Before 1.11 the morning kept it in its own file, and that still counts. */
const said = (root, today = localToday()) => lately([...(load(root).said ?? []), ...(readJson(path.join(root, 'data', 'morning.json'))?.said ?? [])], today);
export const saidLately = (root, today) => said(root, today).map(({ text }) => text);
const leftToday = (root, today) => Math.max(0, EACH_DAY - said(root, today).filter(({ on, soon }) => on === today && !soon).length);

const seenFile = (root) => path.join(workDir(root), 'seen');
/** They have Callback in front of them. The page says so, because one is also open when nobody looks. */
export function sees(root) {
  if (Date.now() - statSync(seenFile(root), { throwIfNoEntry: false })?.mtimeMs < 10_000) return;
  try { writeFileSync(seenFile(root), ''); } catch { /* a full disk is said on the page itself */ }
}
/** When they last had it in front of them. Not known yet, as after an update: now, or I would tell them of what they have read long ago. */
function lastSeen(root, now) {
  const at = statSync(seenFile(root), { throwIfNoEntry: false })?.mtimeMs;
  if (at === undefined) sees(root);
  return at ?? now.getTime();
}

/** What can wait until they open the app, however long that is. */
const CAN_WAIT = /^(first|asked|ready|looked|late|job|find|quiet|person|follow-ups?|chase|signed)$/;
/** After signing three days cannot: their papers are easiest to get while they are still there. */
const SIGNED_DAY = /^(?:Resign from .* today|Your (?:last|first) day at .* is today)\.$/;
/** That somebody wrote is no alert: it can be a no. What they want is one, in `newsOf`. */
const isUrgent = ({ kind, title }) => SIGNED_DAY.test(title) || (!CAN_WAIT.test(kind) && !title.startsWith('You are waiting for ') && (kind !== 'wrote' || /\bto(?:day|morrow)\b/.test(title)));
/** Of the steps on Today, what has its day today, in one sentence for each. */
export const dueToday = (steps) => steps.filter((step) => isUrgent(step) && /\btoday\b/.test(step.title)).map(({ title }) => title).join(' ');
/**
 * What the morning says: one sentence worth being interrupted for, or null. Interviews and offers come before new jobs, and nothing is said twice.
 * `waiting`: the steps after `next`. `ask`: a question about leaving one job for the next, which has a day it is too late. `news`: what companies want, as sentences. `ready`: the companies I wrote for this morning. `newJobs`: good ones with nothing written yet.
 */
export function alertText({ next, waiting = [], ready = [], newJobs = [], news = [], said = [], ask = null, away = false, signedOut = false }) {
  const [names, thing, what] = ready.length ? [ready, 'application', 'ready for you to send'] : [newJobs, 'new job', 'worth your time'];
  return [
    isUrgent(next) && next.title,
    ask,
    ...news,
    next.kind === 'ready' && next.closing && next.title,
    waiting.find((step) => step.kind === 'ready' && lastCall(step))?.title,
    signedOut && 'Claude is signed out, so I cannot look for jobs. Open Callback to sign in.',
    !away && names.length && (names.length === 1 ? `One ${thing} is ${what}: ${names[0].company}.` : `${names.length} ${thing}s are ${what}, starting with ${names[0].company}.`),
  ].find((text) => text && !said.includes(text)) ?? null;
}

const when = ({ on, at } = {}) => (on ? ` ${onDay(on)}${at ? ` at ${clock(at)}` : ''}` : '');
/** What a company wants, by the kind of its message. A no and a receipt are not here, and nor is a talk they take off: Today has them. */
const WANTS = {
  interview: ({ interview: set }) => (set?.off ? null : set?.round === 'recorded' ? 'invites you to an interview.' : `wants to talk to you${when(set ?? {})}.`),
  test: ({ test }) => `sent you a test.${test?.on ? ` It is due${when(test)}.` : ''}`,
  offer: () => 'made you an offer.',
};
/** The messages of companies that want something and that they have not saved, each once I had read it. What they typed after a call they know, and what a stranger wrote in the name of a company is a question first. */
function newsOf(applications, root) {
  return applications.filter((a) => a.wrote && !a.scam && !a.signed_with).flatMap((a) => {
    const reply = unsaved(seeKit(a.n, root)?.replies);
    const says = reply && !reply.scam && !reply.unsure && !reply.elsewhere && !reply.call && WANTS[reply.kind]?.(reply);
    return says ? [{ about: `reply ${a.n}`, why: reply.at, since: Date.parse(reply.at), text: unnamed(`${a.company} ${says}`), place: `/applications/${a.n}#${reply.kind === 'offer' ? 'offer' : 'next'}` }] : [];
  });
}
/** The same as sentences, for a morning that no app stands beside. */
export const newsWords = (applications, root) => newsOf(applications, root).map(({ text }) => text);

/** One hour before a talk whose time I know, and once it is over. Nothing about one that is off, one they record alone, or one they told me of already. */
function talksOf(applications, root, now) {
  const from = localToday(new Date(now - NEWS_FOR_MS));
  return applications.filter((a) => a.interview_on >= from && a.stage !== 'closed' && !a.off && !a.scam && !a.signed_with).flatMap(({ n, company, interview_on: on }) => {
    const { interview } = seeKit(n, root) ?? {};
    const starts = interview?.on === on && interview.round !== 'recorded' ? Date.parse(interview.starts) : NaN;
    const call = interview?.round === 'recruiter';
    const over = starts + (interview?.minutes ?? (call ? A_CALL : AN_INTERVIEW)) * MINUTE_MS;
    if (starts > now && starts - now <= BEFORE_MS) return [{ about: `before ${n}`, why: interview.starts, soon: true, kind: 'now', text: unnamed(`Your ${call ? 'call with' : 'interview at'} ${company} begins at ${clockAt(interview.starts)}.`), place: call ? `/applications/call?n=${n}` : `/interviews?application=${n}` }];
    const told = () => listSessions(root).some((session) => session.kind === 'real' && session.job?.n === n && session.date >= on);
    return over <= now && now - over < NEWS_FOR_MS && !told() ? [{ about: `after ${n}`, why: interview.starts, kind: 'day', text: unnamed(`How did it go at ${company}?`), place: `/interviews?open=real&job=${n}` }] : [];
  });
}

/** The job of the first meeting, once I had it ready. */
function firstOf(applications, root) {
  const first = readJson(path.join(root, 'data', 'first-meeting.json'))?.first;
  const job = first?.ready && applications.find((a) => a.job_id === first.id && a.stage === 'ready');
  const done = job && listWork(root).find(({ kind, status }) => kind === 'first' && status === 'done');
  return done ? [{ about: 'first', why: first.id, since: Date.parse(done.endedAt), text: unnamed(`Your first application is ready: ${job.title} at ${job.company}.`), place: '/start' }] : [];
}

/** After signing: the day to resign, the last day and the first day. */
function signedOf(applications, root, now) {
  if (!signedFor(applications, root)) return [];
  const { next, waiting } = screenNow({ applications, jobs: [], now: now.getTime() }, root);
  return [next, ...waiting].filter(({ title }) => SIGNED_DAY.test(title)).map(({ title, href }) => ({ about: 'signed', why: `${localToday(now)}, ${title}`, since: new Date(now).setHours(0, 0, 0, 0), text: title, place: href }));
}

/** What the morning found today while the app was open. */
function morningOf({ waits }, now) {
  return waits && localToday(new Date(waits.at)) === localToday(now) ? [{ about: 'morning', why: waits.at, since: Date.parse(waits.at), text: waits.text, place: waits.place }] : [];
}

/**
 * What to tell them now, the most urgent first. `about` and `why`: what makes it one thing, for the rule in follows.mjs. `since`: when it became news. Once they have looked at Callback after that they know it, and it is not said.
 * @param {{ root: string, now: Date, applications: object[] }} facts
 */
export function toTell({ root, now, applications }) {
  const kept = load(root);
  const seen = lastSeen(root, now);
  if (now - seen < LOOKING_MS || now - Date.parse(kept.failed?.at) < AGAIN_MS) return [];
  const talks = talksOf(applications, root, now);
  const before = talks.filter(({ soon }) => soon);
  if (now.getHours() >= NIGHT || now.getHours() < DAY) return before;
  const today = localToday(now);
  const known = new Set(saidLately(root, today));
  /** A talk is not news: they know of it, and can still forget it. */
  const isNews = ({ since, text }) => !since || (since > seen && now - since < NEWS_FOR_MS && !known.has(text) && known.add(text));
  const rest = [...newsOf(applications, root), ...talks.filter(({ soon }) => !soon), ...signedOf(applications, root, now), ...firstOf(applications, root), ...morningOf(kept, now)].filter(isNews);
  return [...before, ...rest.slice(0, leftToday(root, today))];
}

/** Say it. One that they never saw is not kept as said. @returns {Promise<boolean>} whether it was shown */
export async function tell(root, { about, text, place, kind, soon }, { show = showAlert, now = new Date() } = {}) {
  try {
    await show(text, place, kind);
  } catch (err) {
    console.error(now.toISOString(), 'An alert was not shown:', err);
    change(root, () => ({ failed: { at: now.toISOString(), ...(err.refused && { refused: true }) } }));
    return false;
  }
  change(root, (was) => ({ failed: undefined, said: [...lately(was.said ?? [], localToday(now)), { on: localToday(now), text, about, ...(soon && { soon }) }] }));
  return true;
}

/** Whether the app answers from this folder. Then it is the one that tells. */
const appRuns = async () => await whoAnswers(`http://127.0.0.1:${setupState().port ?? PORT}/icon.svg`, path.dirname(import.meta.dirname)) === 'ours';
/** The morning says one thing a day, whatever else was said. An older one has no `about`. */
export const morningMaySay = (root, today = localToday()) => leftToday(root, today) > 0 && localToday(new Date(load(root).waits?.at ?? 0)) !== today && !said(root, today).some(({ on, about = 'morning' }) => on === today && about === 'morning');
/** What the morning found. The app knows the hour and whether they are at it, so it says this when it runs. Without it there is only the morning, which says it at once. `show` and `running`: a test stands in for the screen and for the app. @returns {Promise<boolean>} whether that is settled */
export async function sayInMorning(root, { text, place }, { show, running = show ? async () => false : appRuns } = {}) {
  if (!await running()) return tell(root, { about: 'morning', text, place }, { show });
  change(root, () => ({ waits: { at: new Date().toISOString(), text, place } }));
  return true;
}

/** The words may begin with a company's name, which a stranger wrote. After `--` they are only words, never an option that runs something. */
export const alertArgs = (text) => ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Callback"', '-e', 'end run', '--', text];
/** The program of Callback's own window, when it is there and was made from this version in this folder. An older one does not know `--notify`, and would open its window. Only a Mac has one. */
export const ourApp = (file = MAC ? appFile : null) => {
  const made = file && readText(path.join(file, 'Contents', 'Info.plist'));
  return made && made === plist(made.match(/<key>CallbackPort<\/key><string>(\d+)</)?.[1]) ? path.join(file, 'Contents', 'MacOS', 'Callback') : null;
};
/** What our own window ends with when they said no to alerts (desktop/Alerts.swift). */
export const REFUSED = 3;
/** How our own window ends: 0 when macOS has the alert. Without words it only says whether it may. */
const notify = (app, ...words) => run(app, ['--notify', ...words], { timeout: 30_000 }).then(() => 0, (err) => err.code ?? 1);
/** `place`: the page it is about. An alert of our own window opens it. `kind`: its buttons. "Practise Now" is offered when that page is a practice, and none are for what begins `now`. */
export async function showAlert(text, place, kind = place.startsWith('/interviews') ? 'practise' : 'day') {
  if (WIN) return showToast(text);
  if (!MAC) return run('notify-send', ['--app-name=Callback', '--', 'Callback', text]);
  const app = ourApp();
  const ended = app ? await notify(app, text, place, kind) : 1;
  if (ended === REFUSED) throw Object.assign(new Error('This Mac does not let Callback show alerts.'), { refused: true }); // they said no, so nobody else says it in my place
  // It cannot when they were never asked whether Callback may show alerts.
  if (ended !== 0) await run('osascript', alertArgs(text));
}

/** For Settings: the last alert was refused, and it still would be. While an update runs, the window is of the version before, and nobody can be asked. */
export async function areRefused(root, { app = ourApp(), ask = app && (() => notify(app)) } = {}) {
  if (!load(root).failed?.refused) return false;
  if (!ask || await ask() === REFUSED) return true;
  change(root, () => ({ failed: undefined }));
  return false;
}
