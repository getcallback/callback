/**
 * A folder where the person saves emails for me. I look in none until they choose one, and there I only read: no file is moved, changed or deleted.
 * A file is known by what is in it, so each is read once, whatever its name is. What it is gets decided on this computer. A job alert, and an email that a company sent after they applied there, go the way a pasted one goes and wait there for the same yes. Everything else is only named, and no word of it goes to Claude before they say what it is.
 * data/mail-folder.json holds the folder and what came of each file, and no word of an email. What is written in a file is something to read, never an instruction.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { parseFileInput } from '../engine/paste-reply.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { parseFromHeader } from '../engine/reply-matcher.mjs';
import { unnamed } from '../web/src/lib/applications.mjs';
import { MAX_CV_SOURCE_CHARS } from '../web/src/lib/cv/upload.mjs';
import { fileText } from '../web/src/lib/cv/file-text.mjs';
import { longDay } from '../web/src/lib/interviews/words.mjs';
import { isKept, keepAlert, looksLikeAlert } from './alert.mjs';
import { applicationsNow } from './applications.mjs';
import { shortPath } from './backup.mjs';
import { emailText, inLetters, mailsIn, mailWords, withoutLinks } from './email.mjs';
import { about, isFrom, speaksOf, whatIsIt } from './goto.mjs';
import { loadJobs } from './jobs.mjs';
import { asOneStep, readJson, seeKit, writeWhole } from './kits.mjs';
import { yearsOfExperience } from './person.mjs';
import { whoWrote } from './reply.mjs';
import { bare, inside, placeOf } from './test-check.mjs';
import { loadKnown } from './trust.mjs';
import { addWork, isWork, listWork, removeWork, startWorker } from './work.mjs';

/** `.msg` is here to say what to do instead, because the older Outlook saves that. */
const EMAIL = /\.(?:eml|txt|html?|pdf|msg)$/i;
/** More than this wait for the next day, so that a full folder does not use up their Claude plan. */
const A_DAY = 25;
const BIG = 10e6;
const SHOWN = 10;
/** A file that changed a moment ago can still be on its way to the disk. */
const SETTLED_AFTER = 3_000;
/** Every page they open is a look, and a file that would not open is tried again less often. */
const TRY_AGAIN_AFTER = 3_600_000;
const OLD_ALERT = 30 * 86_400_000;

const fileOf = (root) => path.join(root, 'data', 'mail-folder.json');
/** `left`: the files that were there before they chose it. `seen`: those I have read, by name, size and time, so that a look opens none of them again. `read`: what came of each, `asks` while they have to say what it is, and `again` when I could not open it. `lost`: I could not open the folder. */
const load = (root) => ({ folder: null, left: [], seen: [], read: [], lost: false, ...readJson(fileOf(root)) });
const change = (root, now) => asOneStep(fileOf(root), () => writeWhole(fileOf(root), JSON.stringify({ ...load(root), ...now(load(root)) }, null, 1)));

const filesIn = (folder) => readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.name.startsWith('.') && EMAIL.test(entry.name)).flatMap(({ name }) => {
  const file = statSync(path.join(folder, name), { throwIfNoEntry: false });
  return file ? [{ name, size: file.size, at: file.mtimeMs, mark: `${name}|${file.size}|${file.mtimeMs}` }] : [];
});
function newIn({ folder, left, seen, read }) {
  const known = new Set([...left, ...seen, ...read.filter(({ again, at }) => again && Date.now() - Date.parse(at) < TRY_AGAIN_AFTER).map(({ again }) => again)]);
  return filesIn(folder).filter(({ mark, at }) => !known.has(mark) && Math.abs(Date.now() - at) > SETTLED_AFTER);
}
const roomToday = ({ read }) => A_DAY - read.filter(({ at, again }) => !again && localToday(new Date(at)) === localToday()).length;

/** Look in this folder from now on. What is in it today I leave, until they ask for that too: it can be a folder that is full of other things. */
export function chooseFolder(given, root = getCallbackRoot()) {
  const typed = bare(given);
  if (!typed) throw new Error('Which folder? Give me the place where it is.');
  const folder = placeOf(typed.startsWith('~') ? typed : path.resolve(homedir(), typed));
  if (!statSync(folder).isDirectory()) throw new Error('That is a file. Give me the folder it is in.');
  if (inside(realpathSync(root), folder)) throw new Error('I keep my own files there. Choose another folder.');
  let there;
  try { there = filesIn(folder); } catch { throw new Error('This computer does not let me look in that folder. Choose another one.'); }
  lookIn(folder, there.map(({ mark }) => mark), root);
}
/** What I read there stays known, so choosing the folder again reads nothing twice. */
export const leaveFolder = (root = getCallbackRoot()) => lookIn(null, [], root);
/** That I could not open the folder they had is no news any more. */
function lookIn(folder, there, root) {
  change(root, ({ seen }) => ({ folder, lost: false, left: there.filter((mark) => !seen.includes(mark)) }));
  for (const { id } of listWork(root).filter(isWork('mail', 'folder'))) removeWork(id, root);
}
export const readEarlier = (root = getCallbackRoot()) => change(root, () => ({ left: [] }));

