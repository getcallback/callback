// What the tests share: pass, fail and warn, running a script, and a data folder of their own.
// No framework: the tests run on a fresh clone with only Node.
import './temp-folder.mjs'; // first, so that all below is in that folder
import { execFileSync } from 'child_process';
import { accessSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync as _rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join, dirname, resolve, sep } from 'path';
import { fileURLToPath } from 'url';
import { trackedFiles } from './helpers/mjs-files.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { describeDrift, diffSnapshots, snapshotDataRoot } from './data-root-guard.mjs';
import { refused } from './helpers/refusal.mjs';
import { REQUIRED_TOOL_ENV, toolRequired } from './required-tools.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(__dirname, '..');   // repo root (tests/ lives one level down)
export const QUICK = process.argv.includes('--quick');
export const NODE = process.execPath;

// The tests must never follow a developer's own tracker into real data: CALLBACK_TRACKER outranks the CALLBACK_ROOT of a
// fixture. Empty and not deleted, because every reader takes empty as unset, and a later .env does not write over a variable that is there.
process.env.CALLBACK_TRACKER = '';

// A developer's .env can turn on their own browser, and then the result would differ by computer. Empty means "off" and is
// not looked up in .env. PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH stays, because the tests that need it set it themselves.
process.env.CALLBACK_BROWSER_AUTODETECT = '';

// The PDF index outranks the root of a fixture too.
process.env.CALLBACK_PDF_INDEX = '';

// Every run gets a data root of its own, or the scripts would write into the developer's real one. CALLBACK_ROOT outranks
// CALLBACK_DATA_DIR and the `.callback-data` marker. A test that needs another root sets its own.
//
// One folder for each run: the process that makes it passes it on as CALLBACK_TEST_DATA_ROOT, its children join it, and
// only the maker removes it.
const SANDBOX_ENV = 'CALLBACK_TEST_DATA_ROOT';
const SANDBOX_PREFIX = 'callback-test-data-';

// The variable can be left over in the shell and name a real folder. Only one that these helpers could have made is joined.
function isRunSandbox(path) {
  try {
    const real = realpathSync(path);
    return statSync(real).isDirectory()
      && dirname(real) === realpathSync(tmpdir())
      && basename(real).startsWith(SANDBOX_PREFIX);
  } catch {
    return false;
  }
}

const inheritedSandbox = process.env[SANDBOX_ENV]?.trim();
const ownsSandbox = !(inheritedSandbox && isRunSandbox(inheritedSandbox));

/** The data root the developer's own commands use, read before it is replaced below. Null in a child of the run: the maker of the folder watches it. */
export const REAL_DATA_ROOT = ownsSandbox ? getCallbackRoot() : null;
const realRootBefore = ownsSandbox ? snapshotDataRoot(REAL_DATA_ROOT, ROOT) : null;

/** The data root that every script uses while the tests run. */
export const SANDBOX_DATA_ROOT = ownsSandbox
  ? realpathSync(mkdtempSync(join(tmpdir(), SANDBOX_PREFIX)))
  : realpathSync(inheritedSandbox);

/**
 * Point the data root at the folder of the run. Also for a test that moved it: `delete process.env.CALLBACK_ROOT` would
 * give the next tests the developer's real root.
 *
 * @returns {void}
 */
export function pinSandboxDataRoot() {
  process.env[SANDBOX_ENV] = SANDBOX_DATA_ROOT;
  process.env.CALLBACK_ROOT = SANDBOX_DATA_ROOT;
  // Empty and not deleted, as above.
  process.env.CALLBACK_DATA_DIR = '';
}
pinSandboxDataRoot();

/**
 * The environment for a child that runs a copy of the scripts as its own checkout: without this, the copy would use the
 * data root of the run and not its own folder.
 *
 * @param {Record<string, string>} [extra] - Further variables for the child.
 * @returns {NodeJS.ProcessEnv}
 */
export function ownRootEnv(extra = {}) {
  return { ...process.env, CALLBACK_ROOT: '', CALLBACK_DATA_DIR: '', ...extra };
}

let realRootChecked = false;

/**
 * What changed in the real data root since the run began. It answers once, so that the exit hook does not say it again.
 *
 * @returns {string[]|null} Lines for the reader, or null when nothing changed, it was asked before, or another process owns the folder.
 */
