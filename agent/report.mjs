/** What a person can paste in a public report of a problem: the versions, their computer, and which kinds of errors came lately. An error can name a company, a person or a folder, so every word stands in this code or is the name of one of its files, and only numbers and times are read from elsewhere. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MAC, WIN } from '../engine/lib/computer.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { versionNow } from './account.mjs';
import { BEHIND, BUSY, MISSING, OLD, OUT, PAUSED } from './claude.mjs';
import { readText } from './kits.mjs';
import { NO_LINE, OFFLINE } from './online.mjs';
import { KINDS, listWork } from './work.mjs';

/** What each kind of error is called here, and what I or the computer say when it comes. */
const ERRORS = Object.entries({
  'Claude is signed out': [OUT],
  'Claude is busy': [BUSY],
  'Claude Code is missing': [MISSING],
  'Claude Code is too old': [OLD],
  'Callback is too old for Claude': [BEHIND],
  'no connection to Claude': [NO_LINE, OFFLINE],
  'a part of the Claude plan is kept for them': [PAUSED],
  'the Claude plan is used up': ['Claude plan is used up', 'Claude account is used up', 'ClaudeLimitError'],
  'Claude refused': ["Claude's own safety checks stopped this one"],
  'Claude answered in another form': ['Claude did not answer in the way I asked'],
  'Claude stopped early': ['Claude stopped before it finished'],
  'Claude took too long': ['Claude took too long to answer'],
  'the drafts failed my checks': ['each draft failed one of my own checks'],
  'no room on the disk': ['There is no room left on this computer', 'ENOSPC', 'EDQUOT'],
  'not allowed to write': ['This computer does not let me write', 'EACCES', 'EPERM', 'EROFS'],
  'cut off again and again': ['I was cut off in the middle of this'],
  'a mistake in the code': ['TypeError', 'RangeError', 'ReferenceError', 'SyntaxError'],
});
const errorIn = (text) => ERRORS.find(([, said]) => said.some((words) => String(text).includes(words)))?.[0] ?? 'other';

const CODE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', path.sep);
let files = null;
/** The files Callback came with. One that somebody put beside them can have any name, such as that of a company. */
function isOurs(file) {
  try { files ??= new Set(execFileSync('git', ['-C', CODE, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 2 ** 24, windowsHide: true }).split('\0')); } catch { files = new Set(); }
  return files.has(file);
}
/** The file that a line of the built app was made from. The build puts a map beside each. */
function beforeBuild(code, file, line, column) {
  try {
    const { originalSource, originalLine } = new SourceMap(JSON.parse(readFileSync(`${code}${file}.map`, 'utf8'))).findEntry(line - 1, column - 1);
    return [path.posix.join(path.posix.dirname(file), decodeURIComponent(originalSource)), originalLine + 1];
  } catch { return []; }
}
/** The first line of a stack that is in our own code, such as "agent/kits.mjs:12", or "". `code`: the folder it ran in. */
export function placeIn(stack, code = CODE) {
  for (const [frame] of String(stack).matchAll(/^\s+at .*$/gm)) {
    const start = [pathToFileURL(code).href, code].find((folder) => frame.includes(folder));
    const [, at, row, column] = (start && frame.slice(frame.indexOf(start) + start.length).match(/^([^:]+):(\d{1,4}):(\d+)\)?$/)) ?? [];
    const [file, line] = at?.startsWith('web/.next/') ? beforeBuild(code, at, row, column) : [at, row];
    if (isOurs(file)) return `${file}:${line}`;
  }
  return '';
}
/** What kind of error it was, and for one that this code did not foresee, where it was. */
function kindOf(said, place) {
  const error = errorIn(said);
  return place && /^(?:other|a mistake in the code)$/.test(error) ? `${error} at ${place}` : error;
}

