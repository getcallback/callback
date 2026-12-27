// web-service-ops.mjs — install, uninstall, stop, restart and status of the dashboard as a
// login service, on macOS (launchd) and Linux (systemd --user).
//
// Every OS access arrives in `ctx`, so web/tests/lib/web-service-ops.test.mjs drives
// both platforms from one machine with a recording `run`. The definitions
// themselves are in web-service.mjs.
//
// ctx: {
//   platform, home, xdgConfigHome, uid, isRoot, execPath, webDir, env, logPath,
//   fs, run(command, args) -> { status, stdout, stderr }, sleep(ms), out(line)
// }

import path from "node:path";
import {
  SERVICE,
  carriedEnv,
  definitionPath,
  renderLaunchdPlist,
  renderSystemdUnit,
  runArgs,
  stableNodePath,
} from "./web-service.mjs";

const PLATFORMS = ["darwin", "linux"];

function unsupported(platform) {
  return new Error(`unsupported platform: ${platform} (macOS and Linux are supported)`);
}

function describe(result) {
  return (result.stderr || result.stdout || `exit ${result.status}`).trim();
}

/** Everything install needs to know, computed without touching anything. */
function plan(ctx) {
  const { platform, webDir, fs, env } = ctx;
  if (!PLATFORMS.includes(platform)) throw unsupported(platform);
  if (ctx.isRoot) throw new Error("must not run as root: the service belongs to the current user");

  const runner = path.join(webDir, "scripts", "web-service.mjs");
  if (!fs.existsSync(runner)) throw new Error(`runner not found: ${runner}`);
  if (!fs.existsSync(path.join(webDir, "package-lock.json"))) {
    throw new Error(`package-lock.json not found in ${webDir}: the service installs with npm ci`);
  }

  const node = stableNodePath(ctx.execPath, {
    exists: (p) => fs.existsSync(p),
    realpath: (p) => fs.realpathSync(p),
  });
  const args = runArgs(runner, carriedEnv(env));
  const file = definitionPath({ platform, home: ctx.home, xdgConfigHome: ctx.xdgConfigHome });

  const text =
    platform === "darwin"
      ? renderLaunchdPlist({ label: SERVICE.launchdLabel, node, args, workDir: webDir, logPath: ctx.logPath })
      : renderSystemdUnit({ node, args, workDir: webDir });
  return { file, text };
}

/**
 * Install the service for the current user and start it. Re-running replaces the
 * previous definition. With `dryRun`, prints the definition and changes nothing.
 */
export async function installService(ctx, { dryRun = false } = {}) {
  const { platform, fs, out } = ctx;
  const { file, text } = plan(ctx);

  if (dryRun) {
    out(`# ${file}`);
    out(text);
    return { file, text, installed: false };
  }

  fs.mkdirSync(path.dirname(ctx.logPath), { recursive: true });

  if (platform === "darwin") await installLaunchd(ctx, file, text);
  else installSystemd(ctx, file, text);
  return { file, text, installed: true };
}

async function installLaunchd(ctx, file, text) {
  const { fs, run, out, sleep } = ctx;
  const label = SERVICE.launchdLabel;
  const domain = `gui/${ctx.uid}`;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  const previous = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  fs.writeFileSync(file, text);

  run("launchctl", ["bootout", `${domain}/${label}`]); // not loaded yet is fine
  // bootout can return before launchd drops the old job, so bootstrap is retried briefly.
  let result;
  for (let attempt = 1; attempt <= 5; attempt++) {
    result = run("launchctl", ["bootstrap", domain, file]);
    if (result.status === 0) break;
    if (attempt < 5) await sleep(1000);
  }
  if (result.status !== 0) {
    if (previous === null) {
      fs.rmSync(file, { force: true });
    } else {
      fs.writeFileSync(file, previous);
      run("launchctl", ["bootstrap", domain, file]);
    }
    throw new Error(`launchctl bootstrap failed (a logged-in GUI session is required): ${describe(result)}`);
  }
  out(`Installed ${label} (launchd). It starts at login and restarts if it exits.`);
  out(`Logs: ${ctx.logPath}`);
}

function installSystemd(ctx, file, text) {
  const { fs, run, out } = ctx;
  const unit = SERVICE.systemdUnit;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  for (const args of [["daemon-reload"], ["enable", unit], ["restart", unit]]) {
    const result = run("systemctl", ["--user", ...args]);
    if (result.status !== 0) {
      throw new Error(
        `systemctl --user ${args.join(" ")} failed: ${describe(result)}\n` +
          "A systemd user session is required: log in normally (su and sudo do not start one).",
      );
    }
  }
  out(`Installed ${unit} (systemd --user). It starts at login and restarts if it exits.`);
  out(`Logs: journalctl --user -u ${unit}`);
  out('To start it at boot instead of at login, run once: loginctl enable-linger "$USER"');
}