export function realDataRootDrift() {
  if (!ownsSandbox || realRootChecked) return null;
  realRootChecked = true;
  const drift = diffSnapshots(realRootBefore, snapshotDataRoot(REAL_DATA_ROOT, ROOT));
  return drift.length > 0 ? describeDrift(REAL_DATA_ROOT, drift) : null;
}

/**
 * End through process.exit() on SIGINT and SIGTERM. By default Node stops at once and skips the exit hook below, which
 * looks at the real data root and removes the folder. Only for a process that yields: a handler runs between two turns of the event loop.
 *
 * @returns {void}
 */
export function exitOnInterrupt() {
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.on(signal, () => {
      console.log(`\n  ⛔ interrupted (${signal}) — this is not a test result`);
      process.exit(code);
    });
  }
}

if (ownsSandbox) {
  // 'exit' also comes for process.exit().
  process.on('exit', () => {
    const drift = realDataRootDrift();
    if (drift) {
      console.log(`\n  ❌ ${drift.join('\n     ')}\n`);
      // A signal keeps its own exit status.
      if (!process.exitCode) process.exitCode = 1;
    }
    try {
      _rmSync(SANDBOX_DATA_ROOT, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // It is in the temp folder of the system, which cleans up by itself.
    }
  });
}

/** The first line of a file in batch/tracker-additions/. A row may leave out the last two. */
export const ADDITION_LABELS = 'num\tdate\tcompany\trole\tstatus\tscore\tpdf\treport\tnotes\turl\n';

// On Windows a child that just ended keeps its files open for a moment, and `force` does not cover EPERM. Node tries those
// errors again when it is given maxRetries. A removal that keeps failing still throws.
export const rmSync = (target, opts = {}) => {
  // A link to a folder is removed as the link and never followed. On a junction, Node's rmSync throws ERR_FS_EISDIR.
  const targetStat = lstatSync(target, { throwIfNoEntry: false });
  if (targetStat?.isSymbolicLink()) {
    // unlinkSync does not try again by itself, so the same rule by hand. Atomics.wait is a sleep that blocks.
    const maxRetries = opts.maxRetries ?? 10;
    const retryDelay = opts.retryDelay ?? 100;
    for (let attempt = 0; ; attempt++) {
      try {
        unlinkSync(target);
        return;
      } catch (err) {
        if (attempt >= maxRetries || !TRANSIENT_UNLINK_ERRORS.has(err?.code)) throw err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, (attempt + 1) * retryDelay);
      }
    }
  }
  return _rmSync(target, { maxRetries: 10, retryDelay: 100, ...opts });
};

const TRANSIENT_UNLINK_ERRORS = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'ENOTEMPTY', 'EPERM']);

let failed = 0;

/** Print one check that passed. */
export function pass(msg) { console.log(`  ✅ ${msg}`); }

/** Print one check that failed. The checks after it still run, and the file ends red. */
export function fail(msg) { console.log(`  ❌ ${msg}`); failed++; }

/** Print something this computer lacks, so that a check left out is seen. It does not fail the file. */
export function warn(msg) { console.log(`  ⚠️  ${msg}`); }

process.on('exit', () => { if (failed > 0 && !process.exitCode) process.exitCode = 1; });

/**
 * Say that a tool this file needs is missing: a warning, or a failure in a run that must have it (tests/required-tools.mjs).
 *
 * @param {'browser'} tool
 * @param {string} msg - What was left out and why.
 */
export function toolUnavailable(tool, msg) {
  if (toolRequired(tool)) fail(`${msg} — ${REQUIRED_TOOL_ENV[tool]}=1, so a missing ${tool} is a failure in this run`);
  else warn(msg);
}

/** The programs a test can start. */
function resolveAllowedExecutable(cmd) {
  if (cmd === process.execPath || cmd === 'node') return process.execPath;
  if (cmd === 'git') return 'git';
  throw new Error(`run(): executable not in the test-helper allowlist: ${cmd}`);
}

/**
 * Run a program without a shell. Null on every failure, a crash and a timeout too: see formatRunFailure() and runRejects().
 *
 * @param {string} cmd - Must be on the list above.
 * @param {string[]} [args=[]]
 * @param {object} [opts={}] - Extra child_process options.
 * @returns {string|null} Trimmed stdout, or null when the command fails.
 */
