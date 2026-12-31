#!/usr/bin/env node
/**
 * The agent's work queue. Each piece of work is one file in data/work/, so it survives a closed
 * window, a crash or a used-up Claude account, and the app only has to read the files.
 *
 *   node agent/work.mjs add <kind> <subject> [label]   queue work and start the worker
 *   node agent/work.mjs run                            work through the queue, then stop
 *   node agent/work.mjs list
 *
 * status: queued, running, done, failed, or waiting (Claude cannot be asked for now: `error` says why, and claude.mjs lists the reasons).
 */
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync, readdirSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { commandLine, MAC, startApart } from '../engine/lib/computer.mjs';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { isOld, readAccounts, signedIn, wasRefused } from './account.mjs';
import { awayIn, backAt, BUSY, claudeIsAway, ClaudeLimitError, MISSING, OLD, OUT, whyAway } from './claude.mjs';
import { tidyReads } from './job-reads.mjs';
import { asOneStep, isUnsaved, readJson, readShared, readText, whyUnsaved, writeWhole } from './kits.mjs';
import { isOnline, NO_LINE } from './online.mjs';
import { keepsShare } from './plan-left.mjs';
import { waitWords } from '../web/src/lib/when-back.mjs';

const AT_ONCE = 5;
const HERE = fileURLToPath(import.meta.url);
export const workDir = (root) => path.join(root ?? getCallbackRoot(), 'data', 'work');
const fileOf = (id, root) => path.join(workDir(root), `${id}.json`);

export const workId = (kind, subject) => `${kind}--${String(subject).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80)}`;
/** Everything of one kind about one job or company. Two different requests can wait side by side, so the newest comes first. */
export const isWork = (kind, subject) => (item) => item.kind === kind && item.subject === String(subject);

/** What each kind of work does, in the words the app shows. */
export const KINDS = Object.freeze({
  look: 'Your first search',
  first: 'Your first application',
  morning: 'Look for new jobs',
  find: 'Find new jobs',
  links: 'List jobs on sites I may not read',
  read: 'Read the new jobs',
  shortlist: 'Compare the best jobs',
  again: 'Look again at jobs with what you told me',
  wider: 'Look at more companies',
  add: 'Add a job',
  alert: 'Read a job alert',
  mail: 'Read the emails you saved',
  gmail: 'Look for answers in your Gmail',
  reread: 'Read a job I left out',
  prepare: 'Get an application ready',
  evaluate: 'Study the job',
  cv: 'Write the CV',
  review: 'Read the CV as the hiring manager',
  letter: 'Write the cover letter',
  research: 'Research the company',
  pitch: 'Propose a job to a company',
  message: 'Draft a message',
  people: 'Find who to write to',
  ask: 'Write to someone you know',
  reply: 'Read what they wrote',
  plan: 'Plan your practice',
  test: 'Plan the test',
  check: 'Check a test before it goes out',
  outcome: 'Save how it ended',
  skills: 'Find what to learn next',
  talk: 'Choose what to ask about your work',
  lines: 'Write new lines for your CV',
  work: 'Look for work your CV does not say',
  offer: 'Read the offer',
  reason: 'Use your other offer as a reason',
  weigh: 'Weigh your offers',
  pay: 'Look up what a job pays',
  settle: 'Plan the first 90 days',
  profiles: 'Write your profiles for other sites',
  contact: 'Put your new details on your CVs',
  backup: 'Save a copy of everything',
  restore: 'Bring your copy back',
});

/** How far a script says it is, as a step: "Checked 40 of 312 careers pages". */
export const countIn = (line, say, step) => (text) => {
  const [, done, all] = [...String(text).matchAll(line)].at(-1) ?? [];
  if (done) step(say(Number(done).toLocaleString('en-IN'), Number(all).toLocaleString('en-IN')));
};

