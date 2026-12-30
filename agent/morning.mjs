#!/usr/bin/env node
/**
 * The agent's morning: look for new jobs, read them, drop the ones that closed, get the best few ready,
 * write the messages whose day is near, and send at most one alert: before the search when something has its day today. The result is kept in data/morning.json.
 * "Look for new jobs" in the app does the same at once, without the alert.
 *
 *   node agent/morning.mjs             do it now
 *   node agent/morning.mjs due         do it when the one of today is still to do: a Mac runs this at 07:00 and at every login
 *   node agent/morning.mjs install     every day at 07:00
 *   node agent/morning.mjs uninstall
 */
import { existsSync, mkdirSync, realpathSync, rmSync, statSync, utimesSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { plist } from '../desktop/plist.mjs';
import { appFile, MAC, MORNING, morningPlan, showToast, WIN } from '../engine/lib/computer.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { applicationsNow } from './applications.mjs';
import { searchSettings } from './boards.mjs';
import { awayIn, claudeIsAway, OUT, whyAway } from './claude.mjs';
import { loadEmployers } from './employers.mjs';
import { lookForHabits, lookForLimits } from './habits.mjs';
import { loadKit, readJson, readText, writeWhole } from './kits.mjs';
import { loadReads } from './job-reads.mjs';
import { findLogos } from './logos.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { putAside } from './no-answer.mjs';
import { toLookFor } from './people.mjs';
import { yearsOfExperience } from './person.mjs';
import { prepareBest } from './prepare-best.mjs';
import { followByHand, openQuestions, printAgain } from './questions.mjs';
import { askNewest } from './newest.mjs';
import { isOnline, NO_LINE } from './online.mjs';
import { KEEPS_FAILING, leftToRead, toReadAgain } from './read-jobs.mjs';
import { loadResearch, readLately } from './research.mjs';
import { askEmployers, findEmployers, recheck, recheckApplied } from './recheck.mjs';
import { run } from './run.mjs';
import { lookForMail } from './saved-mail.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { signedFor } from './settle.mjs';
import { makeShortlist, toCompare } from './shortlist.mjs';
import { givesLess, isOnFiles, isOnIndex, partOf } from './sources.mjs';
import { plus } from './timeline.mjs';
import { isAway, lastCall, lookedAt, pauseNow, screenNow } from './today.mjs';
import { aboutRows, rowsLeftOut } from './unread.mjs';
import { wantedCompanies } from './wanted.mjs';
import { checkBoards } from './watching.mjs';
import { addWork, listWork, morningGoesOn, reasonFor, startWorker, takeOverMorning } from './work.mjs';
import { argsIn, carriedEnv, stableNodePath, systemdQuote } from '../web/src/lib/web-service.mjs';
import { waitWords } from '../web/src/lib/when-back.mjs';

const HERE = fileURLToPath(import.meta.url);
const CODE_ROOT = path.dirname(path.dirname(HERE));
const LABEL = 'app.callback.morning';
const HOUR = 7;
const PREPARE_EACH_MORNING = 3;
/** One that a close study says no to gives its place to the next. Each study costs a part of their Claude plan, so there is an end to it. */
const STUDY_EACH_MORNING = 6;
/** Longer than comparing the best jobs takes, with every try at it. */
const COMPARE_MS = 30 * 60_000;
/** With this many written and not sent, one more only makes the pile harder to start on. */
const READY_AT_MOST = 6;
/** Written, and nothing keeps them from sending it. */
const isReady = ({ stage, doubt, after }) => stage === 'ready' && !doubt && !after;
const morningFile = (root) => path.join(root, 'data', 'morning.json');

/** An alert is not repeated within this many days. */
const SAID_FOR_DAYS = 14;
/** What can wait until they open the app, however long that is. */
const CAN_WAIT = /^(first|asked|ready|looked|late|job|find|quiet|person|follow-ups?|chase|signed)$/;
/** After signing one day cannot: their papers are easiest to get while they are still there. */
const LAST_DAY = /^Your last day at .* is today\.$/;
/**
 * One sentence worth being interrupted for, or null. Interviews and offers come before new jobs, and nothing is said twice.
 * `waiting`: the steps after `next`. `ask`: a question about leaving one job for the next, which has a day it is too late. `ready`: the companies I found and wrote for this morning. `newJobs`: good ones with nothing written yet.
 */
export function alertText({ next, waiting = [], ready = [], newJobs = [], said = [], ask = null, away = false, signedOut = false }) {
  const [names, what] = ready.length ? [ready, 'ready for you to send'] : [newJobs, 'worth your time'];
  return [
    ((!CAN_WAIT.test(next.kind) && !next.title.startsWith('You are waiting for ')) || LAST_DAY.test(next.title)) && next.title,
    ask,
    next.kind === 'ready' && next.closing && next.title,
    waiting.find((step) => step.kind === 'ready' && lastCall(step))?.title,
    signedOut && 'Claude is signed out, so I cannot look for jobs. Open Callback to sign in.',
    !away && names.length && (names.length === 1 ? `One new job is ${what}: ${names[0].company}.` : `${names.length} new jobs are ${what}, starting with ${names[0].company}.`),
  ].find((text) => text && !said.includes(text)) ?? null;
}

/** `Interactive`, because at background priority the pages it opens run out of time before they load. `RunAtLoad`: a Mac that was off at that hour starts at the login, when `isDue` says so. */
export function launchdPlist({ node, script, workDir, root = workDir, log, hour = HOUR, more = [] }) {
  const xml = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>due</string></array>
  <key>WorkingDirectory</key><string>${xml(workDir)}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path.dirname(node))}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>CALLBACK_ROOT</key><string>${xml(root)}</string>${more.map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join('')}</dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>${hour}</integer><key>Minute</key><integer>0</integer></dict>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
