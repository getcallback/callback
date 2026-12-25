/**
 * "Not for me", and taking it back: ticks or unticks the job's row in
 * `data/pipeline.md`.
 *
 * The rule and the write are in ./core/inbox-skip.mjs. This file only loads the
 * engine's pipeline lock and hands it over.
 */
import { pathToFileURL } from "node:url";
import { inboxRowTarget, setInboxSkip as setInboxSkipWithLock } from "./core/inbox-skip.mjs";

const unlocked = (_pipelinePath, run) => run();

/**
 * Read-modify-write `pipeline.md` under the core pipeline lock when available.
 *
 * @param {string} pipelinePath absolute path to data/pipeline.md
 * @param {string} url posting URL or `local:jds/` reference
 * @param {boolean} done
 * @param {{ lockModule?: string, timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: true, text: string, matched: number, changed: number }
 *   | { ok: false, error: "invalid-url" | "unmatched" | "not-found" | "busy" }>}
 */
export async function setInboxSkip(pipelinePath, url, done, options = {}) {
  // A posting URL or a `local:jds/` reference (a pasted JD's row).
  const parsed = inboxRowTarget(url);
  if (!parsed) return { ok: false, error: "invalid-url" };

  const lockModule = options.lockModule;
  if (!lockModule) return setInboxSkipWithLock(pipelinePath, parsed, done, unlocked);

  const mod = await import(/* webpackIgnore: true */ pathToFileURL(lockModule).href);
  if (typeof mod.withPipelineLock !== "function") {
    throw new Error("pipeline-lock.mjs has no withPipelineLock");
  }
  return setInboxSkipWithLock(pipelinePath, parsed, done, mod.withPipelineLock, {
    timeoutMs: options.timeoutMs ?? (Number(process.env.CALLBACK_WEB_LOCK_TIMEOUT_MS) || 5_000),
    retryMs: 50,
  });
}
