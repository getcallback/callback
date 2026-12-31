#!/usr/bin/env node
// Runs the tests/lib/*.browser.test.mjs suites against the built app (`npm run build` first), each on a server and a data root of
// its own, because several write to their root. A skipped test, or a suite missing from SUITES, fails the run.
// The suites need Google Chrome, not Playwright's Chromium.
//
//   node tests/browser-suites.mjs                 # every suite
//   node tests/browser-suites.mjs screens         # suites whose name contains it
//   BROWSER_TEST_ENGINE=webkit node tests/browser-suites.mjs screens   # in the engine of Safari

import "../../tests/temp-folder.mjs";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pauseWork } from "../../agent/work.mjs";
import { REQUIRE_WEB_SERVER_ENV } from "./helpers/live-server.mjs";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIB = path.join(WEB, "tests", "lib");
const FIXTURES = path.join(WEB, "tests", "fixtures");
const READY_TIMEOUT_MS = 90_000;

// The suites refuse a data root outside os.tmpdir() by its realpath, and on macOS TMPDIR is a symlink.
process.env.TMPDIR = fs.realpathSync(os.tmpdir());

// suite → its URL var, its data-root var (when it reads the root itself), and the script in tests/fixtures that makes the root.
const SUITES = {
  screens: { url: "SCREENS_TEST_URL", root: "SCREENS_TEST_ROOT", fixture: "demo" },
  sizes: { url: "SIZES_TEST_URL", root: "SIZES_TEST_ROOT", fixture: "demo" },
  window: { url: "WINDOW_TEST_URL", root: "WINDOW_TEST_ROOT", fixture: "demo" },
  "apply-drive-submit-block": { url: "APPLY_DRIVE_BLOCK_TEST_URL", fixture: "blank" },
  "proxy-gate": { url: "PROXY_GATE_TEST_URL", root: "PROXY_GATE_TEST_ROOT", fixture: "blank" },
};