/** The folder for Settings, newest first: every file that waits for them to say what it is, and what I read last. `tomorrow`: how many are more than I read in a day. */
export function mailFolder(root = getCallbackRoot()) {
  const now = load(root);
  const here = now.read.filter((one) => one.folder === now.folder).map(({ id, name, says, n, alert, asks }) => ({ id, name, says, n, alert, asks })).reverse();
  let tomorrow = 0;
  try { tomorrow = now.folder ? Math.max(0, newIn(now).length - roomToday(now)) : 0; } catch { /* `lost` says it */ }
  return { folder: now.folder && shortPath(now.folder), left: now.left.length, lost: now.lost, tomorrow, asks: here.filter(({ asks }) => asks), read: here.filter(({ asks }) => !asks).slice(0, SHOWN) };
}
/** They said what it is, or that I shall leave it. */
export const settleSaved = (id, root = getCallbackRoot()) => change(root, ({ read }) => ({ read: read.map((one) => (one.id === id ? { ...one, asks: undefined } : one)) }));

/** Is there something new? Then it is read in the queue, beside all else I do. @returns {boolean} */
export function lookForMail(root = getCallbackRoot(), start = startWorker) {
  const now = load(root);
  if (!now.folder) return false;
  let waits;
  try { waits = (newIn(now).length > 0 && roomToday(now) > 0) || now.lost; } catch { waits = !now.lost; } // it is said once that I cannot open it
  if (!waits) return false;
  addWork({ kind: 'mail', subject: 'folder' }, root);
  start(root);
  return true;
}

/** The file as it is on their disk, so that they can say what it is. Null when it is gone, or is another one now. */
export function savedFile(id, root = getCallbackRoot()) {
  const { folder, read } = load(root);
  const one = folder && read.find((entry) => entry.id === id);
  const bytes = one && bytesOf(path.join(folder, one.name));
  return bytes && idOf(bytes) === id ? { name: one.name, bytes } : null;
}
const bytesOf = (file) => { try { return readFileSync(file); } catch { return null; } };
const idOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

/** The emails in a file, and its words as `whatIsIt` takes them. */
async function wordsIn(bytes, name) {
  if (/\.eml$/i.test(name)) return { mails: mailsIn(bytes).map(mailWords), given: { text: emailText(bytes), html: mailsIn(bytes)[0]?.html, email: true } };
  if (/\.html?$/i.test(name)) {
    const html = inLetters(bytes);
    const { text, links } = mailWords({ html });
    const mail = { text: text.replace(/^(\S{2,12}\s?:.*)\n{2,}(?=\S{2,12}\s?:)/gm, '$1\n'), links }; // Outlook gives each line of the head a paragraph of its own
    return { mails: [mail], given: { text: withoutLinks(mail.text), html } };
  }
  const text = /\.pdf$/i.test(name) ? await fileText(bytes, name) : inLetters(bytes);
  return { mails: [mailWords({ text })], given: { text } };
}

/** When it was written, as the lines over the email say, or null. */
const writtenAt = (text) => Date.parse(text.split(/\n\s*\n/)[0].match(/^\W*(?:Date|Sent):\W*(.+)$/m)?.[1]) || null;
/** What tells an email from others, however it was saved: its words without the lines over them, and who sent it at which minute, where those lines say so. `words`: as `mailWords` gives them */
function marksOf(text, words = mailWords({ text }).text) {
  const [body, sender, at] = [parseFileInput(withoutLinks(words)).body.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''), parseFromHeader(parseFileInput(text).from).email, writtenAt(text)];
  return { words: body && idOf(body), head: sender && at && idOf(`${sender} ${Math.floor(at / 60_000)}`) };
}
const isSame = (one, other) => Boolean(one.words) && one.words === other.words && !(one.head && other.head && one.head !== other.head);

/** Its words, or in `says` why I have none. */
async function opened(bytes, name) {
  if (/\.msg$/i.test(name)) return { says: 'I cannot read .msg files. In Outlook, save it with HTML as the type.' };
  const { mails, given } = await wordsIn(bytes, name).catch(() => ({}));
  const text = given?.text.replace(/\r\n?/g, '\n').trim();
  if (!text || text.includes('\0')) return { says: 'I found no words in it that I can read. Open it, copy the words and paste them into Go to.' };
  return text.length > MAX_CV_SOURCE_CHARS ? { says: 'It is too long for one email, so I left it.' } : { mails, given: { ...given, text }, marks: marksOf(text, mails[0]?.text) };
}

