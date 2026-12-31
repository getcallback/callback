/** Everything prepared for one application, in data/applications/<report number>.json, and the way every file of ours is read and written. setup.mjs needs this before the parts are here, so it may import nothing from node_modules. */
import { randomUUID } from 'node:crypto';
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DirLockTimeoutError, releaseOrWarn, tryAcquireDirLockSync } from '../engine/lib/dir-lock.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { whileSame } from '../engine/lib/while-same.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { onThisClock } from './clocks.mjs';
import { fullWords } from './full-words.mjs';
import { fromFile, NEAR_MISS, toFile, WORTH_APPLYING } from './score.mjs';
import { asksNotice } from '../web/src/lib/apply/told-once.mjs';

const kitNumber = (n) => String(Number.parseInt(n, 10)).padStart(3, '0');
const fileOf = (n, root) => path.join(root ?? getCallbackRoot(), 'data', 'applications', `${kitNumber(n)}.json`);

/** A file's text, or "" when there is no such file. */
export function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return '';
    throw err;
  }
}

/** A JSON file of ours, or null when there is none. One cut short, by a computer that went off in the middle of a write, counts as missing, so nothing stops at it. It stays beside its place if it held anything. */
export function readJson(file) {
  if (!existsSync(file)) return null;
  const text = readText(file);
  if (!text.trim()) {
    rmSync(file, { force: true });
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    const aside = `${file}.damaged-${Date.now()}`;
    console.error(`${file} was damaged, so I start it afresh. What it held is in ${aside}`);
    try { renameSyncWithRetry(file, aside); } catch (err) { if (err.code !== 'ENOENT') throw err; } // another process was quicker
    return null;
  }
}

const lock = (one) => { if (one && typeof one === 'object') { (one instanceof Map ? [...one.values()] : Object.values(one)).forEach(lock); Object.freeze(one); } return one; };
const kept = new Map();
/**
 * The same, for the files that one page looks at many times, such as every application: each is read once, until it changes. Everybody gets the same one,
 * so it is locked, and whoever wants to change a file reads it with `readJson`.
 */
export const readShared = (file, read = readJson) => whileSame(kept, file, () => lock(read(file)));

/** The disk is full, or I may not write there. */
export const isUnsaved = (err) => /^(ENOSPC|EDQUOT|EACCES|EPERM|EROFS)$/.test(err.code);
/** The same in a sentence for them, or null for any other error. */
export const whyUnsaved = (err) => (!isUnsaved(err) ? null : /^E(NOSPC|DQUOT)$/.test(err.code) ? 'There is no room left on this computer, so I could not save my work. Make some room, then try again.' : 'This computer does not let me write in my own folder, so I could not save my work. Restart it, then try again.');
/** Some pages show the words of an error as they are. Its code and its path stay with it, for the log. */
const toldPlainly = (err) => { err.message = whyUnsaved(err) ?? err.message; return err; };

/** Make the folder that a file goes into, and never their whole folder: when that one is gone, they deleted or moved it, or its disk is not connected. */
function makeRoomFor(file) {
  const root = getCallbackRoot();
  if (file.startsWith(root + path.sep) && !existsSync(root)) throw new Error(`I cannot find the folder ${root}.`);
  mkdirSync(path.dirname(file), { recursive: true });
}

/** Write a file of ours whole or not at all. The app and the worker can both be saving. @param {string | Buffer} content */
export function writeWhole(named, content) {
  const file = existsSync(named) ? realpathSync(named) : named; // they can keep a file elsewhere and have a link to it here
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    makeRoomFor(file);
    // On the disk before it takes the name, or a computer that goes off could keep the name and lose the words.
    writeFileSync(temp, content, { mode: statSync(file, { throwIfNoEntry: false })?.mode, flush: true });
    renameSyncWithRetry(temp, file);
  } catch (err) {
    rmSync(temp, { force: true });
    throw toldPlainly(err);
  }
}

