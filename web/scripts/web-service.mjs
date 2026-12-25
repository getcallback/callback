#!/usr/bin/env node
// web-service.mjs — run the dashboard as a login service of the current user.
//
//   node web/scripts/web-service.mjs install [--dry-run]
//   node web/scripts/web-service.mjs prepare | uninstall | restart | status
//
// macOS gets a launchd LaunchAgent, Linux a systemd user unit. Both run `run` below,
// which installs dependencies and builds only when the lockfile, the Node runtime or the checkout changed (see
// src/lib/web-service-prepare.mjs) and then starts `server.mjs start`, so the
// loopback-only default bind and CALLBACK_WEB_ALLOWED_HOSTS behave exactly as they
// do for `npm start`.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkTree } from "../../engine/lib/walk-tree.mjs";
import { getCallbackRoot } from "../../engine/path-resolver.mjs";
import {
  installService,
  restartService,
  serviceStatus,
  uninstallService,
} from "../src/lib/web-service-ops.mjs";
import {
  FAILURE_BACKOFF_MS,
  prepareService,
  sourceFingerprint,
  untrackedSignature,
  walkSignature,
} from "../src/lib/web-service-prepare.mjs";
import { parseRunArgs } from "../src/lib/web-service.mjs";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webDir, "..");

const USAGE = `Usage: node web/scripts/web-service.mjs <command>

  install [--dry-run]  Install the dashboard as a login service and start it.
                       --dry-run prints the service definition and changes nothing.
  prepare              Install what the app needs and build it, if anything changed.
  uninstall            Stop and remove the service (keeps the log).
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
function forNpm(env) {
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  return { ...env, npm_config_cache: path.join(repoRoot, ".callback", "npm"), [pathKey]: [path.dirname(process.execPath), env[pathKey]].filter(Boolean).join(path.delimiter) };
}

// Install and build if anything changed. `run` does this at every start; setup.mjs does it once, before the first.
function prepare({ env, stdio, log }) {
  const git = (args) => {
    const result = spawnSync("git", ["-C", repoRoot, ...args], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    return result.status === 0 ? result.stdout : null;
  };
  const runNpm = (args) => {
    const result = spawnSync("npm", args, {
      cwd: webDir,
      env,
      stdio,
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

  if (unfinished()) {
    log("an install or update did not finish. Waiting for it, or putting back the version before it.");
    // This file may be another version afterwards, so the service manager starts it afresh.
    if (spawnSync(process.execPath, [path.join(repoRoot, "setup.mjs"), "--put-back"], { env, stdio }).status === 0) process.exit(0);
  }

  try {
    prepare({ env, stdio, log });
  } catch (err) {
    log(`${err.message}. Waiting ${FAILURE_BACKOFF_MS / 60000} minutes before exiting, so it is not retried at once.`);
    await new Promise((resolve) => setTimeout(resolve, FAILURE_BACKOFF_MS));
    process.exit(1);
  }

  log("starting the dashboard");
  const child = spawn(process.execPath, [path.join(webDir, "server.mjs"), "start"], { cwd: webDir, env, stdio });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  child.on("error", (err) => {
    log(`could not start the dashboard: ${err.message}`);
    process.exit(1);
  });
  // The service manager starts it again. A signalled child reports a null code; 128+signal keeps a stop distinguishable from a crash.
  child.on("exit", (code, signal) => process.exit(signal ? 128 + (os.constants.signals[signal] ?? 0) : (code ?? 1)));
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === "run") {
    await runService(rest);
  } else if (command === "install") {
    const unknown = rest.filter((arg) => arg !== "--dry-run");
    if (unknown.length) throw Object.assign(new Error(`unknown argument: ${unknown[0]}`), { usage: true });
    await installService(context(), { dryRun: rest.includes("--dry-run") });
  } else if (command === "prepare" && !rest.length) {
    prepare({ env: forNpm(process.env), stdio: "inherit", log: (line) => console.log(line) });
  } else if (command === "uninstall" || command === "restart" || command === "status") {
    if (rest.length) throw Object.assign(new Error(`unknown argument: ${rest[0]}`), { usage: true });
    const ctx = context();
    if (command === "uninstall") uninstallService(ctx);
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