const WITHOUT_CLAUDE = /^(links|mail|outcome|contact|backup|restore)$/;
/** What others wait for, the new start, and their own files. This goes on once they have signed, and while the rest of their Claude plan is kept for them. The rest looks for jobs or gets one ready. */
const OWED = /^(message|ask|reply|offer|outcome|settle|contact|backup|restore|gmail)$/;
/** I began it by myself, it asks Claude, and it can wait: nobody at a company does. `pressed` on its input: it follows at once from what they pressed, so it is theirs. */
export const isMine = ({ kind, input }) => Boolean(input?.auto) && !input.pressed && !WITHOUT_CLAUDE.test(kind) && !OWED.test(kind);
/** These look at the careers pages first, which needs no Claude, and stop before the reading. */
export const LOOKS_FIRST = /^(morning|find)$/;
/** What goes on when only this model is used up. A kind in neither needs both. The message that `people` ends with still waits for Opus, and what `morning` learns last is left for the next one. */
export const WITHOUT = {
  Opus: /^(look|morning|find|read|again|reread|wider|add|alert|people|research|pay|gmail)$/,
  Sonnet: /^(cv|review|letter|message|ask|reply|plan|test|check|offer|reason|weigh|settle|profiles|talk|lines|work|shortlist|gmail)$/,
};
const LIVE = /^(queued|running|waiting)$/;

/** This work is running now, so it cannot take a new instruction. */
export class WorkBusyError extends Error {}

function save(item, root) {
  writeWhole(fileOf(item.id, root), JSON.stringify(item, null, 1));
}

