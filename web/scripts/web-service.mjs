#!/usr/bin/env node
// web-service.mjs — run the dashboard as a login service of the current user.
//
//   node web/scripts/web-service.mjs install [--dry-run]
//   node web/scripts/web-service.mjs prepare | uninstall | stop | restart | status
//
// macOS gets a launchd LaunchAgent, Linux a systemd user unit, Windows a shortcut in the Startup folder. All run `run` below,
// which installs dependencies and builds only when the lockfile, the Node runtime or the checkout changed (see
// src/lib/web-service-prepare.mjs) and then starts `server.mjs start`, so the
// loopback-only default bind and CALLBACK_WEB_ALLOWED_HOSTS behave exactly as they
// do for `npm start`.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOGIN_SHORTCUT, makeShortcut, npmCommand, OPENER, readShortcut, startMorning, startServer, stopServer, WIN, withFolders, words } from "../../engine/lib/computer.mjs";
import { walkTree } from "../../engine/lib/walk-tree.mjs";
import { getCallbackRoot } from "../../engine/path-resolver.mjs";
import {
  installService,
  restartService,
  serviceStatus,
  stopService,
  uninstallService,
} from "../src/lib/web-service-ops.mjs";
import {
  FAILURE_BACKOFF_MS,
  prepareService,
  sourceFingerprint,
  untrackedSignature,
  walkSignature,
} from "../src/lib/web-service-prepare.mjs";
import { carriedEnv, parseRunArgs, RESTART_SECONDS, runArgs } from "../src/lib/web-service.mjs";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webDir, "..");

const USAGE = `Usage: node web/scripts/web-service.mjs <command>

  install [--dry-run]  Install the dashboard as a login service and start it.
                       --dry-run prints the service definition and changes nothing.
  prepare              Install what the app needs and build it, if anything changed.
  uninstall            Stop and remove the service (keeps the log).
  stop                 Stop it until the next login or restart.
  restart              Restart it; rebuilds first if the code changed.
  status               Show the service's state.
`;

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr || result.error?.message || "",
  };
}

function context() {
  const logPath = path.join(getCallbackRoot(), "data", "web-service.log");
  return {
    platform: process.platform,
    home: os.homedir(),
    xdgConfigHome: process.env.XDG_CONFIG_HOME,
    uid: process.getuid?.(),
    isRoot: process.getuid?.() === 0,
    execPath: process.execPath,
    webDir,
    env: process.env,
    logPath,
    fs,
    run,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    out: (line) => console.log(line),
  };
}

// A service has a near-empty PATH; npm's `#!/usr/bin/env node` needs node on it. What npm downloads
// stays in this folder, as in setup.mjs, so removing Callback removes it.
const forNpm = (env) => ({ ...withFolders(env, [path.dirname(process.execPath)]), npm_config_cache: path.join(repoRoot, ".callback", "npm") });