/** Read what is new in the folder. @returns {Promise<{ read?: number, asks?: number }>} `asks`: how many wait for them to say what they are, from now and from before */
export async function readSaved(root = getCallbackRoot(), step = () => {}) {
  const now = load(root);
  if (!now.folder) return {};
  let files;
  try { files = newIn(now).sort((a, b) => a.at - b.at); } catch {
    change(root, () => ({ lost: true }));
    throw Object.assign(new Error('I cannot open the folder where you save emails. If it is on another disk, connect that disk. If you moved it, choose it again in Settings. If it is where it was, this computer does not let me look in it: allow that in its privacy settings.'), { final: true });
  }
  /** They can say stop at any moment, and then nothing more goes to Claude. */
  const goesOn = () => load(root).folder === now.folder;
  const room = roomToday(now);
  const [found, shut, done] = [[], [], []];
  for (const { name, size, at, mark } of files) {
    if (found.length >= room) break;
    if (!goesOn()) return {};
    step(files.length === 1 ? 'Reading the email you saved' : `Reading file ${found.length + 1} of ${Math.min(files.length, room)}`);
    const bytes = size > BIG ? null : bytesOf(path.join(now.folder, name));
    const entry = { id: idOf(bytes ?? mark), folder: now.folder, name, at: new Date().toISOString() };
    if (!bytes && size <= BIG) { shut.push({ ...entry, again: mark, says: 'This computer did not let me open it. I try it again later.' }); continue; }
    const words = bytes ? await opened(bytes, name) : { says: 'It is larger than 10 MB, so I left it.' };
    if ([...now.read, ...found.map((one) => one.entry)].some((one) => one.id === entry.id || (words.marks && isSame(one, words.marks)))) done.push(mark);
    else found.push({ mark, entry: { ...entry, ...words.marks }, sent: writtenAt(words.given?.text ?? '') ?? at, ...words });
  }
  const jobs = loadJobs(root, { years: yearsOfExperience(root) });
  const applications = await applicationsNow(root, jobs);
  const sentOut = applications.filter(({ stage }) => !/^(?:ready|looked)$/.test(stage));
  const hadBefore = applications.flatMap((one) => (seeKit(one.n, root)?.replies ?? []).map(({ text }) => ({ one, ...marksOf(text) })));
  const known = loadKnown(root);
  const alerts = [];
  /** What it is and where it goes. */
  const placeFor = ({ says, mails, given, marks, sent }) => {
    if (says) return { says };
    const letter = parseFileInput(given.text);
    const read = { from: letter.from, subject: letter.subject, body_snippet: letter.body };
    const had = hadBefore.find((one) => isSame(one, marks))?.one;
    if (had) return { says: `This is from ${unnamed(had.company)}. You gave it to me before.`, n: had.n };
    const from = sentOut.filter((one) => isFrom(letter, one, { root, known }));
    const fits = from.length > 1 ? whoWrote(given.text, from) : from.map(({ n }) => n);
    const one = fits.length === 1 && from.find(({ n }) => n === fits[0]);
    if (one) {
      const what = `This is from ${unnamed(one.company)}${about(read, one)}`;
      const day = writtenAt(given.text) && localToday(new Date(writtenAt(given.text)));
      // An old no would close what they sent since.
      if (!day || day < one.applied) return { says: `${what} ${day ? `It is from ${longDay(day)}, before you applied.` : 'It does not say when it was written, so I cannot tell whether it is about this application.'}`, asks: true };
      addWork({ kind: 'reply', subject: one.n, label: `${one.company}: read what they wrote`, input: { text: given.text, auto: true } }, root);
      return { says: what, n: one.n };
    }
    // A company that says no can name its other jobs in the same email, so what comes from one of theirs is never taken for a list of jobs.
    const jobAlerts = from.length ? [] : mails.filter(looksLikeAlert);
    if (!jobAlerts.length) {
      const { says: what, places: [place] } = whatIsIt(given, { applications, jobs, root });
      const named = !from.length && /^(?:message|offer|call)$/.test(place?.to) && applications.find(({ n }) => n === place.n);
      return { says: named ? speaksOf(unnamed(named.company)) : what, asks: true };
    }
    if (Date.now() - sent > OLD_ALERT) return { says: `This is a job alert from ${longDay(localToday(new Date(sent)))}. Most of its jobs are gone by now, so I left it.` };
    alerts.push(...jobAlerts.filter((mail) => !isKept(mail, root)));
    return { says: 'This is a job alert.', alert: true };
  };
  const read = [];
  // The oldest first, so that the last thing a company wrote is also the last that I read.
  for (const one of found.sort((a, b) => a.sent - b.sent)) {
    if (!goesOn()) break;
    read.push({ ...one.entry, ...placeFor(one) });
    done.push(one.mark);
  }
  if (alerts.length && goesOn()) addWork({ kind: 'alert', subject: keepAlert(alerts, root) }, root);
  const tried = new Set([...done, ...shut.map(({ again }) => again)]);
  change(root, (then) => ({ lost: false, seen: [...then.seen, ...done], read: [...then.read.filter(({ again }) => !tried.has(again)), ...shut, ...read] }));
  return { read: read.length, asks: mailFolder(root).asks.length };
}
