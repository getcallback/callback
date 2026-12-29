// The tracker lock stops a LOST UPDATE: `atomicWrite` makes the write atomic, not the read before it, so of two writers at
// once the second puts the first one's row back, without an error. The test first shows that loss without the lock, because
// otherwise a lock that never engaged would pass too.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

// From this file and not the cwd: test-all.mjs runs these suites from the repo root, and every core case would skip.
const CORE =
  process.env.CALLBACK_ROOT ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const coreLock = path.join(CORE, "engine/tracker-utils.mjs");

// Can it be imported, not only is it there: with `npm ci` in web/ alone, the file is there and its js-yaml is not.
let core = null;
let skipCore = false;
try {
  core = await import(pathToFileURL(coreLock).href);
} catch (err) {
  // Skip only when the core is not installed: no file at all, or a package missing where the root was never installed. Node
  // sets err.url for a missing FILE and leaves it unset for a missing package. A missing file is a broken checkout, and
  // that must fail out loud.
  const coreAbsent = !fs.existsSync(coreLock);
  const packageUnresolvable = err.url == null;
  const depsAbsent = !fs.existsSync(path.join(CORE, "node_modules"));

  if (err.code !== "ERR_MODULE_NOT_FOUND") throw err;
  if (coreAbsent) skipCore = `no core checkout at ${CORE}`;
  else if (packageUnresolvable && depsAbsent) skipCore = `core dependencies are not installed at ${CORE} (web-only checkout)`;
  else throw err;
}

function makeTracker() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trklock-"));
  const file = path.join(root, "applications.md");
  fs.writeFileSync(file, [
    "| # | Date | Company | Role | Score | Status | PDF | Report | Notes |",
    "|---|---|---|---|---|---|---|---|---|",
    "| 1 | 2026-01-01 | Acme | Eng | 4/5 | Evaluated | ❌ | — | a |",
    "| 2 | 2026-01-01 | Beta | SRE | 3/5 | Evaluated | ❌ | — | b |",
  ].join("\n") + "\n");
  return { root, file };
}

/** The route's read-modify-write. What it waits for in between, a promise, makes two callers overlap. */
async function setStatus(file, rowNum, status, meanwhile) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  await meanwhile;
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split("|");
    if (parts.length < 8 || parts[1].trim() !== String(rowNum)) continue;
    parts[6] = ` ${status} `;
    lines[i] = parts.join("|");
  }
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, lines.join("\n"));
  fs.renameSync(tmp, file);
}

const statusOf = (file, n) =>
  fs.readFileSync(file, "utf8").split("\n").find((l) => l.split("|")[1]?.trim() === String(n))?.split("|")[6]?.trim();

test("WITHOUT a lock, two concurrent writers lose one update silently", async () => {
  const { root, file } = makeTracker();
  try {
    const quick = setStatus(file, 2, "Interview");
    await setStatus(file, 1, "Applied", quick); // it has read the file already, and writes last
    assert.equal(statusOf(file, 1), "Applied");
    assert.equal(statusOf(file, 2), "Evaluated", "expected the classic lost update to reproduce");
    assert.equal(fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length, 4, "file stayed well-formed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("WITH the core lock, both updates survive", { skip: skipCore }, async () => {
  const { acquireTrackerLock, trackerLockDirFor } = core;
  const { root, file } = makeTracker();
  const guarded = async (rowNum, status, pauseMs) => {
    const lock = await acquireTrackerLock(trackerLockDirFor(file), { timeoutMs: 5_000, retryMs: 25, tracker: file });
    try {
      await setStatus(file, rowNum, status, sleep(pauseMs));
    } finally {
      await lock.release();
    }
  };
  try {
    await Promise.all([guarded(1, "Applied", 60), guarded(2, "Interview", 10)]);
    assert.equal(statusOf(file, 1), "Applied");
    assert.equal(statusOf(file, 2), "Interview", "the second update was lost even under the lock");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the lock is released on a throwing path, not just the happy one", { skip: skipCore }, async () => {
  // The server that would hold a leaked lock stays alive, so the core would not take the lock back.
  const { acquireTrackerLock, trackerLockDirFor } = core;
  const { root, file } = makeTracker();
  try {
    const lock = await acquireTrackerLock(trackerLockDirFor(file), { timeoutMs: 5_000, retryMs: 25, tracker: file });
    try {
      throw new Error("boom");
    } catch {
      /* the route's catch */
    } finally {
      await lock.release();
    }
    // If the lock had leaked, this second acquire would time out.
    const again = await acquireTrackerLock(trackerLockDirFor(file), { timeoutMs: 2_000, retryMs: 25, tracker: file });
    await again.release();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