function listIn(folder) {
  let names;
  try {
    names = readdirSync(folder).filter((name) => name.endsWith('.json'));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  // A file of another shape is no work, and must not stop every page that shows some.
  return names.map((name) => readShared(path.join(folder, name))).filter((item) => typeof item?.addedAt === 'string')
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}
export const listWork = (root) => listIn(workDir(root));

/** The app and the worker both change the queue, and neither may undo the other. */
const inQueue = (root, step) => asOneStep(path.join(workDir(root), 'queue'), step);

const pastDir = (root) => path.join(workDir(root), 'past');
const pastFile = ({ id, endedAt }, root) => path.join(pastDir(root), `${id}-${Date.parse(endedAt)}.json`);
/** What was finished, and then asked for again. Only Activity reads it, so that a day keeps all that was done on it. */
export const pastWork = (root) => listIn(pastDir(root));
/** Save it under a name that finished work may still have. @param {object[]} known the queue as it stands */
function takePlace(item, known, root) {
  const before = known.find(({ id, status }) => id === item.id && status === 'done');
  if (before) writeWhole(pastFile(before, root), JSON.stringify({ ...before, input: null }, null, 1));
  save(item, root);
}

/** Who asked, me or them, makes no difference to the work. */
const wordsOf = (input) => JSON.stringify({ ...input, auto: undefined, pressed: undefined, wanted: undefined, unsure: undefined, closest: undefined });
/** I chose it myself and said nothing more, so any request about the same covers it. */
const isBare = (input) => Boolean(input?.auto) && wordsOf(input) === '{}';
/** What they wrote or chose with their request is in no other place. */
const isTheirs = (input) => !input?.auto && wordsOf(input) !== '{}';

/** The name of its file. What is finished makes room for the next request about the same, unless it failed with their words in it. Nothing else does: names in another alphabet all begin alike. */
function freeId(kind, subject, all) {
  const first = workId(kind, subject);
  const taken = (id) => all.some((item) => item.id === id && (LIVE.test(item.status) || (item.status === 'failed' && isTheirs(item.input)) || !isWork(kind, subject)(item)));
  let id = first;
  for (let n = 2; taken(id); n += 1) id = `${first}-${n}`;
  return id;
}

/** Now, and never the same moment twice: what was asked for first is done first, also when I ask for three things at once. */
function afterAll(all) {
  let at = Date.now();
  while (all.some(({ addedAt }) => Date.parse(addedAt) === at)) at += 1;
  return new Date(at).toISOString();
}

export function addWork({ kind, subject, label, input = null }, root) {
  if (!KINDS[kind]) throw new Error(`Unknown work "${kind}"`);
  return inQueue(root, () => {
    const all = listWork(root);
    const same = all.filter(isWork(kind, subject));
    const running = same.find((item) => item.status === 'running');
    if (running && input && !input.auto) throw new WorkBusyError("I am still on your last request for this. Ask again when it is done.");
    if (running && (!input || isBare(input))) return running;
    // The same request is one piece of work. Another one, such as a second email, waits beside it.
    const open = same.filter((item) => item.status === 'queued' || item.status === 'waiting');
    const twin = [...open, ...same].find((item) => wordsOf(item.input) === wordsOf(input)) ?? open.find((item) => isBare(item.input) || isBare(input));
    if (twin?.status === 'running' || (twin?.status === 'queued' && input?.auto && !input.pressed)) return twin;
    // What I add by myself never takes away what was said with the first request.
    if (input?.auto && /^(queued|waiting)$/.test(twin?.status)) input = input.pressed ? { ...twin.input, pressed: true } : twin.input;
    if (twin?.status === 'queued') {
      const updated = { ...twin, input }; // asking for it themselves moves it to the front
      save(updated, root);
      return updated;
    }
    const item = { id: twin?.id ?? freeId(kind, subject, all), kind, subject: String(subject), label: label || KINDS[kind], input, status: 'queued', step: null, addedAt: afterAll(all) };
    // The same thing asked for again after a stop: what was finished then still is, and so is how often it failed.
    if (twin && wordsOf(twin.input) === wordsOf(item.input)) Object.assign(item, twin.kept && { kept: twin.kept }, twin.failed && { failed: twin.failed });
    takePlace(item, all, root);
    return item;
  });
}

/** The search waits for Claude or for the internet, and what a morning does with new jobs waits with it: it goes on as a whole morning, with what was finished. `began`: when it did, because what it has read by then is still new. */
export const morningGoesOn = (root, began) => inQueue(root, () => {
  const all = listWork(root);
  const search = all.find(({ kind, status }) => kind === 'find' && status === 'waiting');
  if (!all.some(({ kind, status }) => kind === 'morning' && LIVE.test(status))) takePlace({ subject: 'all', input: { auto: true }, status: 'queued', step: null, ...search, id: workId('morning', 'all'), kind: 'morning', label: KINDS.morning, addedAt: began }, all, root);
  if (search) rmSync(fileOf(search.id, root));
});

/** The next morning does what one that still waits would do, or I look twice and write for twice as many. @returns {string | undefined} when that one began */
export const takeOverMorning = (root) => inQueue(root, () => {
  const item = listWork(root).find(({ kind, status, input }) => kind === 'morning' && /^(queued|waiting)$/.test(status) && input?.auto);
  if (item) rmSync(fileOf(item.id, root));
  return item?.addedAt;
});

export const removeWork = (id, root) => inQueue(root, () => {
  const item = listWork(root).find((entry) => entry.id === id);
  if (!item || item.status === 'running') return false;
  rmSync(fileOf(id, root));
  return true;
});

/** They have opened what came of it, so it is news no longer. */
export const seeWork = (id, root) => inQueue(root, () => {
  const item = listWork(root).find((entry) => entry.id === id && entry.status === 'done');
  if (item) save({ ...item, seen: true }, root);
  return Boolean(item);
});

/** The application is out, so the pages I wrote for it are news no longer. */
export const seePages = (job, root) => { for (const { id, kind, subject } of listWork(root)) if (subject === job && /^(cv|review|letter)$/.test(kind)) seeWork(id, root); };

const KEPT_FOR_MS = 30 * 86_400_000;
/** Done work goes after a month, or every look at the queue takes longer. What stays: work that failed, what they wrote or chose, and the last one of each kind, which says when I last did it and can hold lines that wait for a yes. */
function tidy(root) {
  inQueue(root, () => {
    const kinds = new Set();
    const done = listWork(root).filter((item) => item.status === 'done');
    // Counted back from the last thing I finished, because the clock can be far ahead when the computer starts.
    const now = Math.min(Date.now(), Math.max(...done.map(({ endedAt }) => Date.parse(endedAt) || 0)));
    for (const { id, kind, input, endedAt } of done) {
      if (kinds.has(kind) && now - Date.parse(endedAt) > KEPT_FOR_MS && !isTheirs(input)) rmSync(fileOf(id, root), { force: true });
      kinds.add(kind);
    }
    for (const item of pastWork(root)) if (now - Date.parse(item.endedAt) > KEPT_FOR_MS) rmSync(pastFile(item, root), { force: true });
  });
  tidyReads(root);
}

/** Is this number still a program of ours: `mine`, or else a worker or the morning run? After a restart another program can have it. */
export const alive = (pid, mine = /\bnode\b.*\bagent[\\/](?:work|morning)\.mjs/) => pid === process.pid || mine.test(commandLine(pid));

/** What is said about work they stopped, and `stopped` on it: they know, so nothing calls for their attention. */
const BY_THEM = 'You stopped this. What I finished is saved.';

const ends = (pid, signal) => {
  // Only ever a program of ours: a number is used again after a restart.
  // The worker leads a group of its own, with every script and every call to Claude it started.
  try { process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch { /* it ended meanwhile */ } }
};

/** `name`: worker, waiting or morning. One worker does everything, so to stop one thing it ends, and the rest begins again from what is saved. */
async function endProgram(name, root) {
  const pid = Number(readText(path.join(workDir(root), `${name}.pid`)));
  for (let tries = 0; pid && alive(pid); tries += 1) {
    if (tries === 100) return false;
    if (tries % 50 === 0) ends(pid, tries ? 'SIGKILL' : 'SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}
const goOn = (root, start) => { if (listWork(root).some((item) => LIVE.test(item.status))) start(root); };
/** What else the worker was on when it had to end for this. That is no fault of the work, so it does not count as cut off. */
const putBack = (root) => { for (const item of listWork(root)) if (item.status === 'running') save({ ...item, status: 'queued', step: null }, root); };

/** End the worker, and first the one that waits for Claude: it can become the worker at any moment. */
const endWorker = async (root) => await endProgram('waiting', root) && endProgram('worker', root);
/** End the worker and the morning run for a moment, as an update must. What they were on is queued again: nothing else starts that run before the next morning. */
export async function pauseWork(root) {
  const file = path.join(workDir(root), 'morning.pid');
  const pid = Number(readText(file));
  // It writes down what came of the morning at its end, and then only waits to send an alert.
  const cut = pid && alive(pid) && !(Date.parse(readJson(path.join(workDir(root), '..', 'morning.json'))?.at) > statSync(file, { throwIfNoEntry: false })?.mtimeMs);
  const ended = await endProgram('morning', root);
  if (await endWorker(root)) putBack(root);
  if (ended && cut) addWork({ kind: 'morning', subject: 'all', input: { auto: true } }, root);
}

export async function stopWork(id, root, { start = startWorker } = {}) {
  const running = () => listWork(root).find((item) => item.id === id && item.status === 'running');
  if (!running() || !await endProgram('worker', root)) return false;
  const item = running(); // it may have finished in that moment
  if (item) save({ ...item, status: 'failed', step: null, stopped: true, error: BY_THEM, endedAt: new Date().toISOString() }, root);
  putBack(root);
  goOn(root, start);
  return Boolean(item);
}

const restingDir = (root) => path.join(workDir(root), 'resting');
/** Since when work is put away because they signed, or null when none is. */
export const restingSince = (root) => statSync(restingDir(root), { throwIfNoEntry: false })?.mtime.toISOString() ?? null;

/** Put away everything that looks for jobs or gets one ready, also what is running or stopped halfway. `wakeWork` brings it back. False: it would not stop. */
export async function restWork(root, { start = startWorker } = {}) {
  if (!await endProgram('morning', root)) return false; // the one the computer starts. It opens posts by itself, outside the queue
  const looking = () => listWork(root).filter((item) => (LIVE.test(item.status) || item.status === 'failed') && !OWED.test(item.kind));
  if (!looking().length) return true;
  if (!await endWorker(root)) return false;
  mkdirSync(restingDir(root), { recursive: true });
  // The time keeps it apart from work with this name that I put away before.
  for (const { id } of looking()) renameSyncWithRetry(fileOf(id, root), path.join(restingDir(root), `${id}-${Date.now()}.json`));
  putBack(root);
  goOn(root, start);
  return true;
}

/** Work on one post. After this many days the post may be gone, and the search finds what is still open. */
const OF_A_POST = /^(first|look|add|alert|read|reread|prepare|evaluate|cv|review|letter|research|people|pitch|pay)$/;
const STILL_FRESH = 30;
const tooOld = ({ kind, addedAt }) => OF_A_POST.test(kind) && Date.now() - Date.parse(addedAt) > STILL_FRESH * 86_400_000;

/** Go on with what was put away, from what is saved. What they asked for again meanwhile stays as it is, another request of theirs waits beside it, and what was about a post of long ago is left out. */
export function wakeWork(root, { start = startWorker } = {}) {
  inQueue(root, () => {
    for (const item of listIn(restingDir(root))) {
      const known = listWork(root);
      const covers = isTheirs(item.input) ? (one) => wordsOf(one.input) === wordsOf(item.input) : (one) => one.status !== 'failed';
      if (tooOld(item) || known.filter(isWork(item.kind, item.subject)).some(covers)) continue;
      takePlace({ ...item, id: freeId(item.kind, item.subject, known), ...(item.status !== 'failed' && { status: 'queued', step: null, error: null }) }, known, root); // what had stopped comes back stopped, and they decide
    }
  });
  rmSync(restingDir(root), { recursive: true, force: true });
  goOn(root, start);
}

/** One worker at a time, even when two start in the same instant. A worker that died leaves its number behind, which is then taken over. */
async function claimWorker(root) {
  const file = path.join(workDir(root), 'worker.pid');
  const claiming = await acquireDirLock(`${file}.lock`, { timeoutMs: 10_000, retryMs: 20, staleMs: 30_000, createParent: true });
  try {
    const pid = Number(readText(file));
    if (pid && alive(pid)) return null;
    writeFileSync(file, String(process.pid));
    return () => rmSync(file, { force: true });
  } finally {
    releaseOrWarn(claiming);
  }
}

/** A failure in a sentence for the user. Anything that is not one of ours stays in the worker's log. */
export function reasonFor(err) {
  if (err instanceof ClaudeLimitError) return whyAway(err);
  return whyUnsaved(err) ?? (err.name === 'Error' && !err.code && !err.cmd ? err.message : 'It stopped before the end. What I finished is saved, so try again.');
}

/** Why a step they sit and wait for stopped. `limit`: Claude is away, so I go on by myself (`resumeSteps`). `held`: how often in a row it was, up to now. */
export function problemOf(err, held = 0) {
  if (!claudeIsAway(err) || held >= TOO_OFTEN) return { limit: false, message: reasonFor(err), ...(err.final && { final: true }), ...(err.more && { more: true }) };
  const error = whyAway(err);
  return { limit: true, error, resets: err.resets ?? null, held: err.busy || err.offline ? held + 1 : 0, at: new Date().toISOString(), message: waitWords(error) };
}

/** A script ends with why it stopped, so that the work that ran it can say so too (`limitIn`). */
export function sayWhy(err) {
  console.error(err);
  console.error(`Stopped: ${reasonFor(err)}`);
  process.exitCode = 1;
}

/** Why a script stopped, for the work that ran it. What passes by itself is waited for like anywhere else. */
export function limitIn(err) {
  const why = String(err.stderr ?? '').match(/^Stopped: (.+)$/m)?.[1];
  return why ? awayIn(why, err) ?? new Error(why, { cause: err }) : err;
}

/** Work that the worker ended in the middle of this often may be what ends it, so it is not begun again by itself. */
const CUT_OFF = 3;
/** So often in a row Claude may be too busy, with longer waits between, before I say so and stop: most of a night. */
const TOO_OFTEN = 10;

/**
 * @param {(item: object, step: (text: string, kept?: object) => void) => Promise<object | void>} doWork
 *   `kept`: what is finished already. It is in `item.kept` when the work goes on after a wait or a crash.
 */
export async function runQueue(doWork, root, { idleMs = 1_000, then = async () => {} } = {}) {
  const release = await claimWorker(root);
  if (!release) return false;
  try {
    try { tidy(root); } catch (err) { console.error('What is old was not cleared away:', err); } // it is tried again next time, and the work goes on
    inQueue(root, () => {
      for (const item of listWork(root)) {
        // Three times in one day means that the work itself ends me. What stopped it on another day, such as an evening of closing the laptop, does not take this morning's search away.
        const cut = item.startedAt && localToday(new Date(item.startedAt)) !== localToday() ? 0 : (item.cut ?? 0) + (item.status === 'running');
        if (item.status === 'running' && cut >= CUT_OFF) save({ ...item, status: 'failed', step: null, error: `I was cut off in the middle of this ${cut} times, so I left it. What I finished is saved, so try again.`, endedAt: new Date().toISOString() }, root);
        else if (item.status === 'running' || item.status === 'waiting') save({ ...item, status: 'queued', step: null, cut: cut || undefined }, root);
      }
    });
    let limits = []; // why Claude cannot be asked, for one model or at all: since when (`at`), and with which `account`
    // What they ask for after that is tried once, or "Try now" would do nothing.
    const stops = ({ model, at, paused }, item) => !WITHOUT_CLAUDE.test(item.kind) && !WITHOUT[model]?.test(item.kind) && Date.parse(item.addedAt) <= at && (!paused || (isMine(item) && !(item.status === 'queued' && LOOKS_FIRST.test(item.kind))));
    const limitOf = (item) => limits.find((why) => stops(why, item));
    // Its time has passed, they chose another account, or they let me go on.
    const isOver = ({ model, at, account, resets, paused }) => account !== readAccounts(root).active || (paused && !keepsShare(root)) || ((model || resets) && Date.now() - at >= waitFor(resets, new Date(at)));
    const hold = (item, why) => save({ ...item, status: 'waiting', step: null, error: whyAway(why), resets: why.resets ?? null, waitMs: waitFor(why.resets, new Date(why.at)), endedAt: new Date(why.at).toISOString() }, root);
    // What has not begun waits for the same reason, so no screen says that it is starting.
    const holdAll = () => { for (const item of listWork(root)) if (item.status === 'queued' && limitOf(item)) hold(item, limitOf(item)); };
    let stuck = null; // I cannot write down where the work is, so none of it begins until I can
    const busy = new Map(); // what is running, by its lane
    // A pay look-up writes one field of its own, so nothing they asked for waits behind it.
    const lane = (item) => (item.kind === 'pay' ? `pay:${item.subject}` : item.subject);
    // Oldest first, but what the user asked for goes ahead, and one place is always free for it. Two pieces of work on one job would write over each other, so the second waits.
    const next = () => {
      const all = listWork(root).filter((item) => item.status === 'queued' && !limitOf(item));
      // What only looks at old jobs again begins when nothing else is left, so on a small Claude plan the new ones come first.
      const isLast = ({ kind }) => kind === 'again' && (busy.size > 0 || all.some((item) => item.kind !== kind));
      const queued = all.filter((item) => !busy.has(lane(item)) && !isLast(item));
      const alone = [...busy.values()].filter((item) => item.input?.auto).length;
      return queued.filter((item) => !item.input?.auto).at(-1) ?? (alone < AT_ONCE - 1 ? queued.at(-1) : undefined);
    };
    const one = async () => {
      while (!stuck) {
        // Looked at again in one step with taking it, because they may be changing it at this moment.
        const item = (limits.some(isOver) || next()) && inQueue(root, () => {
          const over = limits.filter(isOver);
          if (over.length) {
            limits = limits.filter((why) => !over.includes(why));
            for (const item of listWork(root)) if (item.status === 'waiting' && over.some((why) => stops(why, item))) save({ ...item, status: 'queued' }, root);
            holdAll();
          }
          const first = next();
          const taken = first && { ...first, status: 'running', startedAt: new Date().toISOString(), error: null };
          if (taken) save(taken, root);
          return taken;
        });
        if (!item) {
          if (!busy.size) return;
          await new Promise((resolve) => setTimeout(resolve, idleMs)); // more may be asked for while others work
          continue;
        }
        busy.set(lane(item), item);
        let current = item;
        const step = (text, kept) => { current = { ...current, step: text, ...(kept && { kept: { ...current.kept, ...kept } }) }; save(current, root); };
        const account = readAccounts(root).active;
        try {
          const result = await doWork(item, step);
          save({ ...current, status: 'done', step: null, kept: undefined, cut: undefined, held: undefined, failed: undefined, result: result ?? null, endedAt: new Date().toISOString() }, root);
          await then().catch((err) => console.error('What follows this work was not begun:', err)); // the app looks again soon
        } catch (err) {
          const held = err.busy || err.offline ? (item.held ?? 0) + 1 : undefined;
          if (isUnsaved(err) && (item.cut ?? 0) + 1 < CUT_OFF) throw err; // as if cut off: it goes on by itself when I can save again (`watchWork`)
          if (claudeIsAway(err) && !(held > TOO_OFTEN)) {
            limits.push(Object.assign(err, { at: Date.now(), account }));
            hold({ ...current, cut: undefined, held }, err);
            inQueue(root, holdAll);
          } else {
            console.error(new Date().toISOString(), item.id, err);
            save({ ...current, status: 'failed', step: null, error: reasonFor(err), failed: (item.failed ?? 0) + 1, ...(err.final && { final: true }), ...(err.theirs && { theirs: true }), endedAt: new Date().toISOString() }, root);
          }
        }
        busy.delete(lane(item));
      }
    };
    // The others end what they are on before I let go of the queue, or another worker would do the same again beside them.
    await Promise.all(Array.from({ length: AT_ONCE }, () => one().catch((err) => { stuck ??= err; })));
    if (stuck) throw stuck;
    return true;
  } finally {
    release();
  }
}

/** Pick up what a crash or a restart left behind, and try at once what waits for Claude. */
export function resumeWork(root = getCallbackRoot()) {
  goOn(root, startWorker);
}

/** With less room than this, a page or its browser may not fit any more. */
const LEAST_ROOM = 100 * 2 ** 20;
/** Why nothing I make can be saved now, in a sentence for them, or null. */
export function cannotSave(root = getCallbackRoot()) {
  try {
    accessSync(path.join(root, 'data'), constants.W_OK);
    const { bavail, bsize } = statfsSync(root);
    return bavail * bsize < LEAST_ROOM ? 'There is almost no room left on this computer, so I cannot save my work. Make some room, such as by emptying the Trash.' : null;
  } catch (err) {
    return err.code === 'ENOENT' ? null : 'This computer does not let me write in my own folder, so I cannot save my work. Restarting it may help.';
  }
}

/** `name`: worker, waiting or morning. */
export const atWork = (name, root) => { const pid = Number(readText(path.join(workDir(root), `${name}.pid`))); return pid > 0 && alive(pid); };

/** No step of any work lasts this long, with every try at it. */
const QUIET_MS = 90 * 60_000;
/** While the app is open, a worker that was killed is started again, and one that hangs is ended first. Quiet time is counted in looks, because a computer that sleeps does not look either. `follow`: begins what is owed since the last look. @returns one look */
export function watchWork(root = getCallbackRoot(), { start = startWorker, everyMs = 30_000, quietMs = QUIET_MS, follow = async () => {} } = {}) {
  let last = '';
  let quiet = 0;
  const look = async () => {
    const live = listWork(root).filter((item) => LIVE.test(item.status));
    const now = JSON.stringify(live);
    quiet = now === last && live.some((item) => item.status === 'running') ? quiet + everyMs : 0;
    last = now;
    if (quiet >= quietMs) await endProgram('worker', root);
    if (cannotSave(root)) return;
    if (live.length && !atWork('worker', root) && !atWork('waiting', root)) start(root);
    await follow();
  };
  let looking = false; // a look that has to end a program can take longer than the time to the next one
  setInterval(() => {
    if (looking) return;
    looking = true;
    look().catch((err) => console.error('The agent’s work was not looked after:', err)).finally(() => { looking = false; });
  }, everyMs).unref();
  return look;
}

/** An update is replacing what the worker runs on. The app starts again after it, and then the work goes on. */
const updating = () => { const by = readJson(path.join(path.dirname(path.dirname(HERE)), '.callback', 'setup.json'))?.by; return Boolean(by) && alive(by, /setup\.mjs/); };

/** Start the worker in the background. It stops by itself when the queue is empty. */
export function startWorker(root = getCallbackRoot()) {
  if (updating()) return;
  mkdirSync(workDir(root), { recursive: true });
  startApart([HERE, 'run'], path.join(workDir(root), 'worker.log'), { cwd: root });
}

export const TRY_AGAIN_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;
/** No limit of a Claude plan lasts longer, so a time further away than this was read wrong. */
const LONGEST_MS = 32 * 24 * HOUR_MS;
/** How long to leave a used-up account alone: until the time it said it is back, or an hour when it said none. @param {string | null} resets "5:36pm" or "Dec 28 at 3:30am" */
export function waitFor(resets, now = new Date()) {
  const back = backAt(resets, now);
  const left = back ? back.at - now : HOUR_MS;
  return left > LONGEST_MS ? HOUR_MS : left > 0 ? left : TRY_AGAIN_MS; // only just past, so it should be back
}

const MINUTE_MS = 60_000;
/**
 * Is what this waits for over? Claude itself is not asked. A sign-in, Claude Code, a newer one and the internet are seen as soon as they are there. For the rest there is only the time, worked out
 * when I heard it (`waitMs`), because "5:36pm" is another moment once the time zone changes. Someone Claude calls signed in and still turns away is asked for again after minutes. `held`: how often in a row it had to stop for the same.
 */
export async function isBack({ error, resets = null, held = 1, endedAt, waitMs = waitFor(resets, new Date(endedAt)) }, { isIn = signedIn, refused = wasRefused, old = isOld, reach = isOnline, now = Date.now } = {}) {
  const passed = now() - Date.parse(endedAt); // by the clock, because a timer stands still while the computer sleeps
  const waited = passed < 0 ? Infinity : passed; // the clock was ahead and is right again, so I cannot know how long it was
  if (error === OUT || error === MISSING) return await isIn() && (waited >= TRY_AGAIN_MS || !refused());
  if (error === OLD) return !(await old());
  if (error === NO_LINE) return waited >= (held - 1) * MINUTE_MS && await reach();
  return waited >= (error === BUSY ? Math.min(TRY_AGAIN_MS * 2 ** (held - 1), HOUR_MS) : waitMs);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** To see these two I start Claude Code. After an hour of that I do it every five minutes, because nobody may sign in for days, on a battery. */
const STARTS_CLAUDE = [OUT, OLD];
const [OFTEN, SELDOM] = [180, 15];
/** Until Claude can be asked again for one of these: what waits for Opus can wait days longer than the rest. `mine`: whether this worker is still the one that waits. When it is not, false comes back. */
export async function claudeBack(items, { everyMs = 20_000, wait = sleep, mine = () => true, ...look } = {}) {
  // One for each reason, and of those the one that had to stop most often.
  const reasons = [...new Map(items.toSorted((a, b) => (a.held ?? 0) - (b.held ?? 0)).map((item) => [item.error, item])).values()];
  let looks = 0;
  const back = async () => {
    looks += 1;
    const due = reasons.filter(({ error }) => looks <= OFTEN || looks % SELDOM === 0 || !STARTS_CLAUDE.includes(error));
    return (await Promise.all(due.map((item) => isBack(item, look)))).some(Boolean);
  };
  do await wait(everyMs); while (mine() && !(await back()));
  return mine();
}

/** Take over the waiting from any worker that does it already: whatever starts one, such as a button or another account, tries at once. Returns whether this one still waits. */
function waitAlone(root) {
  const file = path.join(workDir(root), 'waiting.pid');
  writeFileSync(file, String(process.pid));
  return () => readText(file) === String(process.pid) && listWork(root).some((item) => item.status === 'waiting');
}

const caffeinate = () => spawn('/usr/bin/caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
/** A Mac that is plugged in stays awake until this work is done. On its battery it sleeps as always, and so it does while I only wait for Claude, which can take days. `-w`: it also ends when I am cut off. */
export async function awake(work, { on = MAC && !process.env.NODE_TEST_CONTEXT, start = caffeinate } = {}) {
  const held = on ? start() : null;
  held?.on('error', () => {}); // then the Mac sleeps as always, and the work goes on when it wakes
  try { return await work(); } finally { held?.kill(); }
}

const USAGE = 'Usage: node agent/work.mjs add <kind> <subject> [label] | run | list';

async function main([command, ...args]) {
  validateFlags([command, ...args].filter(Boolean), ['--help'], USAGE);
  if (command === 'add') {
    const [kind, subject, label] = args;
    if (!subject) throw new Error(USAGE);
    console.log(addWork({ kind, subject, label }).id);
    startWorker();
  } else if (command === 'run') {
    await import('../engine/lib/keep-out.mjs');
    const { doWork } = await import('./tasks.mjs');
    const { noteWhatIKnow } = await import('./read-jobs.mjs');
    try { noteWhatIKnow(getCallbackRoot()); } catch (err) { console.error('What I know of them was not written down:', err); } // after an update nothing says it yet, and the first change would be lost
    // Work that Claude was away for is begun again when it is back.
    const { look } = await import('./follows.mjs');
    const { keepShare } = await import('./plan-left.mjs');
    const work = (item, step) => doWork(item, step, { share: keepShare });
    while (await awake(() => runQueue(work, undefined, { then: () => look(undefined, { start: () => {} }) }))) {
      const left = listWork();
      if (left.some((item) => item.status === 'queued')) continue; // asked for in the moment this one was stopping
      const waiting = left.filter((item) => item.status === 'waiting');
      if (!waiting.length || !await claudeBack(waiting, { mine: waitAlone() })) break;
    }
  } else if (command === 'list') {
    for (const item of listWork()) console.log(`${item.status.padEnd(8)} ${item.label}${item.step ? `: ${item.step}` : ''}${item.error ? `: ${item.error}` : ''}`);
  } else {
    throw new Error(USAGE);
  }
}

if (isMainModule(import.meta.url)) {
  process.umask(0o077); // what I write is about them, so only their own account may read it
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
