import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  argsIn,
  CARRIED_ENV,
  RESTART_SECONDS,
  SERVICE,
  carriedEnv,
  definitionPath,
  parseRunArgs,
  renderLaunchdPlist,
  renderSystemdUnit,
  runArgs,
  stableNodePath,
} from "../../src/lib/web-service.mjs";

test("carriedEnv keeps only set variables, in the carried order", () => {
  const pairs = carriedEnv({
    PORT: "3917",
    CALLBACK_ROOT: "/data/root",
    CALLBACK_TRACKER: "",
    HOME: "/home/me",
    AWS_SECRET_ACCESS_KEY: "nope",
  });
  assert.deepEqual(pairs, [
    ["CALLBACK_ROOT", "/data/root"],
    ["PORT", "3917"],
  ]);
  assert.ok(CARRIED_ENV.includes("CALLBACK_WEB_ALLOWED_HOSTS"));
  assert.ok(CARRIED_ENV.includes("CALLBACK_CODE_ROOT"), "an isolated web runtime finds the engine scripts through it");
});

test("what starts at login knows the proxy and the folder for copies, but never a password in the address of a proxy", () => {
  const env = { HTTPS_PROXY: "http://proxy.example:8080", no_proxy: "localhost", CALLBACK_BACKUP_DIR: "/disk/copy", CALLBACK_TRUST_PROXY_EGRESS: "1" };
  assert.deepEqual(Object.fromEntries(carriedEnv(env)), env);
  assert.deepEqual(carriedEnv({ HTTPS_PROXY: "http://tara:secret@proxy.example:8080", https_proxy: "tara:secret@proxy.example:8080" }), []);
});

test("carriedEnv refuses a value that would not survive a plist and a unit", () => {
  for (const bad of ['a"b', "a\nb", "a\rb", "a\0b"]) {
    assert.throws(() => carriedEnv({ CALLBACK_ROOT: bad }), /CALLBACK_ROOT must not contain/);
  }
});

test("runArgs and parseRunArgs round-trip the carried environment", () => {
  const args = runArgs("/w/scripts/web-service.mjs", [["CALLBACK_ROOT", "/a b"], ["PORT", "1"]]);
  assert.deepEqual(args, [
    "/w/scripts/web-service.mjs",
    "run",
    "--env", "CALLBACK_ROOT=/a b",
    "--env", "PORT=1",
  ]);
  assert.deepEqual(parseRunArgs(args.slice(2)), { CALLBACK_ROOT: "/a b", PORT: "1" });
});

test("parseRunArgs keeps an equals sign inside the value", () => {
  assert.deepEqual(parseRunArgs(["--env", "CALLBACK_ROOT=/a=b"]), { CALLBACK_ROOT: "/a=b" });
});

test("parseRunArgs refuses a variable outside the allow-list and malformed arguments", () => {
  assert.throws(() => parseRunArgs(["--env", "NODE_OPTIONS=--inspect"]), /not a variable the service carries/);
  assert.throws(() => parseRunArgs(["--env", "PORT"]), /KEY=VALUE/);
  assert.throws(() => parseRunArgs(["--env"]), /KEY=VALUE/);
  assert.throws(() => parseRunArgs(["--port", "1"]), /unknown argument for run: --port/);
});

test("stableNodePath swaps a Homebrew Cellar path for the opt link when both are one binary", () => {
  const cellar = "/opt/homebrew/Cellar/node/26.12.1_1/bin/node";
  const opt = "/opt/homebrew/opt/node/bin/node";
  const fs = {
    exists: (p) => p === opt,
    realpath: (p) => (p === opt || p === cellar ? cellar : p),
  };
  assert.equal(stableNodePath(cellar, fs), opt);
});

test("stableNodePath keeps the real path when the opt link is missing, points elsewhere or throws", () => {
  const cellar = "/opt/homebrew/Cellar/node/26.12.1_1/bin/node";
  const opt = "/opt/homebrew/opt/node/bin/node";
  assert.equal(stableNodePath(cellar, { exists: () => false, realpath: (p) => p }), cellar);
  assert.equal(
    stableNodePath(cellar, { exists: () => true, realpath: (p) => (p === opt ? "/other/node" : p) }),
    cellar,
  );
  assert.equal(
    stableNodePath(cellar, { exists: () => true, realpath: () => { throw new Error("EACCES"); } }),
    cellar,
  );
});

