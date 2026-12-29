// web-service.mjs: what the system is told when the dashboard is installed as a login service (launchd, systemd --user).
// Nothing here touches a file or a process: web-service-ops.mjs installs, web-service-prepare.mjs builds.

import path from "node:path";

export const SERVICE = Object.freeze({
  launchdLabel: "app.callback.web",
  systemdUnit: "callback-web.service",
});

// Without a pause, a broken build would be restarted again and again.
export const RESTART_SECONDS = 30;

// A service starts with a near-empty environment, so what the person set when installing (a data root, a port) would be
// lost, and the dashboard would read another folder than the command line. parseRunArgs() lets nothing else through.
export const CARRIED_ENV = Object.freeze([
  "CALLBACK_ROOT",
  "CALLBACK_DATA_DIR",
  "CALLBACK_TRACKER",
  "CALLBACK_PROFILE",
  "CALLBACK_CODE_ROOT",
  "CALLBACK_WEB_ALLOWED_HOSTS",
  "CALLBACK_BACKUP_DIR",
  "CALLBACK_TRUST_PROXY_EGRESS",
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
  "NO_PROXY",
  "no_proxy",
  "PORT",
]);

/** Whether a terminal says that nothing goes through a proxy. @param {Record<string, string | undefined>} env */
const noProxy = (env) => (env.NO_PROXY ?? env.no_proxy) === "*";

/**
 * The carried variables that are set in `env`, in CARRIED_ENV order. A line break, a NUL or a double quote is refused:
 * the value has to survive a plist and a systemd unit.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {Array<[string, string]>}
 */
export function carriedEnv(env) {
  const pairs = [];
  for (const key of CARRIED_ENV) {
    const value = env[key];
    if (value === undefined || value === "") continue;
    if (/_proxy$/i.test(key) && (noProxy(env) || value.includes("@"))) continue; // a password, and every account on the computer can read what a program was started with
    if (/[\r\n\0"]/.test(value)) {
      throw new Error(`${key} must not contain a line break or a double quote`);
    }
    pairs.push([key, value]);
  }
  return pairs;
}

/**
 * The arguments after `node` for the service process.
 *
 * @param {string} runner  absolute path to web/scripts/web-service.mjs
 * @param {Array<[string, string]>} env
 */
export function runArgs(runner, env) {
  const args = [runner, "run"];
  for (const [key, value] of env) args.push("--env", `${key}=${value}`);
  return args;
}

/**
 * Parse the `--env` arguments of the `run` command.
 *
 * @param {string[]} argv  everything after `run`
 * @returns {Record<string, string>}
 */
export function parseRunArgs(argv) {
  const env = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--env") {
      const pair = argv[++i];
      const eq = pair === undefined ? -1 : pair.indexOf("=");
      if (eq < 1) throw new Error("--env needs KEY=VALUE");
      const key = pair.slice(0, eq);
      if (!CARRIED_ENV.includes(key)) throw new Error(`--env ${key} is not a variable the service carries`);
      env[key] = pair.slice(eq + 1);
    } else {
      throw new Error(`unknown argument for run: ${arg}`);
    }
  }
  return env;
}

/**
 * The node binary to write into the service definition. A Homebrew path names its version (.../Cellar/node/26.12.1_1/...)
 * and `brew upgrade` deletes that folder, so use the link in .../opt/node when it points at the same binary.
 *
 * @param {string} execPath  process.execPath, because the `node` of a version manager may not survive a reboot
 * @param {{ exists: (p: string) => boolean, realpath: (p: string) => string }} fs
 */
export function stableNodePath(execPath, { exists, realpath }) {
  const match = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(execPath);
  if (!match) return execPath;
  const [, prefix, formula] = match;
  const stable = `${prefix}/opt/${formula}/bin/node`;
  try {
    if (exists(stable) && realpath(stable) === realpath(execPath)) return stable;
  } catch {
    // An unreadable link: the real path still works today.
  }
  return execPath;
}

const xmlEscape = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The launchd LaunchAgent. ThrottleInterval spaces the restarts out. */
export function renderLaunchdPlist({ label, node, args, workDir, logPath }) {
  const argv = [node, ...args].map((arg) => `    <string>${xmlEscape(arg)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(label)}</string>
  <key>ProgramArguments</key>
  <array>
${argv}
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(workDir)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>${RESTART_SECONDS}</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(logPath)}</string>
</dict>
</plist>
`;
}

// systemd splits ExecStart on whitespace, honours C-style quoting, and expands %specifiers and $variables.
export const systemdQuote = (s) =>
  `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;

/** The systemd user unit. Its output goes to the journal: `journalctl --user -u callback-web`. */
export function renderSystemdUnit({ node, args, workDir }) {
  const exec = [node, ...args].map(systemdQuote).join(" ");
  return `[Unit]
Description=Callback (loopback only unless CALLBACK_WEB_ALLOWED_HOSTS is set)

[Service]
Type=simple
WorkingDirectory=${String(workDir).replace(/%/g, "%%")}
ExecStart=${exec}
Restart=always
RestartSec=${RESTART_SECONDS}

[Install]
WantedBy=default.target
`;
}

/** What a definition runs after Node, read back from its text: the script, and what it is given. */
export function argsIn(definition) {
  const [, list] = definition.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/) ?? [];
  if (list !== undefined) {
    const words = [...list.matchAll(/<string>([^<]*)<\/string>/g)].slice(1);
    return words.map(([, word]) => word.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&"));
  }
  const [, line = ""] = definition.match(/^ExecStart=(.*)$/m) ?? [];
  const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"/g)].slice(1);
  return words.map(([, word]) => word.replace(/%%/g, "%").replace(/\$(\$)/g, "$1").replace(/\\(.)/g, "$1"));
}

/** Where each platform keeps the definition the installer writes. */
export function definitionPath({ platform, home, xdgConfigHome }) {
  if (platform === "darwin") return path.join(home, "Library", "LaunchAgents", `${SERVICE.launchdLabel}.plist`);
  return path.join(xdgConfigHome || path.join(home, ".config"), "systemd", "user", SERVICE.systemdUnit);
}
