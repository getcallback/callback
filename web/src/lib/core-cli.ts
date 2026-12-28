import { coreProfileEnv } from "@/lib/core/profile-path.mjs";
import { execFile } from "node:child_process";
import { callbackRoot, rootScript } from "@/lib/callback";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";

const CORE_CLI_TIMEOUT_MS = 30_000;

// The CLI waits a full minute for the tracker lock, and the timeout above would end it first and report a crash. With a shorter
// wait it exits with 4, and the person hears "try again". A longer wait set by hand is cut for the same reason.
const LOCK_WAIT_DEFAULT_MS = 10_000;
const LOCK_WAIT_CEILING_MS = CORE_CLI_TIMEOUT_MS - 5_000;

function boundedLockWait(): Record<string, string> {
  const raw = Number(process.env.CALLBACK_TRACKER_LOCK_TIMEOUT_MS);
  const requested = Number.isFinite(raw) && raw > 0 ? raw : LOCK_WAIT_DEFAULT_MS;
  const wait = String(Math.min(requested, LOCK_WAIT_CEILING_MS));
  // followup-seed.mjs takes the follow-ups lock, with its own timeout variable.
  return { CALLBACK_TRACKER_LOCK_TIMEOUT_MS: wait, CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS: wait };
}

type CliResult = { code: number; stdout: string; stderr: string; spawnFailed: boolean; timedOut: boolean };

export function runCoreCli(script: string, args: string[]): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [rootScript(`engine/${script}`), ...args],
      {
        cwd: resolveCodeRoot(process.cwd(), process.env),
        timeout: CORE_CLI_TIMEOUT_MS,
        env: { ...coreProfileEnv(callbackRoot()), ...boundedLockWait() },
        // On Windows a console taken over from a closed parent kills every child with 0xC0000142.
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        // A killed child has no exit code, so without a look at `killed` it reads as one that did not start.
        const e = err as (NodeJS.ErrnoException & { killed?: boolean }) | null;
        const timedOut = e?.killed === true;
        const code = typeof e?.code === "number" ? e.code : e ? -1 : 0;
        resolve({
          code,
          stdout: stdout || "",
          stderr: stderr || "",
          spawnFailed: !timedOut && code === -1,
          timedOut,
        });
      },
    );
  });
}

export function runSetStatus(args: string[]): Promise<CliResult> {
  return runCoreCli("set-status", args);
}