/** Read, change and write a file as one step. The app and the worker write the same ones, and neither may undo the other. */
export function asOneStep(file, step) {
  const lockDir = `${file}.lock`;
  const started = Date.now();
  let lock;
  try {
    makeRoomFor(file);
    accessSync(path.dirname(file), constants.W_OK); // or it would wait for a lock that nobody may make
    // The other one is done within a few thousandths of a second, so this waits in place.
    while (!(lock = tryAcquireDirLockSync(lockDir, { staleMs: 2_000 }))) {
      if (Date.now() - started > 5_000) throw new DirLockTimeoutError(lockDir, 5_000);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  } catch (err) {
    throw toldPlainly(err);
  }
  try {
    return step();
  } finally {
    releaseOrWarn(lock);
  }
}

/** Its times on the clock of this computer. What was over when it was last saved keeps the day they had it on, because what they sent and told me afterwards has days only. */
function withTimes(kit) {
  const now = (one) => (Date.parse(one.starts) < Date.parse(kit.at) ? one : onThisClock(one));
  const timed = (part) => {
    const { interview: was, test } = part;
    const interview = was && { ...now(was), ...(was.times && { times: was.times.map(now) }) };
    return { ...part, ...(test && { test: now(test) }), ...(was && { interview, ...(part.interview_on === was.on && { interview_on: interview.on }) }) };
  };
  return { ...timed(kit), ...(kit.replies && { replies: kit.replies.map(timed) }) };
}

/** The kit with its study, and the marks from before it, as the file has them (`toFile`) or as everybody reads them (`fromFile`). */
const withStudy = (kit, change) => (kit.evaluation ? { ...kit, evaluation: change({ ...kit.evaluation, ...(kit.evaluation.before && { before: change(kit.evaluation.before) }) }) } : kit);
/** Old files keep the reason for how one ended in short forms. */
const readKit = (file, read) => { const kit = read(file); return kit && withTimes(withStudy(kit.outcome?.reason ? { ...kit, outcome: { ...kit.outcome, reason: fullWords(kit.outcome.reason) } } : kit, fromFile)); };
export const loadKit = (n, root) => readKit(fileOf(n, root), readJson);
/** The same, only to look at: for whoever goes through many of them. */
export const seeKit = (n, root) => readKit(fileOf(n, root), readShared);
/** The page of the CV for this job, or null. The oldest ones kept only the PDF. */
export const cvOf = (kit, root = getCallbackRoot()) => (kit?.cv?.json ? readJson(path.join(root, kit.cv.json)) : null);

// These have to be answered afresh each time: how they found the job, what they agree to, whether they may work where this one is, and "if so, which?".
const EACH_TIME = /\b(hear|heard|learn|learned|find|found)\b.*\b(about|us|this|job|role|position|opportunity)\b|\b(?:visa|sponsor|(?:work|legally) authori[sz]|authori[sz]ed|right to work|eligible to work)|consent|certify|acknowledg|agree|privacy|confirm|^(please|if)\b/i;
/** About this one employer or job: "Have you worked here before?", "Do you know anyone on our team?" The answer for one is wrong for the next. */
const ABOUT_THEM = /^\W*(?:have|has|do|does|did|are|were|is|was|can|could|will|would|who)\b.*\b(?:here|ours?|(?<!\btell )us|this (?:company|employer|firm|organi[sz]ation|role|position|job|team|office))\b/i;
/** The same question on another form. Every form asks for the notice period in its own words. */
export const sameQuestion = (question) => (EACH_TIME.test(question) ? null : asksNotice(question) ? 'notice period' : ABOUT_THEM.test(question.replace(/\bUS\b/g, 'USA')) ? null : question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
/** The box for the link that the question `linkedin` asks for, once for every form. */
export const LINKEDIN = /^(?:your )?linked ?in(?: profile)?(?: url| link)?$/;
export const takes = (item, answer) => !item.options?.length || item.options.includes(answer);
export const allKits = (root) => {
  const folder = path.dirname(fileOf(1, root));
  return existsSync(folder) ? readdirSync(folder).filter((name) => /^\d+\.json$/.test(name)).map((name) => readKit(path.join(folder, name), readShared)).filter(Boolean) : [];
};

/** Answers only they can give, filled in from the last time they gave them, and marked so they check. */
export function fromLastTime(answers, root) {
  if (!answers.some((a) => a.needs_you && !a.answer)) return answers;
  const given = allKits(root).sort((a, b) => b.at.localeCompare(a.at)).flatMap((kit) => kit.answers ?? []).filter((a) => a.needs_you && a.from_you && a.answer);
  return answers.map((a) => {
    // A note means the answer depends on this job, as the pay to ask for does.
    const same = a.needs_you && !a.answer && !a.note && sameQuestion(a.question);
    const last = same && given.find((b) => sameQuestion(b.question) === same && takes(a, b.answer));
    return last ? { ...a, answer: last.answer, from_last: true } : a;
  });
}

const HEARD = /\b(?:how|where) did you (?:first )?(?:hear|learn|find|see|come across)\b/i;
const BOARDS = { 'linkedin.com': 'LinkedIn', 'naukri.com': 'Naukri', 'instahyre.com': 'Instahyre', 'cutshort.io': 'Cutshort', 'wellfound.com': 'Wellfound', 'indeed.com': 'Indeed', 'himalayas.app': 'Himalayas' };

const siteOf = (link) => (URL.canParse(link) ? new URL(link).hostname.split('.').slice(-2).join('.') : null);

/** "How did you hear about us?" is not a question for them when I found the job: I know where. A job they brought (`added`) they heard of somewhere else. `listing`: where I found it, when the employer's own page took its place since. */
export function whereFound(answers, { own, url, listing = url, added = false }) {
  const board = BOARDS[siteOf(listing)];
  const careers = own && siteOf(listing) === siteOf(url);
  const fits = added ? null : careers ? /career|(company|your) (web ?)?site/i : board && new RegExp(board, 'i');
  if (!fits) return answers;
  return answers.map((a) => {
    if (a.answer || !HEARD.test(a.question)) return a;
    const answer = a.options?.length ? a.options.find((option) => fits.test(option)) : careers ? 'On your careers page' : `On ${board}`;
    return answer ? { ...a, answer, needs_you: false } : a;
  });
}

/** An answer only they can give, given once, goes to every other application that still asks for it. */
export function shareAnswer(n, question, answer, root) {
  const same = sameQuestion(question);
  if (!same) return;
  for (const kit of allKits(root)) {
    if (kit.n === kitNumber(n)) continue;
    const open = (a) => a.needs_you && !a.note && (!a.answer || a.from_last) && a.answer !== answer && sameQuestion(a.question) === same && takes(a, answer);
    if (kit.answers?.some(open)) saveKit(kit.n, ({ answers = [] }) => ({ answers: answers.map((a) => (open(a) ? { ...a, answer, from_last: true } : a)) }), root);
  }
}

/**
 * What the study found against the employer or the opening, for the badge, the lists and automatic preparation.
 * An older study kept only its tier, so its own signs are the place to look.
 * @returns {{ about: 'employer' | 'closed', what: string } | null}
 */
export function studyDoubt(kit) {
  const { tier, doubt, signals } = kit?.evaluation?.legitimacy ?? {};
  const unnamed = 'My study found something to check before you spend time on it.';
  if (tier === 'Suspicious') return doubt ?? { about: 'employer', what: signals?.[0] ?? unnamed };
  if (doubt !== undefined) return doubt;
  return !tier || tier === 'High Confidence' ? null : { about: 'employer', what: unnamed };
}

/** Did the study find a job worth applying to, with nothing against the employer, the opening or the pay? */
export const holdsUp = (kit) => kit.evaluation.score >= WORTH_APPLYING && kit.evaluation.decision === 'Apply' && !kit.evaluation.pay_below_floor && !studyDoubt(kit);

/** No clear yes, and nothing speaks against it either. `least`: from which score on. */
export const worthATry = (kit, least = WORTH_APPLYING) => kit.evaluation.score >= least && kit.evaluation.decision !== 'Skip' && !studyDoubt(kit);
/** The same a little under my line: the best I can show when no other job is worth applying to. */
export const comesClose = (kit) => worthATry(kit, NEAR_MISS) && !kit.evaluation.pay_below_floor;

/** The message from them that reads like a scam, once they have seen what I say about it and not said I am wrong. One that only used the company's name (`posed`) says nothing about the job. */
export const scamFrom = (kit) => kit?.replies?.find((reply) => reply.scam && reply.kept && !reply.posed) ?? null;

/** Why an application is over when nobody there ever wrote. */
export const NO_ANSWER = 'They never answered';
/** Closed for that reason: by me after a month, or by them. */
export const neverAnswered = (status, kit) => /^discarded$/i.test(status) && kit?.outcome?.reason === NO_ANSWER;

/** Merge `changes` into the kit. A part that failed to rebuild leaves the last good one in place. To change a list, pass a function: it gets the kit as it is now, so a save made at the same time is not lost. `quiet`: nobody did anything here, so its answers do not become the newest ones. */
export function saveKit(n, changes, root, { quiet = false } = {}) {
  return asOneStep(fileOf(n, root), () => {
    const now = loadKit(n, root);
    const kit = { ...now, ...(typeof changes === 'function' ? changes(now ?? {}) : changes), n: kitNumber(n), at: (quiet && now?.at) || new Date().toISOString() };
    writeWhole(fileOf(n, root), JSON.stringify(withStudy(kit, toFile), null, 1));
    return kit;
  });
}

/** The answers on a form that say something about them. One of 40 words or fewer, such as a notice period, is the same on every form. */
export const openAnswers = (kit) => (kit?.answers ?? []).filter((a) => a.answer?.split(/\s+/).length > 40);