export function run(cmd, args = [], opts = {}) {
  // First, because the next line can throw, and an old failure must not be told of another command.
  lastFailure = null;
  const exe = resolveAllowedExecutable(cmd);
  try {
    return execFileSync(exe, args, { cwd: ROOT, encoding: 'utf-8', timeout: 30000, ...opts }).trim();
  } catch (e) {
    lastFailure = {
      status: e?.status ?? null,
      signal: e?.signal ?? null,
      // 'ETIMEDOUT' is the only sign that the time ran out: a child that was killed has no exit status.
      code: e?.code ?? null,
      stdout: e?.stdout == null ? '' : String(e.stdout),
      stderr: e?.stderr == null ? '' : String(e.stderr),
    };
    return null;
  }
}

let lastFailure = null;

// Its own module, because importing this one sets variables, a data root and an exit hook.
export { describeSpawn } from './helpers/describe-spawn.mjs';

/**
 * What the last failed run() left behind, or null when the last run succeeded.
 *
 * @returns {{status: number|null, signal: string|null, code: string|null, stdout: string, stderr: string}|null}
 */
export function lastRunFailure() {
  return lastFailure;
}

/**
 * Run a command that must refuse its input, and say whether it did so in the right way: the expected exit status and
 * message, no signal and no stack trace. `run(...) === null` is also true for a crash.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {{stderr?: string|RegExp, stdout?: string|RegExp, status?: number}} expected -
 *   The rejection, as refused() takes it. At least one message is required.
 * @param {object} [opts={}] - Passed through to run().
 * @returns {boolean} On false, formatRunFailure() says what the child did.
 */
export function runRejects(cmd, args, expected, opts = {}) {
  if (expected.stderr === undefined && expected.stdout === undefined) {
    throw new Error('runRejects() needs an expected stderr or stdout message');
  }
  if (run(cmd, args, opts) !== null) return false;
  return refused(lastFailure, expected);
}

/**
 * A day as `YYYY-MM-DD` in UTC.
 *
 * @param {Date} [at=new Date()]
 * @returns {string}
 */
export function utcDay(at = new Date()) {
  return at.toISOString().split('T')[0];
}

/**
 * Every UTC day from `before` to `after`, both included, also when the clock was set back in between.
 *
 * @param {string} before - utcDay() read before the operation.
 * @param {string} after - utcDay() read after it.
 * @returns {string[]} The oldest first; [] when one of the two is no date.
 */
