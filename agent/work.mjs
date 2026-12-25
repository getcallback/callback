#!/usr/bin/env node
/**
 * The agent's work queue. Each piece of work is one file in data/work/, so it survives a closed
 * window, a crash or a used-up Claude account, and the app only has to read the files.
 *
 *   node agent/work.mjs add <kind> <subject> [label]   queue work and start the worker
 *   node agent/work.mjs run                            work through the queue, then stop
 *   node agent/work.mjs list
 *
 * status: queued, running, done, failed, or waiting (the Claude account is used up, or nobody is signed in: `error` says which).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { acquireDirLock, releaseOrWarn } from '../engine/lib/dir-lock.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { signedIn } from './account.mjs';
import { claudeIsAway, ClaudeLimitError, OUT, SIGNED_OUT, signedOut, whyAway } from './claude.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';
import { OFFLINE } from './online.mjs';

const AT_ONCE = 5;
const HERE = fileURLToPath(import.meta.url);
const workDir = (root) => path.join(root ?? getCallbackRoot(), 'data', 'work');
const fileOf = (id, root) => path.join(workDir(root), `${id}.json`);

export const workId = (kind, subject) => `${kind}--${String(subject).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80)}`;

/** What each kind of work does, in the words the app shows. */
export const KINDS = Object.freeze({
  look: 'Look for your first job',
  first: 'Get your first job ready',
  morning: 'Look for new jobs',
  find: 'Find new jobs',
  read: 'Read the new jobs',
  wider: 'Look at more companies',
  add: 'Add a job',
  prepare: 'Get an application ready',
  evaluate: 'Study the job',
  cv: 'Write the CV',
  review: 'Read the CV as the hiring manager',
  letter: 'Write the cover letter',
  research: 'Research the company',
  pitch: 'Propose a job to a company',
  message: 'Draft a message',
  ask: 'Write to someone you know',
  reply: 'Read what they wrote',
  test: 'Plan the test',
  check: 'Check a test before it goes out',
  outcome: 'Save how it ended',
  skills: 'Find what to learn next',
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

/** How far a script says it is, as a step: "Checked 40 of 312 hiring pages". */
export const countIn = (line, say, step) => (text) => {
  const [, done, all] = [...String(text).matchAll(line)].at(-1) ?? [];
  if (done) step(say(Number(done).toLocaleString('en-IN'), Number(all).toLocaleString('en-IN')));
};

const WITHOUT_CLAUDE = /^(outcome|contact|backup|restore)$/;
/** What goes on once they have signed: what others wait for, the new start, and their own files. The rest looks for jobs or gets one ready. */
const AFTER_SIGNING = /^(message|ask|reply|offer|outcome|settle|contact|backup|restore)$/;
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
  return names.map((name) => readJson(path.join(folder, name))).filter(Boolean)
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}
export const listWork = (root) => listIn(workDir(root));

/** Who asked, me or them, makes no difference to the work. */
const sameAsk = (...inputs) => new Set(inputs.map((input) => JSON.stringify({ ...input, auto: undefined }))).size === 1;

export function addWork({ kind, subject, label, input = null }, root) {
  if (!KINDS[kind]) throw new Error(`Unknown work "${kind}"`);
  const id = workId(kind, subject);
  const existing = listWork(root).find((item) => item.id === id);
  if (existing?.status === 'running') {
    if (input && !input.auto) throw new WorkBusyError("I am still on your last request for this. Ask again when it is done.");
    return existing;
  }
  if (existing?.status === 'queued') {
    if (input?.auto) return existing;
    // The newest request is the one they want, and asking for it themselves moves it to the front.
    const updated = { ...existing, input };
    save(updated, root);
    return updated;
  }
  const item = { id, kind, subject: String(subject), label: label || KINDS[kind], input, status: 'queued', step: null, addedAt: new Date().toISOString() };
  // The same thing asked for again after a stop: what was finished then still is.
  if (existing?.kept && sameAsk(existing.input, input)) item.kept = existing.kept;
  save(item, root);
  return item;
}

export function removeWork(id, root) {
  const item = listWork(root).find((entry) => entry.id === id);
  if (!item || item.status === 'running') return false;
  rmSync(fileOf(id, root));
  return true;
}

/** They have opened what came of it, so it is news no longer. */
export function seeWork(id, root) {
  const item = listWork(root).find((entry) => entry.id === id && entry.status === 'done');
  if (item) save({ ...item, seen: true }, root);
  return Boolean(item);
}

/** The application is out, so the pages I wrote for it are news no longer. */
export const seePages = (job, root) => ['cv', 'review', 'letter'].forEach((kind) => seeWork(workId(kind, job), root));

/** Is this number still a worker of ours, or the morning run? After a restart another program can have it. */
function alive(pid) {
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err.code !== 'EPERM') return false;
  }
  try {
    return /\bnode\b.*(work|morning)/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }));
  } catch {
    return false;
  }
}

/** What is said about work they stopped, and `stopped` on it: they know, so nothing calls for their attention. */
const BY_THEM = 'You stopped this. What I finished is saved.';

