import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

// callbackRoot() is the person's data, which can lie in a folder with no code at all. What runs or reads a file of Callback
// itself must start from resolveCodeRoot(), or half the app reports itself as not installed.
// callback.ts cannot be imported here, so this reads the source.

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

// A path of the code, joined onto the data root. modes/_profile.md is the person's own file under modes/.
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

// `callbackRoot()` ends in `)`, where there is no word boundary, so only the variable has a \b after it.
const DATA_ROOT_CWD = /cwd:\s*(?:callbackRoot\(\)|root\b)/;

test("the cwd check detects both forbidden forms", () => {
  assert.match("{ cwd: callbackRoot(), timeout: 1 }", DATA_ROOT_CWD);
  assert.match("{ cwd: callbackRoot() }", DATA_ROOT_CWD);
  assert.match("{ cwd: root, timeout: 1 }", DATA_ROOT_CWD);
  assert.doesNotMatch("{ cwd: resolveCodeRoot(process.cwd(), process.env) }", DATA_ROOT_CWD);
  assert.doesNotMatch("{ cwd: rootDir }", DATA_ROOT_CWD);
});