// Install and build if anything changed. `run` does this at every start; setup.mjs does it once, before the first.
function prepare({ env, stdio, log }) {
  const git = (args) => {
    const result = spawnSync("git", ["-C", repoRoot, ...args], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
    return result.status === 0 ? result.stdout : null;
  };
  const runNpm = (args) => {
    const result = spawnSync(...npmCommand(...args), {
      cwd: webDir,
      env,
      stdio,
      windowsHide: true,
    });
    if (result.error) log(`could not run npm: ${result.error.message}`);
    return result.status;
  };
  prepareService({
    webDir,
    runtime: `${process.version} ${process.platform} ${process.arch}`,
    env,
    fs,
    fingerprint: () =>
      sourceFingerprint({
        git,
        walk: () => walkSignature({ fs, walkTree, repoRoot }),
        untracked: () => untrackedSignature({ fs, git, repoRoot }),
      }),
    runNpm,
    log,
  });
}

// Whether an install or update is going on, or was cut off, by a power cut say. The parts are then half there.
function unfinished() {
  try {
    return Boolean(JSON.parse(fs.readFileSync(path.join(repoRoot, ".callback", "setup.json"), "utf8")).by);
  } catch {
    return false; // never set up with setup.mjs
  }
}

// The service entry point. Not meant to be typed by hand: the service manager runs it.
async function runService(argv) {
  const env = forNpm({ ...process.env, ...parseRunArgs(argv) });

  // launchd and systemd keep what this writes.
  const stdio = ["ignore", "inherit", "inherit"];
  const log = (line) => process.stderr.write(`[${new Date().toISOString()}] Callback: ${line}\n`);
  // The service manager starts it again. Without one, it does that itself.
  const alone = process.env.CALLBACK_ALONE === "1";
  const end = (code) => {
    if (alone) startServer(argv);
    process.exit(code);
  };

  if (unfinished()) {
    log("an install or update did not finish. Waiting for it, or putting back the version before it.");
    // This file may be another version afterwards, so it is started afresh.
    if (spawnSync(process.execPath, [path.join(repoRoot, "setup.mjs"), "--put-back"], { env, stdio, windowsHide: true }).status === 0) end(0);
  }

  try {
    prepare({ env, stdio, log });
  } catch (err) {
    log(`${err.message}. Waiting ${FAILURE_BACKOFF_MS / 60000} minutes before exiting, so it is not retried at once.`);
    await new Promise((resolve) => setTimeout(resolve, FAILURE_BACKOFF_MS));
    end(1);
  }

  log("starting the dashboard");
  const child = spawn(process.execPath, [path.join(webDir, "server.mjs"), "start"], { cwd: webDir, env, stdio, windowsHide: true });
  let stopped = false;
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => { stopped = true; child.kill(signal) || process.exit(128 + os.constants.signals[signal]); });
  child.on("error", (err) => {
    log(`could not start the dashboard: ${err.message}`);
    process.exit(1);
  });
  // A signalled child reports a null code; 128+signal keeps a stop distinguishable from a crash.
  child.on("exit", (code, signal) => {
    const status = signal ? 128 + (os.constants.signals[signal] ?? 0) : (code ?? 1);
    if (stopped) process.exit(status);
    setTimeout(end, alone ? RESTART_SECONDS * 1000 : 0, status);
  });
  if (WIN) setInterval(() => { try { startMorning(); } catch (err) { log(`the morning run did not start: ${err.message}`); } }, 60_000);
}

/** Windows: a shortcut opens it at login, and `run` looks after it from then on. */
function onWindows(command, dryRun) {
  const installed = readShortcut(LOGIN_SHORTCUT);
  const carried = command === "restart" ? words(installed ?? "").slice(3) : runArgs("", carriedEnv(process.env)).slice(2);
  const args = [OPENER, "--quiet", ...carried];
  if (command === "status") {
    console.log(installed ?? "Not installed.");
    if (!installed) process.exitCode = 3;
  } else if (command === "install" && dryRun) {
    console.log(`# ${LOGIN_SHORTCUT}\n${args.join(" ")}`);
  } else {
    if (command === "uninstall") fs.rmSync(LOGIN_SHORTCUT, { force: true });
    if (command === "install") makeShortcut(LOGIN_SHORTCUT, args);
    stopServer();
    if (command === "install" || command === "restart") startServer(carried);
  }
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === "run") {
    await runService(rest);
  } else if (WIN && /^(?:install|uninstall|stop|restart|status)$/.test(command) && !rest.some((arg) => arg !== "--dry-run")) {
    onWindows(command, rest.includes("--dry-run"));
  } else if (command === "install") {
    const unknown = rest.filter((arg) => arg !== "--dry-run");
    if (unknown.length) throw Object.assign(new Error(`unknown argument: ${unknown[0]}`), { usage: true });
    await installService(context(), { dryRun: rest.includes("--dry-run") });
  } else if (command === "prepare" && !rest.length) {
    prepare({ env: forNpm(process.env), stdio: "inherit", log: (line) => console.log(line) });
  } else if (["uninstall", "stop", "restart", "status"].includes(command)) {
    if (rest.length) throw Object.assign(new Error(`unknown argument: ${rest[0]}`), { usage: true });
    const ctx = context();
    if (command === "uninstall") uninstallService(ctx);
    else if (command === "stop") await stopService(ctx);
    else if (command === "restart") restartService(ctx);
    else if (!serviceStatus(ctx)) process.exitCode = 3;
  } else if (command === "--help" || command === "-h") {
    process.stdout.write(USAGE);
  } else {
    process.stderr.write(USAGE);
    process.exit(2);
  }
} catch (err) {
  console.error(`web-service: ${err.message}`);
  if (err.usage) process.stderr.write(USAGE);
  process.exit(err.usage ? 2 : 1);
}
