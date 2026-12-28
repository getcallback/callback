// Which browser Playwright starts. The first that applies:
//   1. The caller chose one (executablePath or channel).
//   2. PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, from the shell or the .env of the data root.
//   3. With CALLBACK_BROWSER_AUTODETECT, the first installed Brave, Chrome, Edge or Chromium: for a computer
//      whose system is too old for the browser of Playwright.
//   4. For a page from outside, the installed Google Chrome, unless PLAYWRIGHT_BROWSERS_PATH names other browsers.
//   5. The Chromium that comes with Playwright.
//
// Step 4 is for safety: Google updates the installed Chrome within hours, and Playwright's own build gets no fixes.
// Such a page also runs in Chromium's sandbox, which Playwright leaves off. CALLBACK_BROWSER_SANDBOX=off turns it off.
//
// The person's own files (`localContentOnly`) skip step 4, so a PDF does not depend on the installed browser.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, posix, resolve as resolvePath } from 'node:path';
import { parseEnv } from 'node:util';
import { getCallbackRoot } from '../path-resolver.mjs';

// Brave first: it is the most likely to still have builds for an old system.
const CANDIDATES = {
  darwin: [
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/brave-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ],
};

const EXECUTABLE_ENV = 'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH';
const AUTODETECT_ENV = 'CALLBACK_BROWSER_AUTODETECT';
export const SANDBOX_ENV = 'CALLBACK_BROWSER_SANDBOX';
const TRUTHY = new Set(['1', 'true', 'yes', 'on']);
const FALSY = new Set(['0', 'false', 'no', 'off']);

// Parsed, not applied to process.env, so a value here never hides one from the shell.
let __envFileCache = new Map(); // project root -> parsed object (possibly {})
function envFile(projectRoot = getCallbackRoot()) {
  if (__envFileCache.has(projectRoot)) return __envFileCache.get(projectRoot);
  let parsed = {};
  try {
    const contents = readFileSync(join(projectRoot, '.env'), 'utf8');
    // Node 22.13 can keep a comment at the end of the last line when no line break follows.
    parsed = parseEnv(contents.endsWith('\n') ? contents : `${contents}\n`);
  } catch {
    // no .env, or one that cannot be read
  }
  __envFileCache.set(projectRoot, parsed);
  return parsed;
}

// The shell first, then the .env. An empty value in the shell counts as "off", so a test can switch off what the .env sets.
function settingWithSource(name, projectRoot, processEnv = process.env) {
  if (Object.prototype.hasOwnProperty.call(processEnv, name)) {
    const value = processEnv[name];
    return {
      value: value != null && value.trim() !== '' ? value.trim() : null,
      source: 'shell',
    };
  }
  const fromFile = envFile(projectRoot)[name];
  return {
    value: fromFile != null && fromFile.trim() !== '' ? fromFile.trim() : null,
    source: 'file',
  };
}

function setting(name, projectRoot, processEnv) {
  return settingWithSource(name, projectRoot, processEnv).value;
}

/**
 * The browser that a setting names, or null for the Chromium of Playwright.
 *
 * @param {{
 *   platform?: string,
 *   pathExists?: (path: string) => boolean,
 *   projectRoot?: string,
 *   processEnv?: Record<string, string | undefined>,
 * }} [probe] - For tests.
 * @returns {{ path: string, source: 'env' | 'auto' } | null}
 */
export function resolveBrowserExecutable({
  platform = process.platform,
  pathExists = existsSync,
  projectRoot = getCallbackRoot(),
  processEnv = process.env,
} = {}) {
  const explicit = settingWithSource(EXECUTABLE_ENV, projectRoot, processEnv);
  if (explicit.value) {
    // A relative path in the .env starts at the data root, one from the shell at the current directory.
    const path = explicit.source === 'file' && !isAbsolute(explicit.value)
      ? resolvePath(projectRoot, explicit.value)
      : explicit.value;
    return { path, source: 'env' };
  }

  if (TRUTHY.has(String(setting(AUTODETECT_ENV, projectRoot, processEnv) ?? '').toLowerCase())) {
    const candidate = (CANDIDATES[platform] || []).find(p => pathExists(p));
    if (candidate) return { path: candidate, source: 'auto' };
  }
  return null;
}

// Google Chrome only, because step 4 counts on its updater.
function systemChromeCandidates(platform, home) {
  if (platform === 'darwin') {
    const app = 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    return [`/${app}`, ...(home ? [posix.join(home, app)] : [])];
  }
  if (platform === 'linux') return ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
  return [];
}

/**
 * The browser for a page from outside, or null for the Chromium of Playwright.
 * `browsersPath` comes from the real environment, because Playwright reads it there too.
 *
 * @param {{
 *   platform?: string,
 *   pathExists?: (path: string) => boolean,
 *   projectRoot?: string,
 *   processEnv?: Record<string, string | undefined>,
 *   browsersPath?: string,
 *   homeDir?: string,
 * }} [probe] - For tests.
 * @returns {{ path: string, source: 'env' | 'auto' | 'system' } | null}
 */
export function remotePageBrowser(probe = {}) {
  const found = resolveBrowserExecutable(probe);
  if (found) return found;
  const {
    platform = process.platform,
    pathExists = existsSync,
    browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH,
    homeDir = homedir(),
  } = probe;
  if (browsersPath) return null;
  const chrome = systemChromeCandidates(platform, homeDir).find(p => pathExists(p));
  return chrome ? { path: chrome, source: 'system' } : null;
}

// Where a channel's browser is on Linux, to look for its sandbox helper.
const LINUX_CHANNEL_EXECUTABLE = { chrome: '/opt/google/chrome/chrome' };

