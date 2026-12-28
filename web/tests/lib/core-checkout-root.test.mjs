import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

// callbackRoot() is the DATA root. Now it honors CALLBACK_ROOT,
// CALLBACK_DATA_DIR and the `.callback-data` marker, so in a split layout it
// points at a directory holding cv.md / data/ / reports/ — and no scripts, system
// modes, templates or engine/lib/. Anything that RUNS or READS system files must resolve
// against resolveCodeRoot() (core/code-root.mjs) instead. When they were conflated, a split-layout
// install read as data-only: Explore showed "Discovery needs the full toolkit",
// and Doctor, Follow-ups and Portals verify quietly reported themselves
// unavailable, because every existsSync(rootScript(...)) looked in the data dir.
//
// Source-reading assertions, in the style of config-form-persist-wiring.test.mjs:
// callback.ts imports through the "@/..." alias, so it cannot be loaded here.

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const read = (rel) => readFileSync(join(SRC, rel), "utf8");

const sources = listTree(SRC, { match: /\.(ts|tsx|mjs)$/ }).map((p) => ({ rel: relative(SRC, p).split(sep).join("/"), src: readFileSync(p, "utf8") }));

test("rootScript resolves against the code checkout, not the data root", () => {
  const src = read("lib/callback.ts");
  const body = src.slice(src.indexOf("export function rootScript"), src.indexOf("\n}\n", src.indexOf("export function rootScript")));
  assert.match(body, /resolveCodeRoot\(process\.cwd\(\), process\.env\)/);
  assert.doesNotMatch(body, /callbackRoot\(\)/);
});

test("callbackRoot derives the data root from the same checkout base", () => {
  const src = read("lib/callback.ts");
  const body = src.slice(src.indexOf("export function callbackRoot"), src.indexOf("export function rootScript"));
  assert.match(body, /resolveDataRoot\(resolveCodeRoot\(process\.cwd\(\), process\.env\)/);
});

// A path that only exists in the code checkout, joined onto the data root.
// modes/_profile.md is the one user-layer file under modes/, so it is allowed.
const SYSTEM_PATH_ON_DATA_ROOT = [
  /(?:callbackRoot\(\)|\broot)\s*,\s*"[^"]+\.mjs"/,
  /(?:callbackRoot\(\)|\broot)\s*,\s*"(?:templates|lib)"/,
  /(?:callbackRoot\(\)|\broot)\s*,\s*"modes"\s*,\s*"(?!_profile\.md")/,
  /(?:callbackRoot\(\)|\broot)\s*,\s*"config"\s*,\s*"profile\.example\.yml"/,
];

test("no system file (script, template, system mode, example config) is read from the data root", () => {
  const offenders = [];
  for (const { rel, src } of sources) {
    src.split("\n").forEach((line, i) => {
      if (SYSTEM_PATH_ON_DATA_ROOT.some((re) => re.test(line))) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], `system paths must use resolveCodeRoot():\n${offenders.join("\n")}`);
});

// `callbackRoot()` ends in `)`, which has no word boundary before `,` or `}` —
// so the call and the bare `root` variable are separate alternatives and only the
// variable gets a trailing \b.
const DATA_ROOT_CWD = /cwd:\s*(?:callbackRoot\(\)|root\b)/;

test("the cwd check detects both forbidden forms", () => {
  assert.match("{ cwd: callbackRoot(), timeout: 1 }", DATA_ROOT_CWD);
  assert.match("{ cwd: callbackRoot() }", DATA_ROOT_CWD);
  assert.match("{ cwd: root, timeout: 1 }", DATA_ROOT_CWD);
  assert.doesNotMatch("{ cwd: resolveCodeRoot(process.cwd(), process.env) }", DATA_ROOT_CWD);
  assert.doesNotMatch("{ cwd: rootDir }", DATA_ROOT_CWD);
});

