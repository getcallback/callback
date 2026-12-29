// What the app says when their files are on a disk that is gone, locked or full (src/proxy.ts asks before every request).
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isThere, notTherePage, whyNotSaved } from "../../src/lib/their-folder.mjs";

test("a folder that is gone, or that cannot be written, is said in words, and looking leaves nothing behind", { skip: process.platform === "win32" || process.getuid() === 0 }, (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "their-folder-"));
  const data = path.join(root, "data");
  t.after(() => { chmodSync(data, 0o700); rmSync(root, { recursive: true, force: true }); });
  assert.equal(whyNotSaved(root), null, "somebody new has no data folder yet");
  mkdirSync(data);
  assert.equal(whyNotSaved(root), null);
  chmodSync(data, 0o500);
  assert.match(whyNotSaved(root), /does not let me write in .*data, so I did not save that/);
  const gone = path.join(root, "disk", "callback");
  assert.deepEqual([isThere(gone), isThere(root)], [false, true]);
  assert.match(whyNotSaved(gone), /I cannot find that folder\. If it is on another disk, connect that disk/);
  assert.match(notTherePage("/Volumes/A<b>"), /are in \/Volumes\/A&lt;b>, and/);
  assert.deepEqual(readdirSync(data), []);
});
