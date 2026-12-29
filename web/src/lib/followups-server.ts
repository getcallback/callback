import path from "node:path";

import { agent } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";

import { withFollowupsLock, FollowupsBusyError } from "@/lib/core/followups-lock";

/** Follow-up log and next-date pins (user layer). */
export function followupsLogPath(): string {
  const override = process.env.CALLBACK_FOLLOWUPS;
  if (override) {
    // Cadence runs from the code root, so its relative override starts there.
    return path.resolve(resolveCodeRoot(process.cwd(), process.env), override);
  }
  return path.join(callbackRoot(), "data", "follow-ups.md");
}

// One change at a time in this process, because each one reads the file and writes it back. The lock of the engine keeps the other programs out.
let queue: Promise<unknown> = Promise.resolve();
function withLogLock<T>(fn: () => T | Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// The queue is outside the lock, so two tabs of one person wait for each other here and do not use up the time that the lock gives.
export function withFollowupsWrite<T>(file: string, fn: () => T | Promise<T>): Promise<T> {
  return withLogLock(() => withFollowupsLock(file, fn));
}

// A busy lock is no failure: 409 tells the page to try again.
export async function followupsWriteError(e: unknown, fallback = "write failed"): Promise<Response> {
  if (e instanceof FollowupsBusyError) {
    return Response.json(
      { error: "I am saving something else in that list. Try again in a moment." },
      { status: 409, headers: { "Retry-After": "1" } },
    );
  }
  const { whyUnsaved } = await agent<{ whyUnsaved(err: unknown): string | null }>("kits");
  return Response.json({ error: e instanceof Error ? whyUnsaved(e) ?? e.message : fallback }, { status: 500 });
}