export function daysSpanned(before, after) {
  const start = Date.parse(`${before}T00:00:00Z`);
  const end = Date.parse(`${after}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return [];
  if (start === end) return [before];
  const [lo, hi] = start < end ? [start, end] : [end, start];
  const days = [];
  for (let t = lo; t <= hi; t += 86_400_000) {
    days.push(utcDay(new Date(t)));
  }
  return days;
}

/**
 * run(), and the UTC days the child can have seen. A test that reads the day once fails when midnight falls between its
 * own look at the clock and the child's.
 *
 * @param {string} cmd
 * @param {string[]} [args=[]]
 * @param {object} [opts={}] - Passed through to run().
 * @returns {{out: string|null, days: string[]}}
 */
export function runAcrossUtcDay(cmd, args = [], opts = {}) {
  const before = utcDay();
  const out = run(cmd, args, opts);
  return { out, days: daysSpanned(before, utcDay()) };
}

/**
 * The same for a child that writes the local day (engine/lib/local-today.mjs).
 *
 * @param {string} cmd
 * @param {string[]} [args]
 * @param {object} [opts] - Passed through to run().
 * @returns {{out: string|null, days: string[]}}
 */
export function runAcrossLocalDay(cmd, args = [], opts = {}) {
  const before = localToday();
  const out = run(cmd, args, opts);
  return { out, days: daysSpanned(before, localToday()) };
}

/**
 * The last failure as text to put behind a message, or an empty string. A long
 * output keeps its start and, mostly, its end, where the cause stands.
 *
 * @param {number} [maxChars=2000]
 * @returns {string}
 */
export function formatRunFailure(maxChars = 2000) {
  if (!lastFailure) return '';
  const clip = (text) => {
    const t = text.trim();
    return t.length <= maxChars ? t : `${t.slice(0, maxChars / 4)}\n... (cut) ...\n${t.slice(-maxChars * 3 / 4)}`;
  };
  const parts = [` (exit ${lastFailure.status ?? 'null'}${lastFailure.signal ? `, signal ${lastFailure.signal}` : ''})`];
  for (const name of ['stdout', 'stderr']) {
    const text = clip(lastFailure[name]);
    if (text) parts.push(`\n    ${name}: ${text.replace(/\n/g, '\n    ')}`);
  }
  return parts.join('');
}

/**
 * @param {string} path - from the root of the repository
 * @returns {boolean}
 */
export function fileExists(path) { return existsSync(join(ROOT, path)); }

/**
 * Every file under `dir` that git tracks and whose name matches. From git and not from the disk, so that no list of folders
 * to skip is needed and a second checkout inside this one does not count.
 * A missing `dir` gives [], so that the caller reports it in its own words. One that git sees nothing in throws.
 *
 * @param {string} dir - Absolute directory inside a git working tree.
 * @param {RegExp} match - Tested against each tracked file's basename.
 * @returns {string[]} Absolute paths, lexicographically sorted.
 */
export function walkFiles(dir, match) {
  if (!existsSync(dir)) return [];
  return trackedFiles(dir, (rel) => match.test(basename(rel)));
}

/**
 * The folder of the installed package that Node would find from `fromDir`, going up from there, or null.
 * By hand, because the `exports` of a package can refuse `require.resolve('<pkg>/package.json')`. A folder without a
 * package.json is half removed and does not count.
 *
 * @param {string} pkgName - Package name, scoped names included (`@scope/name`).
 * @param {string} [fromDir=ROOT]
 * @returns {string|null}
 */
export function findInstalledPackage(pkgName, fromDir = ROOT) {
  let dir = resolve(fromDir);
  for (;;) {
    if (basename(dir) !== 'node_modules') {
      const candidate = join(dir, 'node_modules', pkgName);
      if (existsSync(join(candidate, 'package.json'))) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Copy a package with all that it depends on. A linked package finds those beside its real folder, but a copy has only
 * its own: js-yaml alone does not find argparse. Each goes into the `node_modules` of the copy, so two versions of one
 * package do not collide. One that is installed nowhere is left out, because the original cannot load it either.
 *
 * @param {string} source - The installed package directory.
 * @param {string} dest - Where the copy goes.
 * @param {Set<string>} [chain] - Real paths of the packages being copied above this one, against a circle.
 * @returns {void}
 */
function copyPackageWithDependencies(source, dest, chain = new Set()) {
  // The real folder: copying a link would make the link that this function is there to avoid.
  const real = realpathSync(source);
  cpSync(real, dest, { recursive: true });
  const within = new Set(chain).add(real);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(real, 'package.json'), 'utf-8'));
  } catch {
    return;
  }
  // Peers too: npm installs them beside the package, where only the original finds them.
  for (const name of Object.keys({ ...manifest.peerDependencies, ...manifest.optionalDependencies, ...manifest.dependencies })) {
    const installed = findInstalledPackage(name, real);
    if (installed === null) continue;
    const depReal = realpathSync(installed);
    if (depReal.startsWith(real + sep) || within.has(depReal)) continue;
    copyPackageWithDependencies(depReal, join(dest, 'node_modules', name), within);
  }
}

/**
 * Put a package at `<nodeModulesDir>/<pkgName>`: a link, or a copy where the system allows none. A 'junction' is the one
 * link on Windows that needs no special right, and other systems ignore the word.
 *
 * @param {string} nodeModulesDir - The sandbox's `node_modules` (created if absent).
 * @param {string} pkgName - Package name, scoped names included.
 * @param {string} source - The installed package directory.
 * @param {(target: string, path: string, type: string) => void} [link] - A test passes one that throws, to try the copy.
 * @returns {string} Path to the package inside the sandbox.
 */
function placePackage(nodeModulesDir, pkgName, source, link = symlinkSync) {
  const dest = join(nodeModulesDir, pkgName);
  mkdirSync(dirname(dest), { recursive: true });
  try {
    link(source, dest, 'junction');
  } catch {
    copyPackageWithDependencies(source, dest);
  }
  return dest;
}

/**
 * Give a sandbox one of the repo's own packages. Node looks for it from the real folder of the script, which can be
 * outside the repo (a linked `output/`, the temp folder), and then every script dies before it reads an argument.
 * It is taken from where Node finds it for the repo: a git worktree often has no `node_modules` of its own.
 *
 * @param {string} sandboxDir - Sandbox root; its `node_modules/` is created if absent.
 * @param {string} pkgName - Package name, as it would be imported from the repo root.
 * @returns {string} Path to the package as seen from inside the sandbox.
 */
export function linkRepoPackage(sandboxDir, pkgName) {
  const dest = join(sandboxDir, 'node_modules', pkgName);
  if (existsSync(dest)) return dest;
  const source = findInstalledPackage(pkgName);
  if (source === null) {
    throw new Error(`linkRepoPackage: ${pkgName} is not installed in any node_modules from ${ROOT} upward -- run npm install`);
  }
  return placePackage(join(sandboxDir, 'node_modules'), pkgName, source);
}

/**
 * Does the `/` at `i` open a pattern, or is it a division? The token before it tells: a pattern stands where a value is
 * expected. `}` can be both and is read as a pattern, because the other mistake lets a quote in the pattern open a string
 * that hides the code after it.
 */
function startsRegex(src, i) {
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  if (j < 0) return true;
  const prev = src[j];
  if ('=(,:[!&|?{};+-*%~^<>'.includes(prev)) return true;
  // After a `)` it is a division, but not when that closes a condition: `if (enabled) /"/.test(value);`. So look at the word in front of the bracket.
  if (prev === ')') {
    let depth = 0;
    let k = j;
    for (; k >= 0; k--) {
      if (src[k] === ')') depth++;
      else if (src[k] === '(' && --depth === 0) break;
    }
    if (k < 0) return false;
    let w = k - 1;
    while (w >= 0 && /\s/.test(src[w])) w--;
    let e = w;
    while (w >= 0 && /[A-Za-z0-9_$]/.test(src[w])) w--;
    return ['if', 'while', 'for', 'switch', 'catch', 'with'].includes(src.slice(w + 1, e + 1));
  }
  if (/[A-Za-z0-9_$]/.test(prev)) {
    let k = j;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(src[k])) k--;
    const word = src.slice(k + 1, j + 1);
    // `obj.return / 7` is a division, although `return` is in the list below.
    if (k >= 0 && src[k] === '.') return false;
    return ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
      'case', 'do', 'else', 'yield', 'await', 'throw', 'default'].includes(word);
  }
  return false;
}