const ends = (pid, signal) => {
  // Only ever a program of ours: a number is used again after a restart.
  // The worker leads a group of its own, with every script and every call to Claude it started.
  try { process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch { /* it ended meanwhile */ } }
};

/** `name`: worker or morning. One worker does everything, so to stop one thing it ends, and what else it was on begins again from what is saved, as after a crash. */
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

/** Stop what is running. */
export async function stopWork(id, root, { start = startWorker } = {}) {
  const running = () => listWork(root).find((item) => item.id === id && item.status === 'running');
  if (!running() || !await endProgram('worker', root)) return false;
  const item = running(); // it may have finished in that moment
  if (item) save({ ...item, status: 'failed', step: null, stopped: true, error: BY_THEM, endedAt: new Date().toISOString() }, root);
  goOn(root, start);
  return Boolean(item);
}

const restingDir = (root) => path.join(workDir(root), 'resting');

/** Put away everything that looks for jobs or gets one ready, also what is running. `wakeWork` brings it back. False: it would not stop. */
export async function restWork(root, { start = startWorker } = {}) {
  if (!await endProgram('morning', root)) return false; // the one the Mac starts. It opens posts by itself, outside the queue
  const looking = () => listWork(root).filter((item) => LIVE.test(item.status) && !AFTER_SIGNING.test(item.kind));
  if (!looking().length) return true;
  if (!await endProgram('worker', root)) return false;
  mkdirSync(restingDir(root), { recursive: true });
  for (const { id } of looking()) renameSyncWithRetry(fileOf(id, root), path.join(restingDir(root), `${id}.json`));
  goOn(root, start);
  return true;
}

/** Go on with what was put away, from what is saved. What they asked for again meanwhile stays as it is. */
export function wakeWork(root, { start = startWorker } = {}) {
  const known = new Set(listWork(root).map((item) => item.id));
  for (const item of listIn(restingDir(root))) if (!known.has(item.id)) save({ ...item, status: 'queued', step: null, error: null }, root);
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
  if (err.code === 'ENOENT' && err.syscall === 'spawn claude') return "Claude Code is not on this computer. The Settings page says how to add it.";
  return err.name === 'Error' && !err.code && !err.cmd ? err.message : 'It stopped before the end. What I finished is saved, so try again.';
}

/** A script ends with why it stopped, so that the work that ran it can say so too (`limitIn`). */
export function sayWhy(err) {
  console.error(err);
  console.error(err instanceof ClaudeLimitError ? `This Claude account is used up${err.resets ? ` until ${err.resets}` : ''}.` : `Stopped: ${reasonFor(err)}`);
  process.exitCode = 1;
}

/** Why a script stopped, for the work that ran it. A used-up account, nobody signed in and a lost connection are waited for like anywhere else. */
export function limitIn(err) {
  const said = String(err.stderr ?? '');
  const [hit, until] = said.match(/This Claude account is used up(?: until (.+?))?\.\s*$/m) ?? [];
  if (hit) return new ClaudeLimitError(until ? `resets ${until}` : hit);
  if (said.includes(OFFLINE)) return Object.assign(new Error(OFFLINE), { offline: true });
  if (said.includes(SIGNED_OUT)) return signedOut(err);
  const why = said.match(/^Stopped: (.+)$/m)?.[1];
  return why ? new Error(why, { cause: err }) : err;
}

/** What a piece of work says while there is no way to Claude: a closed lid, a train, a café. */
export const NO_LINE = 'Waiting for your internet connection';
const TRIES_WITHOUT_A_LINE = 20; // about ten minutes awake. A computer that sleeps does not use them up

/**
 * @param {(item: object, step: (text: string, kept?: object) => void) => Promise<object | void>} doWork
 *   `kept`: what is finished already. It is in `item.kept` when the work goes on after a wait or a crash.
 */