// A stop command may fail because there was nothing to stop; any other failure means the
// service may still be running, so the definition must stay for another attempt.
function stoppedOrAbsent(result, absentCodes, absentText) {
  return result.status === 0 || absentCodes.includes(result.status) || absentText.test(`${result.stderr}\n${result.stdout}`);
}

/** Stop and remove the service. Keeps the log. */
export function uninstallService(ctx) {
  const { platform, fs, run, out } = ctx;
  if (!PLATFORMS.includes(platform)) throw unsupported(platform);
  const file = definitionPath({ platform, home: ctx.home, xdgConfigHome: ctx.xdgConfigHome });

  if (platform === "darwin") {
    const existed = fs.existsSync(file);
    const stopped = run("launchctl", ["bootout", `gui/${ctx.uid}/${SERVICE.launchdLabel}`]);
    if (!stoppedOrAbsent(stopped, [3, 113], /no such process|could not find|not found|not loaded/i)) {
      throw new Error(`launchctl bootout failed, so the definition was kept: ${describe(stopped)}`);
    }
    fs.rmSync(file, { force: true });
    out(existed ? `Removed ${SERVICE.launchdLabel}.` : `${SERVICE.launchdLabel} is not installed.`);
  } else {
    const existed = fs.existsSync(file);
    const stopped = run("systemctl", ["--user", "disable", "--now", SERVICE.systemdUnit]);
    if (!stoppedOrAbsent(stopped, [], /does not exist|not found|not loaded|no such file/i)) {
      throw new Error(`systemctl disable failed, so the unit was kept: ${describe(stopped)}`);
    }
    fs.rmSync(file, { force: true });
    if (existed) run("systemctl", ["--user", "daemon-reload"]);
    out(existed ? `Removed ${SERVICE.systemdUnit}.` : `${SERVICE.systemdUnit} is not installed.`);
  }
}

/** Stop it for now, and wait until it has. The definition stays, so the next login or a restart brings it back. */
export async function stopService(ctx) {
  const { platform, run, sleep } = ctx;
  if (!PLATFORMS.includes(platform)) throw unsupported(platform);
  if (platform === "linux") {
    run("systemctl", ["--user", "stop", SERVICE.systemdUnit]);
    return;
  }
  const job = `gui/${ctx.uid}/${SERVICE.launchdLabel}`;
  run("launchctl", ["bootout", job]);
  // bootout can return while the job is still ending. launchd kills it after 20 seconds.
  for (let i = 0; i < 25 && run("launchctl", ["print", job]).status === 0; i++) await sleep(1000);
}

/**
 * Restart the service, which re-runs the install and build check: this is how a
 * `git pull` reaches the running dashboard. One that was stopped is started.
 */
export function restartService(ctx) {
  const { platform, fs, run, out } = ctx;
  if (!PLATFORMS.includes(platform)) throw unsupported(platform);

  let result;
  if (platform === "darwin") {
    result = run("launchctl", ["kickstart", "-k", `gui/${ctx.uid}/${SERVICE.launchdLabel}`]);
    // launchd forgets a job that was stopped, and its definition brings it back.
    const file = definitionPath({ platform, home: ctx.home });
    if (result.status !== 0 && fs.existsSync(file)) result = run("launchctl", ["bootstrap", `gui/${ctx.uid}`, file]);
  } else {
    result = run("systemctl", ["--user", "restart", SERVICE.systemdUnit]);
  }
  if (result.status !== 0) throw new Error(`restart failed (is the service installed?): ${describe(result)}`);
  out("Restarted. If the code changed since the last start, it is rebuilding first.");
}

/** Print the platform's own account of the service. Returns whether it is installed. */
export function serviceStatus(ctx) {
  const { platform, run, out } = ctx;
  if (!PLATFORMS.includes(platform)) throw unsupported(platform);

  let result;
  let absent;
  if (platform === "darwin") {
    result = run("launchctl", ["print", `gui/${ctx.uid}/${SERVICE.launchdLabel}`]);
    absent = result.status === 113 || /could not find|not found/i.test(result.stderr);
  } else {
    result = run("systemctl", ["--user", "status", "--no-pager", SERVICE.systemdUnit]);
    // status exits 3 for a unit that exists but is inactive; only "not found" (4) means absent.
    if (result.status === 3) result = { ...result, status: 0 };
    absent = result.status === 4 || /could not be found|not-found/i.test(result.stderr);
  }
  if (result.status !== 0) {
    if (!absent) throw new Error(`could not query the service: ${describe(result)}`);
    out("Not installed.");
    return false;
  }
  out(result.stdout.trimEnd());
  out(`Logs: ${platform === "linux" ? `journalctl --user -u ${SERVICE.systemdUnit}` : ctx.logPath}`);
  return true;
}
