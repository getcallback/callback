// acquireTrackerLock (tracker-utils.mjs) gives only real contention the code 'LOCK_TIMEOUT'. A missing folder is thrown as
// itself, because another try does not mend it.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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

test("the core: a mkdir that Windows keeps refusing is retried and ends as LOCK_TIMEOUT, not thrown raw", { skip: skipCore }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "trklock-eacces-"));
  const refused = t.mock.method(fs, "mkdirSync", () => { throw Object.assign(new Error("EACCES: permission denied, mkdir"), { code: "EACCES" }); });
  syncBuiltinESMExports();
  t.after(() => { refused.mock.restore(); syncBuiltinESMExports(); fs.rmSync(base, { recursive: true, force: true }); });
  await assert.rejects(() => acquireTrackerLock(path.join(base, "lockdir"), { timeoutMs: 300, retryMs: 20 }), { code: "LOCK_TIMEOUT" });
});
