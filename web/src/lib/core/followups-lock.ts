import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { resolveCodeRoot } from "./code-root.mjs";

/**
 * The engine's lock on data/follow-ups.md (engine/followup-seed.mjs), because the app and the engine both read the file and
 * write it back. Whoever holds the lock must not start a script of the engine that takes it too: it would wait for itself.
 * A page cannot wait the minute that the command line does, so this gives up after 5 seconds.
 */

type CoreWithFollowupsLock = (
  followupsPath: string,
  fn: () => unknown,
  options?: Record<string, unknown>,
) => Promise<unknown>;

/** By module path. A failure is NEVER cached, so a repaired checkout is picked up on the next request. */
const modCache = new Map<string, CoreWithFollowupsLock>();

/** Thrown when the engine checkout has no `engine/followup-seed.mjs`. */
export class FollowupsSeederMissingError extends Error {
  constructor(file: string) {
    super(`follow-ups lock unavailable: ${file} not found; set CALLBACK_CODE_ROOT to the Callback checkout`);
    this.name = "FollowupsSeederMissingError";
  }
}

/** The engine's lock, from the code root and never the data root. A missing seeder is an error: set-status.mjs still writes
 *  follow-ups.md through it, so running unlocked could lose a line. */
async function loadCoreLock(): Promise<CoreWithFollowupsLock> {
  const file = path.join(resolveCodeRoot(process.cwd(), process.env), "engine/followup-seed.mjs");
  const cached = modCache.get(file);
  if (cached) return cached;
  if (!fs.existsSync(file)) throw new FollowupsSeederMissingError(file);
  const mod = await import(/* webpackIgnore: true */ pathToFileURL(file).href);
  if (typeof mod.withFollowupsLock !== "function") {
    throw new Error("followup-seed.mjs has no withFollowupsLock export");
  }
  const api = mod.withFollowupsLock as CoreWithFollowupsLock;
  modCache.set(file, api);
  return api;
}

/** Thrown when the lock is held by someone else for longer than we will wait. */
export class FollowupsBusyError extends Error {
  constructor() {
    super("follow-ups file is being written by another process");
    this.name = "FollowupsBusyError";
  }
}

/**
 * Run `fn` holding the core's follow-ups lock, released on EVERY path. Throws `FollowupsSeederMissingError` without running
 * `fn`, or `FollowupsBusyError` when somebody else holds the lock too long.
 *
 * @param followupsPath absolute path to data/follow-ups.md; the core works out the lock from it, so do not do that here
 * @param fn the read-modify-write to run under the lock
 */
export async function withFollowupsLock<T>(followupsPath: string, fn: () => T | Promise<T>): Promise<T> {
  const core = await loadCoreLock();
  try {
    return (await core(followupsPath, fn as () => unknown, {
      timeoutMs: Number(process.env.CALLBACK_WEB_FOLLOWUPS_LOCK_TIMEOUT_MS) || 5_000,
    })) as T;
  } catch (e) {
    // Only the acquire throws this, and it runs BEFORE fn, so it means "no lock" and not "the write failed".
    const err = e as { name?: string; code?: string } | null;
    if (err && err.name === "SeedError" && err.code === "LOCK_TIMEOUT") {
      throw new FollowupsBusyError();
    }
    throw e;
  }
}
