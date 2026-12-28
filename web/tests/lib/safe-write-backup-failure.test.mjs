import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { atomicWriteWithBackup } from "../../src/lib/core/safe-write.ts";

function fixture(t, content = "ORIGINAL\n") {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "web-backup-failure-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "cv.md");
  if (content !== undefined) fs.writeFileSync(file, content);
  return { dir, file };
}

for (const code of ["EACCES", "ENOSPC", "ENOENT"]) {
  test(`backup write ${code} preserves the original and propagates`, (t) => {
    const { dir, file } = fixture(t);
    const originalWrite = fs.writeFileSync;
    const error = Object.assign(new Error(`backup ${code}`), { code });
    t.mock.method(fs, "writeFileSync", (target, ...args) => {
      if (!String(target).startsWith(`${file}.bak-`)) return originalWrite(target, ...args);
      originalWrite(target, "ORIG"); // a full disk takes what still fits
      throw error;
    });
    assert.throws(() => atomicWriteWithBackup(file, "REPLACED"), (e) => e === error);
    assert.equal(fs.readFileSync(file, "utf8"), "ORIGINAL\n");
    assert.deepEqual(fs.readdirSync(dir), ["cv.md"]);
  });
}

test("an unreadable existing source is not treated as missing", (t) => {
  const { dir, file } = fixture(t);
  const originalRead = fs.readFileSync;
  const error = Object.assign(new Error("source EACCES"), { code: "EACCES" });
  t.mock.method(fs, "readFileSync", (target, ...args) => {
    if (target === file) throw error;
    return originalRead(target, ...args);
  });
  assert.throws(() => atomicWriteWithBackup(file, "REPLACED"), (e) => e === error);
  assert.equal(originalRead(file, "utf8"), "ORIGINAL\n");
  assert.deepEqual(fs.readdirSync(dir), ["cv.md"]);
});

/** 25 copies of the file, a day apart, and what only looks like one. */
function withCopies(dir) {
  const copies = Array.from({ length: 25 }, (_, i) => `cv.md.bak-2026-01-${String(i + 1).padStart(2, "0")}T${i % 2 ? "102030456" : "10-20-30-456"}Z`);
  const others = ["cv.md.bak", "cv.md.bak-mine", "cv.md.bak-2026-01-01", "cv.md.bak-2026-01-01T10-20-30-456Z.txt", "my-cv.md.bak-2026-01-01T10-20-30-456Z", "profile.yml.bak-2026-01-01T10-20-30-456Z"];
  for (const name of [...copies, ...others]) fs.writeFileSync(path.join(dir, name), name);
  return { copies, others };
}

test("the newest twenty copies stay, and nothing that is not a copy of this file goes", (t) => {
  const { dir, file } = fixture(t);
  const { copies, others } = withCopies(dir);
  const fresh = path.basename(atomicWriteWithBackup(file, "REPLACED"));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["cv.md", fresh, ...copies.slice(-19), ...others].sort());
});

test("the copy that was just made stays when the clock was ahead before", (t) => {
  const { dir, file } = fixture(t);
  withCopies(dir);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2025-06-01T08:00:00Z") });
  assert.equal(fs.readFileSync(atomicWriteWithBackup(file, "REPLACED"), "utf8"), "ORIGINAL\n");
});

test("no copy goes when the new one, or the file, could not be written", (t) => {
  const { dir, file } = fixture(t);
  withCopies(dir);
  const before = fs.readdirSync(dir);
  const write = fs.writeFileSync;
  for (const [part, left] of [[".bak-", before.length], [".tmp", before.length + 1]]) {
    const mock = t.mock.method(fs, "writeFileSync", (target, ...args) => {
      if (String(target).includes(part)) throw new Error("disk full");
      return write(target, ...args);
    });
    assert.throws(() => atomicWriteWithBackup(file, "REPLACED"), /disk full/);
    mock.mock.restore();
    assert.equal(fs.readdirSync(dir).length, left, part);
  }
});

test("a missing source is created without a backup", (t) => {
  const { dir, file } = fixture(t);
  fs.unlinkSync(file);
  assert.equal(atomicWriteWithBackup(file, "CREATED"), null);
  assert.equal(fs.readFileSync(file, "utf8"), "CREATED");
  assert.deepEqual(fs.readdirSync(dir), ["cv.md"]);
});

test("an empty source keeps the existing no-backup behavior", (t) => {
  const { file } = fixture(t, "");
  assert.equal(atomicWriteWithBackup(file, "CREATED"), null);
  assert.equal(fs.readFileSync(file, "utf8"), "CREATED");
});

test("successful replacement backs up the exact original bytes", (t) => {
  const original = Buffer.from("# Fixture\r\n\r\nOriginal \xfftext.\n", "latin1");
  const { file } = fixture(t, original);
  const backup = atomicWriteWithBackup(file, "REPLACED");
  assert.ok(backup);
  assert.deepEqual(fs.readFileSync(backup), original);
  assert.equal(fs.readFileSync(file, "utf8"), "REPLACED");
});
