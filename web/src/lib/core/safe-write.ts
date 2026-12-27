import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rootFile } from "./code-root.mjs";

// THE one place every user-layer write goes through. The core's #1 historical
// pain was data-loss; these guards make a web write
// crash-safe + non-clobbering by construction:
//   - atomic: write a UNIQUE temp file (pid + uuid → no concurrent-write race on
//     a single long-lived Next pid) in the SAME dir, then rename (atomic on POSIX),
//     so a kill mid-write can never truncate the real file. The words are on the
//     disk before the rename, so a computer that goes off cannot lose them either.
//   - the file stays what it was: a link stays a link, and its rights stay.
//   - backup: optionally snapshot the prior contents to {file}.bak-{ts} before
//     overwriting, so a bad write is recoverable even though user files are gitignored.
//     The newest twenty stay.
//
// Both intermediate files carry the SAME content as the user-layer file they
// stand in for, so both have to stay unstageable: see .gitignore's `*.bak*` and
// `*.tmp*` rules and the probes in tests/user-layer-gitignored.test.mjs.

function realWriteDirectory(directory: string): string {
  try {
    return fs.realpathSync.native(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    // A new file can need new directories. Preserve that suffix after the
    // existing directory has been resolved by the filesystem.
    const parent = path.dirname(directory);
    const name = path.basename(directory);
    if (parent === directory || name === "..") throw error;
    return path.join(/* turbopackIgnore: true */ realWriteDirectory(parent), name);
  }
}

/** Resolve a user-selected CV or profile before replacing it. The core's
 *  userFileWriteTarget comes from the separately installed CLI and can
 *  normalize paths lexically. Web writes resolve each parent on disk here. */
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
    // The filesystem must see the link's directory components in their
    // original order before we join the canonical parent and filename.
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
  // Same shape as the core's writeFileAtomic (tracker-utils.mjs): dot-prefixed,
  // in the destination's own directory, `.tmp` suffixed. It used to be
  // `${file}.tmp-${pid}-${uuid}`, a SECOND shape that .gitignore's atomic-write
  // rule then had to cover separately — and did not.
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`);
  try {
    const mode = fs.statSync(/* turbopackIgnore: true */ target, { throwIfNoEntry: false })?.mode;
    fs.writeFileSync(tmp, content, { mode, flag: "wx", flush: true });
    if (mode !== undefined) fs.chmodSync(tmp, mode & 0o7777); // the system takes rights away from a new file
    rename(tmp, target);
  } catch (err) {
    // MANDATORY, and the core does the same. The temp file holds a byte-for-byte
    // copy of what was about to become cv.md / profile.yml / portals.yml, so a
    // rename that throws — Windows contention for the destination handle, ENOSPC, a read-only mount — leaves the user's own CV lying
    // in the repo under a second filename, one per failure, forever. Nothing
    // else ever removes it.
    //
    // The cleanup gets its own catch because `force: true` only suppresses
    // ENOENT — never EPERM/EBUSY, which is the same contention that brought us
    // into this branch and can hold the temp file too. An unguarded rmSync
    // would then replace the real diagnosis ("rename failed: EPERM") with a
    // second-order one about a file the caller never asked about, and the
    // leaked copy is still there either way. `err` is what propagates.
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Nothing better to do: the write already failed and the caller is about
      // to hear why. The leftover is unstageable (.gitignore `*.tmp*`).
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
  // Once there is prior content, a failed backup must stop the replacement.
  // Even ENOENT here means backup creation failed, not that no source existed.
  fs.writeFileSync(bak, cur);
  return bak;
}

/** Atomic write that first backs up any existing content. Returns the backup path. */
export function atomicWriteWithBackup(file: string, content: string): string | null {
  const bak = backup(file);
  atomicWrite(file, content);
  if (bak) fromEngine("engine/lib/old-copies").dropOldCopies(file, bak);
  return bak;
}