/**
 * For each character of `src`: is it code? Text in strings, templates and patterns is not, and comments are not, but what
 * stands in `${...}` is. Not a full reader of JavaScript: the tests run with only Node, so there is no parser.
 *
 * @param {string} src
 * @returns {boolean[]} isCode[i] for every index in src.
 */
export function codeMask(src) {
  const mask = new Array(src.length).fill(true);
  // The bottom frame is the file. `braces` tells the `}` that ends a `${` from one inside it.
  const stack = [{ template: false, braces: 0 }];
  let i = 0;

  while (i < src.length) {
    const top = stack[stack.length - 1];
    const c = src[i];
    const n = src[i + 1];

    if (top.template) {
      if (c === '\\') { mask[i++] = false; if (i < src.length) mask[i++] = false; continue; }
      if (c === '`') { mask[i++] = false; stack.pop(); continue; }
      if (c === '$' && n === '{') {
        mask[i++] = false;
        mask[i++] = false;
        stack.push({ template: false, braces: 0 });
        continue;
      }
      mask[i++] = false;
      continue;
    }

    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') mask[i++] = false;
      continue;
    }
    if (c === '/' && n === '*') {
      const close = src.indexOf('*/', i + 2);
      const stop = close === -1 ? src.length : close + 2;
      while (i < stop) mask[i++] = false;
      continue;
    }
    if (c === "'" || c === '"') {
      mask[i++] = false;                                  // opening quote
      while (i < src.length) {
        if (src[i] === '\\') { mask[i++] = false; if (i < src.length) mask[i++] = false; continue; }
        const closing = src[i] === c;
        mask[i++] = false;
        if (closing) break;
      }
      continue;
    }
    if (c === '`') { mask[i++] = false; stack.push({ template: true }); continue; }
    if (c === '/' && startsRegex(src, i)) {
      // A quote or a backtick in a pattern would else open a string that swallows the code after it.
      mask[i++] = false;                                  // opening slash
      let inClass = false;
      while (i < src.length) {
        const ch = src[i];
        if (ch === '\\') { mask[i++] = false; if (i < src.length) mask[i++] = false; continue; }
        if (ch === '\n') break;                            // unterminated; stop rather than run away
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { mask[i++] = false; break; }
        mask[i++] = false;
      }
      while (i < src.length && /[a-z]/.test(src[i])) mask[i++] = false;   // flags
      continue;
    }
    if (c === '{') { top.braces++; i++; continue; }
    if (c === '}') {
      const closesSubstitution = top.braces === 0 && stack.length > 1 && stack[stack.length - 2].template;
      if (closesSubstitution) { mask[i++] = false; stack.pop(); continue; }
      if (top.braces > 0) top.braces--;
      i++;
      continue;
    }
    i++;
  }
  return mask;
}

