// The lock on data/follow-ups.md stops a LOST UPDATE: the web's routes and followup-seed.mjs each read the whole file, add
// a line and write it back, so of two at once the first line is lost without an error. The test first shows that loss
// without the lock, because otherwise a lock that never engaged would pass too.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// From this file and not the cwd: test-all.mjs runs these suites from the repo root, and every core case would skip.
const CORE =
  process.env.CALLBACK_ROOT ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const coreSeed = path.join(CORE, "engine/followup-seed.mjs");

// Can it be imported, not only is it there: with `npm ci` in web/ alone, the file is there and its js-yaml is not. See
// tracker-lock.test.mjs for the rule.
let core = null;
let skipCore = false;
try {
  core = await import(pathToFileURL(coreSeed).href);
} catch (err) {
  const coreAbsent = !fs.existsSync(coreSeed);
  const packageUnresolvable = err.url == null;
  const depsAbsent = !fs.existsSync(path.join(CORE, "node_modules"));
  if (err.code !== "ERR_MODULE_NOT_FOUND") throw err;
  if (coreAbsent) skipCore = `no core checkout at ${CORE}`;
  else if (packageUnresolvable && depsAbsent) skipCore = `core dependencies are not installed at ${CORE} (web-only checkout)`;
  else throw err;
}

function makeFollowups() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flwlock-"));
  const file = path.join(root, "follow-ups.md");
  fs.writeFileSync(file, "# Follow-ups\n\n");
  return { root, file };
}

/** The route's read-modify-write. The pause makes two callers overlap. */
function addPin(file, appNum, date, pauseMs) {
  const existing = fs.readFileSync(file, "utf8");
  return new Promise((resolve) => setTimeout(() => {
    const base = existing.endsWith("\n") ? existing : existing + "\n";
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, base + `- next #${appNum} ${date} (set ${date})\n`);
    fs.renameSync(tmp, file);
    resolve();
  }, pauseMs));
}

const pinCount = (file) =>
  fs.readFileSync(file, "utf8").split("\n").filter((l) => /^- next #\d+ /.test(l)).length;

test("WITHOUT a lock, two concurrent pin writers lose one update silently", async () => {
  const { root, file } = makeFollowups();
  try {
    await Promise.all([addPin(file, 1, "2026-07-10", 60), addPin(file, 2, "2026-07-11", 10)]);
    assert.equal(pinCount(file), 1, "expected the classic lost update to reproduce");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("WITH the core lock, both pins survive", { skip: skipCore }, async () => {
  const { root, file } = makeFollowups();
  const guarded = (appNum, date, pauseMs) =>
    core.withFollowupsLock(file, () => addPin(file, appNum, date, pauseMs), { timeoutMs: 5_000, retryMs: 25 });
  try {
    await Promise.all([guarded(1, "2026-07-10", 60), guarded(2, "2026-07-11", 10)]);
    assert.equal(pinCount(file), 2, "a pin was lost even under the lock");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the lock is released on a throwing path, not just the happy one", { skip: skipCore }, async () => {
  // The server that would hold a leaked lock stays alive, so the core does not take the lock back until staleMs.
  const { root, file } = makeFollowups();
  try {
    await assert.rejects(
      core.withFollowupsLock(file, () => { throw new Error("boom"); }, { timeoutMs: 5_000, retryMs: 25 }),
      /boom/,
    );
    // If the lock had leaked, this second acquire would time out.
    await core.withFollowupsLock(file, () => addPin(file, 9, "2026-07-12", 0), { timeoutMs: 2_000, retryMs: 25 });
    assert.equal(pinCount(file), 1, "second acquire after a throw should have written");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The app loads the seeder from the code root. Without it the write must fail and never run unlocked, because
// set-status.mjs still writes follow-ups.md.
const { withFollowupsLock: webWithFollowupsLock, FollowupsSeederMissingError } =
  await import("../../src/lib/core/followups-lock.ts");

async function withCodeRoot(codeRoot, fn) {
  const saved = process.env.CALLBACK_CODE_ROOT;
  process.env.CALLBACK_CODE_ROOT = codeRoot;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.CALLBACK_CODE_ROOT;
    else process.env.CALLBACK_CODE_ROOT = saved;
  }
}

test("web lock throws, and never runs the write, when the code root has no seeder", async () => {
  const { root, file } = makeFollowups();
  const emptyCodeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "flwlock-code-"));
  let ran = false;
  try {
    await withCodeRoot(emptyCodeRoot, () =>
      assert.rejects(
        webWithFollowupsLock(file, () => { ran = true; }),
        (err) => err instanceof FollowupsSeederMissingError && err.message.includes(path.join(emptyCodeRoot, "engine/followup-seed.mjs")),
      ),
    );
    assert.equal(ran, false, "the write ran without the cross-process lock");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(emptyCodeRoot, { recursive: true, force: true });
  }
});

test("web lock takes the seeder from the code root, not the data root", { skip: skipCore }, async () => {
  // The data root has no scripts at all.
  const { root, file } = makeFollowups();
  try {
    await withCodeRoot(CORE, () =>
      Promise.all([
        webWithFollowupsLock(file, () => addPin(file, 1, "2026-07-10", 60)),
        webWithFollowupsLock(file, () => addPin(file, 2, "2026-07-11", 10)),
      ]),
    );
    assert.equal(pinCount(file), 2, "a pin was lost under the web lock");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
