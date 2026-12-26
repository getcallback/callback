/**
 * inbox-skip.mjs — the Inbox Skip/undo write to data/pipeline.md.
 *
 * Skip flips `- [ ]` to `- [x]` on the Pending rows whose posting URL is one
 * URL (or whose `local:jds/` reference is one reference), and undo flips it
 * back. Only the checkbox character changes: company, role and every other
 * line stay byte-identical. The URL is a matcher, never a filesystem path.
 *
 * The app's "Not for me" runs it. The lock is passed in: pipeline-lock.mjs
 * withPipelineLock, which the app loads at request time, so it writes under the
 * same lock as the scanner.
 */
import {
  closeSync, existsSync, fchmodSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { sectionKind } from "./pipeline-sections.mjs";

const MAX_URL_LEN = 2048;
const CHECKBOX_LINE = /^(\s*-\s*)\[([ xX])\](.*)$/;

/**
 * The posting URL, trimmed, when it is a plain http(s) URL with a host and no
 * credentials; null otherwise.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function postingUrl(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > MAX_URL_LEN) return null;
  if (/[\0\r\n]/.test(s)) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname) return null;
  if (u.username || u.password) return null;
  return s;
}

/**
 * A `local:jds/{file}` reference (capture-jd.mjs), trimmed, when it names one
 * plain file directly under jds/; null otherwise. A pasted job description has
 * no URL, so its inbox row is cited this way and is matched the same
 * way a URL is: whole cell, exact string. The reference is a matcher here,
 * never a path.
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
function jdReference(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s.startsWith(JD_REF_PREFIX)) return null;
  const name = s.slice(JD_REF_PREFIX.length);
  if (name.length > MAX_JD_NAME_LEN || name.includes("..") || !JD_NAME.test(name)) return null;
  return s;
}

const JD_REF_PREFIX = "local:jds/";
const MAX_JD_NAME_LEN = 240;
// One segment: a letter or digit first (no dot file), then letters, marks,
// digits, `.`, `_` or `-`, ending in .md or .txt. No separator, space or control.
const JD_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}._-]*\.(?:md|txt)$/u;

/**
 * What a Skip or undo may target: a posting URL (postingUrl) or a
 * `local:jds/` reference (jdReference).
 *
 * @param {unknown} raw
 * @returns {string | null}
 */
export function inboxRowTarget(raw) {
  return postingUrl(raw) ?? jdReference(raw);
}

// Any level-two heading ends a section, `##` then a space or a tab.
const SECTION_HEADING = /^##\s/;

/**
 * Which lines a skip or undo may change: the first Pending section, up to
 * the next `##` heading. A file with no Pending heading is a plain checklist,
 * so every line is a candidate except those under a Processed heading.
 *
 * @param {string[]} lines
 * @returns {boolean[]}
 */
function candidateLines(lines) {
  const heads = lines.map((line) => line.trim());
  const pending = heads.findIndex((t) => sectionKind(t) === "pending");
  const ok = new Array(lines.length).fill(false);
  if (pending !== -1) {
    for (let i = pending + 1; i < lines.length && !SECTION_HEADING.test(heads[i]); i++) ok[i] = true;
    return ok;
  }
  let underProcessed = false;
  for (let i = 0; i < lines.length; i++) {
    if (SECTION_HEADING.test(heads[i])) underProcessed = sectionKind(heads[i]) === "processed";
    else ok[i] = !underProcessed;
  }
  return ok;
}

/**
 * Flip `- [ ]` ↔ `- [x]` on Pending rows whose job URL equals `url`.
 *
 * @param {string} text pipeline.md contents
 * @param {string} url posting URL or `local:jds/` reference (inboxRowTarget)
 * @param {boolean} done true = Skip (`[x]`), false = undo (`[ ]`)
 * @returns {{ ok: true, text: string, matched: number, changed: number } | { ok: false, error: string }}
 */
export function applyInboxSkip(text, url, done) {
  const parsed = inboxRowTarget(url);
  if (!parsed) return { ok: false, error: "invalid-url" };

  // Split on the line terminators themselves, keeping each one, so the file is
  // rebuilt byte for byte: choosing ONE terminator for the whole file (the
  // previous reading) rewrote every LF line of a CRLF file, and vice versa, on a
  // change that is meant to touch one checkbox character.
  const parts = text.split(/(\r?\n)/);
  const lineOffsets = [];
  for (let i = 0; i < parts.length; i += 2) lineOffsets.push(i);
  const lines = lineOffsets.map((at) => parts[at]);

  const candidate = candidateLines(lines);
  const want = done ? "x" : " ";
  let matched = 0;
  let changed = 0;

  for (let i = 0; i < lines.length; i++) {
    if (!candidate[i]) continue;
    const m = lines[i].match(CHECKBOX_LINE);
    if (!m) continue;
    const rest = m[3];
    const target = inboxRowTarget(rest.split("|")[0]);
    if (target !== parsed) continue;
    matched += 1;
    const currentlyDone = m[2].toLowerCase() === "x";
    if (currentlyDone === done) continue;
    parts[lineOffsets[i]] = `${m[1]}[${want}]${rest}`;
    changed += 1;
  }

  if (matched === 0) return { ok: false, error: "unmatched" };
  return {
    ok: true,
    text: parts.join(""),
    matched,
    changed,
  };
}

function isIgnorableDirectoryFsyncError(err) {
  return ["EINVAL", "ENOTSUP", "ENOSYS", ...(process.platform === "win32" ? ["EPERM", "EACCES"] : [])].includes(err?.code);
}

// Replace the file the way scan.mjs atomicWriteFile writes pipeline.md: a
// symlink is followed, so the link stays a link and its target is what
// changes; the temp file sits beside that target, keeps its mode, and is
// fsynced before the rename, then the directory is fsynced.
function atomicWrite(file, content) {
  const fileStat = lstatSync(file, { throwIfNoEntry: false });
  const target = fileStat?.isSymbolicLink() ? realpathSync(file) : file;
  const tmp = `${target}.tmp-${process.pid}-${randomUUID()}`;
  let fd = null;
  let dirFd = null;
  try {
    const mode = existsSync(target) ? statSync(target).mode & 0o7777 : null;
    fd = openSync(tmp, "wx", 0o600);
    if (mode !== null) fchmodSync(fd, mode);
    writeFileSync(fd, content, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmp, target);
    try {
      dirFd = openSync(dirname(target), "r");
      fsyncSync(dirFd);
    } catch (err) {
      if (!isIgnorableDirectoryFsyncError(err)) throw err;
    } finally {
      if (dirFd !== null) closeSync(dirFd);
      dirFd = null;
    }
  } catch (err) {
    if (fd !== null) closeSync(fd);
    if (dirFd !== null) closeSync(dirFd);
    try { unlinkSync(tmp); } catch { /* best effort */ }
    throw err;
  }
}

/**
 * Read pipeline.md, flip the matching Pending rows and write it back, all
 * inside `withLock`. The file is written only when a checkbox changed.
 *
 * @param {string} pipelinePath absolute path to pipeline.md
 * @param {string} url posting URL
 * @param {boolean} done true = Skip (`[x]`), false = undo (`[ ]`)
 * @param {(path: string, fn: () => unknown, options: object) => Promise<unknown>} withLock
 *   the core's withPipelineLock (pipeline-lock.mjs)
 * @param {{ timeoutMs?: number, retryMs?: number, maxWaitMs?: number }} [lockOptions]
 * @returns {Promise<{ ok: true, text: string, matched: number, changed: number }
 *   | { ok: false, error: "invalid-url" | "unmatched" | "not-found" | "busy" }>}
 */
export async function setInboxSkip(pipelinePath, url, done, withLock, lockOptions = {}) {
  const parsed = inboxRowTarget(url);
  if (!parsed) return { ok: false, error: "invalid-url" };

  const run = () => {
    let md;
    try {
      md = readFileSync(pipelinePath, "utf8");
    } catch (err) {
      if (err && err.code === "ENOENT") return { ok: false, error: "not-found" };
      throw err;
    }
    const result = applyInboxSkip(md, parsed, done);
    if (!result.ok) return result;
    if (result.changed > 0) atomicWrite(pipelinePath, result.text);
    return result;
  };

  try {
    return await withLock(pipelinePath, run, lockOptions);
  } catch (err) {
    if (err && err.name === "LockTimeoutError") return { ok: false, error: "busy" };
    throw err;
  }
}