test("stableNodePath leaves any other path alone", () => {
  const fs = { exists: () => true, realpath: (p) => p };
  assert.equal(stableNodePath("/usr/local/bin/node", fs), "/usr/local/bin/node");
  assert.equal(stableNodePath("C:\\Program Files\\nodejs\\node.exe", fs), "C:\\Program Files\\nodejs\\node.exe");
});

test("the launchd plist starts at load, restarts on exit and throttles the restarts", () => {
  const plist = renderLaunchdPlist({
    label: SERVICE.launchdLabel,
    node: "/opt/homebrew/opt/node/bin/node",
    args: ["/w/scripts/web-service.mjs", "run", "--env", "PORT=3917"],
    workDir: "/w",
    logPath: "/d/data/web-service.log",
  });
  assert.match(plist, /<key>Label<\/key>\s*<string>app\.callback\.web<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(plist, new RegExp(`<key>ThrottleInterval</key>\\s*<integer>${RESTART_SECONDS}</integer>`));
  assert.match(plist, /<key>WorkingDirectory<\/key>\s*<string>\/w<\/string>/);
  const argv = [...plist.matchAll(/^ {4}<string>(.*)<\/string>$/gm)].map((m) => m[1]);
  assert.deepEqual(argv, ["/opt/homebrew/opt/node/bin/node", "/w/scripts/web-service.mjs", "run", "--env", "PORT=3917"]);
  assert.equal(plist.split("/d/data/web-service.log").length - 1, 2, "stdout and stderr both go to the log");
});

test("the launchd plist escapes XML in paths", () => {
  const plist = renderLaunchdPlist({
    label: "x",
    node: "/n",
    args: ["/a & b/<c>"],
    workDir: "/w",
    logPath: "/l",
  });
  assert.ok(plist.includes("<string>/a &amp; b/&lt;c&gt;</string>"));
  assert.ok(!plist.includes("/a & b"));
});

test("the systemd unit restarts always, with the throttle, and wants default.target", () => {
  const unit = renderSystemdUnit({ node: "/usr/bin/node", args: ["/w/scripts/web-service.mjs", "run"], workDir: "/w" });
  assert.match(unit, /^\[Unit\]$/m);
  assert.match(unit, /^Type=simple$/m);
  assert.match(unit, /^WorkingDirectory=\/w$/m);
  assert.match(unit, /^ExecStart="\/usr\/bin\/node" "\/w\/scripts\/web-service\.mjs" "run"$/m);
  assert.match(unit, /^Restart=always$/m);
  assert.match(unit, new RegExp(`^RestartSec=${RESTART_SECONDS}$`, "m"));
  assert.match(unit, /^WantedBy=default\.target$/m);
});

test("the systemd unit neutralises quotes, backslashes, percent signs and dollar signs", () => {
  const unit = renderSystemdUnit({
    node: "/n",
    args: ['/p ath/a"b', "c\\d", "50%", "$HOME"],
    workDir: "/w%x",
  });
  assert.ok(unit.includes('ExecStart="/n" "/p ath/a\\"b" "c\\\\d" "50%%" "$$HOME"'), unit);
  assert.match(unit, /^WorkingDirectory=\/w%%x$/m);
});

// Assembled, because tests/absolute-paths.test.mjs bans a literal home-directory path in tracked files.
const MAC_HOME = ["", "Users", "me"].join("/");

test("definitionPath is the LaunchAgents plist, or the systemd user unit", () => {
  assert.equal(
    definitionPath({ platform: "darwin", home: MAC_HOME }),
    path.join(MAC_HOME, "Library", "LaunchAgents", "app.callback.web.plist"),
  );
  assert.equal(
    definitionPath({ platform: "linux", home: "/home/me" }),
    path.join("/home/me", ".config", "systemd", "user", "callback-web.service"),
  );
  assert.equal(
    definitionPath({ platform: "linux", home: "/home/me", xdgConfigHome: "/cfg" }),
    path.join("/cfg", "systemd", "user", "callback-web.service"),
  );
});

test("what a definition runs is read back as it was given, whatever is in its names", () => {
  const args = runArgs("/home/tara/100% $mine & <co>/web/scripts/web-service.mjs", carriedEnv({ CALLBACK_ROOT: "/data/a b\\c", CALLBACK_BACKUP_DIR: "/data/Zoë's old Mac", PORT: "3100" }));
  const [node, workDir] = ["/opt/n/bin/node", "/w"];
  assert.deepEqual(argsIn(renderLaunchdPlist({ label: "l", node, args, workDir, logPath: "/l" })), args);
  assert.deepEqual(argsIn(renderSystemdUnit({ node, args, workDir })), args);
  assert.deepEqual(argsIn(""), []);
});
