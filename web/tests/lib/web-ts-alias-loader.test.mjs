/**
 * The hook that teaches `node --test` the `@/…` alias of web/tsconfig.json. Without it the import of a TS module fails.
 * It cannot be taken off again, so every case runs in a child process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "..", "..");
const REPO_ROOT = path.join(WEB, "..");
// A file:// URL: a Windows path starts with a drive letter, which Node reads as a URL scheme ("d:") and refuses.
const LOADER = pathToFileURL(path.join(HERE, "..", "helpers", "web-ts-alias-loader.mjs")).href;

const stripAnsi = (str) => (str || "").replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "");

function run(src, flags = [], cwd = WEB) {
  const childEnv = { ...process.env, NODE_DISABLE_COLORS: "1", NO_COLOR: "1" };
  delete childEnv.FORCE_COLOR;
  const inheritStrip = process.features?.typescript
    && !flags.includes("--experimental-strip-types")
    && !flags.includes("--no-experimental-strip-types");
  const argv = [
    ...(inheritStrip ? ["--experimental-strip-types"] : []),
    ...flags,
    "--input-type=module",
    "-e",
    src,
  ];
  try {
    return { ok: true, out: stripAnsi(execFileSync(process.execPath, argv, {
      cwd, encoding: "utf-8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"], env: childEnv,
    })).trim() };
  } catch (e) {
    return { ok: false, out: stripAnsi((e.stdout || "").toString()).trim(), err: (e.stderr || "").toString() };
  }
}

// Four cases load a .ts module, and Node strips types on its own only from 22.18. The app allows 22.13, so they skip there.
// The test at the bottom runs the source of this function in a child process, so there is only one copy of it.
const tsSkipReason = () => (process.features?.typescript
  ? false
  : "this Node cannot import a .ts module (type stripping is on by default only from 22.18)");
const skipTs = tsSkipReason();

const IMPORT_LOADER = `await import(${JSON.stringify(LOADER)});`;

test("CONTROL: without the loader, an @/ specifier fails to resolve", { skip: skipTs }, () => {
  // If the alias resolves here, every other assertion in this file proves nothing.
  const r = run(`await import("@/lib/apply/session"); console.log("LOADED");`);
  assert.equal(r.ok, false, "an @/ specifier must NOT load without the hook");
  assert.match(r.err, /ERR_MODULE_NOT_FOUND/, "expected the alias to be the reason it failed");
  assert.match(r.err, /@\/lib/, "expected the unresolved specifier to be the @/ alias");
});

test("with the loader, a TS module reached through @/ loads", { skip: skipTs }, () => {
  const r = run(`${IMPORT_LOADER}
    const m = await import("./src/lib/apply/session.ts");
    console.log(typeof m.openSession);`);
  assert.equal(r.ok, true, `expected the aliased import to succeed:\n${r.err}`);
  assert.equal(r.out, "function");
});

test("an extensionless @/ specifier resolves .ts", { skip: skipTs }, () => {
  const r = run(`${IMPORT_LOADER}
    const m = await import("@/lib/callback");
    console.log(typeof m.callbackRoot);`);
  assert.equal(r.ok, true, `expected @/lib/callback to resolve to the .ts file:\n${r.err}`);
  assert.equal(r.out, "function");
});

test("a @/ specifier that already names an extension is used as-is", () => {
  const r = run(`${IMPORT_LOADER}
    const m = await import("@/lib/theme.mjs");
    console.log(typeof m.isTheme);`);
  assert.equal(r.ok, true, `expected an explicit .mjs extension to pass through:\n${r.err}`);
  assert.equal(r.out, "function");
});

test("a non-@/ specifier is left to Node", () => {
  const r = run(`${IMPORT_LOADER}
    const p = await import("node:path");
    const rel = await import("./src/lib/theme.mjs");
    console.log(typeof p.join, typeof rel.isTheme);`);
  assert.equal(r.ok, true, `bare and relative specifiers must still resolve:\n${r.err}`);
  assert.equal(r.out, "function function");
});

test("importing the loader twice still resolves, and leaves its flag set", { skip: skipTs }, () => {
  // This does not show that the hook registered once: ESM caches the module, so its body never runs again.
  const r = run(`${IMPORT_LOADER}${IMPORT_LOADER}
    const m = await import("@/lib/callback");
    console.log(globalThis.__callbackWebAliasRegistered === true, typeof m.callbackRoot);`);
  assert.equal(r.ok, true, `a second import must not break resolution:\n${r.err}`);
  assert.equal(r.out, "true function");
});

test("the hook is injected as a file:// URL, not a bare absolute path", () => {
  // The control: Node refuses a drive letter on every platform.
  const control = run(`await import(${JSON.stringify("D:\\tmp\\hook.mjs")});`);
  assert.equal(control.ok, false, "a drive-letter path must not be importable");
  assert.match(control.err, /ERR_UNSUPPORTED_ESM_URL_SCHEME/);

  assert.match(
    IMPORT_LOADER,
    /^await import\("file:\/\//,
    `the hook must reach the child as a file:// URL; got: ${IMPORT_LOADER}`,
  );
});

test("the .ts skip gate keys on the signal that actually predicts the failure", { skip: skipTs }, () => {
  // With type stripping off this Node behaves like one before 22.18, so both halves are measured on one runtime.
  const OFF = ["--no-experimental-strip-types"];

  const gate = run(`console.log(JSON.stringify((${tsSkipReason})()));`, OFF);
  assert.equal(gate.ok, true, `expected the probe to run:\n${gate.err}`);
  assert.notEqual(gate.out, "false", `the gate must skip where types cannot be stripped; got ${gate.out}`);

  const r = run(`${IMPORT_LOADER} await import("@/lib/callback");`, OFF);
  assert.equal(r.ok, false, "a .ts import must fail where types cannot be stripped");
  assert.match(r.err, /ERR_UNKNOWN_FILE_EXTENSION/, "and fail for that reason, before resolve() matters");
});

test("an unresolvable @/ specifier still reports the alias it could not find", () => {
  // The hook falls back to its first candidate, so the error names the file that is missing and not '@/lib'.
  const r = run(`${IMPORT_LOADER}
    await import("@/lib/definitely-not-a-real-module");`);
  assert.equal(r.ok, false, "a missing aliased module must still fail");
  assert.match(r.err, /definitely-not-a-real-module/, "the error must name the missing module");
});
