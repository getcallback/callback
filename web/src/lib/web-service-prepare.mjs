// Installs the dependencies and builds before the login service starts, but only when something changed: both together take
// minutes, and the service starts after every reboot and crash.
//
// Each step leaves a stamp in the folder that its own command empties first, so one that was cut off leaves none and runs again.
// The build depends on the whole checkout, because the app imports from engine/ and agent/.

import crypto from "node:crypto";
import path from "node:path";

// A service manager that restarts on exit then retries every few minutes, not every RESTART_SECONDS.
export const FAILURE_BACKOFF_MS = 5 * 60 * 1000;

const INSTALL_STAMP = path.join("node_modules", ".callback-service-install");
const BUILD_STAMP = ".callback-service-build";

export class PrepareError extends Error {
  constructor(step, status) {
    super(`${step} failed (exit ${status ?? "unknown"})`);
    this.name = "PrepareError";
    this.step = step;
    this.status = status;
  }
}

function digest(...parts) {
  const hash = crypto.createHash("sha256");
  for (const part of parts) {
    hash.update(String(part));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/**
 * A fingerprint of the checkout, from git. A downloaded archive has none, so there `walk` stands in.
 *
 * @param {{ git: (args: string[]) => string | null, walk: () => string }} deps
 *   git: stdout of `git <args>`, or null when it is not a repository or git is missing
 */
export function sourceFingerprint({ git, walk, untracked = () => "" }) {
  const head = git(["rev-parse", "HEAD"]);
  if (head === null) return digest("files", walk());
  // `status` names a file that is not tracked but not what is in it, and `diff HEAD` skips it.
  return digest("git", head.trim(), git(["status", "--porcelain"]) ?? "", git(["diff", "HEAD"]) ?? "", untracked());
}

/**
 * Paths, sizes and times of web/ and engine/. The person's own folders are left out, so a scan cannot cause a build.
 *
 * @param {object} input
 * @param {typeof import("node:fs")} input.fs
 * @param {(root: string, options: { skip: (entry: import("node:fs").Dirent) => boolean }) => string[]} input.walkTree
 *   from engine/lib/walk-tree.mjs: it does not go into a nested checkout, and tests/walk-tree.test.mjs allows no other walk
 * @param {string} input.repoRoot
 */
export function walkSignature({ fs, walkTree, repoRoot }) {
  const skip = (entry) => entry.isDirectory() && (entry.name === "node_modules" || entry.name.startsWith(".next"));
  const files = [];
  for (const dir of ["web", "engine"]) {
    const abs = path.join(repoRoot, dir);
    if (fs.existsSync(abs)) files.push(...walkTree(abs, { skip }));
  }
  return files
    .map((file) => {
      const stat = fs.statSync(file);
      return `${path.relative(repoRoot, file).split(path.sep).join("/")}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
    })
    .sort()
    .join("\n");
}

/** @param {{ fs: typeof import("node:fs"), git: (args: string[]) => string | null, repoRoot: string }} input */
export function untrackedSignature({ fs, git, repoRoot }) {
  const listed = git(["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!listed) return "";
  return listed
    .split("\0")
    .filter(Boolean)
    .sort()
    .map((rel) => {
      try {
        const stat = fs.statSync(path.join(repoRoot, rel));
        return `${rel}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
      } catch {
        return `${rel}:gone`;
      }
    })
    .join("\n");
}

function readStamp(fs, file) {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

function writeStamp(fs, file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${value}\n`);
}

/**
 * @param {object} input
 * @param {string} input.webDir
 * @param {string} input.runtime  node version, platform and architecture in one string
 * @param {Record<string, string | undefined>} input.env  BUILD_DIST moves the build directory
 * @param {typeof import("node:fs")} input.fs
 * @param {() => string} input.fingerprint
 * @param {(args: string[]) => number | null} input.runNpm  runs npm in webDir and returns its exit status
 * @param {(line: string) => void} input.log
 * @returns {{ installed: boolean, built: boolean }}
 * @throws {PrepareError} when npm exits non-zero
 */
export function prepareService({ webDir, runtime, env, fs, fingerprint, runNpm, log }) {
  const lockfile = fs.readFileSync(path.join(webDir, "package-lock.json"), "utf8");
  const installKey = digest("install", lockfile, runtime);
  const buildKey = digest("build", installKey, fingerprint());
  const distDir = path.resolve(webDir, env.BUILD_DIST || ".next");
  const installStamp = path.join(webDir, INSTALL_STAMP);
  const buildStamp = path.join(distDir, BUILD_STAMP);

  const step = (name, args) => {
    const status = runNpm(args);
    if (status !== 0) throw new PrepareError(name, status);
  };

  let installed = false;
  if (readStamp(fs, installStamp) !== installKey || !fs.existsSync(path.join(webDir, "node_modules"))) {
    log("Installing dependencies (npm ci)...");
    step("npm ci", ["ci"]);
    writeStamp(fs, installStamp, installKey);
    installed = true;
  }

  let built = false;
  if (installed || readStamp(fs, buildStamp) !== buildKey || !fs.existsSync(path.join(distDir, "BUILD_ID"))) {
    log("Building (npm run build)...");
    step("npm run build", ["run", "build"]);
    writeStamp(fs, buildStamp, buildKey);
    built = true;
  }

  if (!installed && !built) log("Dependencies and build are up to date.");
  return { installed, built };
}
