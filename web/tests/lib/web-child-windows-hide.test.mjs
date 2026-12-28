// Every child process of the web server must start without a console (windowsHide). On Windows, a long-lived server whose
// own console has gone stale kills each child at once with 0xC0000142, with no output at all.
//
// runCoreCli is run for real. A census then reads every other launch in web/src and asks for windowsHide: true.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const codeRoot = mkdtempSync(join(tmpdir(), "co-child-hide-code-"));
mkdirSync(join(codeRoot, "engine"));
const dataRoot = mkdtempSync(join(tmpdir(), "co-child-hide-data-"));
const ENV_KEYS = ["CALLBACK_CODE_ROOT", "CALLBACK_ROOT", "CALLBACK_DATA_DIR", "CALLBACK_TRACKER"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const realExecFile = childProcess.execFile;
const realSpawn = childProcess.spawn;
const launches = [];

before(() => {
  process.env.CALLBACK_CODE_ROOT = codeRoot;
  process.env.CALLBACK_ROOT = dataRoot;
  // Either would send a read out of the sandbox.
  process.env.CALLBACK_DATA_DIR = "";
  process.env.CALLBACK_TRACKER = "";
  childProcess.execFile = function recordingExecFile(file, args, options, callback) {
    launches.push({ via: "execFile", file, script: args?.[0], options });
    return realExecFile.call(this, file, args, options, callback);
  };
  childProcess.spawn = function recordingSpawn(file, args, options) {
    launches.push({ via: "spawn", file, script: args?.[0], options });
    return realSpawn.call(this, file, args, options);
  };
  syncBuiltinESMExports();
});

after(() => {
  childProcess.execFile = realExecFile;
  childProcess.spawn = realSpawn;
  syncBuiltinESMExports();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  rmSync(codeRoot, { recursive: true, force: true });
  rmSync(dataRoot, { recursive: true, force: true });
});

/** Write the stand-in for a core script. */
function standIn(name, body) {
  writeFileSync(join(codeRoot, "engine", `${name}.mjs`), body);
}

test("runCoreCli (status and follow-up writes) launches with process.execPath and windowsHide", async () => {
  standIn("set-status", "console.log(JSON.stringify({ ok: true }));");
  const { runCoreCli } = await import("@/lib/core-cli.ts");

  launches.length = 0;
  const result = await runCoreCli("set-status", ["--json"]);

  assert.equal(result.code, 0);
  assert.equal(launches.length, 1);
  assert.equal(launches[0].script, join(codeRoot, "engine/set-status.mjs"));
  assert.equal(launches[0].file, process.execPath);
  assert.equal(launches[0].options?.windowsHide, true);
});

/**
 * Blank comments and the contents of strings, templates and patterns, and keep every offset and newline, so that nothing
 * inside one is read as code. Known limit: a launch inside the ${} of a template is not seen.
 */
function maskNonCode(src) {
  const out = src.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let prev = ""; // last code character that counts, to tell a regex from a division
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      const end = src.indexOf("\n", i);
      const stop = end < 0 ? src.length : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      blank(i + 1, Math.min(j, src.length));
      i = j + 1;
      prev = c;
      continue;
    }
    // A "/" opens a regex after an operator or opening punctuation, or at the start of the file.
    if (c === "/" && (prev === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev))) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "[") inClass = true;
        else if (src[j] === "]") inClass = false;
        else if (src[j] === "/" && !inClass) break;
        j++;
      }
      blank(i + 1, j);
      i = j + 1;
      prev = "/";
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join("");
}

// spawnFn is a parameter that a helper takes. The lookbehind leaves out a member call such as `re.exec(`.
const LAUNCH = /(?<![\w$.])(spawn|spawnSync|execFile|execFileSync|execFileAsync|execSync|exec|fork|spawnFn)\s*\(/g;

function launchCalls(file) {
  const source = readFileSync(file, "utf8");
  const masked = maskNonCode(source);
  const calls = [];
  for (const m of masked.matchAll(LAUNCH)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let close = -1;
    for (let k = open; k < masked.length; k++) {
      if (masked[k] === "(") depth++;
      else if (masked[k] === ")" && --depth === 0) {
        close = k;
        break;
      }
    }
    const end = close < 0 ? masked.length : close;
    calls.push({
      name: m[1],
      line: masked.slice(0, m.index).split("\n").length,
      args: masked.slice(open + 1, end),
      // The launched command when it is written as a literal, for POSIX_ONLY.
      command: /^\s*["'`]([^"'`]+)["'`]/.exec(source.slice(open + 1, end))?.[1] ?? null,
    });
  }
  return calls;
}

// Launches that never run on Windows, by file and command. An entry that no launch matches any more fails below.
const POSIX_ONLY = new Map();

test("census: every child launch in web/src passes windowsHide: true", () => {
  const src = fileURLToPath(new URL("../../src", import.meta.url));
  const files = listTree(src, { match: /\.(?:ts|tsx|mjs|js)$/ });
  const seen = [];
  const offenders = [];
  const posixOnlySeen = new Set();
  for (const file of files) {
    const rel = relative(src, file).split(sep).join("/");
    for (const call of launchCalls(file)) {
      // Known limit: an execFile in a route.ts is not counted here.
      if (call.name === "execFile" && rel.startsWith("app/api/") && rel.endsWith("/route.ts")) continue;
      seen.push(`${rel}:${call.line} ${call.name}`);
      const posixKey = `${rel} ${call.command}`;
      if (POSIX_ONLY.has(posixKey)) {
        posixOnlySeen.add(posixKey);
        continue;
      }
      if (!/\bwindowsHide\s*:\s*true\b/.test(call.args)) offenders.push(`${rel}:${call.line} ${call.name}(…)`);
    }
  }
  // The census must see the launches it is there to check.
  assert.ok(seen.some((s) => s.startsWith("lib/claude-plan-usage.mjs:")), `census never saw claude-plan-usage.mjs:\n${seen.join("\n")}`);
  assert.ok(seen.length >= 3, `census saw only ${seen.length} launches:\n${seen.join("\n")}`);
  assert.deepEqual(offenders, [], "these launches let the child inherit the server's console");
  assert.deepEqual(
    [...POSIX_ONLY.keys()].filter((k) => !posixOnlySeen.has(k)),
    [],
    "POSIX_ONLY entries no launch matches any more; remove them",
  );
});

test("census masker: launcher names inside comments, strings and regexes are not calls", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-child-hide-mask-"));
  try {
    const file = join(dir, "probe.ts");
    writeFileSync(
      file,
      [
        "// spawn(binPath) in a comment",
        "/* execFile(x) in a block */",
        'const s = "spawn(x)";',
        "const t = `exec(${y})`;",
        "const r = /spawn\\(/;",
        "const u = 'https://example.com/spawn(1)';",
        'run.exec("x");',
        'execFile(process.execPath, ["a)"], { windowsHide: true }, () => {});',
        "spawn(cmd, [], { cwd });",
      ].join("\n"),
    );
    assert.deepEqual(
      launchCalls(file).map((c) => [c.line, c.name, /windowsHide\s*:\s*true/.test(c.args)]),
      [
        [8, "execFile", true],
        [9, "spawn", false],
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
