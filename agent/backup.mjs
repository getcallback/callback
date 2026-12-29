/** A copy of everything of theirs in one folder, and the way back. The engine's backup.mjs knows which files are theirs and does the copying. */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MANIFEST_NAME, assertContactsNotSynced, backupPaths, isExcluded } from '../engine/backup.mjs';
import { MAC, WIN } from '../engine/lib/computer.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { walkTree } from '../engine/lib/walk-tree.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { readText } from './kits.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/backup.mjs');

/** Outside Documents and Desktop, which iCloud may upload: other people's contact details are in it. */
export const backupFolder = (env = process.env, home = homedir()) => path.resolve(env.CALLBACK_BACKUP_DIR?.trim() || path.join(home, 'Callback backup'));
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

/** When they last made a whole copy, or null. The note comes first: the copy can be on a disk that is not here now, and one that is here can be of other files. */
export function lastCopy(root) {
  const here = copies({ root });
  const noted = here.some((copy) => copy.mine && copy.missed) ? '' : readText(seenFile(root)).trim();
  return noted || here.find((copy) => !copy.missed)?.at || null;
}

/** Every copy on this computer, newest first: the usual folder, and the dated ones beside it. */
export function copies({ base = backupFolder(), root = getCallbackRoot() } = {}) {
  const [parent, name] = [path.dirname(base), path.basename(base)];
  const dated = existsSync(parent) ? readdirSync(parent).filter((entry) => entry.startsWith(`${name} `) && /^\d{4}-\d{2}-\d{2}( \d+)?$/.test(entry.slice(name.length + 1))) : [];
  const seen = readText(seenFile(root)).trim();
  return [name, ...dated].map((entry) => path.join(parent, entry)).flatMap((folder) => {
    const last = lastBackup(folder);
    return last ? [{ folder, ...last, mine: last.at === seen }] : [];
  }).sort((a, b) => b.at.localeCompare(a.at));
}

/** Where the next copy goes: over the one made from here, or beside one that has anything this folder does not. */
export function nextFolder({ base = backupFolder(), root = getCallbackRoot() } = {}) {
  const mine = copies({ base, root }).find((copy) => copy.mine);
  if (mine) return mine.folder;
  const { missing, changed } = compareCopy(base, root);
  if (!missing.length && !changed.length) return base;
  const dated = `${base} ${new Date().toLocaleDateString('en-CA')}`;
  for (let n = 1; ; n += 1) {
    const folder = n === 1 ? dated : `${dated} ${n}`;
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

/** Copy everything, only adding and updating. With `fresh`, files that are no longer here are then taken out of the copy as well. */
export async function saveCopy({ fresh = false } = {}, { base = backupFolder(), root = getCallbackRoot() } = {}) {
  const folder = nextFolder({ base, root });
  try { assertContactsNotSynced(folder, true); } catch (cause) {
    throw new Error(`I saved nothing, because ${shortPath(folder)} is copied to the internet, and a copy has other people's contact details in it. Set CALLBACK_BACKUP_DIR to a folder that stays on this computer, such as ${backupFolder({})}, start Callback again, then save the copy.`, { cause });
  }
  if (!existsSync(path.dirname(folder))) throw new Error(`I saved nothing, because the folder ${shortPath(path.dirname(folder))} is not there. If it is on another disk, connect that, then try again.`);
  const ran = await promisify(execFile)(process.execPath, [SCRIPT, '--dest', folder, '--include-contacts', '--json'], { env: { ...process.env, CALLBACK_ROOT: root }, maxBuffer: 32e6 }).catch((err) => err);
  // Kept even when a file failed, so trying again carries on in the same folder.
  const last = lastBackup(folder);
  if (last) remember(last.at, root);
  let result;
  try { result = JSON.parse(ran.stdout); } catch { /* It never got as far as an answer. */ }
  if (!result?.ok) {
    const files = result?.failed?.map((file) => file.path) ?? [];
    console.error(`backup.mjs did not copy everything: ${files.length} files failed, code ${ran.code ?? 'none'}`); // no names of files, because one can hold theirs
    const closed = files.length && result.failed.every(({ error }) => /^E(ACCES|PERM)\b/.test(error));
    throw new Error(`${files.length ? `I copied everything except ${files.slice(0, 2).join(' and ')}${files.length > 2 ? ` and ${files.length - 2} more` : ''}.` : "I could not save the copy."} Check that ${closed ? 'your account may read and write there' : 'there is room on this computer'}, then try again.`);
  }
  writeFileSync(path.join(folder, NOTE), noteFor(folder));
  const gone = fresh ? filesIn(folder).filter((file) => !existsSync(path.join(root, file))) : [];
  for (const file of gone) rmSync(path.join(folder, file));
  return { at: last.at };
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
  if (replace || !changed.length) remember(copy.at, root);
  return { back: missing.length + (replace ? changed.length : 0), kept: replace ? 0 : changed.length };
}
