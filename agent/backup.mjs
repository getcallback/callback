/** A copy of everything of theirs in one folder, and the way back. The engine's backup.mjs knows which files are theirs and does the copying. */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MANIFEST_NAME, assertContactsNotSynced, backupPaths, canonical, isExcluded } from '../engine/backup.mjs';
import { MAC, WIN } from '../engine/lib/computer.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { walkTree } from '../engine/lib/walk-tree.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { readAccounts } from './account.mjs';
import { readJson, readText, writeWhole } from './kits.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/backup.mjs');

/** Outside Documents and Desktop, which iCloud may upload: other people's contact details are in it. */
export const backupFolder = (env = process.env, home = homedir()) => path.resolve(env.CALLBACK_BACKUP_DIR?.trim() || path.join(home, 'Callback backup'));
/** The ones I make by myself, each in a folder named after its day. */
export const weeklyFolder = (base = backupFolder()) => `${base} weekly`;
export const shortPath = (file, home = homedir()) => (!WIN && file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);

/** When a copy was last saved there, how many files it has and how many it missed, from the note the engine leaves in it. Null when there is no copy. */
function lastBackup(folder) {
  try {
    const { lastRun, found, failed } = JSON.parse(readFileSync(path.join(folder, MANIFEST_NAME), 'utf8'));
    return typeof lastRun === 'string' ? { at: lastRun, files: found, missed: failed ?? 0 } : null;
  } catch {
    return null;
  }
}

/** The time of the copy that was last saved from here or brought back whole. Only that copy may be written over: any other can hold things that are nowhere else. It is in data/cache, which no copy takes along. */
const seenFile = (root) => path.join(root, 'data', 'cache', 'last-copy.txt');
function remember(at, root) {
  mkdirSync(path.dirname(seenFile(root)), { recursive: true });
  writeFileSync(seenFile(root), at);
}

const WEEKLY = path.join('data', 'cache', 'weekly-copies.json');
/** The weekly copies made from here, newest first, and why the last try did not work. One that they deleted or changed counts no longer. While its disk is not here, I go by what I noted. */
export function weeklyCopies(root = getCallbackRoot()) {
  const { made = [], failed = null } = readJson(path.join(root, WEEKLY)) ?? {};
  return { made: made.filter(({ folder, at }) => !existsSync(path.dirname(path.dirname(folder))) || lastBackup(folder)?.at === at), failed };
}

/** When a whole copy was last made, or null. What I noted comes first: the copy can be on a disk that is not here now, and one that is here can be of other files. */
export function lastCopy(root) {
  const here = copies({ root });
  const noted = here.some((copy) => copy.mine && copy.missed) ? '' : readText(seenFile(root)).trim();
  return [noted, weeklyCopies(root).made[0]?.at ?? ''].sort().at(-1) || here.find((copy) => !copy.missed)?.at || null;
}

