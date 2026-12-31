#!/usr/bin/env node
/**
 * backup.mjs: copy the person's own files (USER_PATHS in engine/lib/user-paths.mjs) to a backup folder.
 *
 * Nothing is ever deleted there. Files with other people's contact details are left out without
 * --include-contacts. The folder is never guessed: --dest, then CALLBACK_BACKUP_DIR, then --provider.
 * Files are copied whole: rsync's delta mode fails on Google Drive ("mmap: Resource deadlock avoided").
 *
 * Usage: node engine/backup.mjs (--dest <dir> | --provider <name>) [--account <text>]
 *                        [--folder <path>] [--include-contacts]
 *                        [--dry-run] [--json] [--quiet]
 *
 * Exit status: 0 success, 1 a file failed to copy or there was nothing to
 * copy, 2 no usable destination, invalid option or an unsafe data root.
 */

import {
  accessSync, closeSync, constants as fsConstants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync,
  readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'fs';
import { randomUUID } from 'node:crypto';
import { homedir, platform as osPlatform } from 'os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import { flagValue, validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { walkTree } from './lib/walk-tree.mjs';
import { loadYaml } from './lib/yaml-document.mjs';
import { getCallbackRoot, getProfilePath, hasProfileOverride } from './path-resolver.mjs';
import { USER_PATHS, isGeneratedTemplateArtifact, isUserConfiguredTemplateVariant } from './lib/user-paths.mjs';
import { renameSyncWithRetry, sleepSync } from './lib/rename-retry.mjs';

const CODE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const DEFAULT_FOLDER = join('Backups', 'callback');
const PROVIDERS = ['google-drive', 'dropbox', 'onedrive', 'icloud'];
export const MANIFEST_NAME = '.callback-backup.json';

/** Waits between the attempts to write the manifest. */
export const MANIFEST_RETRY_DELAYS_MS = [100, 200, 300, 500];

/**
 * Whether the sync client holds the file for a moment. iCloud answers EDEADLK (errno 11), which Node
 * reports as "Unknown system error -11" without that code. Elsewhere 11 is EAGAIN, so it is tried again too.
 */
export function isTransientWriteError(error) {
  return error?.errno === -11 || error?.code === 'EDEADLK' || error?.code === 'EAGAIN';
}

/** Error text with the errno, code and syscall that "Unknown system error -11" hides. */
export function describeFsError(error) {
  const bits = [];
  if (error?.code && !String(error.message).includes(error.code)) bits.push(error.code);
  if (error?.errno !== undefined) bits.push(`errno ${error.errno}`);
  if (error?.syscall) bits.push(`syscall ${error.syscall}`);
  return bits.length ? `${error.message} (${bits.join(', ')})` : String(error?.message ?? error);
}

/**
 * Write the manifest to a temp file and rename it, so that a sync client never uploads half of it and
 * iCloud cannot refuse to open the old one. A temp file that cannot be removed must not hide the error
 * or stop the attempts.
 */
export function writeManifestWithRetry(path, content, { write = writeFileSync, remove = rmSync, sleep = sleepSync, delays = MANIFEST_RETRY_DELAYS_MS } = {}) {
  for (let attempt = 0; ; attempt++) {
    const tmp = join(dirname(path), `.callback-${randomUUID()}.part`);
    try {
      write(tmp, content);
      renameSyncWithRetry(tmp, path);
      return;
    } catch (error) {
      try {
        remove(tmp, { force: true });
      } catch {
        // the error of the manifest counts
      }
      if (!isTransientWriteError(error) || attempt >= delays.length) throw error;
      sleep(delays[attempt]);
    }
  }
}

// Other people's contact details. Any other .vcf file counts as well.
const CONTACT_FILES = ['data/Connections.csv', 'data/contacts.tsv', 'data/reply-candidates.json', 'output/contacts.vcf'];

/** The person's paths that a backup covers, relative to the data root, without a slash at the end. */
export function backupPaths(dataRoot, warnings = [], failed = []) {
  return [...new Set([...USER_PATHS, ...templateUserFiles(dataRoot, warnings, failed)].map((p) => p.replace(/\/+$/, '')))];
}

/** The design `cv.template` names in a profile, as its file name has it. */
function configuredTemplate(profilePath) {
  let source;
  try {
    source = readFileSync(profilePath, 'utf-8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const name = loadYaml(source)?.cv?.template;
  return typeof name === 'string' ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : null;
}

/**
 * The person's own files under templates/: CVs and letters made for an application, and the designs a
 * profile names. Packs are one folder down.
 */
function templateUserFiles(dataRoot, warnings, failed) {
  // The profile in the data root and the one of CALLBACK_PROFILE can each name a design.
  const variants = [];
  const profiles = new Set([getProfilePath(dataRoot), ...(hasProfileOverride() ? [getProfilePath()] : [])]);
  if (hasProfileOverride()) {
    if (!within(resolve(getProfilePath()), resolve(dataRoot))) {
      warnings.push(`CALLBACK_PROFILE points at ${getProfilePath()}, outside the data root; it is not copied. Back that profile up separately.`);
    }
  }
  for (const profile of profiles) {
    // A missing profile is "none"; any other read or parse error is a failure.
    try {
      const configured = configuredTemplate(profile);
      if (configured) variants.push(configured);
    } catch (error) {
      failed.push({ path: profile, error: `could not discover configured template variants: ${error.message}` });
    }
  }
  const found = [];
  const listDir = (relDir) => {
    try {
      return readdirSync(join(dataRoot, relDir), { withFileTypes: true }).map((e) => ({ rel: `${relDir}/${e.name}`, entry: e }));
    } catch (error) {
      // A folder that is not there is normal. One that cannot be read would lose files without a word.
      if (error.code !== 'ENOENT') failed.push({ path: relDir, error: `could not list for template files: ${error.message}` });
      return [];
    }
  };
  // templates/ itself, then one level down for template packs; no deeper.
  const top = listDir('templates');
  const levels = [top, ...top.filter(({ entry }) => entry.isDirectory()).map(({ rel }) => listDir(rel))];
  for (const { rel, entry } of levels.flat()) {
    if (entry.isFile() && (isGeneratedTemplateArtifact(rel) || isUserConfiguredTemplateVariant(rel, variants))) found.push(rel);
  }
  return found.sort();
}

// What editors leave behind. Swap files, autosaves and locks are never copied. A `.bak`, `.orig`,
// `.old` or `.save` is, but one of a secret or a contact file holds the same data, so the name of the
// original decides.
const BACKUP_COPY_SUFFIX = /\.(bak|orig|old|save)$/;
function editorLeftover(name) {
  let base = name;
  let temp = false;
  for (let changed = true; changed;) {
    const before = base;
    const emacs = base.match(/^#(.+)#$/) || base.match(/^\.#(.+)$/);
    const vim = base.match(/^\.(.+)\.sw[a-z]$/) || base.match(/^(.+)\.sw[a-z]$/);
    if (emacs) { base = emacs[1]; temp = true; }
    else if (vim) { base = vim[1]; temp = true; }
    else if (base.length > 1 && base.endsWith('~')) { base = base.slice(0, -1); temp = true; }
    else base = base.replace(BACKUP_COPY_SUFFIX, '');
    changed = base !== before;
  }
  return { base, temp };
}

function isContactFile(dir, base) {
  // A hidden copy (`.contacts.tsv.bak`, `.Connections.csv`) is the same data.
  const n = base.replace(/^\./, '');
  return base.endsWith('.vcf') || n.endsWith('.vcf') || CONTACT_FILES.some((f) => dir + n === f.toLowerCase());
}

/** Never copied: secrets, caches, lock and temp files, and contacts unless `includeContacts`. */
export function isExcluded(relPath, { includeContacts = false } = {}) {
  const p = relPath.split(sep).join('/');
  // Most Mac and Windows disks ignore case: `.ENV` is the same file.
  const lower = p.toLowerCase();
  const dir = lower.slice(0, lower.lastIndexOf('/') + 1);
  const name = lower.slice(dir.length);
  const { base, temp } = editorLeftover(name);
  if (temp) return true;
  if (name === '.ds_store' || base === '.env' || base.startsWith('.env.')) return true;
  // The files of a repository inside are copied, but not its git data (an address there can hold a
  // token) or its dependencies.
  if (lower.split('/').some((seg) => seg === '.git' || seg === 'node_modules')) return true;
  if (lower === 'data/cache' || lower.startsWith('data/cache/')) return true;
  if (!includeContacts && isContactFile(dir, base)) return true;
  return /\.(lock|tmp|tick|part)$/.test(name);
}

const subdirs = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
};

/** The sync folders of a provider on this machine, as `{ label, path }`. `--account` looks in both. */
function providerRoots(provider, { home = homedir(), platform = osPlatform(), exists = existsSync } = {}) {
  const out = [];
  const add = (label, path) => { if (exists(path)) out.push({ label, path }); };
  const cloud = join(home, 'Library', 'CloudStorage');
  if (provider === 'google-drive') {
    for (const d of subdirs(cloud).filter((n) => n.startsWith('GoogleDrive-'))) {
      add(d, join(cloud, d, 'My Drive'));
    }
    add('Google Drive', join(home, 'Google Drive', 'My Drive'));
    add('Google Drive', join(home, 'Google Drive'));
  } else if (provider === 'dropbox') {
    add('Dropbox', join(home, 'Dropbox'));
    for (const d of subdirs(cloud).filter((n) => n.startsWith('Dropbox'))) add(d, join(cloud, d));
  } else if (provider === 'onedrive') {
    for (const d of subdirs(cloud).filter((n) => n.startsWith('OneDrive'))) add(d, join(cloud, d));
    for (const d of subdirs(home).filter((n) => n.startsWith('OneDrive'))) add(d, join(home, d));
  } else if (provider === 'icloud') {
    add('iCloud Drive', join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
    add('iCloud Drive', join(home, 'iCloudDrive'));
  }
  // One folder can come up twice.
  return out.filter((c, i) => out.findIndex((o) => o.path === c.path) === i);
}

/** The backup folder as `{ dest, source }`. It never guesses: without a choice it throws and says what to pass. */
export function resolveDestination({ dest, provider, account, folder, env = process.env, ...machine } = {}) {
  const exact = (dest ?? '').trim() || (env.CALLBACK_BACKUP_DIR ?? '').trim();
  if (exact) {
    return { dest: resolve(exact), source: dest?.trim() ? '--dest' : 'CALLBACK_BACKUP_DIR' };
  }
  const name = (provider ?? '').trim();
  if (!name) {
    throw new Error(
      'No backup destination chosen. Pass --dest <dir> (or set CALLBACK_BACKUP_DIR), ' +
      `or name a drive with --provider ${PROVIDERS.join(' | ')}.`,
    );
  }
  if (!PROVIDERS.includes(name)) {
    throw new Error(`Unknown provider "${name}". Use one of: ${PROVIDERS.join(', ')}.`);
  }
  const sub = (folder ?? '').trim() || DEFAULT_FOLDER;
  if (isAbsolute(sub) || sub.split(/[\\/]/).includes('..')) {
    throw new Error('--folder must be a relative path under the drive, without "..".');
  }
  let roots = providerRoots(name, machine);
  if (roots.length === 0) {
    throw new Error(
      `No ${name} folder found on this machine. Install and sign in to its desktop app, ` +
      'or choose the folder yourself with --dest <dir> (or CALLBACK_BACKUP_DIR).',
    );
  }
  if (account) {
    const want = account.toLowerCase();
    roots = roots.filter((r) => r.label.toLowerCase().includes(want) || r.path.toLowerCase().includes(want));
    if (roots.length === 0) throw new Error(`No ${name} folder matches --account "${account}".`);
  }
  if (roots.length > 1) {
    throw new Error(
      `Found ${roots.length} ${name} folders and will not guess which one is yours:\n` +
      roots.map((r) => `  ${r.path}`).join('\n') +
      '\nPick one with --account <text from the folder name> or --dest <dir>.',
    );
  }
  return { dest: join(roots[0].path, sub), base: roots[0].path, source: `${name} (${roots[0].label})` };
}

export function canonical(path) {
  // The real path of the deepest folder that exists, so that a new folder under a symlink is compared
  // by where it really is.
  let probe = resolve(path);
  const tail = [];
  while (!existsSync(probe) && dirname(probe) !== probe) {
    tail.unshift(basename(probe));
    probe = dirname(probe);
  }
  let real = probe;
  try { real = realpathSync.native(probe); } catch { /* keep lexical */ }
  return join(real, ...tail);
}

const within = (child, parent) => {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/** The provider whose sync folder holds `dest`, or null, so that a `--dest` inside one is found too. */
function syncProviderOf(dest) {
  // Without case: a wrong match only refuses a flag.
  const d = canonical(dest).toLowerCase();
  for (const name of PROVIDERS) {
    for (const root of providerRoots(name)) {
      if (within(d, canonical(root.path).toLowerCase())) return name;
    }
  }
  return null;
}

/** Refuse contact files going into a recognized sync folder: the client would upload them. */
export function assertContactsNotSynced(dest, includeContacts) {
  const synced = includeContacts ? syncProviderOf(dest) : null;
  if (synced) {
    throw new Error(`--include-contacts cannot be used with a folder inside ${synced} (${dest}): the sync client would upload the contact files. Use a folder that is not synced.`);
  }
}

/** The destination must not sit inside what it backs up (it would copy itself). */
export function assertSafeDestination(dest, dataRoot, codeRoot = CODE_ROOT) {
  const d = canonical(dest);
  for (const base of [dataRoot, codeRoot]) {
    if (within(d, canonical(base))) {
      throw new Error(`Backup folder ${dest} is inside ${base}. Choose a folder outside your Callback files.`);
    }
  }
  // dest/config/profile.yml would be the live config/profile.yml.
  for (const base of [dataRoot, codeRoot]) {
    if (within(canonical(base), d)) {
      throw new Error(`Backup folder ${dest} contains ${base}. Choose a separate folder.`);
    }
  }
}

/** True when a folder on the way down to `entry` is a symlink (it could lead out of the data root). */
function hasSymlinkedParent(dataRoot, entry) {
  let current = dataRoot;
  for (const part of entry.split('/').filter(Boolean).slice(0, -1)) {
    current = join(current, part);
    try {
      if (lstatSync(current).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * The files under `dataRoot/entry`, as `{ rel, size, mtimeMs }`. One that cannot be read goes to
 * `onError` and never hides the rest.
 */
function listEntry(dataRoot, entry, { include, onError, onSkip = () => {} }) {
  const abs = join(dataRoot, entry);
  let st;
  try {
    st = lstatSync(abs);
  } catch (error) {
    // Only a path that is not there stays silent. A folder that cannot be read is reported.
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') onError(entry, error);
    return [];
  }
  if (st.isSymbolicLink() || hasSymlinkedParent(dataRoot, entry)) {
    onSkip(entry);
    return [];
  }
  if (isExcluded(entry, include)) return [];
  const paths = st.isDirectory()
    ? walkTree(abs, {
      // Symlinks are skipped, so nothing outside the data root is followed.
      // A repository under documents/ is the person's own work, so it is copied.
      allowNestedCheckouts: true,
      // Said, or the backup would report success without these files.
      onSkip: (skipped) => onSkip(relative(dataRoot, skipped)),
      skip: (dirent, dir) => {
        const p = join(dir, dirent.name);
        if (isExcluded(relative(dataRoot, p), include)) return true;
        // walkTree throws on a folder it cannot read, which would lose all other files of this entry.
        if (dirent.isDirectory()) {
          try {
            accessSync(p, fsConstants.R_OK | fsConstants.X_OK);
            readdirSync(p);
          } catch (error) {
            onError(relative(dataRoot, p), error);
            return true;
          }
        }
        return false;
      },
    })
    : [abs];
  const files = [];
  for (const p of paths) {
    try {
      const s = statSync(p);
      files.push({ rel: relative(dataRoot, p), size: s.size, mtimeMs: s.mtimeMs });
    } catch (error) {
      onError(relative(dataRoot, p), error);
    }
  }
  return files;
}

function sameContents(srcPath, destPath) {
  const src = openSync(srcPath, 'r');
  try {
    const dest = openSync(destPath, 'r');
    try {
      const left = Buffer.allocUnsafe(64 * 1024);
      const right = Buffer.allocUnsafe(left.length);
      while (true) {
        const size = readSync(src, left, 0, left.length, null);
        if (readSync(dest, right, 0, right.length, null) !== size) return false;
        if (size === 0) return true;
        if (!left.subarray(0, size).equals(right.subarray(0, size))) return false;
      }
    } finally {
      closeSync(dest);
    }
  } finally {
    closeSync(src);
  }
}

const unchanged = (src, srcPath, destPath) => {
  try {
    const d = lstatSync(destPath);
    // Drives round the time of a file, so the contents are compared too.
    return d.isFile() && d.size === src.size && Math.abs(d.mtimeMs - src.mtimeMs) < 2000
      && sameContents(srcPath, destPath);
  } catch {
    return false;
  }
};

/**
 * Copy every file under `dataRoot` that belongs in a backup to `dest`. It throws only when that folder
 * is unsafe or cannot be made: a problem with one file lands in `failed`. `found` tells "nothing there"
 * from "nothing changed".
 * @returns {{found: number, copied: number, unchanged: number, failed: {path: string, error: string}[], bytes: number, warnings: string[]}}
 */
export function runBackup({ dataRoot, dest, dryRun = false, includeContacts = false }) {
  const include = { includeContacts };
  const result = { found: 0, copied: 0, unchanged: 0, failed: [], bytes: 0, warnings: [] };
  const fail = (path, error) => result.failed.push({ path, error: error.message });
  // Checked here too, not only on the command line.
  assertSafeDestination(dest, dataRoot);
  assertContactsNotSynced(dest, includeContacts);
  if (!dryRun) mkdirSync(dest, { recursive: true });
  const copyFile = (file) => {
    result.found++;
    const source = join(dataRoot, file.rel);
    const target = join(dest, file.rel);
    // A symlink inside the backup could lead back to the live files.
    if (hasSymlinkedParent(dest, file.rel.split(sep).join('/'))) {
      fail(file.rel, new Error('a folder in the backup destination is a symlink; not copying through it'));
      return;
    }
    if (unchanged(file, source, target)) { result.unchanged++; return; }
    if (dryRun) { result.copied++; result.bytes += file.size; return; }
    // A name of its own, so that two backups at once do not take each other's file.
    const part = join(dirname(target), `.callback-${randomUUID()}.part`);
    try {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, part, fsConstants.COPYFILE_FICLONE); // on one disk a copy then takes no room until a file changes, where the disk can do that
      utimesSync(part, new Date(), new Date(file.mtimeMs));
      renameSyncWithRetry(part, target);
      result.copied++;
      result.bytes += file.size;
    } catch (error) {
      try { rmSync(part, { force: true }); } catch { /* best effort */ }
      fail(file.rel, error);
    }
  };
  const entries = backupPaths(dataRoot, result.warnings, result.failed);
  for (const entry of entries) {
    let files;
    try {
      files = listEntry(dataRoot, entry, {
        include,
        onError: fail,
        onSkip: (p) => result.warnings.push(`skipped ${p}: it is, or sits under, a symlink`),
      });
    } catch (error) {
      fail(entry, error);
      continue;
    }
    for (const file of files) copyFile(file);
  }
  if (!dryRun && result.found > 0) {
    try {
      writeManifestWithRetry(join(dest, MANIFEST_NAME), `${JSON.stringify({
        lastRun: new Date().toISOString(),
        found: result.found,
        copied: result.copied,
        unchanged: result.unchanged,
        failed: result.failed.length,
      }, null, 2)}\n`);
    } catch (error) {
      fail(MANIFEST_NAME, { message: `files were copied but the marker was not written: ${describeFsError(error)}` });
    }
  }
  return result;
}

const KNOWN_FLAGS = ['--dest', '--provider', '--account', '--folder', '--include-contacts', '--dry-run', '--json', '--quiet', '--help', '-h'];
const VALUE_FLAGS = ['--dest', '--provider', '--account', '--folder'];

const USAGE = `Usage:
  node engine/backup.mjs --dest <dir>             # back up to exactly this folder
  node engine/backup.mjs --provider google-drive  # <drive>/Backups/callback; also dropbox | onedrive | icloud
  node engine/backup.mjs --provider <name> --account <text>   # pick one drive when several are signed in
  node engine/backup.mjs --provider <name> --folder <relative/path>   # folder under the drive (default Backups/callback)
  node engine/backup.mjs ... --include-contacts # also copy Connections.csv, contacts.tsv, reply-candidates.json, output/contacts.vcf and any other .vcf (other people's contact details); not with --provider or a --dest inside a recognized sync folder (a synced folder moved from its default location is not detected, so verify yourself that the destination is not synced)
  node engine/backup.mjs ... --dry-run            # show what would be copied, copy nothing
  node engine/backup.mjs ... --json | --quiet     # machine-readable result | errors only
  CALLBACK_BACKUP_DIR=<dir>              # same as --dest
Nothing is chosen for you: pass --dest, set CALLBACK_BACKUP_DIR, or name a drive with --provider.`;

function main(args) {
  // Exit 1 means "a file failed", so a mistyped command is 2.
  validateFlags(args, KNOWN_FLAGS, USAGE, { valueFlags: VALUE_FLAGS, requireOperand: true, usageExitCode: 2 });
  const json = args.includes('--json');
  const quiet = args.includes('--quiet');
  const dryRun = args.includes('--dry-run');
  const includeContacts = args.includes('--include-contacts');
  const refuse = (message) => {
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(`backup: ${message}`);
    return 2;
  };

  // A sync client uploads its folder, and these are other people's contact details.
  if (includeContacts && flagValue(args, '--provider')) {
    return refuse('--include-contacts cannot be combined with --provider (the contact files would be uploaded by the sync client). Use --dest with a folder you control.');
  }

  let dataRoot;
  let target;
  try {
    dataRoot = getCallbackRoot();
    target = resolveDestination({
      dest: flagValue(args, '--dest'),
      provider: flagValue(args, '--provider'),
      account: flagValue(args, '--account'),
      folder: flagValue(args, '--folder'),
    });
    assertSafeDestination(target.dest, dataRoot);
    assertContactsNotSynced(target.dest, includeContacts);
    // Under a provider's folder runBackup makes Backups/callback. The other two need their parent.
    const mustExist = target.base ?? dirname(target.dest);
    if (!existsSync(mustExist)) {
      throw new Error(`${mustExist} does not exist (is the drive mounted?). Nothing was created.`);
    }
  } catch (error) {
    return refuse(error.message);
  }

  let result;
  try {
    result = runBackup({ dataRoot, dest: target.dest, dryRun, includeContacts });
  } catch (error) {
    return refuse(`cannot write to ${target.dest}: ${error.message}`);
  }
  const empty = result.found === 0;
  const ok = result.failed.length === 0 && !empty;
  if (json) {
    console.log(JSON.stringify({ ok, dryRun, dest: target.dest, via: target.source, ...result }));
  } else {
    for (const w of result.warnings) console.error(`backup: ${w}`);
    for (const f of result.failed) console.error(`backup: failed ${f.path}: ${f.error}`);
    if (empty) {
      console.error(`backup: found nothing to back up under ${dataRoot}. Is CALLBACK_ROOT (or the data root) the right folder?`);
    } else if (!quiet) {
      const mb = (result.bytes / 1048576).toFixed(1);
      console.log(`${dryRun ? 'Would copy' : 'Copied'} ${result.copied} file(s) (${mb} MB), ${result.unchanged} unchanged -> ${target.dest} [${target.source}]`);
    }
  }
  return ok ? 0 : 1;
}

if (isMainModule(import.meta.url)) {
  process.umask(0o077); // the copies hold pay and contacts, and are for nobody else on this computer
  process.exit(main(process.argv.slice(2)));
}
