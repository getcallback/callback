// atomicWrite (src/lib/core/safe-write.ts) writes a copy next to the file and renames it into place. Windows refuses the rename
// while another program has the file open, and a full disk refuses it for good. A failure must leave the old file and no copy.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { atomicWrite } from "../../src/lib/core/safe-write.ts";

const refused = (code) => Object.assign(new Error(`rename ${code}`), { code });

/** A folder with a CV, on a computer where the first `times` renames are refused. */
function busy(t, times) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "web-safe-write-"));
  const file = path.join(dir, "cv.md");
  fs.writeFileSync(file, "ORIGINAL\n");
  const real = fs.renameSync;
  const temps = [];
  t.mock.method(fs, "renameSync", (from, to) => {
    temps.push(path.basename(from));
    if (temps.length <= times) throw refused("EPERM");
    real(from, to);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, file, temps };
}

test("a file that another program has open for a moment is still saved", (t) => {
  const { dir, file, temps } = busy(t, 2);
  atomicWrite(file, "NEW\n");
  assert.equal(fs.readFileSync(file, "utf8"), "NEW\n");
  assert.equal(temps.length, 3);
  assert.match(temps[0], /^\.cv\.md\..*\.tmp$/, "the name that .gitignore covers");
  assert.deepEqual(fs.readdirSync(dir), ["cv.md"]);
});

test("a save that never succeeds says so, and leaves the old file and no copy", (t) => {
  const { dir, file } = busy(t, Infinity);
  assert.throws(() => atomicWrite(file, "NEW\n"), { code: "EPERM" });
  assert.equal(fs.readFileSync(file, "utf8"), "ORIGINAL\n");
  assert.deepEqual(fs.readdirSync(dir), ["cv.md"]);
});

test("a copy that cannot be removed does not hide why the save failed", (t) => {
  const { file } = busy(t, Infinity);
  t.mock.method(fs, "rmSync", () => { throw refused("EBUSY"); });
  assert.throws(() => atomicWrite(file, "NEW\n"), { code: "EPERM" });
});

test("a linked file stays a link, and keeps who may read it", { skip: process.platform === "win32" }, (t) => {
  const { dir, file } = busy(t, 0);
  const link = path.join(dir, "linked.md");
  fs.chmodSync(file, 0o660);
  fs.symlinkSync("cv.md", link);
  atomicWrite(link, "NEW\n");
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readFileSync(file, "utf8"), "NEW\n");
  assert.equal(fs.statSync(file).mode & 0o777, 0o660);
});