// Without user namespaces, Chromium needs the helper chrome-sandbox next to its binary, owned by root with the setuid bit.
// Google's packages have it, Playwright's build does not. realpath first: /usr/bin/google-chrome is a link to /opt.
function hasSetuidSandboxHelper(executablePath, realpath, stat) {
  try {
    const helper = stat(posix.join(posix.dirname(realpath(executablePath)), 'chrome-sandbox'));
    return helper.uid === 0 && (helper.mode & 0o4000) !== 0;
  } catch {
    return false;
  }
}

// Asked once per process. Keyed on `spawn`, so a test with its own gets its own answer.
const userNamespaceCache = new WeakMap();
function canCreateUserNamespace(spawn) {
  if (!userNamespaceCache.has(spawn)) {
    const namespace = spawn('unshare', ['--user', '--map-root-user', 'true'], { stdio: 'ignore', timeout: 2000 });
    userNamespaceCache.set(spawn, namespace.status === 0);
  }
  return userNamespaceCache.get(spawn);
}

/**
 * Whether Chromium's sandbox can start. On Linux not as root, and only with the setuid helper or a user namespace, which
 * AppArmor, the kernel or a container can forbid: making one is the only sure test. Without a clear yes it stays off,
 * because a failed start would stop everything that needs a browser.
 *
 * @param {{
 *   platform?: string,
 *   getuid?: () => number,
 *   spawn?: typeof spawnSync,
 *   executablePath?: string,
 *   channel?: string,
 *   realpath?: (path: string) => string,
 *   stat?: (path: string) => { uid: number, mode: number },
 *   projectRoot?: string,
 *   processEnv?: Record<string, string | undefined>,
 * }} [probe] - The browser that will start (neither: Playwright's own), and the rest for tests.
 * @returns {{ enabled: true, reason: null } | { enabled: false, reason: 'disabled' | 'root' | 'user-namespaces' }}
 */
export function chromiumSandboxStatus({
  platform = process.platform,
  getuid = process.getuid,
  spawn = spawnSync,
  executablePath,
  channel,
  realpath = realpathSync,
  stat = statSync,
  projectRoot,
  processEnv,
} = {}) {
  if (FALSY.has(String(setting(SANDBOX_ENV, projectRoot, processEnv) ?? '').toLowerCase())) {
    return { enabled: false, reason: 'disabled' };
  }
  if (platform !== 'linux') return { enabled: true, reason: null };
  if (getuid?.() === 0) return { enabled: false, reason: 'root' };
  const browser = executablePath ?? LINUX_CHANNEL_EXECUTABLE[channel];
  if (browser && hasSetuidSandboxHelper(browser, realpath, stat)) return { enabled: true, reason: null };
  return canCreateUserNamespace(spawn) ? { enabled: true, reason: null } : { enabled: false, reason: 'user-namespaces' };
}

/**
 * The --window-position flag from CALLBACK_BROWSER_WINDOW_POSITION ("x,y"), or null. It keeps the window off the screen
 * the person works on. macOS moves a window without a display back to the main one.
 *
 * @param {{ projectRoot?: string, processEnv?: Record<string, string | undefined> }} [probe]
 * @returns {string | null}
 */
export function windowPositionArg({ projectRoot, processEnv } = {}) {
  const value = setting('CALLBACK_BROWSER_WINDOW_POSITION', projectRoot, processEnv);
  const match = value == null ? null : /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(value);
  return match ? `--window-position=${match[1]},${match[2]}` : null;
}

/**
 * `args` with the window position of the setting instead of its own.
 *
 * @param {string[]} [args]
 * @param {{ projectRoot?: string, processEnv?: Record<string, string | undefined> }} [probe]
 * @returns {string[]}
 */
export function withWindowPosition(args = [], probe = {}) {
  const position = windowPositionArg(probe);
  if (!position) return args;
  return [...args.filter((arg) => !String(arg).startsWith('--window-position=')), position];
}

/**
 * Playwright's launch options for a page from outside: the sandbox where it can start, and the browser of
 * remotePageBrowser(). What the caller chose stays. With `localContentOnly` only the settings apply.
 *
 * @template {Record<string, any>} T
 * @param {T} [base] - e.g. { headless: true }
 * @param {{ platform?: string, pathExists?: (path: string) => boolean, projectRoot?: string, processEnv?: Record<string, string | undefined>, browsersPath?: string, homeDir?: string, getuid?: () => number, spawn?: typeof spawnSync, realpath?: (path: string) => string, stat?: (path: string) => { uid: number, mode: number }, localContentOnly?: boolean }} [probe]
 * @returns {T | (T & { executablePath: string })}
 */
export function browserLaunchOptions(base = /** @type {any} */ ({}), probe = {}) {
  const callerPicked = Boolean(base?.executablePath || base?.channel);
  if (probe.localContentOnly) {
    const found = callerPicked ? null : resolveBrowserExecutable(probe);
    return found ? { ...base, executablePath: found.path } : base;
  }
  const found = callerPicked ? null : remotePageBrowser(probe);
  const options = found ? { ...base, executablePath: found.path } : base;
  // Asked about the browser that will start: Chrome's helper can start the sandbox where Playwright's build cannot.
  const sandbox = Object.hasOwn(options ?? {}, 'chromiumSandbox')
    ? {}
    : { chromiumSandbox: chromiumSandboxStatus({ ...probe, executablePath: options?.executablePath, channel: options?.channel }).enabled };
  return { ...sandbox, ...options };
}

/** For tests: read the .env again. */
export function __resetBrowserLaunchCacheForTest() {
  __envFileCache = new Map();
}