export async function runQueue(doWork, root, { idleMs = 1_000, lineMs = 30_000 } = {}) {
  const release = await claimWorker(root);
  if (!release) return false;
  try {
    for (const item of listWork(root)) {
      if (item.status === 'running' || item.status === 'waiting') save({ ...item, status: 'queued', step: null }, root);
    }
    let limit = null;
    const busy = new Set();
    // A pay look-up writes one field of its own, so nothing they asked for waits behind it.
    const lane = (item) => (item.kind === 'pay' ? `pay:${item.subject}` : item.subject);
    // Oldest first, but what the user asked for goes ahead of what the agent chose itself. Two pieces
    // of work on one job would write over each other, so the second waits.
    const next = () => {
      const queued = listWork(root).filter((item) => item.status === 'queued' && !busy.has(lane(item)) && (!limit || WITHOUT_CLAUDE.test(item.kind)));
      return queued.filter((item) => !item.input?.auto).at(-1) ?? queued.at(-1);
    };
    const hold = (item) => save({ ...item, status: 'waiting', step: null, error: whyAway(limit), resets: limit.resets ?? null, endedAt: new Date().toISOString() }, root);
    const one = async () => {
      for (;;) {
        const item = next();
        if (!item) {
          if (!busy.size || limit) return;
          await new Promise((resolve) => setTimeout(resolve, idleMs)); // more may be asked for while others work
          continue;
        }
        busy.add(lane(item));
        let current = { ...item, status: 'running', startedAt: new Date().toISOString(), error: null };
        save(current, root);
        const step = (text, kept) => { current = { ...current, step: text, ...(kept && { kept: { ...current.kept, ...kept } }) }; save(current, root); };
        try {
          let result;
          for (let left = TRIES_WITHOUT_A_LINE; ; left -= 1) {
            try {
              result = await doWork({ ...item, kept: current.kept }, step);
              break;
            } catch (err) {
              if (!err.offline || !left) throw err;
              step(NO_LINE);
              await new Promise((resolve) => setTimeout(resolve, lineMs));
              current = { ...current, startedAt: new Date().toISOString() };
            }
          }
          save({ ...current, status: 'done', step: null, kept: undefined, result: result ?? null, endedAt: new Date().toISOString() }, root);
        } catch (err) {
          if (claudeIsAway(err)) {
            limit = err;
            hold(current);
          } else {
            console.error(new Date().toISOString(), item.id, err);
            save({ ...current, status: 'failed', step: null, error: reasonFor(err), endedAt: new Date().toISOString() }, root);
          }
        }
        busy.delete(lane(item));
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, one));
    // What had not begun waits for the same reason, so no screen says that it is starting.
    if (limit) listWork(root).filter((item) => item.status === 'queued').forEach(hold);
    return true;
  } finally {
    release();
  }
}

/** Pick up what a crash or a restart left behind. */
export function resumeWork(root = getCallbackRoot()) {
  goOn(root, startWorker);
}

/** Start the worker in the background. It stops by itself when the queue is empty. */
export function startWorker(root = getCallbackRoot()) {
  mkdirSync(workDir(root), { recursive: true });
  const log = openSync(path.join(workDir(root), 'worker.log'), 'a');
  spawn(process.execPath, [HERE, 'run'], { cwd: root, detached: true, stdio: ['ignore', log, log] }).unref();
}

export const TRY_AGAIN_MS = 5 * 60_000;
const HOUR_MS = 60 * 60_000;
/** No limit of a Claude plan lasts longer, so a time further away than this was read wrong. */
const LONGEST_MS = 32 * 24 * HOUR_MS;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const RESETS = new RegExp(`(?:\\b(${MONTHS.join('|')})[a-z]* (\\d{1,2}),? (?:at )?)?\\b(\\d{1,2})(?::(\\d\\d))?\\s*([ap])m\\b`, 'i');
/** How long to leave a used-up account alone: until the time it said it is back, or an hour when it said none. @param {string | null} resets "5:36pm" or "Dec 28 at 3:30am" */
export function waitFor(resets, now = new Date()) {
  const [, month, day, hour, minute = 0, half] = resets?.match(RESETS) ?? [];
  if (!hour) return HOUR_MS;
  const back = new Date(now);
  if (month) back.setMonth(MONTHS.indexOf(month.toLowerCase()), Number(day));
  back.setHours((hour % 12) + (half.toLowerCase() === 'p' ? 12 : 0), minute, 5, 0);
  // It names no year, and no day when it is soon. A time long past is therefore tomorrow's, or next year's.
  if (now - back > HOUR_MS) month ? back.setFullYear(back.getFullYear() + 1) : back.setDate(back.getDate() + 1);
  const left = back - now;
  return left > LONGEST_MS ? HOUR_MS : left > 0 ? left : TRY_AGAIN_MS; // only just past, so it should be back
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/**
 * Until Claude can be asked again. A sign-in is seen within seconds. Someone Claude calls signed in and still turns away is asked for again every few minutes.
 * `mine`: whether this worker is still the one that waits. False comes back when it is not, and then it has nothing left to do.
 */
export async function claudeBack({ error, resets }, { isIn = signedIn, everyMs = 20_000, wait = sleep, now = Date.now, mine = () => true } = {}) {
  const out = error === OUT;
  if (out && !(await isIn())) {
    do await wait(everyMs); while (mine() && !(await isIn()));
    return mine();
  }
  // In short steps by the clock, because a timer stands still while the computer sleeps.
  const back = now() + (out ? TRY_AGAIN_MS : waitFor(resets, new Date(now())));
  while (mine() && now() < back) await wait(Math.min(everyMs, back - now()));
  return mine();
}

/** Take over the waiting from any worker that does it already: whatever starts one, such as a button or another account, tries at once. Returns whether this one still waits. */
function waitAlone(root) {
  const file = path.join(workDir(root), 'waiting.pid');
  writeFileSync(file, String(process.pid));
  return () => readText(file) === String(process.pid) && listWork(root).some((item) => item.status === 'waiting');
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
    await import('./keep-out.mjs');
    const { doWork } = await import('./tasks.mjs');
    // Work that met a used-up account, or nobody signed in, is tried again until Claude is back.
    while (await runQueue(doWork)) {
      const left = listWork();
      const waiting = left.find((item) => item.status === 'waiting');
      if (waiting) {
        if (!await claudeBack(waiting, { mine: waitAlone() })) break;
      } else if (!left.some((item) => item.status === 'queued')) break; // asked for in the moment this one was stopping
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