/** Every copy on this computer, newest first: the usual folder, the dated ones beside it, and the weekly ones. */
export function copies({ base = backupFolder(), root = getCallbackRoot() } = {}) {
  const [parent, name] = [path.dirname(base), path.basename(base)];
  const dated = (folder, before = '') => (existsSync(folder) ? readdirSync(folder).filter((entry) => entry.startsWith(before) && /^\d{4}-\d{2}-\d{2}( \d+)?$/.test(entry.slice(before.length))).map((entry) => path.join(folder, entry)) : []);
  const seen = readText(seenFile(root)).trim();
  const week = new Set(dated(weeklyFolder(base)));
  return [base, ...dated(parent, `${name} `), ...week].flatMap((folder) => {
    const last = lastBackup(folder);
    return last ? [{ folder, ...last, mine: last.at === seen && !week.has(folder), ...(week.has(folder) && { weekly: true }) }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** Where the next copy goes: over the one made from here, or beside one that has anything this folder does not. */
export function nextFolder({ base = backupFolder(), root = getCallbackRoot() } = {}) {
  const mine = copies({ base, root }).find((copy) => copy.mine);
  if (mine) return mine.folder;
  const { missing, changed } = compareCopy(base, root);
  if (!missing.length && !changed.length) return base;
  return unusedName(`${base} ${localToday()}`);
}

function unusedName(name) {
  for (let n = 1; ; n += 1) {
    const folder = n === 1 ? name : `${name} ${n}`;
    if (!existsSync(folder)) return folder;
  }
}

/** Every file of theirs in the copy, by its path from the top. */
const filesIn = (folder) => [...new Set(backupPaths(folder).flatMap((entry) => {
  const at = path.join(folder, entry);
  const found = lstatSync(at, { throwIfNoEntry: false });
  if (!found || found.isSymbolicLink()) return [];
  return found.isDirectory() ? walkTree(at, { allowNestedCheckouts: true }) : [at];
}).map((file) => path.relative(folder, file)))].filter((file) => !isExcluded(file, { includeContacts: true }));

const WORK = path.join('data', 'work') + path.sep;
/** The worker's own files, and work that was still going when the copy was made, stay behind: bringing them back would start it again. */
const comesBack = (folder, file) => {
  if (!file.startsWith(WORK)) return true;
  // One that was cut short stays behind too. Nothing in the copy is changed, so not readJson.
  try { return ['done', 'failed'].includes(JSON.parse(readFileSync(path.join(folder, file), 'utf8'))?.status); } catch { return false; }
};

/** How the copy differs from what is here now: files only the copy has, and files that are not the same in both. */
export function compareCopy(folder, root = getCallbackRoot()) {
  const files = filesIn(folder).filter((file) => comesBack(folder, file));
  const missing = files.filter((file) => !existsSync(path.join(root, file)));
  const only = new Set(missing);
  const changed = files.filter((file) => !only.has(file) && !file.startsWith(WORK) && !readFileSync(path.join(folder, file)).equals(readFileSync(path.join(root, file))));
  return { missing, changed };
}

/** The way back, for someone who has only the folder left. */
const NOTE = 'How to bring this back.txt';
const noteFor = (folder) => `This is a copy of what Callback keeps for you.

To bring it back on a new computer:
1. Put this folder ${folder.startsWith(homedir()) ? `in ${WIN ? 'the folder with your name, in C:\\Users' : `your home folder${MAC ? ': in Finder, open the Go menu and choose Home' : ''}`}. Its name there must be: ${path.relative(homedir(), folder)}` : `at ${folder}`}
2. Open Callback. The first page offers to bring it back.

It has other people's contact details in it, so do not put it in a shared folder.
`;

/** Copy everything, only adding and updating. With `fresh`, files that are no longer here are then taken out of the copy as well, and out of the weekly ones. `week`: the folder of a weekly copy, which is never the one that the button writes over. */
export async function saveCopy({ fresh = false } = {}, { base = backupFolder(), root = getCallbackRoot(), week } = {}) {
  const folder = week ?? nextFolder({ base, root });
  try { assertContactsNotSynced(folder, true); } catch (cause) {
    throw new Error(`I saved nothing, because ${shortPath(folder)} is copied to the internet, and a copy has other people's contact details in it. Set CALLBACK_BACKUP_DIR to a folder that stays on this computer, such as ${backupFolder({})}, start Callback again, then save the copy.`, { cause });
  }
  if (!existsSync(path.dirname(base))) throw new Error(`I saved nothing, because the folder ${shortPath(path.dirname(base))} is not there. If it is on another disk, connect that, then try again.`);
  if (week) mkdirSync(path.dirname(week), { recursive: true, mode: 0o700 });
  const ran = await promisify(execFile)(process.execPath, [SCRIPT, '--dest', folder, '--include-contacts', '--json'], { env: { ...process.env, CALLBACK_ROOT: root }, maxBuffer: 32e6, windowsHide: true }).catch((err) => err);
  // Kept even when a file failed, so trying again carries on in the same folder.
  const last = lastBackup(folder);
  if (last && !week) remember(last.at, root);
  let result;
  try { result = JSON.parse(ran.stdout); } catch { /* It never got as far as an answer. */ }
  if (!result?.ok) {
    const files = result?.failed?.map((file) => file.path) ?? [];
    console.error(`backup.mjs did not copy everything: ${files.length} files failed, code ${ran.code ?? 'none'}`); // no names of files, because one can hold theirs
    const closed = files.length && result.failed.every(({ error }) => /^E(ACCES|PERM)\b/.test(error));
    throw new Error(`${files.length ? `I copied everything except ${files.slice(0, 2).join(' and ')}${files.length > 2 ? ` and ${files.length - 2} more` : ''}.` : "I could not save the copy."} Check that ${closed ? 'your account may read and write there' : 'there is room on this computer'}, then try again.`);
  }
  writeFileSync(path.join(folder, NOTE), noteFor(week ? base : folder));
  for (const copy of fresh ? [folder, ...weeklyCopies(root).made.map((one) => one.folder)] : []) {
    for (const file of filesIn(copy)) if (!existsSync(path.join(root, file))) rmSync(path.join(copy, file));
  }
  return { at: last.at };
}

const WEEK_MS = 7 * 24 * 60 * 60_000;
const WEEKS_KEPT = 4;
/** A made-up person and a folder for a moment get no copies by themselves, or they would fill the real one. */
const isLasting = (root) => Boolean(process.env.CALLBACK_BACKUP_DIR?.trim()) || (!readAccounts(root).shown_as && !canonical(root).startsWith(canonical(tmpdir()) + path.sep));

/** Whether the newest copy, or the first meeting while there is none, is more than a week ago. I ask this every half a minute, so what has changed since then is only looked at in weeklyCopy. */
export function isCopyDue(root = getCallbackRoot(), now = new Date()) {
  const from = lastCopy(root) ?? readJson(path.join(root, 'data', 'first-meeting.json'))?.at;
  return Boolean(from) && now - Date.parse(from) > WEEK_MS && isLasting(root);
}

/** Whether a file of theirs is newer than the last copy. */
function hasNews(root, since) {
  try { return filesIn(root).some((file) => !file.startsWith(WORK) && lstatSync(path.join(root, file), { throwIfNoEntry: false })?.mtimeMs > since); } catch { return true; } // a folder that I may not read: the copy then says so
}

/** The copy of this week, in a folder of its own. Then the oldest goes, of those I made by myself from here. Why it did not work is noted, for Today and Settings. */
export async function weeklyCopy(root = getCallbackRoot(), now = new Date()) {
  if (!hasNews(root, Date.parse(lastCopy(root) ?? 0))) return null;
  const { made, failed } = weeklyCopies(root);
  const place = weeklyFolder();
  // One that did not work goes on in its own folder, or each day would leave half a copy.
  const week = failed && path.dirname(failed.folder) === place ? failed.folder : unusedName(path.join(place, localToday(now)));
  const note = (state) => writeWhole(path.join(root, WEEKLY), JSON.stringify(state, null, 1));
  try {
    const all = [{ folder: week, at: (await saveCopy({}, { root, week })).at }, ...made];
    note({ made: all.slice(0, WEEKS_KEPT) });
    for (const { folder, at } of all.slice(WEEKS_KEPT)) if (lastBackup(folder)?.at === at) rmSync(folder, { recursive: true, force: true });
    return week;
  } catch (err) {
    note({ made, failed: { folder: week, at: now.toISOString(), why: err.message } });
    return null;
  }
}

/** Bring back what is no longer here. What is here stays as it is, unless they asked for the copy's version with `replace`. */
export function restoreCopy({ from: folder, replace = false }, { base = backupFolder(), root = getCallbackRoot() } = {}) {
  const copy = copies({ base, root }).find((one) => one.folder === folder);
  if (!copy) throw new Error("I could not find that copy. Check that its folder is still there, then try again.");
  const { missing, changed } = compareCopy(folder, root);
  for (const file of replace ? [...missing, ...changed] : missing) {
    const [from, to] = [path.join(folder, file), path.join(root, file)];
    mkdirSync(path.dirname(to), { recursive: true });
    // Finished beside its place first: half a file left by a stop would look like one of theirs that changed.
    copyFileSync(from, `${to}.part`);
    const { atime, mtime } = lstatSync(from);
    utimesSync(`${to}.part`, atime, mtime);
    renameSyncWithRetry(`${to}.part`, to);
  }
  // Now everything it has is here too, so the next copy can go over it.
  if (!copy.weekly && (replace || !changed.length)) remember(copy.at, root);
  return { back: missing.length + (replace ? changed.length : 0), kept: replace ? 0 : changed.length };
}
