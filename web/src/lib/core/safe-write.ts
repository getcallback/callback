import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rootFile } from "./code-root.mjs";

// Every write to a file of the person goes through here, so that none of them can lose it:
//   - atomic: a UNIQUE temp file in the SAME folder, on the disk before it is renamed over the real one, so neither a
//     kill nor a power cut can cut the file short.
//   - the file stays what it was: a link stays a link, and its rights stay.
//   - backup: when asked, what was there goes to {file}.bak-{ts} first. The newest twenty stay.
//
// Both extra files hold the person's own words, so git must ignore them: `*.bak*` and `*.tmp*` in .gitignore, checked in
// tests/user-layer-gitignored.test.mjs.

function realWriteDirectory(directory: string): string {
  try {
    return fs.realpathSync.native(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A new file can need new directories: keep that part after the existing directory is resolved.
    const parent = path.dirname(directory);
    const name = path.basename(directory);
    if (parent === directory || name === "..") throw error;
    return path.join(/* turbopackIgnore: true */ realWriteDirectory(parent), name);
  }
}

/** The real file behind a CV or profile before it is replaced. Each parent is resolved on disk, not only in the path. */
export function resolveUserFileWriteTarget(file: string): string {
  let target = file;
  for (let hops = 0; hops < 40; hops++) {
    const parent = realWriteDirectory(path.dirname(target));
    target = path.join(/* turbopackIgnore: true */ parent, path.basename(target));
    let stat;
    try {
      stat = fs.lstatSync(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return target;
    }
    if (!stat.isSymbolicLink()) return target;
    const link = fs.readlinkSync(target);
    // The system must see the link's directories in their own order, so do not normalize before joining.
    target = path.isAbsolute(link) ? link : `${parent}${path.sep}${link}`;
  }
  throw new Error(`${file}: too many levels of symbolic links`);
}

/** A file of the engine's. The engine is outside what Next bundles, so it is loaded when it is needed. */
function fromEngine(name: string) {
  const file = rootFile(name);
  return createRequire(file)(file);
}

/** The engine's rename. On Windows it waits up to a fifth of a second for a program that has the file open. */
const rename = (from: string, to: string): void => fromEngine("engine/lib/rename-retry").renameSyncWithRetry(from, to);

/** The one way the app replaces a file of the user's. */
export function atomicWrite(file: string, content: string): void {
  const target = resolveUserFileWriteTarget(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // The same shape as the engine's writeFileAtomic (tracker-utils.mjs), so one rule in .gitignore covers both.
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`);
  try {
    const mode = fs.statSync(/* turbopackIgnore: true */ target, { throwIfNoEntry: false })?.mode;
    fs.writeFileSync(tmp, content, { mode, flag: "wx", flush: true });
    if (mode !== undefined) fs.chmodSync(tmp, mode & 0o7777); // the system takes rights away from a new file
    rename(tmp, target);
  } catch (err) {
    // The temp file is a full copy of the person's CV or profile, and nothing else ever removes it. The cleanup has its own
    // catch because `force: true` only hides ENOENT, and an EPERM here would replace the real reason in `err`.
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // The caller is about to hear why the write failed. Git ignores what is left.
    }
    throw err;
  }
  try {
    const folder = fs.openSync(path.dirname(target), "r");
    try {
      fs.fsyncSync(folder);
    } finally {
      fs.closeSync(folder);
    }
  } catch {
    // The file is saved. Not every system can write a folder to the disk, and Windows never does.
  }
}

/** Snapshot the file (if it has content) to a timestamped .bak before a write. */
export function backup(file: string): string | null {
  let cur: Buffer;
  try {
    cur = fs.readFileSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  if (!cur.toString("utf8").trim()) return null;
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const bak = `${file}.bak-${ts}`;
  // Once there is content, a failed backup must stop the replacement, also on ENOENT.
  try {
    fs.writeFileSync(bak, cur);
  } catch (err) {
    fs.rmSync(bak, { force: true }); // half a copy would look like a whole one
    throw err;
  }
  return bak;
}

/** Atomic write that first backs up any existing content. Returns the backup path. */
export function atomicWriteWithBackup(file: string, content: string): string | null {
  const bak = backup(file);
  atomicWrite(file, content);
  if (bak) fromEngine("engine/lib/old-copies").dropOldCopies(file, bak);
  return bak;
}