/** Whether every character of `src.slice(from, to)` is code. */
export const isCodeRange = (isCode, from, to) => isCode.slice(from, to).every(Boolean);

/**
 * For a checkout without its own `node_modules`, such as a git worktree: link each package that its package.json names,
 * from where Node finds it. One by one, because two packages can come from two folders above. Not simply the nearest
 * `node_modules`, which can belong to something else.
 *
 * @param {string} destDir - Sandbox directory to receive `node_modules/`.
 * @param {string} root - Checkout whose own `node_modules` is absent.
 * @param {Function} [link] - Passed through to placePackage.
 * @returns {string|null} null once linked; otherwise why it could not be.
 */
function linkInheritedDependencies(destDir, root, link) {
  const manifestPath = join(root, 'package.json');
  let names = [];
  let text = null;
  try {
    text = readFileSync(manifestPath, 'utf-8');
  } catch (err) {
    // Without a package.json there is nothing to link. Any other error is one that `npm ci` does not mend, so it is told as it is.
    if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') {
      return `package.json at ${manifestPath} is unreadable (${err.code})`;
    }
  }
  if (text !== null) {
    try {
      const declared = JSON.parse(text)?.dependencies;
      if (declared && typeof declared === 'object' && !Array.isArray(declared)) names = Object.keys(declared);
    } catch (err) {
      return `package.json at ${manifestPath} is not valid JSON (${err.message})`;
    }
  }
  const found = names
    .map((name) => [name, findInstalledPackage(name, root)])
    .filter(([, dir]) => dir !== null);
  if (found.length === 0) {
    return `node_modules is not installed at ${root} or in a parent directory -- run \`npm ci\` there`;
  }
  const nodeModules = join(destDir, 'node_modules');
  for (const [name, dir] of found) placePackage(nodeModules, name, dir, link);
  return null;
}

/**
 * Link all installed packages into a sandbox, so that a script copied there finds its imports.
 * It looks and links in one step, because symlinkSync also links to a folder that is not there. On a fresh clone nothing is
 * installed, so the caller gets a reason and can leave the check out. Without its own `node_modules`, `root` gives the packages it inherits.
 *
 * @param {string} destDir - Sandbox directory to receive the node_modules link.
 * @param {string} [root=ROOT] - Checkout whose packages are linked.
 * @param {{link?: Function}} [options] - `link` is for the inherited packages; a test passes one that throws, to try the copy.
 * @returns {string|null} null once linked; otherwise why it could not be.
 */