// Cleared for every suite, so a value from the caller's shell cannot point one at another server.
const SUITE_VARS = Object.values(SUITES).flatMap((s) => [s.url, s.root].filter(Boolean));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function makeRoot(fixture) {
  const result = spawnSync(process.execPath, [path.join(FIXTURES, `${fixture}.mjs`)], { encoding: "utf8", env: process.env });
  if (result.status !== 0) throw new Error(`fixture ${fixture} failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}

const WINDOWS = process.platform === "win32";

// Detached, so the server and the next process it starts share a process group that stop() can signal. On Windows that would
// open a console window per suite, and there is no process group.
function startServer(root, port, log) {
  const env = { ...process.env, CALLBACK_ROOT: root, NEXT_TELEMETRY_DISABLED: "1", PATH: `${path.join(root, "bin")}${path.delimiter}${process.env.PATH}` };
  for (const name of ["CALLBACK_DATA_DIR", "CALLBACK_TRACKER", ...SUITE_VARS]) delete env[name];
  // Empty, not deleted: Next fills a missing key from web/.env.local, and an allowlist there would let foreign requests through.
  env.CALLBACK_ALLOWED_ORIGINS = "";
  env.CALLBACK_WEB_ALLOWED_HOSTS = "";
  const child = spawn(process.execPath, ["server.mjs", "start", "-p", String(port)], {
    cwd: WEB, env, detached: !WINDOWS, windowsHide: true, stdio: ["ignore", log, log],
  });
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
  return { child, exited };
}

async function waitReady(url, server) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let gone = null;
  server.exited.then((how) => { gone = how; });
  while (Date.now() < deadline) {
    if (gone) throw new Error(`server exited before it answered (code ${gone.code}, signal ${gone.signal})`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      await response.body?.cancel();
      if (response.status < 500) return;
    } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`server did not answer ${url} within ${READY_TIMEOUT_MS / 1000}s`);
}

// A negative pid (the process group) is POSIX only.
async function stop(server) {
  if (WINDOWS) {
    if (server.child.exitCode !== null || server.child.signalCode !== null) return;
    spawnSync("taskkill", ["/PID", String(server.child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    await Promise.race([server.exited, new Promise((resolve) => setTimeout(resolve, 10_000))]);
    return;
  }
  try { process.kill(-server.child.pid, "SIGTERM"); } catch { return; }
  const timer = setTimeout(() => { try { process.kill(-server.child.pid, "SIGKILL"); } catch { /* gone */ } }, 10_000);
  await server.exited;
  clearTimeout(timer);
}

function runSuite(file, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--test", "--test-reporter=spec", file], {
      cwd: WEB, env, stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => { out += chunk; process.stdout.write(chunk); });
    }
    // close, not exit: exit can fire before the last of stdout arrives, where the summary counts are.
    child.once("close", (code) => resolve({ code, out }));
  });
}

function count(out, label) {
  const match = out.match(new RegExp(`^ℹ ${label} (\\d+)$`, "m"));
  return match ? Number(match[1]) : null;
}

const onDisk = fs.readdirSync(LIB).filter((f) => f.endsWith(".browser.test.mjs")).map((f) => f.replace(/\.browser\.test\.mjs$/, "")).sort();
const unlisted = onDisk.filter((name) => !SUITES[name]);
const stale = Object.keys(SUITES).filter((name) => !onDisk.includes(name));
if (unlisted.length || stale.length) {
  if (unlisted.length) console.error(`❌ not in tests/browser-suites.mjs SUITES, so they would never run: ${unlisted.join(", ")}`);
  if (stale.length) console.error(`❌ in SUITES but no tests/lib/<name>.browser.test.mjs exists: ${stale.join(", ")}`);
  process.exit(1);
}
if (!fs.existsSync(path.join(WEB, process.env.BUILD_DIST || ".next", "BUILD_ID"))) {
  console.error("❌ no production build in .next/ — run `npm run build` first");
  process.exit(1);
}

const filter = process.argv[2];
const selected = Object.keys(SUITES).filter((name) => !filter || name.includes(filter));
if (selected.length === 0) {
  console.error(`❌ no browser suite name contains "${filter}"`);
  process.exit(1);
}

// Null when it passed, else what went wrong and whether a second run could change that.
async function attempt(name) {
  const suite = SUITES[name];
  const file = path.join("tests", "lib", `${name}.browser.test.mjs`);
  let root;
  let server;
  let logPath;
  let problem = null;
  try {
    root = makeRoot(suite.fixture);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    logPath = path.join(root, "..", `${path.basename(root)}-server.log`);
    const log = fs.openSync(logPath, "w");
    server = startServer(root, port, log);
    fs.closeSync(log);
    await waitReady(url, server);
    // An inherited FORCE_COLOR colors the summary lines, and count() would find no tests.
    const env = { ...process.env, [REQUIRE_WEB_SERVER_ENV]: "1", FORCE_COLOR: "0" };
    for (const name of SUITE_VARS) delete env[name];
    env[suite.url] = url;
    if (suite.root) env[suite.root] = root;
    const { code, out } = await runSuite(file, env);
    const tests = count(out, "tests");
    const skipped = count(out, "skipped");
    const todo = count(out, "todo");
    // Skips first: a second run must not clear a run that both skipped and failed.
    if (skipped > 0 || todo > 0) problem = { message: `${skipped ?? "?"} skipped, ${todo ?? "?"} todo — a skip here is a failure`, retryable: false };
    else if (code !== 0) problem = { message: `exited ${code}`, retryable: true };
    else if (!tests) problem = { message: "ran no tests", retryable: false };
    else if (skipped === null || todo === null) problem = { message: "the reporter printed no skipped/todo counts", retryable: false };
  } catch (err) {
    problem = { message: err.message, retryable: true };
  } finally {
    if (server) await stop(server);
    if (root) await pauseWork(root); // the worker goes on without the server, as it does for a person
    if (problem && logPath && fs.existsSync(logPath)) {
      console.log(`--- ${name} server log ---\n${fs.readFileSync(logPath, "utf8").slice(-8_000)}`);
    }
    if (logPath) fs.rmSync(logPath, { force: true });
    if (root) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
  return problem;
}

// A failing suite gets one more run, because some pages now and then render a second copy of their content, which trips
// Playwright's strict mode. A suite that passes only then is named in the summary.
const failures = [];
const flaky = [];
for (const name of selected) {
  console.log(`\n▶ ${name}`);
  const first = await attempt(name);
  if (!first) continue;
  if (!first.retryable) { failures.push(`${name}: ${first.message}`); continue; }
  console.log(`\n↻ ${name} failed (${first.message}); running it once more on a new server`);
  const second = await attempt(name);
  if (second) failures.push(`${name}: ${second.message} (and ${first.message} on the first run)`);
  else flaky.push(`${name}: ${first.message} on the first run, passed on the second`);
}

console.log("");
if (flaky.length) {
  console.log(`⚠️  ${flaky.length} browser suite(s) passed only on a second run:\n  ${flaky.join("\n  ")}`);
  if (process.env.GITHUB_ACTIONS === "true") {
    for (const line of flaky) console.log(`::warning title=Flaky browser suite::${line}`);
  }
}
if (failures.length) {
  console.error(`❌ ${failures.length} of ${selected.length} browser suites failed:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(`✅ ${selected.length} browser suites ran against a live server, none skipped`);