`;
}

/** Whether the run of today is still to do. `last`: when one ended. `on`: when it was switched on, because after that hour it begins tomorrow. Both in ms, and a time that is still to come is from a wrong clock. */
export function isDue({ last, on }, now = new Date()) {
  const from = new Date(now).setHours(HOUR, 0, 0, 0);
  const today = (at) => at >= from && at <= now;
  return now >= from - 60_000 && !today(last) && !today(on); // a minute early, as launchd can be
}

const TIMER = 'callback-morning';
/** The same for Linux, with systemd. `Persistent`: a computer that was off at that hour starts when it is back. `KillMode`: what the run handed to the queue goes on after it. */
export function systemdUnits({ node, script, workDir, root = workDir, log, hour = HOUR, more = [] }) {
  const value = (text) => String(text).replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');
  return {
    service: `[Unit]\nDescription=Callback looks for new jobs\n\n[Service]\nType=oneshot\nKillMode=process\nWorkingDirectory=${String(workDir).replaceAll('%', '%%')}\nEnvironment="PATH=${value(path.dirname(node))}:/usr/local/bin:/usr/bin:/bin" "CALLBACK_ROOT=${value(root)}"${more.map(([key, text]) => ` "${key}=${value(text)}"`).join('')}\nExecStart=${systemdQuote(node)} ${systemdQuote(script)}\nStandardOutput=append:${String(log).replaceAll('%', '%%')}\nStandardError=inherit\n`,
    timer: `[Unit]\nDescription=Callback looks for new jobs every morning\n\n[Timer]\nOnCalendar=*-*-* ${String(hour).padStart(2, '0')}:00:00\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`,
  };
}

const unit = (kind) => path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'systemd', 'user', `${TIMER}.${kind}`);
const plistFile = () => path.join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const systemctl = (...args) => run('systemctl', ['--user', ...args]);
const domain = () => `gui/${process.getuid()}`;

/** The folder an installed morning run works in. A computer has one morning run, and a demo must never take over the real one. */
export const rootIn = (text) => text.match(/<key>CALLBACK_ROOT<\/key><string>([^<]*)</)?.[1].replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
  ?? text.match(/"CALLBACK_ROOT=((?:[^"\\]|\\.)*)"/)?.[1].replaceAll('%%', '%').replace(/\\(.)/g, '$1') ?? null;
const owner = () => (WIN ? readJson(MORNING)?.root ?? null : rootIn(readText(MAC ? plistFile() : unit('timer')) && readText(MAC ? plistFile() : unit('service'))));
/** Whether this computer can start it by itself. Linux needs systemd for it. */
const canRun = () => MAC || WIN || (process.platform === 'linux' && existsSync('/run/systemd/system'));

/** What this computer is told, as [file, text]. */
function entries(root) {
  const how = { node: stableNodePath(process.execPath, { exists: existsSync, realpath: realpathSync }), script: HERE, workDir: CODE_ROOT, root: path.resolve(root), log: path.join(path.resolve(root), 'data', 'work', 'morning.log'), more: carriedEnv(process.env).filter(([name]) => !['CALLBACK_ROOT', 'PORT'].includes(name)) };
  if (WIN) return [[MORNING, JSON.stringify(morningPlan({ ...how, hour: HOUR }))]];
  return MAC ? [[plistFile(), launchdPlist(how)]] : Object.entries(systemdUnits(how)).map(([kind, text]) => [unit(kind), text]);
}

export async function install(root = getCallbackRoot()) {
  if (!canRun()) throw new Error('This computer cannot start the morning run by itself. On Linux it needs systemd.');
  const other = owner();
  if (other && other !== path.resolve(root) && existsSync(other)) throw new Error(`The morning run on this computer belongs to ${other}. Turn it off there first.`);
  mkdirSync(path.join(root, 'data', 'work'), { recursive: true });
  for (const [file, text] of entries(root)) writeWhole(file, text);
  if (WIN) return;
  if (!MAC) {
    return void await systemctl('daemon-reload').then(() => systemctl('enable', '--now', `${TIMER}.timer`)).catch((err) => {
      for (const kind of ['service', 'timer']) rmSync(unit(kind), { force: true });
      throw new Error('Your computer did not accept this, so it is still off. Log out and in again, then try once more.', { cause: err });
    });
  }
  await run('launchctl', ['bootout', `${domain()}/${LABEL}`]).catch(() => {});
  await run('launchctl', ['bootstrap', domain(), plistFile()]).catch((err) => {
    rmSync(plistFile(), { force: true }); // the file alone would read as switched on
    throw new Error('Your Mac did not accept this, so it is still off. Restart your Mac, then try again.', { cause: err });
  });
}

/** After an update: a morning run that is on here names the Node and the folder of today. One that a moved folder left behind is ours too. */
export async function renew(root = getCallbackRoot()) {
  const now = entries(root);
  const was = now.map(([file]) => [file, readText(file)]);
  const script = WIN ? readJson(MORNING)?.script : argsIn(was[0][1])[0];
  const moved = Boolean(script) && !existsSync(script) && !existsSync(owner() ?? root);
  if (!schedule(root).installed && !moved) return;
  if (WIN) return writeWhole(MORNING, JSON.stringify({ ...readJson(MORNING), script: HERE, root: path.resolve(root) })); // whether it ran today stays
  if (now.every(([, text], at) => text === was[at][1])) return;
  await install(root).catch((err) => {
    for (const [file, text] of was) writeWhole(file, text); // it was on, and is again after the next login
    throw err;
  });
}

export async function uninstall(root = getCallbackRoot()) {
  if (owner() !== path.resolve(root)) return;
  if (WIN) return rmSync(MORNING, { force: true });
  if (!MAC) {
    await systemctl('disable', '--now', `${TIMER}.timer`).catch(() => {});
    for (const kind of ['service', 'timer']) rmSync(unit(kind), { force: true });
    return void await systemctl('daemon-reload').catch(() => {});
  }
  await run('launchctl', ['bootout', `${domain()}/${LABEL}`]).catch(() => {});
  rmSync(plistFile(), { force: true });
}

export function schedule(root = getCallbackRoot(), now = new Date()) {
  const next = new Date(now);
  next.setHours(HOUR, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  const pause = pauseNow(root, localToday(now));
  if (pause && localToday(next) < pause.until) next.setFullYear(...pause.until.split('-').map((part, at) => Number(part) - (at === 1 ? 1 : 0)));
  const can = canRun();
  const installed = can && owner() === path.resolve(root);
  return { can, installed, time: `${String(HOUR).padStart(2, '0')}:00`, last: readJson(morningFile(root)), next: installed ? next.toISOString() : null, pause };
}

/** When I last looked for new jobs, whoever started it, or null, and how many posts are `left` for the next look. A whole morning also says how many it `found`, and how many were `good`. */
export function lastLook(root = getCallbackRoot()) {
  const last = readJson(morningFile(root));
  const at = lookedAt(last);
  const alone = listWork(root).filter((item) => /^(find|look)$/.test(item.kind) && item.status === 'done').map((item) => item.endedAt).sort().at(-1);
  if (alone && alone > (at ?? '')) return { at: alone, left: leftToRead(root) };
  return at && { at, left: leftToRead(root), ...(at === last.at && { found: last.found, good: last.good }) };
}

/** Hand work to the queue and wait for it, so the morning and a button in the app never do the same thing twice. Here and below the waits count, not the clock, which goes on while a laptop sleeps. */
export async function throughQueue(work, root, { start = startWorker, everyMs = 5_000, forMs = 3 * 60 * 60_000 } = {}) {
  const { id } = addWork(work, root);
  start(root);
  for (let waited = 0; waited < forMs; waited += everyMs) {
    const item = listWork(root).find((entry) => entry.id === id);
    if (item?.status === 'waiting') throw awayIn(item.error);
    if (item?.status === 'failed') throw new Error(item.error ?? 'It stopped without saying why.');
    if (!['queued', 'running'].includes(item?.status)) return item?.result ?? null;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  throw new Error('It took too long.');
}

/** A computer that has just woken up is often not online yet. */
export async function online({ reach = isOnline, everyMs = 20_000, forMs = 10 * 60_000 } = {}) {
  for (let waited = 0; ; waited += everyMs) {
    if (await reach()) return;
    if (waited >= forMs) throw awayIn(NO_LINE);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
}

/** The words may begin with a company's name, which a stranger wrote. After `--` they are only words, never an option that runs something. */
export const alertArgs = (text) => ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Callback"', '-e', 'end run', '--', text];
/** The program of Callback's own window, when it is there and was made from this version in this folder. An older one does not know `--notify`, and would open its window. */
export const ourApp = (file = appFile) => {
  const made = readText(path.join(file, 'Contents', 'Info.plist'));
  return made && made === plist(made.match(/<key>CallbackPort<\/key><string>(\d+)</)?.[1]) ? path.join(file, 'Contents', 'MacOS', 'Callback') : null;
};
/** `place`: the page it is about. An alert of our own window opens it, and "Practise Now" is offered when that page is a practice. */
async function showAlert(text, place) {
  if (WIN) return showToast(text);
  if (!MAC) return run('notify-send', ['--app-name=Callback', '--', 'Callback', text]);
  const app = ourApp();
  // It says no when they were never asked whether Callback may show alerts.
  if (app && await run(app, ['--notify', text, place, place.startsWith('/interviews') ? 'practise' : 'day'], { timeout: 30_000 }).then(() => true, () => false)) return;
  await run('osascript', alertArgs(text));
}

/** What the scan noticed that they would want to know: the places that stopped giving me jobs, a day without my largest one, a page they added that I could read only in part, and settings that do nothing. The rest is mine to sort out. */
export function wentQuiet(warnings, portals) {
  const [followed, boards] = [portals?.tracked_companies ?? [], portals?.job_boards ?? []];
  const mine = new Set(loadEmployers().map(({ name }) => name));
  const added = new Set([...followed.filter(({ name }) => !mine.has(name)), ...boards].map(({ name }) => partOf(name)));
  return warnings.filter((line) => added.has(line) || isOnFiles(line) || givesLess(line) || isOnIndex(line));
}

const FINDING = 'Finding and reading jobs';
const LEARNING = 'Learning'; // it comes last and the next morning does it too, so a search never waits for it
/** Everything in the morning that needs the outside world. One part failing must not stop the others. `asked`: how to find jobs when this runs in the queue itself, which must not wait for the queue. `first`: what is done with the new jobs before the long checks of the old ones. */
export async function lookOutside(root, part, { asked, step, reach, first = () => {} } = {}) {
  let line = false;
  const found = await part(FINDING, async () => {
    await online({ reach, ...(asked && { forMs: 0 }) }); // someone is waiting for the answer
    line = true;
    return asked ? asked() : throughQueue({ kind: 'find', subject: 'all', label: 'Finding new jobs', input: { auto: true } }, root);
  });
  if (!line) return { looked: false, closed: 0, quiet: [] }; // the other parts would keep "I found nothing" for weeks
  if (found) await first();
  await part('Asking for the newest version', () => askNewest(root));
  await part('Finding logos', () => findLogos(root));
  const again = await part('Checking they are still open', () => recheck({ root, step }));
  await part('Checking the posts you applied to', () => recheckApplied({ root, step }));
  await part('Checking whose careers pages they are', () => askEmployers({ root, step }));
  await part("Finding employers' own links", () => findEmployers({ root, step }));
  await part('Checking the companies you follow', () => checkBoards({ root }));
  return { looked: found !== null, closed: again?.closed.length ?? 0, quiet: wentQuiet(found?.warnings ?? [], searchSettings(root)) };
}

/** Write the messages due today or tomorrow, so on the day they only have to read one and send it. An answer to a company is written when its message comes in. */
export function draftMessages(applications, root, day = plus(localToday(), 1)) {
  // `meets`: the interview is today, and the thank-you should be there when they come out of it.
  const due = applications.filter(({ message, meets, drafted, owes }) => !drafted && !owes && (meets || (message?.purpose && message.purpose !== 'reply' && message.on <= day)));
  for (const { n, company, message } of due) addWork({ kind: 'message', subject: n, label: `${company}: message`, input: { purpose: message?.purpose ?? 'thank_you', channel: 'Email', auto: true } }, root);
  return due.length;
}

const PEOPLE_EACH_MORNING = 5;
/** Find who to write to for what is ready to send and has nobody yet, the first in the list first. An application I prepare now brings its own. */
export function findMissingPeople(applications, root, limit = PEOPLE_EACH_MORNING) {
  const stopped = new Set(listWork(root).filter((item) => item.kind === 'people' && item.stopped).map((item) => item.subject));
  const bare = applications.filter((a) => !stopped.has(a.n) && isReady(a) && !loadKit(a.n, root)?.people && toLookFor(a.company, root)).slice(0, limit);
  for (const { n, company } of bare) addWork({ kind: 'people', subject: n, label: `${company}: who to write to`, input: { auto: true } }, root);
  return bare.length;
}

const RESEARCH_EACH_DAY = 2;
/** Read about a few of the companies they want, so that a new leader or a new team there is known in time. Each costs a part of their Claude plan, so there are none while something waits for it, and one that failed or that they stopped is left alone. */
export function researchWanted(jobs, root, limit = RESEARCH_EACH_DAY) {
  const work = listWork(root);
  if (work.some(({ status }) => status === 'waiting')) return 0;
  const mine = work.filter(({ kind }) => kind === 'research');
  const today = mine.filter(({ input, addedAt }) => input?.auto && localToday(new Date(addedAt)) === localToday()).length;
  const left = new Set(mine.filter(({ status }) => status !== 'done').map(({ subject }) => subject));
  const due = limit > today ? wantedCompanies(jobs, root).filter(({ name }) => !left.has(name) && !readLately(loadResearch(name, root))).slice(0, limit - today) : [];
  for (const { name } of due) addWork({ kind: 'research', subject: name, label: `${name}: research the company`, input: { auto: true } }, root);
  return due.length;
}

/** Wait for the queue to empty: what I say about a job this morning has to hold after I have studied it. */
async function settled(root, everyMs, forMs = 2 * 60 * 60_000) {
  for (let waited = 0; waited < forMs && listWork(root).some((item) => /^(queued|running)$/.test(item.status)); waited += everyMs) await new Promise((resolve) => setTimeout(resolve, everyMs));
}

/** This run in a file, so that signing can end it. One that was cut off leaves the file behind, and with it the time it began: what it had read is still news. @returns {string | undefined} that time, unless a whole morning ended since */
export function runsNow(root = getCallbackRoot()) {
  const file = path.join(root, 'data', 'work', 'morning.pid');
  const cut = statSync(file, { throwIfNoEntry: false })?.mtime;
  const goesOn = cut && !(Date.parse(readJson(morningFile(root))?.at) > cut);
  writeWhole(file, String(process.pid));
  if (goesOn) utimesSync(file, cut, cut); // it can be cut off again
  process.on('exit', () => rmSync(file, { force: true }));
  return goesOn ? cut.toISOString() : undefined;
}

/**
 * `look`, `start`, `alert` and `ask` are the four things that reach outside this folder, so a test can stand in for them.
 * `asked` and `step`: they pressed the button, so they read how far I am, and need no alert. `since`: when they did, for a morning that waited halfway for their Claude plan, or when one began that was cut off. `auto`: such a morning that nobody pressed for.
 * `tellOnly`: the morning itself was done, and it was ended before its alert was sent.
 */
export async function morning(root = getCallbackRoot(), { look = lookOutside, start = startWorker, alert = showAlert, ask, everyMs = 5_000, asked, auto = !asked, since, tellOnly = false, step = () => {} } = {}) {
  const last = readJson(morningFile(root));
  const waited = asked || tellOnly ? null : takeOverMorning(root); // also when an older alert is still to be told, or the same day is searched twice
  since = last?.untold?.since ?? waited ?? since; // what an alert never told is still news, and is older
  const began = since ?? new Date().toISOString();
  const problems = [];
  /** Then the queue does the rest when Claude is back, because all I could write for now is older than what it finds. */
  let searchWaits = false;
  const part = async (name, work) => {
    step(name);
    try {
      return await work();
    } catch (err) {
      if (asked && (name === FINDING || (claudeIsAway(err) && !name.startsWith(LEARNING)))) throw err; // the queue says why, and goes on when Claude is back
      console.error(new Date().toISOString(), name, err);
      const waits = name === FINDING && claudeIsAway(err);
      if (waits) { searchWaits = true; morningGoesOn(root, began); }
      problems.push(`${name}: ${waits ? waitWords(whyAway(err)) : reasonFor(err)}`);
      return null;
    }
  };
  // A post that would not open yesterday and does today is new to them.
  const known = () => [...loadReads(root)].filter(([, entry]) => entry.state !== 'unread');
  // What I read before a wait is part of the same morning, so it is new too.
  const before = new Set(known().filter(([, { at }]) => !(at >= since)).map(([id]) => id));
  const said = (last?.said ?? []).filter(({ on }) => Date.parse(localToday()) - Date.parse(on) < SAID_FOR_DAYS * 86_400_000);
  const mayTell = () => !asked && !said.some(({ on }) => on === localToday());
  const keep = (what) => writeWhole(morningFile(root), `${JSON.stringify(what, null, 2)}\n`);
  const tell = async (text, steps) => {
    if (!text) return false;
    await part('Sending the alert', () => alert(text, steps.find(({ title }) => text.startsWith(title))?.href ?? '/'));
    return said.push({ on: localToday(), text });
  };
  // Someone who has signed is not looking, so neither am I, and nor on a break they planned. They can sign while I look, and what I have not begun is then left out.
  const resting = async () => pauseNow(root) !== null || signedFor(await applicationsNow(root), root) !== null;
  // By every link I know it under: a job I have read does not become new when I meet a second page for it.
  const isNew = ({ ids }) => !ids.some((id) => before.has(id));
  const away = () => isAway(root);
  const jobsNow = () => loadJobs(root, { years: yearsOfExperience() }).map((job) => ({ ...job, view: viewOf(job) }));
  const newIn = (jobs, rests) => (rests && !asked ? [] : jobs).filter((job) => job.view === 'best' && job.score >= WORTH_APPLYING && isNew(job));
  /** When the queue is empty. @param {string[]} written the jobs this morning wrote for */
  const tellAtTheEnd = async (result, written) => {
    const rests = await resting();
    const jobs = jobsNow();
    const applications = await applicationsNow(root, jobs);
    const { next, waiting } = screenNow({ applications, jobs }, root);
    await tell(alertText({
      next, waiting, ask: rests ? openQuestions({ applications, jobs }, root).find((q) => q.kind === 'settle')?.what : null, ready: applications.filter((a) => isReady(a) && written.includes(a.job_id)), newJobs: newIn(jobs, rests).filter((job) => !job.tracked),
      away: away(), signedOut: result.problems.some((line) => line.includes(OUT)), said: said.map((alerted) => alerted.text),
    }), [next, ...waiting]);
    const { untold, ...latest } = readJson(morningFile(root)) ?? result; // they may have looked by the button meanwhile
    keep({ ...latest, said });
    return { ...result, said };
  };
  if (tellOnly) {
    if (!mayTell()) return last;
    await settled(root, everyMs);
    return tellAtTheEnd(last, last.untold.written);
  }
  const unlessResting = async (name, work) => (!asked && await resting() ? null : part(name, work));
  const searches = asked || !await resting();
  // The search can take hours, and by then today's interview is over. Saved at once, so a morning that starts again does not repeat it.
  if ((searches || pauseNow(root)) && mayTell()) {
    const { next, waiting } = screenNow({ applications: await applicationsNow(root), jobs: [] }, root);
    // An interview, an answer to an offer and a test say their day in the title. All that is today goes into the one alert.
    const today = [next, ...waiting].filter(({ kind, title }) => !CAN_WAIT.test(kind) && /\btoday\b/.test(title)).map(({ title }) => title);
    if (await tell(today.join(' '), [next, ...waiting]) && last) keep({ ...last, said });
  }
  const prepared = [];
  /** How many more I may write for by myself. What I am still on counts too. */
  const room = async () => {
    const written = (await applicationsNow(root)).filter(isReady).length + listWork(root).filter((item) => item.kind === 'prepare' && /^(queued|running|waiting)$/.test(item.status)).length;
    return auto && away() ? 0 : Math.min(PREPARE_EACH_MORNING - prepared.filter((job) => !refused(job)).length, STUDY_EACH_MORNING - prepared.length, Math.max(0, READY_AT_MOST - written));
  };
  const refused = ({ ids }) => listWork(root).some((item) => item.kind === 'prepare' && ids.includes(item.subject) && item.result?.stopped === true);
  const prepare = async (name, { most = PREPARE_EACH_MORNING, only } = {}) => {
    if (searchWaits || await resting() || problems.some((line) => line.endsWith(KEEPS_FAILING))) return;
    prepared.push(...await part(name, async () => prepareBest({ limit: Math.min(most, await room()), root, start, only })) ?? []);
  };
  /** Wait for the queue to empty. A job that its study said no to gives its place to the next one, the same morning. */
  const fillPlaces = async () => {
    for (let before = -1; before < prepared.length;) {
      before = prepared.length;
      await settled(root, everyMs);
      if (prepared.some(refused)) await prepare('Getting the next best job ready');
    }
  };
  /** The best jobs side by side, before I write for any of them. Without it the order of the scores holds, so nothing in the morning stops for it. Inside the queue it must not wait for the queue. */
  let compared = false;
  const compare = async () => {
    if (compared || searchWaits || await resting()) return;
    compared = true;
    try {
      if (!toCompare(root, { again: !auto })) return;
      step('Comparing the best jobs');
      await (asked ? makeShortlist(root, ask && { ask }) : throughQueue({ kind: 'shortlist', subject: 'all', input: { auto: true } }, root, { start, everyMs, forMs: COMPARE_MS }));
    } catch (err) {
      console.error(new Date().toISOString(), 'The best jobs were not compared:', err);
    }
  };
  /** Last, so that on a small Claude plan the new jobs come before the old ones. */
  const lookAgain = () => part('Looking again at jobs from before', async () => { if (toReadAgain(root)) { addWork({ kind: 'again', subject: 'all', input: { auto: true } }, root); start(root); } });
  // Employers choose among the people who came first, and the checks of the old jobs can take an hour. A new one was opened a moment ago.
  const first = async () => { await compare(); await prepare('Getting the best new job ready', { most: 1, only: isNew }); };
  const { looked = false, closed = 0, quiet: noticed = [] } = searches ? await look(root, unlessResting, { asked, step, first }) : {};
  // What does nothing in their own files is said once, and again only when it changes.
  const quiet = noticed.filter((line) => !last?.old_settings?.split('\n').includes(line));
  // Today says it for a week, and here it stays.
  quiet.push(...aboutRows(rowsLeftOut(root)).map(({ title, lines }) => [title, ...lines].join(' ')));
  const old_settings = noticed.filter(isOnFiles).join('\n') || last?.old_settings;
  const rests = await resting();
  const good = newIn(jobsNow(), rests).length;
  await compare(); // when nothing new was found before it
  await prepare('Getting jobs ready');
  followByHand(root);
  await part('Putting aside what nobody answered', async () => putAside(await applicationsNow(root), root));
  await part('Looking for emails you saved', async () => lookForMail(root, start));
  await part('Writing the messages that are due', async () => draftMessages(await applicationsNow(root), root));
  if (!rests) await part('Finding who to write to', async () => findMissingPeople(await applicationsNow(root), root));
  // A permit that ended yesterday may stand on a CV, and one from before an update may lack a line, or still ask about one that I can prove today.
  if (!rests) await part('Looking over your CVs', async () => { await (await import('./cv.mjs')).checkMarksAgain(root); await printAgain(root); });
  if (!rests && !problems.some((line) => line.startsWith(FINDING))) {
    await part(`${LEARNING} how you write`, () => lookForHabits(root, ask && { ask }));
    await part(`${LEARNING} what you pass on`, () => lookForLimits(root, ask && { ask }));
    if (auto && !away()) await part('Reading about the companies you want', async () => researchWanted(jobsNow(), root));
  }
  if (listWork(root).some((item) => item.status === 'queued' || item.status === 'waiting')) start(root);
  const at = new Date().toISOString();
  const result = { at, looked_at: looked ? at : lookedAt(last), found: known().filter(([id]) => !before.has(id)).length, good, closed, quiet, old_settings, problems, said };
  if (!mayTell()) {
    keep(result);
    if (!asked && prepared.length) await fillPlaces();
    if (!rests) await lookAgain();
    return result;
  }
  const written = () => prepared.filter(isNew).map((job) => job.id);
  keep({ ...result, untold: { since: began, written: written() } }); // the wait can take hours, and they can switch off before it ends
  await fillPlaces();
  if (!rests) await lookAgain();
  return tellAtTheEnd(result, written());
}

/** Whether the morning of today was done and ended before it could send its alert. */
export const isUntold = (last, now = new Date()) => Boolean(last?.untold) && localToday(new Date(last.at)) === localToday(now);

if (isMainModule(import.meta.url)) {
  process.umask(0o077); // what I write is about them, so only their own account may read it
  const [command] = process.argv.slice(2);
  const usage = 'Usage: node agent/morning.mjs [due|install|uninstall]';
  validateFlags(process.argv.slice(2), ['--help'], usage);
  const work = { install, uninstall, due: morning, undefined: morning }[command];
  if (!work) throw new Error(usage);
  if (work === morning && !existsSync(getCallbackRoot())) throw new Error(`The folder ${getCallbackRoot()} is not there, so I did nothing.`); // on a disk that is not connected. A new one in its place would look like somebody who starts anew
  const last = readJson(morningFile(getCallbackRoot()));
  const tellOnly = command === 'due' && !isDue({ last: Date.parse(last?.at), on: statSync(plistFile(), { throwIfNoEntry: false })?.mtimeMs });
  if (tellOnly && !isUntold(last)) process.exit();
  if (!process.env.NODE_USE_SYSTEM_CA) { // as in web/server.mjs, because the computer starts this one by itself
    process.env.NODE_USE_SYSTEM_CA = '1';
    tls.setDefaultCACertificates?.([...tls.getCACertificates('default'), ...tls.getCACertificates('system')]);
  }
  await import('./keep-out.mjs');
  await (work === morning ? morning(getCallbackRoot(), { since: runsNow(), tellOnly }) : work());
  console.log('Done.'); // what came of it is in data/morning.json, and its words are about them
}