export function linkNodeModules(destDir, root = ROOT, { link } = {}) {
  const target = join(root, 'node_modules');
  try {
    let stats;
    try {
      stats = statSync(target);
    } catch (err) {
      // Only a missing folder means "look above". One that is there and cannot be used is told as it is.
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err;
      return linkInheritedDependencies(destDir, root, link);
    }
    // statSync is also content with a file in its place.
    if (!stats.isDirectory()) {
      return `node_modules at ${target} is not a directory`;
    }
    // Node looks up paths in the folder and never lists it, so it needs the right to enter (X), not the right to read.
    accessSync(target, constants.X_OK);
  } catch (err) {
    // Not existsSync: it says "missing" also for a folder without permission, where `npm ci` is the wrong advice.
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
      return `node_modules is not installed at ${root} or in a parent directory -- run \`npm ci\` there`;
    }
    return `node_modules at ${target} is unreadable (${err.code})`;
  }
  symlinkSync(target, join(destDir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  return null;
}

/**
 * Run `fn` and collect what it writes to console.error. The real one is put back also when `fn` throws.
 *
 * @param {() => Promise<any>|any} fn
 * @returns {Promise<{result: any, errors: any[]}>}
 */
export async function captureConsoleErrors(fn) {
  const errors = [];
  const original = console.error;
  console.error = (msg) => errors.push(msg);
  try {
    const result = await fn();
    return { result, errors };
  } finally {
    console.error = original;
  }
}

/**
 * An environment for git that nothing outside the test reaches. The two files are not enough: GIT_CONFIG_COUNT adds
 * settings after every file, so it is 0, and git then reads none of its pairs. Every test takes its environment from here.
 */
export function hermeticGitEnv(gitConfigPath, base = process.env) {
  const env = {
    ...base,
    GIT_CONFIG_COUNT: '0',
    GIT_CONFIG_GLOBAL: gitConfigPath,
    GIT_CONFIG_SYSTEM: gitConfigPath,
  };
  // GIT_CONFIG_COUNT does not cover these two. The first carries `-c` settings to every git, the second sends `git config`
  // of a fixture to another file.
  delete env.GIT_CONFIG_PARAMETERS;
  delete env.GIT_CONFIG;
  return env;
}

const REPO_LOCATION_ENV = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_COMMON_DIR',
  'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_GRAFT_FILE', 'GIT_SHALLOW_FILE', 'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE', 'GIT_PREFIX',
];

/**
 * A git for one fixture repository: gives trimmed stdout and throws on an error.
 * The variables that say where a repository is go too: with GIT_DIR set, as in a git hook, `cwd` no longer decides, and the
 * fixture would change another repository. The list is that of `git rev-parse --local-env-vars`.
 * For a call that is meant to fail, pass `stdio: ['pipe', 'pipe', 'pipe']`, which keeps git's own message off the screen.
 *
 * @param {string} dir - The fixture repository.
 * @param {{stdio?: import('child_process').StdioOptions}} [options]
 * @returns {(...args: string[]) => string}
 */
export function hermeticGitRunner(dir, { stdio } = {}) {
  const env = hermeticGitEnv(join(dir, '.git', 'co-hermetic-gitconfig'));
  for (const name of REPO_LOCATION_ENV) delete env[name];
  const options = { cwd: dir, encoding: 'utf-8', env, ...(stdio ? { stdio } : {}) };
  return (...args) => execFileSync('git', args, options).trim();
}

/**
 * Can this process be kept from writing into a folder at all? An elevated Windows shell can not, and then a test that
 * arranges a failed write has nothing to check. It is tried and not guessed: a shell with admin rights is not always one that can write.
 *
 * @returns {boolean} true when it can, and also when it could not be tried, so that the test then runs.
 */
export function directoryDenyBinds() {
  let probeDir = null;
  try {
    probeDir = mkdtempSync(join(tmpdir(), 'co-denyprobe-'));
    execFileSync('icacls', [probeDir, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' });
    try {
      writeFileSync(join(probeDir, 'canary.tmp'), 'x');
      return false;
    } catch {
      return true;
    }
  } catch {
    return true;
  } finally {
    if (probeDir) {
      // An error here would take the place of the answer, and on Windows a removal can fail for a while. A folder left behind is the smaller harm.
      try { execFileSync('icacls', [probeDir, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' }); } catch {}
      try { rmSync(probeDir, { recursive: true, force: true }); } catch {}
    }
  }
}

/**
 * Send requests for a public-looking address to a local test server. engine/providers/_http.mjs refuses a local address, so
 * a test asks for `publicOrigin`, and only the fetch itself goes to `localOrigin`, through a real socket.
 *
 * @template T
 * @param {string} publicOrigin - e.g. 'http://stalls.example.test'
 * @param {string} localOrigin  - e.g. `http://127.0.0.1:${port}`
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withLocalServerAs(publicOrigin, localOrigin, fn) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = String(input);
    return realFetch(url.startsWith(publicOrigin) ? localOrigin + url.slice(publicOrigin.length) : input, init);
  };
  try { return await fn(); } finally { globalThis.fetch = realFetch; }
}
