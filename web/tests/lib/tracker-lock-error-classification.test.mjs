// acquireTrackerLock (tracker-utils.mjs) gives only real contention the code 'LOCK_TIMEOUT'. A missing folder is thrown as
// itself, because another try does not mend it.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CORE =
  process.env.CALLBACK_ROOT ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const coreLock = path.join(CORE, "engine/tracker-utils.mjs");

let acquireTrackerLock = null;
let skipCore = false;
try {
  ({ acquireTrackerLock } = await import(pathToFileURL(coreLock).href));
} catch (err) {
  const coreAbsent = !fs.existsSync(coreLock);
  const packageUnresolvable = err.url == null;
  const depsAbsent = !fs.existsSync(path.join(CORE, "node_modules"));
  if (err.code !== "ERR_MODULE_NOT_FOUND") throw err;
  if (coreAbsent) skipCore = `no core checkout at ${CORE}`;
  else if (packageUnresolvable && depsAbsent) skipCore = `core dependencies are not installed at ${CORE} (web-only checkout)`;
  else throw err;
}

test("the core: a genuine ENOENT from acquireTrackerLock is NOT tagged LOCK_TIMEOUT", { skip: skipCore }, async () => {
  const unreachableLockDir = path.join(os.tmpdir(), `no-such-parent-${Date.now()}-xyz`, "lockdir");
  await assert.rejects(
    () => acquireTrackerLock(unreachableLockDir, { timeoutMs: 2_000, retryMs: 50 }),
    (err) => {
      assert.equal(err.code, "ENOENT");
      assert.notEqual(err.code, "LOCK_TIMEOUT", "a filesystem failure must not be mistaken for lock contention");
      return true;
    },
  );
});

// As in tests/pipeline-lock-mkdir-eperm.test.mjs: where mkdir cannot be refused, a green result would mean nothing.
const cannotRefuse =
  typeof process.getuid === "function" && process.getuid() === 0
    ? "running as root, permission bits do not apply"
    : process.platform === "win32"
      ? "win32: a POSIX mode cannot deny mkdir, so the refusal never happens"
      : false; // not null: node:test runs the body then, but reports SKIP and drops the result

test(
  "the core: a PERSISTENT EACCES/EPERM is retried and eventually surfaces as LOCK_TIMEOUT, not thrown raw",
  { skip: skipCore || cannotRefuse },
  async () => {
    // On Windows real contention looks like EACCES or EPERM (isMkdirContention in pipeline-lock.mjs), so a lasting permission
    // problem is tried again too and ends as LOCK_TIMEOUT.
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "trklock-eacces-"));
    const sealed = path.join(base, "sealed");
    fs.mkdirSync(sealed);
    const lockDir = path.join(sealed, "lockdir");
    fs.chmodSync(sealed, 0o500); // mkdir inside is refused with EACCES
    try {
      await assert.rejects(
        () => acquireTrackerLock(lockDir, { timeoutMs: 300, retryMs: 20 }),
        (err) => {
          assert.equal(err.code, "LOCK_TIMEOUT", `expected LOCK_TIMEOUT after retrying, got ${err.code}: ${err.message}`);
          return true;
        },
      );
    } finally {
      fs.chmodSync(sealed, 0o700);
      fs.rmSync(base, { recursive: true, force: true });
    }
  },
);