/** Where failures are written down, and what the work is called when a line does not begin with a piece of work from the queue. */
const LOGS = [['data/work/worker.log', KINDS.morning], ['data/work/morning.log', KINDS.morning], ['data/first-meeting.log', 'First meeting']];
const LOGGED = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (?:(([a-z]+)--\S*) )?(.*)$((?:\n(?!\d{4}-\d\d-\d\dT).*)*)/gm; // the last is the stack
/** A page that failed (`web/src/instrumentation.ts`), by the name its route has in the code: "/applications/[n]". Where in the code is written down with it, because an update brings other maps. */
const PAGES = 'data/work/app.log';
const PAGE = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (\/[\w\-/[\].]*) (\w+ \w*)(?: (\S+):(\d{1,4}))?$/gm;
const nameOf = (kind) => (Object.hasOwn(KINDS, kind) ? KINDS[kind] : 'Other work');

const DAYS = 30;
const MOST = 10;

/** One line for each kind of work and error, the newest first. */
function recentErrors(root) {
  const whole = (file) => ['.old', ''].map((end) => readText(path.join(root, file + end))).join(''); // one that got too long is put beside the new one
  const logged = LOGS.flatMap(([file, name]) => [...whole(file).matchAll(LOGGED)].map(([, at, id, kind, said, stack]) => ({ at, id, work: kind ? nameOf(kind) : name, error: kindOf(said, placeIn(stack)) })));
  logged.push(...[...whole(PAGES).matchAll(PAGE)].map(([, at, page, said, file, line]) => ({ at, work: `The page ${page}`, error: kindOf(said, isOurs(file) && `${file}:${line}`) })));
  // What waits for Claude is only in the queue, and so is what was cut off. Any other failure is in both.
  const kept = listWork(root).filter(({ id, status, stopped, startedAt }) => (status === 'waiting' || (status === 'failed' && !stopped)) && !logged.some((entry) => entry.id === id && entry.at >= startedAt))
    .map(({ kind, error, endedAt }) => ({ at: endedAt, work: nameOf(kind), error: errorIn(error) }));
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const found = new Map();
  for (const { at, work, error } of [...logged, ...kept]) {
    const [, day, time] = String(at).match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/) ?? [];
    if (!day || at < since) continue;
    const what = `${work}: ${error}`;
    const { times = 0, last = '' } = found.get(what) ?? {};
    const when = `${day} ${time}`;
    found.set(what, { times: times + 1, last: when > last ? when : last });
  }
  return [...found].sort(([, a], [, b]) => b.last.localeCompare(a.last)).slice(0, MOST)
    .map(([what, { times, last }]) => `- ${what}, ${times === 1 ? 'once' : `${times} times, the last`} on ${last} UTC`);
}

/** Each browser also names the ones it is like, so the most particular comes first. The window of Callback on a Mac says only WebKit. */
const BROWSERS = [['Edge', /Edg\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Firefox', /Firefox\/(\d+)/], ['Chrome', /Chrome\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/], ['WebKit', /AppleWebKit\/(\d+)/]];
function browserIn(agent) {
  for (const [name, words] of BROWSERS) if (words.test(agent)) return `${name} ${agent.match(words)[1]}`;
  return 'other';
}

/** @param {string} agent what the browser says it is */
export async function reportText(agent, root = getCallbackRoot(), { version = versionNow, release = os.release() } = {}) {
  let errors;
  try {
    errors = recentErrors(root);
  } catch {
    errors = ['- I could not read them'];
  }
  return [
    `Callback ${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}`,
    `Node ${process.versions.node}`,
    `Claude Code ${String(await version(root)).match(/^\d+\.\d+\.\d+/)?.[0] ?? 'gave no version'}`,
    `Computer: ${MAC ? 'Mac' : WIN ? 'Windows' : 'Linux'} (${process.arch}), ${os.type()} ${release.match(/^[\d.]*\d/)?.[0] ?? 'other'}`,
    `Browser: ${browserIn(agent)}`,
    '',
    `Errors in the last ${DAYS} days:`,
    ...(errors.length ? errors : ['- none']),
  ].join('\n');
}
