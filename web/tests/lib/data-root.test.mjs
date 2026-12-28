import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveDataRoot } from "../../src/lib/core/data-root.mjs";

const CORE = path.resolve(import.meta.dirname, "../../..");

const resolve = (coreRoot, env = {}) => resolveDataRoot(coreRoot, env);

function tmpdir() {
  // realpath: /var is a link to /private/var on macOS.
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "data-root-")));
}

test("no env, no marker → the core root itself", () => {
  const core = tmpdir();
  assert.equal(resolve(core), core);
});

test("CALLBACK_ROOT (absolute) wins and is returned unchanged", () => {
  const core = tmpdir();
  const other = tmpdir();
  assert.equal(resolve(core, { CALLBACK_ROOT: other }), other);
});

test("CALLBACK_DATA_DIR is honored — the variable web/ previously ignored", () => {
  const core = tmpdir();
  const other = tmpdir();
  assert.equal(resolve(core, { CALLBACK_DATA_DIR: other }), other);
});

test("CALLBACK_ROOT beats CALLBACK_DATA_DIR when both are set", () => {
  const core = tmpdir();
  const win = tmpdir();
  const lose = tmpdir();
  assert.equal(resolve(core, { CALLBACK_ROOT: win, CALLBACK_DATA_DIR: lose }), win);
});

test(".callback-data marker is honored — the file web/ previously ignored", () => {
  const core = tmpdir();
  const data = tmpdir();
  fs.writeFileSync(path.join(core, ".callback-data"), data);
  assert.equal(resolve(core), data);
});

test("env beats the marker", () => {
  const core = tmpdir();
  const viaMarker = tmpdir();
  const viaEnv = tmpdir();
  fs.writeFileSync(path.join(core, ".callback-data"), viaMarker);
  assert.equal(resolve(core, { CALLBACK_ROOT: viaEnv }), viaEnv);
});

test("an empty marker falls through to the core root, never resolving to it by accident", () => {
  const core = tmpdir();
  fs.writeFileSync(path.join(core, ".callback-data"), "   \n");
  assert.equal(resolve(core), core);
});

test("a marker that cannot be read stops, and does not look like a new start", () => {
  const core = tmpdir();
  fs.mkdirSync(path.join(core, ".callback-data"));
  assert.throws(() => resolve(core), { code: "EISDIR" });
});

test("a trailing newline in the marker is trimmed (editors add one)", () => {
  const core = tmpdir();
  const data = tmpdir();
  fs.writeFileSync(path.join(core, ".callback-data"), `${data}\n`);
  assert.equal(resolve(core), data);
});

test("RELATIVE values resolve against the CORE root, not web/", () => {
  const core = tmpdir();
  fs.mkdirSync(path.join(core, "web"), { recursive: true });
  fs.writeFileSync(path.join(core, ".callback-data"), "./shared-data");

  // The folder of the process is <core>/web, so a path taken from there would be wrong.
  assert.equal(resolve(core), path.join(core, "shared-data"));
  assert.notEqual(resolve(core), path.join(core, "web", "shared-data"));
});

test("a dot-dot relative marker escapes the checkout, as the core intends", () => {
  const core = tmpdir();
  fs.writeFileSync(path.join(core, ".callback-data"), "../sibling-data");
  assert.equal(resolve(core), path.resolve(core, "../sibling-data"));
});

test("AGREES with the core's path-resolver.mjs on every branch", async (t) => {
  const src = path.join(CORE, "engine/path-resolver.mjs");
  if (!fs.existsSync(src)) return t.skip("core path-resolver.mjs not present");

  // The core resolver reads the checkout it is loaded from, so each fixture gets a copy of it.
  const cases = [
    { name: "no env, no marker", marker: null, env: {} },
    { name: "absolute marker", marker: "ABS", env: {} },
    { name: "relative marker", marker: "./shared-data", env: {} },
    { name: "dot-dot marker", marker: "../sibling-data", env: {} },
    { name: "empty marker", marker: "  \n", env: {} },
    { name: "CALLBACK_ROOT absolute", marker: null, env: { CALLBACK_ROOT: "ABS" } },
    { name: "CALLBACK_ROOT relative", marker: null, env: { CALLBACK_ROOT: "./from-env" } },
    { name: "CALLBACK_DATA_DIR relative", marker: null, env: { CALLBACK_DATA_DIR: "./from-data-dir" } },
    { name: "both env vars set", marker: null, env: { CALLBACK_ROOT: "./win", CALLBACK_DATA_DIR: "./lose" } },
    { name: "env overrides marker", marker: "./from-marker", env: { CALLBACK_ROOT: "./from-env" } },
  ];

  // Cleared before each case, so the settings of this computer do not reach a fixture.
  const READ = ["CALLBACK_ROOT", "CALLBACK_DATA_DIR"];

  for (const c of cases) {
    const core = tmpdir();
    const abs = tmpdir();
    const subst = (v) => (v === "ABS" ? abs : v);

    fs.mkdirSync(path.join(core, "engine"));
    fs.copyFileSync(src, path.join(core, "engine/path-resolver.mjs"));
    if (c.marker !== null) fs.writeFileSync(path.join(core, ".callback-data"), subst(c.marker));

    const env = Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, subst(v)]));

    const saved = { ...process.env };
    for (const k of READ) delete process.env[k];
    Object.assign(process.env, env);

    let core_answer;
    try {
      // The query makes each fixture a module of its own.
      const mod = await import(`${pathToFileURL(path.join(core, "engine/path-resolver.mjs")).href}?c=${encodeURIComponent(c.name)}`);
      core_answer = mod.getCallbackRoot();
    } finally {
      for (const k of Object.keys(process.env)) delete process.env[k];
      Object.assign(process.env, saved);
    }

    assert.equal(resolve(core, env), core_answer, `disagreement on: ${c.name}`);
  }
});
