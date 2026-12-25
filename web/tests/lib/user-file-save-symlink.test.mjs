import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteWithBackup, resolveUserFileWriteTarget } from "../../src/lib/core/safe-write.ts";

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "web-user-file-link-"));
  const root = path.join(folder, "workspace");
  fs.mkdirSync(root);
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return { folder, root };
}

/** As saveOwn in src/lib/you/server.ts saves their CV and profile. */
const save = (file, text) => atomicWriteWithBackup(resolveUserFileWriteTarget(file), text);

function link(t, target, alias) {
  try {
    fs.symlinkSync(target, alias, "file");
    return true;
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    t.skip("symlink creation requires Windows Developer Mode or elevation");
    return false;
  }
}

test("a linked documents directory resolves to the physical save location", (t) => {
  const { root } = fixture(t);
  const targetDir = path.join(root, "documents");
  const aliasDir = path.join(root, "shared-documents");
  fs.mkdirSync(targetDir);
  fs.symlinkSync(targetDir, aliasDir, "junction");
  const filename = "cv.md";
  const target = path.join(fs.realpathSync.native(targetDir), filename);

  assert.equal(resolveUserFileWriteTarget(path.join(aliasDir, filename)), target);
  fs.writeFileSync(target, "# Fictional candidate\n");
  assert.equal(resolveUserFileWriteTarget(path.join(aliasDir, filename)), target);
});

test("saving a CV updates the shared file without replacing its link", (t) => {
  const { folder, root } = fixture(t);
  const alias = path.join(root, "cv.md");
  const target = path.join(folder, "shared-cv.md");
  const original = "# Fictional candidate\n";
  fs.writeFileSync(target, original);
  if (!link(t, target, alias)) return;

  const updated = original + "\n## Skills\n- Research\n";
  const backup = save(alias, updated);
  assert.ok(fs.lstatSync(alias).isSymbolicLink(), "save replaced the shared CV link");
  assert.equal(fs.readFileSync(target, "utf8"), updated);
  assert.equal(path.dirname(backup), fs.realpathSync.native(folder));
  assert.equal(fs.readFileSync(backup, "utf8"), original);
});

test("a first CV save through a dangling file link creates its target", (t) => {
  const { folder, root } = fixture(t);
  const alias = path.join(root, "cv.md");
  const target = path.join(folder, "future-cv.md");
  if (!link(t, path.relative(root, target), alias)) return;
  assert.equal(save(alias, "# Fictional candidate\n"), null);
  assert.ok(fs.lstatSync(alias).isSymbolicLink(), "first save replaced the CV link");
  assert.equal(fs.readFileSync(target, "utf8"), "# Fictional candidate\n");
});
