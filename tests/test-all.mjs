#!/usr/bin/env node

/**
 * test-all.mjs — Comprehensive test suite for Callback
 *
 * Run before merging any PR or pushing changes.
 * Tests: syntax, scripts, data contract, personal data, paths.
 *
 * Usage:
 *   node tests/test-all.mjs                        # Run all tests
 *   node tests/test-all.mjs --quick                # Skip the headline PDF check (faster)
 *   node tests/test-all.mjs --only <substring>      # Run ONLY discovered tests/**\/*.test.mjs
 *                                             # files whose path contains <substring>
 *                                             # (e.g. --only providers/lever).
 *   node tests/test-all.mjs --needs <tool,...>      # Run ONLY discovered suites that declare one of
 *                                             # these tools (browser), with the tool
 *                                             # required: a suite that would skip without it
 *                                             # fails instead. See tests/required-tools.mjs.
 *   node tests/test-all.mjs --jobs <N>              # Run at most N discovered suites at a time,
 *                                             # one process each. Default: every available
 *                                             # CPU, or CALLBACK_TEST_JOBS when set.
 *                                             # 1 imports them into this process in turn.
 *                                             # With more than 1, the inline sections
 *                                             # below run at the same time as the
 *                                             # discovered suites, in one of the N slots.
 *
 *   node tests/test-all.mjs --shard <i>/<n>         # Run the i-th of n slices of a full run (CI
 *                                             # splits a slow leg across machines): every
 *                                             # n-th discovered suite from the i-th, and the
 *                                             # inline sections in shard 1 only. Every
 *                                             # suite is in exactly one shard. See
 *                                             # tests/shard.mjs.
 *
 *   A full run (anything but --only) waits for any other full run on this
 *   machine to finish first; CALLBACK_TEST_QUEUE=0 skips the wait. See
 *   engine/lib/test-queue.mjs.
 *
 *   `--inline-child <result.json>` is how a run with more than one job starts
 *   those inline sections in a process of their own. It is not a way to run
 *   part of the suite: it prints no summary and its exit code says nothing
 *   about what failed.
 *
 *   LOUD WARNING: `--only` and `--needs` run ONLY discovered tests/ files —
 *   every inline core section above (syntax, scripts, data contract,
 *   personal data, paths, etc.) is SKIPPED. A green `--only` run
 *   is NOT a green suite. Always run the full suite (no flags) before pushing.
 *
 * NEW TESTS GO IN A FILE OF THEIR OWN, NOT IN A SECTION HERE.
 * Node tests matching tests/**\/*.test.mjs are auto-discovered — no
 * registration, no section number.
 * Provider tests are one case of Node test auto-discovery
 * (tests/providers/{name}.test.mjs), not the only one.
 *
 * Why it matters beyond tidiness: a numbered section means editing the end of
 * this file, and the section number is a global label picked by hand. Six
 * contributors doing that at once in Aug-2026 all picked `60a` and each merge
 * forced a rebase on the other five - about fifteen rebases and six serialized
 * CI runs for six lines of test code. A new file collides with nobody, so
 * those PRs can all land in parallel.
 *
 * The inline sections below are history, not a pattern to copy.
 */


import { execFileSync, spawn, spawnSync } from 'child_process';
import { readFileSync, existsSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync, rmSync as _rmSync, statSync, unlinkSync, realpathSync, copyFileSync, openSync, closeSync } from 'fs';

// Windows keeps a handle open on a just-exited child process's working files
// for a short window (antivirus and Search Indexer widen it), so removing a
// fixture directory the suite created inside the repo can fail with EPERM even
// though every assertion passed. `force: true` does not cover that — it
// suppresses ENOENT, not EPERM — and most of these removals sit in `finally`
// blocks, so one unlucky cleanup aborted the whole run with a stack trace and
// a non-zero exit. That reads as a broken test suite on Windows when nothing
// is broken, and it leaves the fixture dir behind for the next run to trip on.
//
// Node retries exactly this class of error (EBUSY/EMFILE/ENFILE/ENOTEMPTY/
// EPERM) with linear backoff when given maxRetries, so default it everywhere
// rather than at ~95 individual call sites. An explicit option still wins.
const rmSync = (target, opts = {}) => _rmSync(target, { maxRetries: 10, retryDelay: 100, ...opts });
import { join, dirname, basename, relative } from 'path';
import { tmpdir, availableParallelism } from 'os';
import { fileURLToPath, pathToFileURL } from 'url';
import * as yaml from 'js-yaml';
import { pass, fail, failIn, failureList, warn, stripJsComments, run, runRejects, runAcrossLocalDay, lastRunFailure, describeRunEnd, formatRunFailure, fileExists, finish, results, absorbResults, importSuiteContained, linkNodeModules, ROOT, QUICK, NODE, DEFAULT_SCRIPT_TIMEOUT_MS, NODE_TEST_BUDGET_MS, pinSandboxDataRoot, exitOnInterrupt, ownRootEnv } from './helpers.mjs';
import { flagValue, hasFlag } from '../engine/lib/cli-flags.mjs';
import { REQUIRED_TOOL_ENV, declaresTool } from './required-tools.mjs';
import { collectMjsFiles } from '../engine/lib/mjs-files.mjs';
import { checkSyntax, NODE_CHECK_TIMEOUT_MS } from '../engine/lib/syntax-check.mjs';
import { walkTree, listTree } from '../engine/lib/walk-tree.mjs';
import { childFailureExcerpt } from '../engine/lib/failure-excerpt.mjs';
import { SCRATCH_PREFIX, markScratchOwner, sweepScratchDirs } from '../engine/lib/scratch-dirs.mjs';
import { MARKER_FILE } from './data-root-guard.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { holdTestQueue } from '../engine/lib/test-queue.mjs';
import { nodeFloor } from '../engine/lib/node-floor.mjs';
import { parseShard, pickShard, runsInlineSections } from './shard.mjs';

/**
 * Read a repo-relative text file as UTF-8.
 *
 * @param {string} path - Path relative to the Callback repository root.
 * @returns {string} File contents.
 */
function readFile(path) {
  const fullPath = join(ROOT, path);
  let content = readFileSync(fullPath, 'utf-8');
  if (content.trim().startsWith('..') && content.trim().split('\n').length === 1) {
    const target = join(dirname(fullPath), content.trim());
    if (existsSync(target)) {
      content = readFileSync(target, 'utf-8');
    }
  }
  return content;
}

/**
 * Normalize CRLF line endings to LF.
 *
 * On Windows checkouts with core.autocrlf=true, repo text files arrive with
 * CRLF endings. Doc assertions that anchor on `\n` (JS `.` never matches `\r`)
 * then fail on pristine main. Normalizing at read time keeps the assertions
 * byte-ending agnostic without touching any regex.
 *
 * @param {string} text - Raw file contents.
 * @returns {string} Contents with LF-only line endings.
 */
const normalizeEol = (text) => text.replace(/\r\n/g, '\n');

/**
 * Read a repo text file with line endings normalized to LF.
 * Use for doc-content reads that feed `\n`-anchored regex assertions.
 * Do NOT use where byte-exact content matters.
 *
 * @param {string} path - Path relative to the Callback repository root.
 * @returns {string} File contents with LF-only line endings.
 */
const readTextLF = (path) => normalizeEol(readFile(path));

// An interrupted run still answers for the developer's data. A signal
// handler only runs between two turns of the event loop, and most of this file
// is synchronous: every discovered suite is awaited, so the loop turns there,
// and the script smoke tests yield between scripts for the same reason.
//
// Not in the inline sections' child (`--inline-child`): the run that
// started it answers for the data and stops the child on its way out, so a
// handler there would only print the notice a second time.
if (!hasFlag(process.argv, '--inline-child')) exitOnInterrupt();

// ── Auto-discovered test files ─────────────────────────────
// Deterministic: recursive readdirSync with default lexicographic sort of
// entry names — same order on every run and OS. No glob library, no
// registration list. Discovery is limited to tests/ so root-level
// standalone *.test.mjs files are never picked up.
const TESTS_DIR = join(ROOT, 'tests');

function discoverTests(dir) {
  // walkTree sorts every level by name, so the run order is identical on every
  // run and OS — the property an earlier change asked for. It also refuses to descend into
  // a nested checkout, which matters more here than anywhere else in this file:
  // this walk does not READ what it finds, it hands it to the runner. A
  // worktree parked under tests/ executed a stale checkout's suites against the
  // current tree, and test-all.mjs printed "🟢 All tests passed — safe to
  // push/merge" for them.
  return listTree(dir, { match: /\.test\.mjs$/ });
}

// Strip comment lines before grepping a discovered suite's source for a
// forbidden call: a suite that only MENTIONS a call in a comment (e.g.
// documenting why it does not make it) must not be flagged.
//
// Removed: whole-line `//` comments, and every line of a `/* ... */` block,
// including unstarred interior lines. Kept: any code that shares a line with a
// comment, on either side of it, so a real call can never hide behind one:
// `/* why */ process.exit(1)` and `*gen() { finish() }` are still scanned.
// Trailing `//` comments on a code line are deliberately still scanned,
// erring toward a loud false positive, never a silent miss.
//
// Comment markers inside a multi-line template literal are text, not
// comments, and an interpolation there IS executable — so nothing is stripped
// while the kept code has an odd number of unescaped backticks (quoted
// strings and trailing `//` comments excluded from the count). An opener that
// never closes is not a comment we understand either; the raw source is
// scanned instead. Both limits fail loud, never silent.
function stripCommentLines(src) {
  let inBlock = false;
  let inTemplate = false;
  const kept = [];
  for (const line of src.split('\n')) {
    let rest = line;
    if (!inTemplate) {
      if (inBlock) {
        const end = rest.indexOf('*/');
        if (end === -1) continue;
        inBlock = false;
        rest = rest.slice(end + 2);
      }
      // A block comment opening at the start of the (remaining) line: drop it,
      // then look again — `/* a */ /* b */ code` keeps `code`.
      let open;
      while ((open = /^\s*\/\*/.exec(rest))) {
        const end = rest.indexOf('*/', open[0].length);
        if (end === -1) { inBlock = true; rest = ''; break; }
        rest = rest.slice(end + 2);
      }
      if (/^\s*(\/\/|$)/.test(rest)) continue;
    }
    kept.push(rest);
    const code = rest
      .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '')
      .replace(/\/\/.*$/, '');
    if (((code.match(/(?<!\\)`/g) ?? []).length) % 2 === 1) inTemplate = !inTemplate;
  }
  if (inBlock) return src;
  return kept.join('\n');
}

// What the runner may do with a discovered suite, read off its source. Shared
// by the in-process loop and the --jobs runner, so both refuse and route the
// same files for the same reasons.
//
//   'calls-exit'    Discovered suites share the runner's counters (in-process)
//                   or report to it (in a child). A process.exit() inside one
//                   would terminate test-all mid-run with a forged exit code —
//                   every later section (and finish()) would silently never
//                   run. Refuse to import such a suite and fail loudly instead.
//   'node-test'     A node:test suite reports through node's OWN runner, which
//                   touches none of the counters, and it runs its tests
//                   asynchronously AFTER the import resolves — so finish()'s
//                   process.exit() killed them mid-flight and discarded the
//                   result. A deliberately failing suite dropped into tests/
//                   printed "2049 passed, 0 failed / All tests passed" and
//                   exited 0 (verified 2026-08-03). That silently covered all
//                   16 node:test suites here, including every provider test:
//                   they only ever reported under a direct `node --test`. They
//                   run in a child process and the real exit code is folded
//                   into the counters. Importing them is what loses the
//                   result, so this cannot be fixed in finish(); it has to
//                   happen where the suite is invoked.
//   'calls-finish'  finish() prints the global summary and exits — inside a
//                   discovered suite it forges the verdict line and
//                   decapitates every suite sorting after it, sailing past the
//                   process.exit() check (the exit lives in helpers).
//   'pass-fail'     Everything else: imported, with a throw contained
//                   (importSuiteContained in tests/helpers.mjs).
//
// stripCommentLines() first for both forbidden calls: a suite that only
// MENTIONS one in a comment (e.g. documenting why it does not make it) must not
// be flagged. The order is the order the checks have always run in.
function discoveredSuiteKind(src) {
  if (/\bprocess\.exit\s*\(/.test(stripCommentLines(src))) return 'calls-exit';
  if (/from ['"]node:test['"]/.test(src)) return 'node-test';
  if (/\bfinish\s*\(\s*\)/.test(stripCommentLines(src))) return 'calls-finish';
  return 'pass-fail';
}

const SUITE_REFUSALS = {
  'calls-exit': (rel) => `${rel} calls process.exit() — discovered suites must use pass/fail from tests/helpers.mjs and never exit`,
  'calls-finish': (rel) => `${rel} calls finish() — only test-all.mjs may print the global summary; discovered suites use pass/fail and return`,
};

/**
 * Report one finished node:test suite: a single pass line, or a fail line with
 * an excerpt of what the child printed.
 *
 * @param {string} rel - Repo-relative path of the suite.
 * @param {boolean} ok - Whether the child exited 0.
 * @param {string} stdout - The child's stdout (read for the pass count).
 * @param {{stdout?: string, stderr?: string}|null} detail - Streams of a failed run.
 * @param {string} how - How it ended, for the fail line (`exit 1`, `killed after 120s`).
 * @returns {void}
 */
function reportNodeTestSuite(rel, ok, stdout, detail, how) {
  if (ok) {
    // Both reporters: TAP prints "# pass N", the default spec reporter
    // prints "ℹ pass N". Cosmetic — the pass/fail verdict is the exit code.
    const count = (stdout.match(/^(?:#|ℹ) pass (\d+)/m) ?? [])[1];
    pass(`${rel} — node:test suite passed${count ? ` (${count} tests)` : ''}`);
    return;
  }
  // Surface the runner's own summary; a bare "failed" is not actionable.
  // The trailing window alone is not actionable either: node prints the
  // error message above the frames, so a twelve-line tail kept
  // `actual: false, expected: true` and dropped the interpolated value
  // that says WHICH assertion and by how much.
  const excerpt = childFailureExcerpt(detail);
  failIn(rel, `${rel} — node:test suite failed (${how})`, excerpt);
  for (const line of excerpt) {
    console.log(`      ${line}`);
  }
}

async function runDiscovered(filter = null, tools = null) {
  let files = discoverTests(TESTS_DIR);
  if (filter) {
    const norm = (p) => p.slice(TESTS_DIR.length + 1).replace(/\\/g, '/');
    files = files.filter((f) => norm(f).includes(filter));
  }
  if (tools) {
    files = files.filter((f) => {
      const src = stripJsComments(readFileSync(f, 'utf-8'));
      return tools.some((tool) => declaresTool(src, tool));
    });
  }
  if (files.length === 0) {
    // Fail hard: a path typo must never silently turn CI green.
    const what = [filter && `--only "${filter}"`, tools && `--needs ${tools.join(',')}`].filter(Boolean).join(' ');
    console.log(`  ❌ no test files matched${what ? ` ${what}` : ''} under tests/`);
    process.exit(1);
  }
  // One file gains nothing from a child process, and --jobs 1 is the original
  // in-process loop below: the fallback when a parallel run looks wrong, and
  // the reference a parallel run is compared against.
  if (JOBS > 1 && files.length > 1) {
    await runDiscoveredParallel(files, Math.min(JOBS, files.length));
    return;
  }
  for (const f of files) {
    const rel = f.slice(ROOT.length + 1);
    // In-process suites share this process's environment. One that moves the
    // data root for its own fixture and leaves it there, or deletes the
    // variable to "restore" it, would hand every suite after it a different
    // root — the developer's own, in the second case.
    pinSandboxDataRoot();
    const kind = discoveredSuiteKind(readFileSync(f, 'utf-8'));
    if (SUITE_REFUSALS[kind]) {
      failIn(rel, SUITE_REFUSALS[kind](rel));
      continue;
    }
    if (kind === 'node-test') {
      // node:test suites get the same FACTOR-scaled budget the parallel loop
      // gives each spawned suite: they spawn child processes per test, which
      // a bare 30s script budget cannot cover on slow-spawn platforms
      // (Windows). Derived from the helpers constant so sandbox runs that
      // shrink the default shrink this budget with it.
      const out = run(NODE, ['--test', f], { timeout: NODE_TEST_BUDGET_MS });
      const failure = lastRunFailure();
      // run()'s timeout for node:test suites is the FACTOR-scaled budget above.
      // Said the way the parallel loop says it, since a killed suite has no
      // exit status to print — and the line reports the budget actually given.
      const budgetMs = NODE_TEST_BUDGET_MS;
      const how = failure?.code === 'ETIMEDOUT'
        ? `killed after ${budgetMs / 1000}s`
        : `exit ${failure?.status ?? '?'}`;
      reportNodeTestSuite(rel, out !== null, out ?? '', failure, how);
      continue;
    }
    await importSuiteContained(f, rel);
  }
}

// ── Discovered suites, several at a time (--jobs N) ──────────────────────
//
// The loop above runs ~600 files one after another in this process, which is
// most of a full run's wall time on a machine with idle cores. Here each suite
// gets a process of its own and N run at once.
//
// What stays the same as the serial loop, on purpose:
//   - the order of the output. Each suite's output is buffered and printed when
//     its turn in discovery order comes, so two runs of the same tree print the
//     same log whatever finished first;
//   - the source guards (process.exit, finish()) and their messages;
//   - node:test suites run under `node --test` and report one line each;
//   - the totals. A pass/fail-style suite counts in its own process and hands
//     results() back (tests/run-discovered-child.mjs); absorbResults() adds
//     them here, so finish() prints the same numbers and exit code.
//
// What differs: suites no longer share a process. One that relied on state an
// earlier suite left behind (an env var, a module-level cache) finds it gone,
// and one that keeps the event loop open is cut off after a grace period
// instead of riding along until finish(). Both are reported, not hidden.

// A node:test suite gets NODE_TEST_BUDGET_MS (tests/helpers.mjs): DEFAULT_SCRIPT_TIMEOUT_MS × NODE_TEST_BUDGET_FACTOR,
// — the same budget the in-process loop gives it.
// The serial loop has no limit for an imported suite at all; a child that never
// exits must not hang the whole run, so this one is only a backstop.
const PARALLEL_SUITE_TIMEOUT_MS = 5 * 60_000;
// Named under the total suite time, so a slow run says where it spent that
// time before a suite reaches its budget and gets killed.
const SLOWEST_SUITES_SHOWN = 10;

/**
 * Spawn node on one suite and collect what it printed.
 *
 * @param {string[]} args - Arguments after the node binary.
 * @param {number} timeoutMs - Kill the child after this long.
 * @returns {Promise<{status: number|null, signal: string|null, timedOut: boolean, stdout: string, stderr: string, merged: string, ms: number}>}
 *   `merged` is both streams in arrival order, which is what a terminal shows.
 */
function spawnSuite(args, timeoutMs, captureFile = null) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const out = [];
    const err = [];
    let timedOut = false;
    // With a capture file, both of the child's streams are the SAME descriptor,
    // exactly as `> file 2>&1` makes them. Two pipes cannot do this: each is
    // read when its data happens to arrive, so a line a suite wrote to stderr
    // could land before or after the stdout lines around it, and the log would
    // differ from a serial run's (and from the previous parallel run's).
    const fd = captureFile ? openSync(captureFile, 'w') : null;
    // Nested test-all runs (some suites start one) must not fan out again
    // inside a worker slot: JOBS is pinned to 1 in the environment below.
    const child = spawn(NODE, args, { cwd: ROOT, env: process.env, stdio: ['ignore', fd ?? 'pipe', fd ?? 'pipe'] });
    const killer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout?.on('data', (d) => out.push(d));
    child.stderr?.on('data', (d) => err.push(d));
    // Once only. A child that fails to spawn emits 'error' and may emit 'close'
    // after it; a second closeSync() on the same descriptor throws EBADF from
    // inside an event handler, which would take the runner down before
    // finish() prints anything.
    let settled = false;
    const done = (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      if (fd !== null) closeSync(fd);
      let merged = '';
      if (captureFile) {
        try { merged = readFileSync(captureFile, 'utf-8'); } catch { /* reported by the caller as a dead suite */ }
      }
      resolve({
        status, signal, timedOut, merged,
        stdout: Buffer.concat(out).toString('utf-8'),
        stderr: Buffer.concat(err).toString('utf-8'),
        ms: Date.now() - startedAt,
      });
    };
    child.on('error', (e) => { err.push(Buffer.from(String(e?.message ?? e))); done(null, null); });
    child.on('close', done);
  });
}

/**
 * Run one discovered suite in a child and return a function that reports it.
 *
 * Reporting is deferred so the caller can apply results in discovery order:
 * nothing here touches the counters or stdout.
 *
 * @param {string} f - Absolute path of the suite.
 * @param {string} scratch - Directory for this run's result files.
 * @param {number} index - Position in discovery order (names the result file).
 * @returns {Promise<{report: () => void, ms: number, lingered: boolean}>}
 */
async function runSuiteInChild(f, scratch, index) {
  const rel = f.slice(ROOT.length + 1);
  const kind = discoveredSuiteKind(readFileSync(f, 'utf-8'));
  if (SUITE_REFUSALS[kind]) {
    return { ms: 0, lingered: false, report: () => failIn(rel, SUITE_REFUSALS[kind](rel)) };
  }
  if (kind === 'node-test') {
    const r = await spawnSuite(['--test', f], NODE_TEST_BUDGET_MS);
    const how = r.timedOut ? `killed after ${Math.round(r.ms / 1000)}s` : `exit ${r.status ?? '?'}`;
    return { ms: r.ms, lingered: false, report: () => reportNodeTestSuite(rel, r.status === 0, r.stdout, r, how) };
  }
  const resultFile = join(scratch, `${index}.json`);
  const args = [join(TESTS_DIR, 'run-discovered-child.mjs'), f, resultFile];
  if (QUICK) args.push('--quick');
  const r = await spawnSuite(args, PARALLEL_SUITE_TIMEOUT_MS, join(scratch, `${index}.out`));
  let counts = null;
  try { counts = JSON.parse(readFileSync(resultFile, 'utf-8')); } catch { /* reported below */ }
  return {
    ms: r.ms,
    lingered: counts?.lingered === true,
    report: () => {
      if (r.merged) process.stdout.write(r.merged.endsWith('\n') ? r.merged : `${r.merged}\n`);
      if (counts) absorbResults(counts, rel);
      if (r.timedOut) {
        failIn(rel, `${rel} — suite was killed after ${Math.round(r.ms / 1000)}s without finishing`);
      } else if (!counts) {
        // No result file: the process died before its exit handler ran, so
        // however many assertions printed above, none of them were counted.
        failIn(rel, `${rel} — suite process died without reporting (exit ${r.status ?? '?'}${r.signal ? `, ${r.signal}` : ''}); its assertions above are not in the totals`);
      } else if (r.status !== 0) {
        // The suite reported, then the process ended badly anyway: an error
        // thrown from async work after the import resolved. In the serial loop
        // that same error takes the whole run down with it.
        failIn(rel, `${rel} — suite process exited ${r.status ?? r.signal ?? '?'} after reporting (an error outside its awaited work)`);
        // Nothing to excerpt: the error is already in the suite's output above.
      }
    },
  };
}

// ── The inline sections, at the same time as the suites ──────────
//
// Everything between the two INLINE SECTIONS markers further down predates
// tests/: sections that run one after another in one process. They were a
// little under 30% of a full run, and no discovered suite started until the
// last of them had finished.
//
// With more than one job, this process starts a second copy of itself that
// runs only those sections (`--inline-child`), and runs the discovered suites
// in the pool meanwhile. The child takes one of the N slots while it runs.
//
// What stays the same as running them first:
//   - the log. The child writes to this process's own stdout and stderr, so
//     the sections stream as they always did. Every suite's output is held
//     until the child has exited, which is the buffering the pool already does
//     to keep discovery order;
//   - the totals and the exit code. The child hands results() back through a
//     file, the way a suite's child does;
//   - `--jobs 1`, where everything still runs in this process, in order.
//
// What differs: the sections and the suites are in the working tree at the
// same time. Neither may leave something in the repository where the other
// can find it: see "Parallel runs" in tests/README.md.

/**
 * Start this file's inline sections in a process of their own.
 *
 * @param {string} resultFile - Where the child writes its counters.
 * @returns {Promise<{status: number|null, signal: string|null, error: string|null, ms: number}>}
 *   Resolves when the child has ended, however it ended.
 */
function startInlineSections(resultFile) {
  const startedAt = Date.now();
  // The command line this process was given, plus the one flag: the sections
  // read --quick from it, and a flag added later reaches them without a list
  // here to keep up to date. No `cwd`: the sections have always run wherever
  // the runner was started from.
  const child = spawn(NODE, [fileURLToPath(import.meta.url), ...process.argv.slice(2), '--inline-child', resultFile], {
    env: process.env,
    stdio: 'inherit',
  });
  let exited = false;
  // Still running when this process exits only if the run was cut short, by
  // an error thrown in the pool for one. Left alone the child would go on
  // printing sections into a terminal whose run is over. A signal that kills
  // this process outright does not come through here; Ctrl-C reaches the
  // child by itself, as part of the same foreground process group.
  process.on('exit', () => { if (!exited) child.kill('SIGKILL'); });
  return new Promise((resolve) => {
    // Once only, for the reason spawnSuite() gives: a child that fails to
    // spawn emits 'error' and may emit 'close' after it.
    const settle = (status, signal, error = null) => {
      if (exited) return;
      exited = true;
      resolve({ status, signal, error, ms: Date.now() - startedAt });
    };
    child.on('error', (e) => settle(null, null, String(e?.message ?? e)));
    child.on('close', (status, signal) => settle(status, signal));
  });
}

/**
 * Fold the inline sections' child into this run: its counters, and one failure
 * if it stopped before the last section.
 *
 * @param {{status: number|null, signal: string|null, error: string|null}} r - How the child ended.
 * @param {string} resultFile - Where it wrote its counters.
 * @returns {void}
 */
function reportInlineSections(r, resultFile) {
  let counts = null;
  try { counts = JSON.parse(readFileSync(resultFile, 'utf-8')); } catch { /* reported below */ }
  if (counts) absorbResults(counts);
  if (counts?.completed) {
    // finish() reads process.exitCode for a failure the counters never saw.
    // In one process a section that set it reached finish() directly.
    if (counts.runnerFailed) process.exitCode = 1;
    return;
  }
  // An uncaught throw or an exit call in a section. In one process that ended
  // the run on the spot, with no summary and nothing after it run. Here the
  // suites have run regardless, so the run goes on to report them, and this is
  // the line that says the sections above are not all of them.
  const how = r.error ? `could not start: ${r.error}` : `exit ${r.status ?? '?'}${r.signal ? `, ${r.signal}` : ''}`;
  fail(`the inline sections stopped before the last one (${how}) — every section after the output above did not run`
    + (counts ? '' : ', and none of the assertions above are in the totals'));
}

/**
 * Run the discovered suites `jobs` at a time and report them in discovery order.
 *
 * @param {string[]} files - Suites, already in discovery order.
 * @param {number} jobs - How many children to keep running.
 * @param {object} [options]
 * @param {boolean} [options.withInlineSections] - Also run this file's inline
 *   sections, in one of the `jobs` slots, and print them before any suite.
 * @returns {Promise<void>}
 */
async function runDiscoveredParallel(files, jobs, { withInlineSections = false } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'callback-test-jobs-'));
  const startedAt = Date.now();
  const finished = new Array(files.length).fill(null);
  let next = 0;
  let reported = 0;
  // While the sections are still printing, nothing else may: a suite that has
  // finished waits in `finished` exactly as one waiting for its turn does.
  let held = withInlineSections;
  const flush = () => {
    if (held) return;
    while (reported < files.length && finished[reported]) {
      finished[reported].report();
      reported++;
    }
  };
  const worker = async () => {
    while (next < files.length) {
      const index = next++;
      finished[index] = await runSuiteInChild(files[index], scratch, index);
      flush();
    }
  };
  const pool = Math.min(jobs, files.length);
  let inlineMs = 0;
  try {
    if (withInlineSections) {
      const resultFile = join(scratch, 'inline.json');
      // One slot is the sections' until they finish; then the pool gets it.
      const meanwhile = Math.min(jobs - 1, files.length);
      const sections = startInlineSections(resultFile).then((r) => {
        inlineMs = r.ms;
        reportInlineSections(r, resultFile);
        held = false;
        flush();
        return meanwhile < pool ? worker() : undefined;
      });
      await Promise.all([sections, ...Array.from({ length: meanwhile }, worker)]);
    } else {
      await Promise.all(Array.from({ length: pool }, worker));
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  const wall = (Date.now() - startedAt) / 1000;
  const summed = finished.reduce((n, r) => n + (r?.ms ?? 0), 0) / 1000;
  console.log(`\n  ⏱  ${files.length} discovered suites in ${wall.toFixed(0)}s, ${pool} at a time (${summed.toFixed(0)}s of suite time; --jobs N or CALLBACK_TEST_JOBS to change, 1 runs them in-process)`);
  const slowest = files
    .map((f, i) => ({ rel: f.slice(ROOT.length + 1), ms: finished[i]?.ms ?? 0 }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, SLOWEST_SUITES_SHOWN);
  console.log(`  ⏱  slowest: ${slowest.map((s) => `${s.rel} ${(s.ms / 1000).toFixed(0)}s`).join(', ')}`);
  if (withInlineSections) {
    console.log(`  ⏱  the inline sections ran at the same time, for the first ${(inlineMs / 1000).toFixed(0)}s, in one of the ${jobs} slots`);
  }
  const lingering = files.filter((_, i) => finished[i]?.lingered).map((f) => f.slice(ROOT.length + 1));
  if (lingering.length) {
    // Not a failure: the serial loop never notices these. Named because each
    // one holds a worker for the whole grace period, and because a handle left
    // open is usually a server or timer the suite meant to close.
    console.log(`  ⏱  ${lingering.length} suite(s) kept their process alive after finishing and were cut off: ${lingering.join(', ')}`);
  }
}

// Every flag this file reads. An unrecognized one is a usage error: unknown
// tokens used to fall through to a full run, so `--help` executed the whole
// suite and a mistyped `--only` ran everything and could report green — which
// reads as "the subset passed". An unknown flag outranks --help, so
// `--help --bogus` is still an error. `-h` is the only single-dash
// flag, since the suite has no short flags for it to collide with.
const FLAGS_WITH_VALUE = new Set(['--only', '--needs', '--jobs', '--shard', '--inline-child']);
const KNOWN_FLAGS = new Set([...FLAGS_WITH_VALUE, '--quick', '--help']);
const USAGE = [
  'Usage:',
  '  node tests/test-all.mjs                       Run all tests',
  '  node tests/test-all.mjs --quick               Skip the headline PDF check (faster)',
  '  node tests/test-all.mjs --only <substring>    Run only the discovered tests/**/*.test.mjs whose path matches',
  '  node tests/test-all.mjs --needs <tool,...>    Run only the suites that declare one of these tools',
  '  node tests/test-all.mjs --jobs <N>            At most N discovered suites at a time',
  '  node tests/test-all.mjs --shard <i>/<n>       The i-th of n slices of a full run (inline sections in shard 1)',
].join('\n');
const ARGS = process.argv.slice(2);
const UNKNOWN_FLAGS = [];
let WANTS_HELP = false;
for (let at = 0; at < ARGS.length; at++) {
  const arg = ARGS[at];
  if (arg.startsWith('--')) {
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    // An attached value belongs only to a flag that takes one: `--help=1` is a
    // typo, not a help request, and must not fall through to a full run.
    if (!KNOWN_FLAGS.has(flag) || (eq !== -1 && !FLAGS_WITH_VALUE.has(flag))) {
      UNKNOWN_FLAGS.push(arg);
      continue;
    }
    if (flag === '--help') { WANTS_HELP = true; continue; }
    // A known flag owns its operand whatever it looks like, so `--jobs -1`
    // stays the --jobs error it already was and `--only -h` never reads as
    // help.
    if (eq === -1 && FLAGS_WITH_VALUE.has(flag)) at++;
    continue;
  }
  if (arg === '-h') { WANTS_HELP = true; continue; }
  if (arg.startsWith('-')) UNKNOWN_FLAGS.push(arg);
}
if (UNKNOWN_FLAGS.length > 0) {
  console.log(`  ❌ unknown flag ${UNKNOWN_FLAGS[0]} — run with --help to see the flags this suite takes`);
  process.exit(1);
}
if (WANTS_HELP) {
  console.log(USAGE);
  process.exit(0);
}

// Below the project's Node floor (engine/lib/node-floor.mjs) undici cannot
// load, so every suite that needs it fails, each with the cause buried in its own output, and only after a full
// run. Say so once, up front, the way doctor.mjs does, and run nothing. Called
// where each kind of run starts, after its own flag checks, so a usage error
// is still reported as one on any Node.
function requireNodeFloor() {
  const floor = nodeFloor(process.versions.node);
  if (floor.pass) return;
  console.log(`  ❌ ${floor.label}`);
  for (const line of floor.fix ?? []) console.log(`     → ${line}`);
  process.exit(1);
}

// Set in the process a run with more than one job starts for the inline
// sections: the file its counters go to. See startInlineSections().
const INLINE_CHILD = hasFlag(process.argv, '--inline-child') ? (flagValue(process.argv, '--inline-child') ?? '') : null;
if (INLINE_CHILD === '' || INLINE_CHILD?.startsWith('--')) {
  console.log('  ❌ --inline-child requires a result file; it is how test-all.mjs starts its own inline sections, not a flag to pass by hand');
  process.exit(1);
}

// A scratch copy left by a killed run used to poison every walker that follows:
// `.gitignore` hides it and the copy carries no `.git`, so neither `git status`
// nor `isNestedCheckout()` could see it, and the layout guards read a second
// copy of `tests/` as several hundred misplaced suites.
//
// What makes the run correct is `isScratchDir` in the walkers, not this sweep —
// they skip a leftover whether it gets removed or not. This only reclaims the
// disk, which is why it can afford the age gate that keeps it off a scratch a
// concurrent run is still writing into.
//
// Placed before the `--only` exit below: the 264-failure run is exactly the one
// a developer then re-runs with `--only core-test-layout` to look closer, and a
// sweep they skip past would leave that second run behaving differently again.
//
// Not in the inline sections' child: the run that started it has just swept,
// and a directory it could not remove would be warned about, and counted, twice.
{
  const { removed, failed } = INLINE_CHILD === null ? sweepScratchDirs(ROOT) : { removed: [], failed: [] };
  // Only speak when there was something to say. A sweep is silent on the
  // overwhelming majority of runs, and a line reporting that nothing happened
  // would be noise at the top of every one of them. `kept` is deliberately not
  // reported: a young scratch is somebody else's live run, and it is none of
  // this run's business.
  for (const name of removed) {
    console.log(`  🧹 removed a stale scratch copy from an interrupted run: ${name}/`);
  }
  for (const { name, error } of failed) {
    // Not fatal — the walkers skip it, so every guard below still grades the
    // real tree — but not silent either: something is holding a directory this
    // run tried to delete, and that is worth knowing before it becomes a
    // disk-space question.
    warn(`could not remove the stale scratch copy ${name}/ (${error}) — the guards skip it, so this run is unaffected`);
  }
}

// `--only=providers/x` must not read as "no filter": the discovered-test
// runner exits 1 when a filter matches nothing, precisely so a path typo can
// never turn CI green — and a silently dropped filter runs the whole suite
// instead, which looks like a pass of the subset that was asked for.
// `--only` supplied without a value must stay a usage error, not fall through
// to "no filter": that would run everything and read as a pass of the subset
// that was asked for — the same silent substitution this file's flag reading
// was fixed for.
// How many discovered suites run at once. In order of precedence:
//   --jobs N                 this run
//   CALLBACK_TEST_JOBS=N   this machine (a shell profile, a CI job)
//   every available CPU      the default
// 1 keeps the original loop: every suite imported into this process, in order.
// A value that is not a positive integer is a usage error either way, for the
// reason --only's is below: a typo that silently falls back to the default
// reads as the run that was asked for.
const JOBS = (() => {
  const fromFlag = hasFlag(process.argv, '--jobs');
  const raw = fromFlag ? (flagValue(process.argv, '--jobs') ?? '') : (process.env.CALLBACK_TEST_JOBS ?? '').trim();
  if (!fromFlag && raw === '') return availableParallelism();
  if (!/^[1-9]\d*$/.test(raw)) {
    console.log(`  ❌ ${fromFlag ? '--jobs' : 'CALLBACK_TEST_JOBS'} must be a positive integer, e.g. ${fromFlag ? '--jobs 4' : 'CALLBACK_TEST_JOBS=4'} (got "${raw}")`);
    process.exit(1);
  }
  return Number(raw);
})();
// Everything this run starts inherits a serial default. Some suites launch a
// test-all of their own; one that fanned out again inside a worker slot would
// put N x N processes on N cores, and its output would stop being comparable
// with the serial runs those suites were written against.
process.env.CALLBACK_TEST_JOBS = '1';

const ONLY = hasFlag(process.argv, '--only') ? (flagValue(process.argv, '--only') ?? '') : null;

// `--needs browser`: only the discovered suites that declare one of these
// tools (tests/required-tools.mjs), with the tool REQUIRED, so a suite that
// would skip for lack of it fails instead. Composes with
// --only. Like --only, it skips every inline section.
const NEEDS = hasFlag(process.argv, '--needs') ? (flagValue(process.argv, '--needs') ?? '') : null;

// `--shard i/n`: one slice of a full run (tests/shard.mjs). Only of a full run,
// and only in parallel: --only and --needs already pick their own subset, and
// the serial loop runs the inline sections in this process, where a shard
// other than the first could not leave them out. Checked before either of
// those runs starts, so a combination is a usage error rather than a run of
// something else. The inline sections' child is started with the same command
// line and serial by design, so it skips the checks.
const SHARD = (() => {
  if (!hasFlag(process.argv, '--shard')) return null;
  const parsed = parseShard(flagValue(process.argv, '--shard') ?? '');
  if (parsed.error) {
    console.log(`  ❌ ${parsed.error}`);
    process.exit(1);
  }
  if (INLINE_CHILD === null && (ONLY !== null || NEEDS !== null)) {
    console.log('  ❌ --shard slices a full run; it cannot be combined with --only or --needs');
    process.exit(1);
  }
  if (INLINE_CHILD === null && JOBS === 1) {
    console.log('  ❌ --shard runs the suites in parallel; it cannot be combined with --jobs 1 or CALLBACK_TEST_JOBS=1');
    process.exit(1);
  }
  return parsed;
})();
if (NEEDS !== null) {
  const tools = NEEDS.split(',').map((t) => t.trim()).filter(Boolean);
  const unknown = tools.filter((t) => !Object.hasOwn(REQUIRED_TOOL_ENV, t));
  if (tools.length === 0 || NEEDS.startsWith('--') || unknown.length) {
    console.log(`  ❌ --needs takes a comma-separated list of: ${Object.keys(REQUIRED_TOOL_ENV).join(', ')}${unknown.length ? ` (got "${unknown.join('", "')}")` : ''}`);
    process.exit(1);
  }
  if (ONLY !== null && (ONLY === '' || ONLY.startsWith('--'))) {
    console.log('  ❌ --only requires a path substring, e.g. --only providers/lever');
    process.exit(1);
  }
  // Set before any suite starts: children inherit it, and toolRequired()
  // reads it on every call in this process.
  requireNodeFloor();
  for (const tool of tools) process.env[REQUIRED_TOOL_ENV[tool]] = '1';
  console.log(`\n🧪 Callback test suite (--needs ${tools.join(',')}${ONLY ? ` --only ${ONLY}` : ''})\n`);
  await runDiscovered(ONLY || null, tools);
  finish();
}

if (ONLY !== null) {
  if (ONLY === '' || ONLY.startsWith('--')) {
    console.log('  ❌ --only requires a path substring, e.g. --only providers/lever');
    process.exit(1);
  }
  requireNodeFloor();
  console.log('\n🧪 Callback test suite (--only ' + ONLY + ')\n');
  await runDiscovered(ONLY);
  finish();
}

// From here on this is a full run, and full runs take turns: two at once on one
// machine each get half its cores and overrun their timeouts. See
// engine/lib/test-queue.mjs. Not in the inline sections' child, whose parent holds the
// queue already.
if (INLINE_CHILD === null) {
  requireNodeFloor();
  try {
    await holdTestQueue();
  } catch (err) {
    console.log(`  ❌ ${err.message}`);
    process.exit(1);
  }
}

// More than one job: the inline sections go to a child and the discovered
// suites start now, not after them. One suite gains nothing from a process of
// its own, as in runDiscovered(), and none at all is the hard failure
// runDiscovered() reports once the sections have run.
if (INLINE_CHILD === null && JOBS > 1) {
  const all = discoverTests(TESTS_DIR);
  const files = SHARD ? pickShard(all, SHARD) : all;
  if (SHARD) {
    const inline = runsInlineSections(SHARD) ? ', and the inline sections' : '; the inline sections run in shard 1';
    console.log(`\n🧪 shard ${SHARD.index}/${SHARD.count}: ${files.length} of ${all.length} discovered suites${inline}\n`);
    if (files.length === 0) {
      // More shards than suites. Green here would read as a slice that passed.
      fail(`shard ${SHARD.index}/${SHARD.count} has no suites to run (${all.length} discovered): use fewer shards`);
      finish();
    }
  }
  if (files.length > 1 || SHARD) {
    await runDiscoveredParallel(files, JOBS, { withInlineSections: !SHARD || runsInlineSections(SHARD) });
    finish();
  }
}

// What the inline sections' child reports back, written as the process ends
// so that a section that threw or exited still hands over what it counted;
// `completed` is how the parent tells that from a run that reached the end.
let inlineSectionsCompleted = false;
let inlineRunnerFailed = false;
if (INLINE_CHILD !== null) {
  process.on('exit', () => {
    try {
      writeFileSync(INLINE_CHILD, JSON.stringify({ ...results(), failures: failureList(), completed: inlineSectionsCompleted, runnerFailed: inlineRunnerFailed }));
    } catch {
      // Nothing to report to: the parent reads a missing file as sections that died.
    }
  });
}

// ── INLINE SECTIONS: BEGIN ──────────────────────────────────────
// From here to the END marker is what `--inline-child` runs.
// tests/test-all-inline-jobs.test.mjs replaces this stretch with fixture
// sections, so both markers have to stay where the stretch starts and ends.

console.log('\n🧪 Callback test suite\n');

// ── 1. SYNTAX CHECKS ────────────────────────────────────────────

console.log('1. Syntax checks');

// RECURSIVE, and sharing its walk with `npm run lint`. This read the
// repository root non-recursively, which covered 121 of the ~575 .mjs files
// here and printed a `syntax OK` line for each one — so the 263 files under
// tests/ were absent from a log that looked complete. It also narrowed by one
// every time a file moved out of the root, silently: an earlier change moved eleven suites
// into tests/ and another nine, and the shortfall was only noticed later as a
// two-check arithmetic discrepancy. Both scopes now come from the
// same collector, so neither can drift from the other again.
const mjsFiles = collectMjsFiles(ROOT).map(f => f.slice(ROOT.length + 1).replace(/\\/g, '/'));

// State the scope in one line. The per-file `syntax OK` output is what hid the
// old shortfall: a number the reader can compare against `npm run lint`'s own
// total makes a narrowing visible at a glance instead of requiring someone to
// diff two runs' pass labels.
console.log(`  (${mjsFiles.length} .mjs files, recursive from the repository root)`);

// One process parses all of them, and `node --check` then runs only on a file
// that pass did not vouch for, so a failure below carries the diagnostic it
// always carried (engine/lib/syntax-check.mjs). One `node --check` per file,
// even eight at a time, was 22 s of starting node for 0.3 s of parsing.
// Results come back by index and are reported in collector order, so the log
// does not depend on what finished first.
const { errors: syntaxErrors, fastPassUnavailable } = await checkSyntax(mjsFiles, { cwd: ROOT, node: NODE });
if (fastPassUnavailable) {
  // Not a failure and not a narrower check: every file went through
  // `node --check` instead. Said out loud because it costs about 20 s a run,
  // and nothing else here would show where they went.
  console.log(`  (the single-process parse did not run: ${fastPassUnavailable}; each file was checked with node --check instead)`);
}

// A bare catch reports a child killed on timeout, or one that never spawned, as
// "has syntax errors" — sending the reader hunting for a parse error that does
// not exist. Keep enough of the child's own diagnosis to tell those apart.
const describeCheckFailure = (err) => {
  if (err?.killed || err?.signal === 'SIGTERM' || err?.code === 'ETIMEDOUT') {
    return `node --check timed out after ${NODE_CHECK_TIMEOUT_MS}ms${err.signal ? ` (signal ${err.signal})` : ''}`;
  }
  const stderr = String(err?.stderr ?? '').trim();
  if (!stderr) return `no stderr (exit ${err?.code ?? 'unknown'})`;
  const clipped = stderr.length > 2000
    ? `${stderr.slice(0, 2000)}\n    ... (${stderr.length - 2000} more chars)`
    : stderr;
  return clipped.replace(/\n/g, '\n    ');
};

mjsFiles.forEach((f, i) => {
  if (!syntaxErrors[i]) {
    pass(`${f} syntax OK`);
  } else {
    fail(`${f} has syntax errors\n    ${describeCheckFailure(syntaxErrors[i])}`);
  }
});

// ── 2. SCRIPT EXECUTION ─────────────────────────────────────────

console.log('\n2. Script execution (graceful on empty data)');

// How much of its budget a script may consume before the suite says so. High
// enough that ordinary CI variance stays quiet, low enough to leave room to act
// before the kill: at 0.75 a 30s script warns at 22.5s, nearly a full run of
// headroom.
const SLOW_SCRIPT_WARN_FRACTION = 0.75;

/**
 * Whether a failed run died with an UNCAUGHT exception rather than exiting.
 *
 * The two are not the same outcome and only one of them is ever "expected".
 * Node prints an uncaught error as `SomeError: message` at the start of a line
 * followed by a stack; a script reporting its own problem and exiting non-zero
 * prints neither. Both parts are required, so a script whose own diagnostic
 * happens to start with "Error: " is not mistaken for a crash.
 *
 * @param {{stderr?: string}|null} failure
 * @returns {boolean}
 */
function crashedBeforeRunning(failure) {
  const stderr = String(failure?.stderr ?? '');
  return /^[A-Za-z]*Error(?: \[[^\]]+\])?: /m.test(stderr) && /\n\s+at /.test(stderr);
}

const scripts = [
  // --dry-run: this script resolves ROOT from import.meta.url and writes
  // data/applications.md in place. On a provisioned working
  // copy with a real tracker present, running it without --dry-run mutates user
  // data. Harmless in this repo (no tracker shipped), risky for end users who run
  // tests inside their active Callback workspace.
  { name: 'engine/merge-tracker.mjs --dry-run', expectExit: 0 },
  { name: 'engine/validate-portals.mjs --file templates/portals.example.yml', expectExit: 0 },
  // Missing-file run: must exit 0 gracefully and hit no network. Do not use the
  // default portals.yml because end-user workspaces often have a real user-layer
  // portals file that would trigger a live remote sweep during tests.
  { name: 'engine/verify-portals.mjs --file .tmp-test-missing-portals.yml', expectExit: 0 },
  // --help must exit fast on its own, never fall through to the
  // full network sweep (which is what "no output for minutes" looks like).
  { name: 'engine/verify-portals.mjs --help', expectExit: 0 },
  { name: 'engine/archive-posting.mjs --help', expectExit: 0 },
];

const scriptTmp = mkdtempSync(join(ROOT, SCRATCH_PREFIX));
try {
  // Claim before copying or running scripts. If this fails, stop and let the
  // finally below remove the unused directory rather than run without an owner.
  markScratchOwner(scriptTmp);
  // Never copied, at any depth: dependency trees and git metadata. Nothing run
  // from the throwaway copy reads them (module resolution walks up into the
  // real ROOT/node_modules, which is how the root-level exclusion already
  // worked), and a nested web/node_modules is ~400 MB on a machine that has
  // installed the web app's deps — copying it dominated this section.
  const EXCLUDE_AT_ANY_DEPTH = new Set(['node_modules', '.git']);

  // Mirror `src` into `dest`. The nested-checkout skip this used to spell out
  // is walkTree's now, applied on every descent and never to the walk root —
  // which is exactly the asymmetry this needed. A linked worktree
  // carries a `.git` FILE, so EXCLUDE_AT_ANY_DEPTH never fires on one, and
  // copying it doubles this section's cost while seeding the throwaway tree
  // with a stale duplicate of every script; but ROOT's own `.git` is
  // legitimately a file when the suite is run FROM a worktree, where testing it
  // would copy nothing at all.
  const copyDirSync = (src, dest, exclude = []) => {
    mkdirSync(dest, { recursive: true });
    // A leftover scratch copy from an interrupted run is skipped by walkTree at
    // any depth, so this copy can no longer nest it inside its own — which is
    // how an earlier change's `.tmp-script-test-OP9Bzd/.tmp-script-test-tBjFgy/…` came to
    // exist. That includes the directory a concurrent run is writing into right
    // now, which the startup sweep deliberately leaves alone. Directories only:
    // a source FILE carrying the prefix is still copied, so no script check can
    // pass by not running.
    const mirror = (abs) => join(dest, relative(src, abs));
    walkTree(src, {
      // statSync semantics: a symlinked directory is descended and copied, as
      // this has always done.
      links: 'follow',
      skip: (entry, _dir, depth) =>
        EXCLUDE_AT_ANY_DEPTH.has(entry.name)
        // Everything else is a top-level workspace dir (data/, reports/, …) and
        // is matched by basename ONLY at the repo root (depth 0), so nested
        // fixture subdirs called data or reports still get copied.
        || (depth === 0 && exclude.includes(entry.name)),
      // Directories are materialised even when empty, which the old recursion
      // did by mkdir-ing before it read.
      onDir: (abs) => mkdirSync(mirror(abs), { recursive: true }),
      // A file that is gone by the time it is copied was never part of the
      // tree under test: the discovered suites run during this copy,
      // and some keep a lock, a probe or a fixture in the checkout for a
      // moment. The walk already passes over a directory that vanishes under
      // it; anything else that goes wrong with a copy still stops the run.
      onFile: (abs) => {
        try {
          copyFileSync(abs, mirror(abs));
        } catch (err) {
          if (err?.code !== 'ENOENT' || existsSync(abs)) throw err;
        }
      },
    });
  };

  const excludeDirs = [
    // node_modules and .git are not listed here — EXCLUDE_AT_ANY_DEPTH above
    // drops them wherever they occur, root included.
    'data',
    'reports',
    '.update-lock',
    '.callback-web',
    '.playwright-mcp',
    '.agents',
    'cdp-diff.patch',
    'cdp-diff-focused.patch',
    'test_diff.patch',
    'test_diff_utf8.patch',
    // A marker redirects the data root, and the copy would follow the
    // developer's to their real data.
    MARKER_FILE,
    basename(scriptTmp),
  ];
  copyDirSync(ROOT, scriptTmp, excludeDirs);

  mkdirSync(join(scriptTmp, 'data'), { recursive: true });
  mkdirSync(join(scriptTmp, 'reports'), { recursive: true });
  // The throwaway copy excludes user data, but these empty scaffolds are tracked.
  mkdirSync(join(scriptTmp, 'data', 'offers'), { recursive: true });
  mkdirSync(join(scriptTmp, 'data', 'parser-output'), { recursive: true });
  for (const file of [
    'data/.gitkeep',
    'data/offers/.gitkeep',
    'data/parser-output/.gitkeep',
    'reports/.gitkeep',
  ]) {
    writeFileSync(join(scriptTmp, file), '', 'utf-8');
  }
  writeFileSync(
    join(scriptTmp, 'data', 'applications.md'),
    '# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n',
    'utf-8'
  );

  // The copy is its own data root: no override, and no marker copied in, so
  // each script falls through to the directory it runs from. Passed
  // explicitly because a child inherits the environment otherwise, and an
  // inherited CALLBACK_ROOT outranks the script's own location — these
  // smoke tests appended a fixture row to the developer's real
  // data/assessments.tsv that way, on every run.
  const scratchEnv = ownRootEnv();

  for (const script of scripts) {
    // Let a pending SIGINT/SIGTERM land between scripts. This loop is otherwise
    // one synchronous stretch, the longest in the file, and a signal handler
    // cannot run inside one.
    await new Promise((resolve) => setImmediate(resolve));
    const { name, allowFail, timeoutMs } = script;
    const parts = name.split(' ');
    const scriptFile = parts[0];
    const args = parts.slice(1);
    // WHETHER a budget was declared is read from the key's presence, never
    // inferred from its value. Every in-band sentinel here is also a value
    // somebody could write, and each one costs a bug: the first draft used
    // `??` for the budget and truthiness for the override, so `timeoutMs: 0`
    // meant "no budget" to one line and "default" to the next; the second used
    // `null` as its absent-marker, so an explicit `timeoutMs: null` skipped
    // validation and silently took the default. `hasOwn` cannot be spoofed by
    // a value, so the question has one answer.
    //
    // A declared-but-unusable value then fails loudly rather than falling back.
    // This list is hand-edited, so a bad entry is a typo in the suite's own
    // definition, and quietly substituting the default would hide it behind the
    // very budget it was trying to set. `timeoutMs: undefined` is caught too —
    // writing the key at all is a claim, and an unusable claim is a mistake.
    // Integer, not merely finite: execFileSync rejects a fractional timeout with
    // ERR_OUT_OF_RANGE, so `timeoutMs: 0.5` would pass a "looks like a number"
    // check here and then blow up inside the run with an error about neither
    // this list nor this script. Validation that stops short of what the
    // consumer accepts just moves the failure somewhere less legible.
    const declared = Object.hasOwn(script, 'timeoutMs');
    if (declared && (!Number.isInteger(timeoutMs) || timeoutMs <= 0)) {
      fail(`${name} declares an unusable timeoutMs (${String(timeoutMs)}) — must be a positive integer number of milliseconds`);
      continue;
    }
    // Same rule for the declared exit status. Every entry wrote `expectExit`
    // and nothing read it: a pass meant exit 0 whatever the entry said, so
    // `expectExit: 1` was a claim no check stood behind.
    const expectExit = Object.hasOwn(script, 'expectExit') ? script.expectExit : 0;
    if (!Number.isInteger(expectExit) || expectExit < 0) {
      fail(`${name} declares an unusable expectExit (${String(expectExit)}) — must be a non-negative integer exit status`);
      continue;
    }
    const budgetMs = declared ? timeoutMs : DEFAULT_SCRIPT_TIMEOUT_MS;
    const startedAt = Date.now();
    // Spread rather than defaulted: `{ timeout: undefined }` reads to
    // execFileSync as "no timeout at all", which would turn a hung script into
    // a hung CI job. Absent means absent, so run()'s own default stands.
    const result = run(NODE, [join(scriptTmp, scriptFile), ...args], {
      cwd: scriptTmp,
      env: scratchEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(declared ? { timeout: timeoutMs } : {}),
    });
    const elapsedMs = Date.now() - startedAt;
    // A budget a script can raise for itself is a place to hide in, unless
    // something still notices it creeping. Nothing did: spending 29 of 30
    // seconds looked exactly like spending 2 — the suite reported a pass either
    // way, right up to the run where it did not.
    //
    // So the ceiling is not the only signal any more. A script that eats most
    // of its budget says so while it is still passing, which is the point at
    // which someone can act. This is a WARNING rather than a failure on
    // purpose: a loaded runner is a normal reason to be slow, and turning that
    // into a red run would trade one false failure for another.
    if (result !== null && elapsedMs > budgetMs * SLOW_SCRIPT_WARN_FRACTION) {
      warn(`${name} used ${(elapsedMs / 1000).toFixed(1)}s of its ${(budgetMs / 1000).toFixed(0)}s budget `
        + `(${Math.round((elapsedMs / budgetMs) * 100)}%) — it is passing, but it is close to being killed for time`);
    }
    // A signal kill (a timeout) has no exit status, so it can never match.
    const failure = result === null ? lastRunFailure() : null;
    const status = result !== null ? 0 : (failure?.status ?? null);
    const crashed = result === null && crashedBeforeRunning(failure);
    if (status === expectExit && !crashed) {
      pass(`${name} exits ${expectExit} as declared`);
    } else if (allowFail && status !== null && !crashed) {
      // Allowed, not confirmed: the exit depends on user data a developer's
      // copy may carry, so say what happened rather than why it might have.
      warn(`${name} exited ${status}, not the declared ${expectExit} (allowFail: its exit depends on user data)`);
    } else if (allowFail && crashed) {
      // allowFail says "a non-zero exit is expected here", never "any outcome
      // is fine". A script that dies with an uncaught exception did not run at
      // all: a script that threw a ReferenceError at module scope once exited 1
      // like a missing cv.md, and the suite printed the reassuring warning for a
      // script that never reached a single check.
      fail(`${name} crashed before running — allowFail covers an expected exit, not an uncaught error${formatRunFailure()}`);
    } else {
      // Include the child's exit status and streams. Without them a CI-only
      // failure arrives as a bare `<name> crashed`: no stack, no assertion
      // text, no exit code, and nothing a reader can act on.
      fail(`${name} ${crashed || status === null ? 'crashed' : `exited ${status}, not the declared ${expectExit}`}${formatRunFailure()}`);
    }
  }

  // assessment-log.mjs CLI contract: help aliases print one shared
  // usage block, unknown leading-dash arguments fail loudly, and the existing
  // add/summary paths still accept ordinary values that merely contain dashes.
  {
    const assessmentCli = (...argv) => spawnSync(NODE, [join(scriptTmp, 'engine/assessment-log.mjs'), ...argv], {
      cwd: scriptTmp,
      env: scratchEnv,
      encoding: 'utf-8',
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const helpR = assessmentCli('--help');
    const hR = assessmentCli('-h');
    if (helpR.status === 0 && hR.status === 0 && helpR.stdout.includes('Usage:')
        && hR.stdout === helpR.stdout
        && helpR.stderr === '' && hR.stderr === '') {
      pass('assessment-log.mjs --help/-h print the shared usage block and exit 0');
    } else {
      fail(`assessment-log.mjs help handling broken: ${JSON.stringify({ help: { status: helpR.status, stdout: helpR.stdout, stderr: helpR.stderr }, h: { status: hR.status, stdout: hR.stdout, stderr: hR.stderr } })}`);
    }

    const typoR = assessmentCli('--sumary');
    const misplacedAddFlagR = assessmentCli('--company', 'Acme-Co');
    if (typoR.status === 1 && typoR.stderr.includes('unrecognized flag')
        && typoR.stderr.includes('--sumary') && typoR.stderr.includes('Valid flags:')
        && typoR.stderr.includes('Usage:') && typoR.stdout === ''
        && misplacedAddFlagR.status === 1 && misplacedAddFlagR.stderr.includes('--company')) {
      pass('assessment-log.mjs rejects and names an unrecognized leading-dash flag');
    } else {
      fail(`assessment-log.mjs unknown flag handling broken: ${JSON.stringify({ typo: { status: typoR.status, stdout: typoR.stdout, stderr: typoR.stderr }, misplacedAddFlag: { status: misplacedAddFlagR.status, stdout: misplacedAddFlagR.stdout, stderr: misplacedAddFlagR.stderr } })}`);
    }

    const addR = assessmentCli(
      'add', '--company', 'Acme-Co', '--platform', 'eSkill', '--subject',
      '-Data-Analysis', '--threshold', '70', '--score', '85'
    );
    const summaryR = assessmentCli('--summary');
    let added = null;
    try { added = JSON.parse(addR.stdout); } catch {}
    if (addR.status === 0 && added?.added === true
        && added.row?.[1] === 'Acme-Co' && added.row?.[4] === '-Data-Analysis'
        && summaryR.status === 0 && summaryR.stdout.includes('Acme-Co')
        && summaryR.stdout.includes('Data-Analysis')) {
      pass('assessment-log.mjs preserves add/summary flags and dash-containing values');
    } else {
      fail(`assessment-log.mjs existing CLI behavior regressed: ${JSON.stringify({ add: { status: addR.status, stdout: addR.stdout, stderr: addR.stderr }, summary: { status: summaryR.status, stdout: summaryR.stdout, stderr: summaryR.stderr } })}`);
    }
  }

} finally {
  rmSync(scriptTmp, { recursive: true, force: true });
}

try {
  const tmp = mkdtempSync(join(tmpdir(), 'callback-cv-facts-'));
  const hiddenScriptMetric = join(tmp, 'hidden-script-metric.html');
  const visibleMetric = join(tmp, 'visible-metric.html');
  writeFileSync(
    hiddenScriptMetric,
    '<html><body><script>const claim = "500 users";</script\t\n bar><p>Generated CV</p></body></html>'
  );
  // The metric must be one NO real cv.md can support. verify-cv-facts.mjs
  // validates against the LIVE source files, so a plausible fixture number
  // silently inverts this assertion for any user whose CV happens to contain
  // it: on a checkout whose cv.md read "~500 active users/month", the old
  // "500 users" fixture was genuinely SUPPORTED, verify-cv-facts correctly
  // declined to flag it, and this test reported that correct behaviour as a
  // miss. The test passed or failed depending on whose CV was checked out.
  writeFileSync(
    visibleMetric,
    '<html><body><p>Improved onboarding for 918273645 users.</p></body></html>'
  );
  // The suite pins CALLBACK_ROOT at a temp dir with no cv.md. Without a
  // source file the script exits 1 and says so, and a check that only looks
  // at the status reports that as "script contents were visible".
  writeFileSync(join(tmp, 'cv.md'), '# Jordan Example\n\n- Led a team of 4 engineers.\n');
  const factEnv = { ...process.env, CALLBACK_ROOT: tmp, CALLBACK_DATA_DIR: '' };

  const hiddenResult = run(NODE, ['engine/verify-cv-facts.mjs', hiddenScriptMetric], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: factEnv,
  });
  if (hiddenResult !== null) {
    pass('verify-cv-facts strips script tags with irregular closing tags');
  } else {
    fail('verify-cv-facts treated script contents as visible CV facts');
  }

  if (runRejects(NODE, ['engine/verify-cv-facts.mjs', visibleMetric], {
    stderr: /Metric-like claims absent from sources:\n\s+- 918273645 users/,
  }, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: factEnv,
  })) {
    pass('verify-cv-facts still flags visible unsupported metrics');
  } else {
    fail(`verify-cv-facts missed a visible unsupported metric${formatRunFailure()}`);
  }

  rmSync(tmp, { recursive: true, force: true });
} catch (e) {
  fail(`verify-cv-facts regression tests crashed: ${e.message}`);
}

// verify-ats.mjs: a clean single-column CV must score high and exit 0; an
// ATS-hostile CV (table layout + content image + missing headings) must exit 1
// and surface the specific issues. --json prints the full result on both paths,
// so we can assert on the reported issues even when the process exits non-zero.
let atsTmp;
try {
  const tmp = mkdtempSync(join(tmpdir(), 'callback-ats-'));
  atsTmp = tmp;
  const cleanCv = join(tmp, 'clean-cv.html');
  const hostileCv = join(tmp, 'hostile-cv.html');

  writeFileSync(
    cleanCv,
    `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<style>body{font-family:'Liberation Sans',Arial,sans-serif;} .section-title{font-weight:700;}</style></head><body>
<div class="header"><h1>Jane Smith</h1>
<div class="contact-row"><a href="mailto:jane@example.com">jane@example.com</a> | +1 415 555 0100 | Remote</div></div>
<div class="section"><div class="section-title">Professional Summary</div><p>Senior backend engineer with a
decade building reliable, high-throughput distributed systems on Kubernetes, with a focus on observability,
cost efficiency and clean, well-tested Python services used daily across the organization.</p></div>
<div class="section"><div class="section-title">Work Experience</div><p>Staff Engineer, Acme Corp
(2020-present). Built and operated the core payments platform across multiple engineering teams.</p></div>
<div class="section"><div class="section-title">Education</div><p>B.S. Computer Science, 2018.</p></div>
<div class="section"><div class="section-title">Skills</div><p>Python, Kubernetes, Docker, PostgreSQL.</p></div>
</body></html>`
  );
  writeFileSync(
    hostileCv,
    `<html><head><style>body{font-family:'Comic Sans MS',cursive;}</style></head><body>
<table><tr><td><img src="skills.png"></td><td><h1>John</h1></td></tr>
<tr><td>Experience</td><td>2020</td></tr></table></body></html>`
  );

  const cleanRes = spawnSync(NODE, ['engine/verify-ats.mjs', cleanCv, '--json'], { cwd: ROOT, encoding: 'utf-8' });
  const cleanJson = JSON.parse(cleanRes.stdout);
  if (cleanRes.status === 0 && cleanJson.pass === true && cleanJson.score >= 80) {
    pass('verify-ats scores a clean single-column CV high and exits 0');
  } else {
    fail(`verify-ats mis-scored a clean CV (status=${cleanRes.status}, score=${cleanJson.score})`);
  }

  const hostileRes = spawnSync(NODE, ['engine/verify-ats.mjs', hostileCv, '--json'], { cwd: ROOT, encoding: 'utf-8' });
  const hostileJson = JSON.parse(hostileRes.stdout);
  const messages = hostileJson.issues.map(i => i.message.toLowerCase());
  const flaggedTable = messages.some(m => m.includes('<table>'));
  const flaggedSections = messages.some(m => m.includes('education') || m.includes('skills'));
  if (hostileRes.status === 1 && hostileJson.pass === false && flaggedTable && flaggedSections) {
    pass('verify-ats fails an ATS-hostile CV and flags the table layout + missing sections');
  } else {
    fail(`verify-ats did not properly flag a hostile CV (status=${hostileRes.status}, table=${flaggedTable}, sections=${flaggedSections})`);
  }
} catch (e) {
  fail(`verify-ats regression tests crashed: ${e.message}`);
} finally {
  if (atsTmp) rmSync(atsTmp, { recursive: true, force: true });
}

// ── 3. LIVENESS CLASSIFICATION ──────────────────────────────────

console.log('\n3. Liveness classification');

try {
  const { classifyLiveness } = await import(pathToFileURL(join(ROOT, 'engine/liveness-core.mjs')).href);

  const expiredChromeApply = classifyLiveness({
    finalUrl: 'https://example.com/jobs/closed-role',
    bodyText: 'Company Careers\nApply\nThe job you are looking for is no longer open.',
    applyControls: [],
  });
  if (expiredChromeApply.result === 'expired') {
    pass('Expired pages are not revived by nav/footer "Apply" text');
  } else {
    fail(`Expired page misclassified as ${expiredChromeApply.result}`);
  }

  const activeWorkdayPage = classifyLiveness({
    finalUrl: 'https://example.workday.com/job/123',
    bodyText: [
      '663 JOBS FOUND',
      'Senior AI Engineer',
      'Join our applied AI team to ship production systems, partner with customers, and own delivery across evaluation, deployment, and reliability.',
    ].join('\n'),
    applyControls: ['Apply for this Job'],
  });
  if (activeWorkdayPage.result === 'active') {
    pass('Visible apply controls still keep real job pages active');
  } else {
    fail(`Active job page misclassified as ${activeWorkdayPage.result}`);
  }

  const closedMycareersfuture = classifyLiveness({
    finalUrl: 'https://www.mycareersfuture.gov.sg/job/engineering/senior-staff-embedded-software-engineer',
    bodyText: [
      'Senior Staff Embedded Software Engineer',
      'MaxLinear Asia Singapore Private Limited',
      '9 applications    Posted 27 Oct 2025    Closed on 26 Nov 2025',
      'Applications have closed for this job',
      'Log in to Apply',
      "You'll need to log in with Singpass to verify your identity.",
      'Roles & Responsibilities: design, develop and maintain embedded firmware for broadband communications ICs.',
    ].join('\n'),
    applyControls: ['Log in to Apply'],
  });
  if (closedMycareersfuture.result === 'expired') {
    pass('Closed postings with "Applications have closed" banner are detected');
  } else {
    fail(`Closed mycareersfuture posting misclassified as ${closedMycareersfuture.result}`);
  }

  // Welcome to the Jungle renders its closure banner with a typographic
  // apostrophe (U+2019), not the ASCII one the pattern was spelled with, so the
  // banner never matched and a closed posting came back "uncertain".
  const closedWttjTypographicApostrophe = classifyLiveness({
    status: 200,
    finalUrl: 'https://www.welcometothejungle.com/fr/companies/acme/jobs/graphiste_paris',
    bodyText: [
      'Cette offre n’est plus disponible.',
      'ACME',
      'Graphiste & Motion Designer',
      'CDI    Paris    Télétravail fréquent',
      'Descriptif du poste : conception d’identités visuelles et d’animations pour les campagnes de la marque.',
      'Profil recherché : 3 ans d’expérience minimum, maîtrise de la suite Adobe et d’After Effects.',
    ].join('\n'),
    applyControls: [],
  });
  if (closedWttjTypographicApostrophe.result === 'expired') {
    pass('Closure banners written with a typographic apostrophe are detected');
  } else {
    fail(`WTTJ closed posting misclassified as ${closedWttjTypographicApostrophe.result}`);
  }

  // Same normalization, accent side: the pattern is spelled "pourvu" but the
  // page says "pourvue"/"déjà" with diacritics.
  const closedAccentedBanner = classifyLiveness({
    status: 200,
    finalUrl: 'https://example.fr/offres/directeur-artistique',
    bodyText: [
      'Offre déjà pourvue',
      'Directeur artistique',
      'Cette annonce est conservée à titre d’archive.',
      'Missions : direction de création, suivi de production, relation client sur les campagnes annuelles.',
    ].join('\n'),
    applyControls: [],
  });
  if (closedAccentedBanner.result === 'expired') {
    pass('Accented French closure banners are detected');
  } else {
    fail(`Accented French banner misclassified as ${closedAccentedBanner.result}`);
  }

  const cloudflareChallenge = classifyLiveness({
    status: 403,
    finalUrl: 'https://www.pracuj.pl/praca/sap-consultant,oferta,1004870954',
    bodyText: 'www.pracuj.pl\nJust a moment...\nPerforming security verification\nThis website uses a security service to protect against malicious bots.\nRay ID: a06489bab8bc4cd7\nPerformance and Security by Cloudflare',
    applyControls: [],
  });
  if (cloudflareChallenge.result === 'uncertain' && cloudflareChallenge.code === 'bot_challenge') {
    pass('Cloudflare anti-bot challenge pages are uncertain, not expired');
  } else {
    fail(`Cloudflare challenge misclassified as ${cloudflareChallenge.result} (${cloudflareChallenge.code})`);
  }

  const blocked403 = classifyLiveness({
    status: 403,
    finalUrl: 'https://www.pracuj.pl/praca/sap-consultant,oferta,1004870954',
    bodyText: 'Access denied',
    applyControls: [],
  });
  if (blocked403.result === 'uncertain' && blocked403.code === 'access_blocked') {
    pass('HTTP 403 is treated as access-blocked (uncertain), not expired');
  } else {
    fail(`HTTP 403 misclassified as ${blocked403.result} (${blocked403.code})`);
  }

  const activePolishPosting = classifyLiveness({
    status: 200,
    finalUrl: 'https://www.pracuj.pl/praca/administrator-sap-utilities-warszawa,oferta,1004870954',
    bodyText: 'Administrator SAP Utilities. Connectis_. Siedziba firmy: Chmielna 71, Warszawa. '.repeat(6),
    applyControls: ['Aplikuj Aplikuj na ogłoszenie'],
  });
  if (activePolishPosting.result === 'active') {
    pass('Polish "Aplikuj" apply control marks a loaded posting active');
  } else {
    fail(`Polish apply control not recognized: ${activePolishPosting.result} (${activePolishPosting.code})`);
  }

  const redirectedOffPosting = classifyLiveness({
    status: 200,
    requestedUrl: 'https://jobs.careers.microsoft.com/professionals/us/en/job/1399802/Intune-Support-Engineer',
    finalUrl: 'https://apply.careers.microsoft.com/careers?start=0&sort_by=timestamp',
    bodyText: 'Search jobs. Partner Marketing Manager. Software Engineer II. Browse all open positions at Microsoft. '.repeat(6),
    applyControls: ['Apply now', 'Apply now', 'Apply now'],
  });
  if (redirectedOffPosting.result === 'uncertain' && redirectedOffPosting.code === 'redirected_off_posting') {
    pass('Dead permalink 301 to a generic listing is uncertain, not revived by other jobs\' Apply buttons');
  } else {
    fail(`Off-posting redirect misclassified as ${redirectedOffPosting.result} (${redirectedOffPosting.code})`);
  }

  const redirectKeepingJobId = classifyLiveness({
    status: 200,
    requestedUrl: 'https://boards.greenhouse.io/acme/jobs/4567890',
    finalUrl: 'https://job-boards.greenhouse.io/acme/jobs/4567890',
    bodyText: 'Senior AI Engineer. Own delivery across evaluation, deployment, and reliability at Acme. '.repeat(6),
    applyControls: ['Apply for this Job'],
  });
  if (redirectKeepingJobId.result === 'active') {
    pass('Redirect that keeps the job id (board migration) still classifies active');
  } else {
    fail(`Same-job redirect misclassified as ${redirectKeepingJobId.result} (${redirectKeepingJobId.code})`);
  }

  // Liveness API rung (liveness-api.mjs) — the zero-token ATS first rung. We test the
  // pure URL→API resolution + SSRF guard; the network fetch is conservative by
  // construction (only 404/410→expired, 200→active, else null→Playwright fallback).
  const { resolveAtsApi, classifyAshbyBoard, checkLivenessViaApi } = await import(pathToFileURL(join(ROOT, 'engine/liveness-api.mjs')).href);
  const ghApi = resolveAtsApi('https://boards.greenhouse.io/acme/jobs/4567890');
  if (ghApi?.ats === 'greenhouse' && ghApi.apiUrl === 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4567890') {
    pass('resolveAtsApi maps a Greenhouse posting to its per-job API URL');
  } else {
    fail(`Greenhouse API URL wrong: ${JSON.stringify(ghApi)}`);
  }
  const lvApi = resolveAtsApi('https://jobs.lever.co/acme/abc-123-def');
  if (lvApi?.ats === 'lever' && lvApi.apiUrl === 'https://api.lever.co/v0/postings/acme/abc-123-def') {
    pass('resolveAtsApi maps a Lever posting to its per-job API URL');
  } else {
    fail(`Lever API URL wrong: ${JSON.stringify(lvApi)}`);
  }
  const lvEuApi = resolveAtsApi('https://jobs.eu.lever.co/acme-eu/abc-123-def');
  if (lvEuApi?.ats === 'lever' && lvEuApi.apiUrl === 'https://api.eu.lever.co/v0/postings/acme-eu/abc-123-def') {
    pass('resolveAtsApi maps an EU Lever posting to api.eu.lever.co');
  } else {
    fail(`Lever EU API URL wrong: ${JSON.stringify(lvEuApi)}`);
  }
  if (resolveAtsApi('https://example.com/jobs/123') === null) {
    pass('resolveAtsApi returns null for non-ATS URLs (→ Playwright fallback)');
  } else {
    fail('resolveAtsApi should return null for an unknown host');
  }
  if (resolveAtsApi('https://boards.greenhouse.io/acme/jobs/not-a-number') === null
      && resolveAtsApi('http://boards.greenhouse.io/acme/jobs/123') === null) {
    pass('resolveAtsApi rejects non-numeric Greenhouse ids and non-https (SSRF guard)');
  } else {
    fail('resolveAtsApi guard failed (bad id or http accepted)');
  }
  // Workday: per-job CXS endpoint. Job path is genuinely multi-segment (a location
  // slug + a title slug), which is why resolveAtsApi's SSRF guard uses isSafeValue
  // (component-by-component) instead of the single-segment SAFE_SEGMENT check.
  const wdApi = resolveAtsApi('https://acme.wd1.myworkdayjobs.com/en-US/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125');
  if (wdApi?.ats === 'workday'
      && wdApi.apiUrl === 'https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125'
      && wdApi.parts?.jobPath === 'Toronto-ON-CAN/Agentic-AI-Engineer_R260010125') {
    pass('resolveAtsApi maps a Workday posting (with locale prefix) to its per-job CXS API URL');
  } else {
    fail(`Workday API URL wrong: ${JSON.stringify(wdApi)}`);
  }
  // Same tenant, no locale prefix in the URL.
  const wdApiNoLocale = resolveAtsApi('https://acme.wd5.myworkdayjobs.com/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125');
  if (wdApiNoLocale?.ats === 'workday'
      && wdApiNoLocale.apiUrl === 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125') {
    pass('resolveAtsApi maps a Workday posting without a locale prefix');
  } else {
    fail(`Workday (no locale) API URL wrong: ${JSON.stringify(wdApiNoLocale)}`);
  }
  // Directory traversal embedded inside one segment (not a bare ".." dot-segment,
  // which the URL parser itself would normalize away before we ever see it) must
  // still be rejected by isSafeValue's per-segment "..": ownership check.
  if (resolveAtsApi('https://acme.wd1.myworkdayjobs.com/External/job/Toronto-ON-CAN/Role..R1') === null) {
    pass('resolveAtsApi rejects ".." embedded in a Workday jobPath segment (SSRF guard)');
  } else {
    fail('resolveAtsApi should reject ".." embedded in a Workday jobPath segment');
  }
  if (resolveAtsApi('https://acme.notworkdayjobs.com/External/job/Toronto-ON-CAN/Role_R1') === null) {
    pass('resolveAtsApi returns null for a myworkdayjobs.com lookalike host');
  } else {
    fail('resolveAtsApi should not match a lookalike Workday host');
  }

  // Ashby: org-level board endpoint. Ashby pages are JS-rendered, so the browser/
  // static rung sees only nav/footer and false-reports live postings as expired —
  // the API rung must resolve the org board and confirm the specific job id.
  const AS_UUID = '00fd8024-7804-4278-a38b-c9d60d929dbb';
  const asApi = resolveAtsApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
  if (asApi?.ats === 'ashby'
      && asApi.apiUrl === 'https://api.ashbyhq.com/posting-api/job-board/deepgram'
      && asApi.parts?.jobId === AS_UUID
      && typeof asApi.interpret === 'function') {
    pass('resolveAtsApi maps an Ashby posting to its org job-board API URL');
  } else {
    fail(`Ashby API URL wrong: ${JSON.stringify(asApi)}`);
  }
  // The /application apply-link variant must resolve to the same org + job id.
  const asApply = resolveAtsApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}/application`);
  if (asApply?.ats === 'ashby' && asApply.parts?.org === 'deepgram' && asApply.parts?.jobId === AS_UUID) {
    pass('resolveAtsApi handles the Ashby /application apply-link variant');
  } else {
    fail(`Ashby /application variant not resolved: ${JSON.stringify(asApply)}`);
  }
  // A bare board root (no job id) is not a specific posting → null → Playwright.
  if (resolveAtsApi('https://jobs.ashbyhq.com/deepgram') === null) {
    pass('resolveAtsApi returns null for an Ashby board root (no job id)');
  } else {
    fail('resolveAtsApi should not treat an Ashby board root as a posting');
  }
  // classifyAshbyBoard — pure per-job liveness from the board payload.
  const asListed = classifyAshbyBoard({ jobs: [{ id: AS_UUID, isListed: true }] }, AS_UUID);
  const asAbsent = classifyAshbyBoard({ jobs: [{ id: 'other-id', isListed: true }] }, AS_UUID);
  const asUnlisted = classifyAshbyBoard({ jobs: [{ id: AS_UUID, isListed: false }] }, AS_UUID);
  const asBadShape = classifyAshbyBoard({ notJobs: [] }, AS_UUID);
  if (asListed?.result === 'active'
      && asAbsent?.result === 'uncertain' && asAbsent?.code === 'ashby_api_unlisted'
      && asUnlisted?.result === 'uncertain' && asUnlisted?.code === 'ashby_api_unlisted'
      && asBadShape === null) {
    pass('classifyAshbyBoard: listed→active, absent/unlisted→uncertain (an unlisted posting can be live), bad shape→null');
  } else {
    fail(`classifyAshbyBoard wrong: listed=${JSON.stringify(asListed)} absent=${JSON.stringify(asAbsent)} unlisted=${JSON.stringify(asUnlisted)} badShape=${JSON.stringify(asBadShape)}`);
  }
  // checkLivenessViaApi — the fetch/Response orchestration around the pure helpers:
  // a 200 with an org-level `interpret` (Ashby) is awaited and parsed, a per-job 200
  // (Greenhouse) is live as-is, 404 is expired, and a rejected fetch (network error,
  // or an aborted timeout — same code path) is inconclusive → null. Mock global.fetch
  // so no network is hit; restore it in finally.
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ status: 200, json: async () => ({ jobs: [{ id: AS_UUID, isListed: true }] }) });
    const cvAshbyLive = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    globalThis.fetch = async () => ({ status: 200, json: async () => ({ jobs: [] }) });
    const cvAshbyGone = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    // 200 but a malformed board (no `jobs` array): interpret returns null, so the
    // orchestration must fall through to null (→ Playwright), not a false verdict.
    globalThis.fetch = async () => ({ status: 200, json: async () => ({}) });
    const cvAshbyMalformed = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    globalThis.fetch = async () => ({ status: 200 });
    const cvGhLive = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    globalThis.fetch = async () => ({ status: 404 });
    const cvGone = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    globalThis.fetch = async () => { throw new Error('network down'); };
    const cvErr = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    const wdUrl = 'https://acme.wd1.myworkdayjobs.com/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125';
    globalThis.fetch = async () => ({ status: 200 });
    const cvWdLive = await checkLivenessViaApi(wdUrl);
    globalThis.fetch = async () => ({ status: 404 });
    const cvWdGone = await checkLivenessViaApi(wdUrl);
    // Lever: unlike Greenhouse/Workday, a 404 on the public postings API is NOT
    // authoritative proof of removal. Lever's Confidential/Internal Postings
    // feature explicitly excludes some live postings from the public API while
    // the direct jobs.lever.co page keeps serving them (real-world repro:
    // Simbe Robotics and Enable postings, 2026-08-09 — api.lever.co 404s, the
    // live page renders the real title with a working Apply control). So a
    // Lever 404/410 must fall through to Playwright (null), not conclude
    // expired outright, the same "let the browser decide" treatment other
    // ambiguous cases already get.
    const lvUrl = 'https://jobs.lever.co/acme/abc-123-def';
    globalThis.fetch = async () => ({ status: 200 });
    const cvLvLive = await checkLivenessViaApi(lvUrl);
    globalThis.fetch = async () => ({ status: 404 });
    const cvLvGone = await checkLivenessViaApi(lvUrl);
    globalThis.fetch = async () => ({ status: 410 });
    const cvLvGone410 = await checkLivenessViaApi(lvUrl);
    if (cvAshbyLive?.result === 'active' && cvAshbyLive?.code === 'ashby_api_ok'
        && cvAshbyGone?.result === 'uncertain' && cvAshbyGone?.code === 'ashby_api_unlisted'
        && cvAshbyMalformed === null
        && cvGhLive?.result === 'active'
        && cvGone?.result === 'expired'
        && cvErr === null
        && cvWdLive?.result === 'active' && cvWdLive?.code === 'workday_api_ok'
        && cvWdGone?.result === 'expired' && cvWdGone?.code === 'workday_api_gone') {
      pass('checkLivenessViaApi: 200→interpret (Ashby), malformed→null, greenhouse/workday 200→active, 404→expired, fetch error→null');
    } else {
      fail(`checkLivenessViaApi wrong: ashbyLive=${JSON.stringify(cvAshbyLive)} ashbyGone=${JSON.stringify(cvAshbyGone)} malformed=${JSON.stringify(cvAshbyMalformed)} ghLive=${JSON.stringify(cvGhLive)} gone=${JSON.stringify(cvGone)} err=${JSON.stringify(cvErr)} wdLive=${JSON.stringify(cvWdLive)} wdGone=${JSON.stringify(cvWdGone)}`);
    }
    if (cvLvLive?.result === 'active' && cvLvLive?.code === 'lever_api_ok'
        && cvLvGone === null
        && cvLvGone410 === null) {
      pass('checkLivenessViaApi: Lever 200→active, 404/410→null (inconclusive, unlike Greenhouse/Workday — Confidential Postings can 404 on the public API while still live)');
    } else {
      fail(`checkLivenessViaApi (Lever) wrong: live=${JSON.stringify(cvLvLive)} gone404=${JSON.stringify(cvLvGone)} gone410=${JSON.stringify(cvLvGone410)}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  // SSRF guard — `rejectPrivateOrInvalid` has to refuse every URL whose host
  // resolves to loopback / private / link-local space. The earlier guard only
  // matched literal IPv4 patterns and bracketless IPv6, so several Chromium-
  // routable bypasses (0.0.0.0, [::], [::1] (bracketed), [::ffff:127.0.0.1],
  // localhost.) slipped through. These cases keep that regression covered.
  const { rejectPrivateOrInvalid } = await import(
    pathToFileURL(join(ROOT, 'engine/liveness-browser.mjs')).href
  );
  const blockCases = [
    ['http://0.0.0.0/admin', 'IPv4 all-zeros (Linux routes to loopback)'],
    ['http://[::]/', 'IPv6 all-zeros (Linux routes to loopback)'],
    ['http://[::1]/', 'IPv6 loopback (brackets included in url.hostname)'],
    ['http://[::ffff:127.0.0.1]/', 'IPv4-mapped IPv6 loopback (dotted form)'],
    ['http://[::ffff:7f00:1]/', 'IPv4-mapped IPv6 loopback (hex form)'],
    ['http://[::ffff:169.254.169.254]/', 'IPv4-mapped IPv6 link-local (cloud metadata)'],
    ['http://[fc00::1]/', 'IPv6 ULA (private)'],
    ['http://[fd00::1]/', 'IPv6 ULA fd00::/8 (RFC 4193)'],
    ['http://[fe80::1]/', 'IPv6 link-local'],
    ['http://[fe90::1]/', 'IPv6 link-local fe80::/10 (not just fe80:)'],
    ['http://localhost./', 'FQDN-trailing-dot localhost'],
    ['http://localhost.localdomain/', 'localhost.localdomain alias'],
    ['http://169.254.169.254/latest/meta-data/', 'cloud metadata IPv4 link-local'],
    ['http://10.0.0.5/', 'IPv4 RFC1918'],
  ];
  let blockMissed = 0;
  for (const [url, label] of blockCases) {
    const verdict = rejectPrivateOrInvalid(url);
    if (verdict?.code !== 'blocked_host') {
      fail(`SSRF guard missed ${label}: ${url} → ${verdict ? verdict.code : 'allowed'}`);
      blockMissed += 1;
    }
  }
  if (blockMissed === 0) pass(`SSRF guard blocks ${blockCases.length} known bypass vectors`);

  const allowCases = [
    'https://boards.greenhouse.io/example/jobs/123',
    'https://jobs.lever.co/example/abc-def',
    'https://example.com/careers/role',
    'https://www.pracuj.pl/praca/role,oferta,1234567',
  ];
  let allowDenied = 0;
  for (const url of allowCases) {
    if (rejectPrivateOrInvalid(url) !== null) {
      fail(`SSRF guard false-positive on legitimate ATS URL: ${url}`);
      allowDenied += 1;
    }
  }
  if (allowDenied === 0) pass('SSRF guard lets legitimate ATS URLs through');

  const protoCase = rejectPrivateOrInvalid('file:///etc/passwd');
  if (protoCase?.code === 'unsupported_protocol') {
    pass('SSRF guard rejects unsupported protocol');
  } else {
    fail(`SSRF guard let unsupported protocol through: ${protoCase?.code ?? 'allowed'}`);
  }

} catch (e) {
  fail(`Liveness classification tests crashed: ${e.message}`);
}

// ── 3b. ARCHIVE-POSTING EGRESS GUARD ────────────────────
//
// archive-posting.mjs drives Playwright at a URL the user pastes in (or that
// arrives via data/pipeline.md), and used to navigate with zero egress
// safeguards — so a hostile posting link could render an internal service or a
// cloud metadata endpoint straight into a PDF. It now wires up the *same*
// two-layer guard liveness-browser.mjs exports rather than carrying a second
// implementation, so these tests pin the wiring, not a copy of the guard logic.
try {
  const { archiveUrl, installEgressGuard } = await import(
    pathToFileURL(join(ROOT, 'engine/archive-posting.mjs')).href
  );
  const { setHostResolver } = await import(
    pathToFileURL(join(ROOT, 'engine/liveness-browser.mjs')).href
  );

  // Stop each run the moment navigation starts: everything after goto() is PDF
  // rendering and a writeFile into jds/, which these assertions do not need and
  // must not perform.
  const STOP = 'archive-guard-test-stop';

  // Records what the guard did, and never lets the flow reach page.pdf().
  function makeMockBrowser({ landedUrl = 'https://example.com/job/1' } = {}) {
    const state = { routeCallback: null, contextCreated: false, closed: false };
    const context = {
      async route(pattern, callback) {
        state.pattern = pattern;
        state.routeCallback = callback;
      },
      async newPage() {
        return {
          async goto() {
            if (state.stopAtGoto) throw new Error(STOP);
            return { status: () => 200 };
          },
          url: () => landedUrl,
          async waitForTimeout() { throw new Error(STOP); },
          async title() { return ''; },
          async $eval() { return ''; },
        };
      },
      async close() { state.closed = true; },
    };
    const browser = {
      async newContext() {
        state.contextCreated = true;
        return context;
      },
    };
    return { browser, state };
  }

  // Drives a registered route handler and reports the verdict it reached.
  async function runGuard(requestUrl) {
    const { browser, state } = makeMockBrowser();
    state.stopAtGoto = true;
    await archiveUrl(browser, 'https://example.com/job/1').catch(() => {});
    if (!state.routeCallback) return { registered: false };
    let verdict = null;
    await state.routeCallback({
      request: () => ({ url: () => requestUrl }),
      abort: async (code) => { verdict = { action: 'abort', code }; },
      continue: async () => { verdict = { action: 'continue' }; },
    });
    return { registered: true, verdict, pattern: state.pattern };
  }

  // 1. Pre-navigation refusal — an obviously-internal target must not reach
  //    Playwright at all, so no context is ever created.
  const { browser: preBrowser, state: preState } = makeMockBrowser();
  let preError = null;
  await archiveUrl(preBrowser, 'http://169.254.169.254/latest/meta-data/')
    .catch((err) => { preError = err; });
  if (preError && /restricted destination/.test(preError.message) && !preState.contextCreated) {
    pass('archive-posting refuses a private-IP target before opening a browser context');
  } else {
    fail(`archive-posting pre-navigation guard failed: error=${preError?.message ?? 'none'}, contextCreated=${preState.contextCreated}`);
  }

  // 2. The guard is registered on the context for every request, not just the
  //    page's first hop — a page-scoped route would not cover the whole flow.
  const registration = await runGuard('https://example.com/assets/logo.png');
  if (registration.registered && registration.pattern === '**/*') {
    pass('archive-posting registers the egress guard on the context for all requests');
  } else {
    fail(`archive-posting did not register a context-wide route: ${JSON.stringify(registration)}`);
  }

  // 3. Legitimate subresources still go through — a guard that blocks
  //    everything would pass a naive block-only test while breaking archiving.
  if (registration.verdict?.action === 'continue') {
    pass('archive-posting egress guard allows legitimate public requests');
  } else {
    fail(`archive-posting egress guard blocked a legitimate request: ${JSON.stringify(registration.verdict)}`);
  }

  // 4. Redirect hop straight to a literal private address.
  const literalHop = await runGuard('http://10.0.0.5/internal');
  if (literalHop.verdict?.action === 'abort' && literalHop.verdict.code === 'blockedbyclient') {
    pass('archive-posting egress guard blocks a redirect hop to a literal private IP');
  } else {
    fail(`archive-posting egress guard let a private-IP hop through: ${JSON.stringify(literalHop.verdict)}`);
  }

  // 5. The case the literal-host check cannot see: a public-looking hostname
  //    that resolves into loopback. Without the DNS layer this hop is allowed,
  //    which is the whole reason validateUrlSecurity is reused here.
  const restoreArchiveResolver = setHostResolver(async (hostname) => (
    hostname === 'ssrf-blocked-host.example' ? ['127.0.0.1'] : ['93.184.216.34']
  ));
  try {
    const dnsHop = await runGuard('http://ssrf-blocked-host.example/sensitive-internal');
    if (dnsHop.verdict?.action === 'abort' && dnsHop.verdict.code === 'blockedbyclient') {
      pass('archive-posting egress guard blocks a hostname that resolves to loopback');
    } else {
      fail(`archive-posting egress guard missed a DNS-resolved private target: ${JSON.stringify(dnsHop.verdict)}`);
    }
  } finally {
    restoreArchiveResolver();
  }

  // 6. Landed-URL re-check after navigation. A first-hop-only check is the
  //    classic miss, so the settled URL is asserted too.
  const { browser: landedBrowser } = makeMockBrowser({ landedUrl: 'http://169.254.169.254/latest/meta-data/' });
  let landedError = null;
  await archiveUrl(landedBrowser, 'https://example.com/job/1')
    .catch((err) => { landedError = err; });
  if (landedError && /after redirect/.test(landedError.message)) {
    pass('archive-posting refuses to render a page that landed on a private address');
  } else {
    fail(`archive-posting landed-URL guard failed: ${landedError?.message ?? 'no error'}`);
  }

  if (typeof installEgressGuard !== 'function') {
    fail('archive-posting does not export installEgressGuard');
  }
} catch (e) {
  fail(`archive-posting egress guard tests crashed: ${e.message}`);
}

// ── 5. DATA CONTRACT ────────────────────────────────────────────

console.log('\n5. Data contract validation');

// Check system files exist
const systemFiles = [
  'docs/DATA_CONTRACT.md', 'modes/_profile.template.md',
  'templates/states.yml', 'templates/cv-template.html',
];

for (const f of systemFiles) {
  if (fileExists(f)) {
    pass(`System file exists: ${f}`);
  } else {
    fail(`Missing system file: ${f}`);
  }
}

// Check user files are NOT tracked and are gitignored. Untracked alone is not
// enough: a file missing from .gitignore is one `git add .` away from a commit.
// A failed git command is a failure here, never a pass.
const userFiles = [
  'config/profile.yml', 'modes/_profile.md', 'portals.yml',
];
for (const f of userFiles) {
  const tracked = run('git', ['ls-files', f]);
  if (tracked === null) {
    fail(`git ls-files failed for ${f}${formatRunFailure()}`);
  } else if (tracked !== '') {
    fail(`User file IS tracked (should be gitignored): ${f}`);
  } else if (run('git', ['check-ignore', '-q', f]) === null) {
    // check-ignore exits 1 for "not ignored" and 128 for an error; either fails.
    fail(`User file is not gitignored: ${f}${formatRunFailure()}`);
  } else {
    pass(`User file untracked and gitignored: ${f}`);
  }
}

// ── 7. ABSOLUTE PATH CHECK ──────────────────────────────────────

console.log('\n7. Absolute path check');

// Same git grep approach: only scans tracked files. Untracked AI tool
// outputs, local debate artifacts, etc. cannot false-positive here.
// stderr is piped (captured, not printed) so a failure below can report it.
const absPathRaw = run(
  'git',
  ['grep', '-n', '/Users/', '--', '*.mjs', '*.sh', '*.md', '*.yml'],
  { stdio: ['pipe', 'pipe', 'pipe'] }
);
// run() returns null for every failure, but only exit 1 means "no matches".
// Any other failure (git missing, not a repository, the timeout) means the
// scan never ran, and reading that null as "no absolute paths" would pass
// this check without checking anything.
const absPathScanFailed = absPathRaw === null && lastRunFailure()?.status !== 1;
// The old shell pipeline's `grep -v` exclusions, now as a JS filter.
const ABS_PATH_EXCLUDE = ['README.md', 'LICENSE', 'CLAUDE.md', 'tests/test-all.mjs'];
const absPathLines = (absPathRaw || '')
  .split('\n')
  .filter(Boolean)
  .filter(line => !ABS_PATH_EXCLUDE.some(x => line.includes(x)));
if (absPathScanFailed) {
  fail(`Absolute path check could not run: git grep failed${formatRunFailure()}`);
} else if (absPathLines.length === 0) {
  pass('No absolute paths in code files');
} else {
  for (const line of absPathLines) {
    fail(`Absolute path: ${line.slice(0, 100)}`);
  }
}

// ── 7b. PDF RENDER WAIT CONDITION ───────────────────────────────

console.log('\n7b. PDF render wait condition');

const generatePdfScript = readFile('engine/generate-pdf.mjs');
if (/waitUntil:\s*['"]load['"]/.test(generatePdfScript)) {
  pass('generate-pdf waits for load before rendering');
} else {
  fail('generate-pdf does not wait for load before rendering');
}
if (!/waitUntil:\s*['"]networkidle['"]/.test(generatePdfScript)) {
  pass('generate-pdf does not wait for networkidle');
} else {
  fail('generate-pdf still waits for networkidle');
}

function extractRenderHtmlToPdfOptions(source) {
  const call = /renderHtmlToPdf\s*\(\s*html\s*,\s*outputPath\s*,/g.exec(source);
  if (!call) return '';
  const objectStart = source.indexOf('{', call.index + call[0].length);
  if (objectStart === -1) return '';

  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let i = objectStart; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(objectStart + 1, i);
    }
  }
  return '';
}

const renderHtmlToPdfOptions = extractRenderHtmlToPdfOptions(generatePdfScript);
if (renderHtmlToPdfOptions && /\breportNum\b/.test(renderHtmlToPdfOptions) && /\binputPath\b/.test(renderHtmlToPdfOptions)) {
  pass('generate-pdf threads reportNum/inputPath into renderHtmlToPdf');
} else {
  fail('generate-pdf does not pass reportNum/inputPath into renderHtmlToPdf');
}
const nestedRenderOptions = extractRenderHtmlToPdfOptions('return renderHtmlToPdf(html, outputPath, { format, metadata: { reportNum, inputPath } });');
if (/\breportNum\b/.test(nestedRenderOptions) && /\binputPath\b/.test(nestedRenderOptions)) {
  pass('generate-pdf renderHtmlToPdf option matcher handles nested object literals');
} else {
  fail('generate-pdf renderHtmlToPdf option matcher fails on nested object literals');
}
if (generatePdfScript.includes('opts.reportNum') && generatePdfScript.includes('opts.inputPath')) {
  pass('renderHtmlToPdf reads manifest metadata from opts');
} else {
  fail('renderHtmlToPdf does not read manifest metadata from opts');
}

if (generatePdfScript.includes('--allow-reorder')) {
  pass('generate-pdf documents --allow-reorder in its usage strings');
} else {
  fail('generate-pdf is missing --allow-reorder from its usage strings');
}

try {
  const { validateCvSectionOrder } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
  const cvMarkdown = '# Education\ntext\n# Work Experience\ntext\n# Projects\ntext';
  // Education first, then Projects, then Experience last: diverges from cv.md
  // (which puts Education before Experience before Projects) AND from the
  // canonical tailoring order (which puts Experience before Projects before
  // Education) — genuinely scrambled rather than the one documented reorder,
  // which this guard lets through.
  const reorderedHtml = '<div class="section-title">Education</div>'
    + '<div class="section-title">Projects</div>'
    + '<div class="section-title">Experience</div>';

  let threw = false;
  try {
    validateCvSectionOrder(reorderedHtml, cvMarkdown);
  } catch {
    threw = true;
  }
  if (threw) {
    pass('validateCvSectionOrder throws on a genuinely scrambled CV by default (--allow-reorder unset)');
  } else {
    fail('validateCvSectionOrder should throw by default when section order diverges from cv.md AND the canonical order');
  }

  const originalWarn = console.warn;
  let warned = false;
  console.warn = () => { warned = true; };
  let threwWithFlag = false;
  try {
    validateCvSectionOrder(reorderedHtml, cvMarkdown, { allowReorder: true });
  } catch {
    threwWithFlag = true;
  } finally {
    console.warn = originalWarn;
  }
  if (!threwWithFlag && warned) {
    pass('validateCvSectionOrder({ allowReorder: true }) warns instead of throwing on a reordered CV');
  } else {
    fail('validateCvSectionOrder({ allowReorder: true }) should warn, not throw, and should not silently do neither');
  }
} catch (e) {
  fail(`validateCvSectionOrder allowReorder tests crashed: ${e.message}`);
}
try {
  const { workspaceRelativeManifestPath, injectPrintPageCss } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
  // Relative to the workspace, which is the data root: the checkout only when
  // nothing points the root elsewhere, and the suite does. A path under
  // output/, which is where a tailored CV's source HTML lives.
  const manifestRoot = getCallbackRoot();
  const insideHtmlPath = join(manifestRoot, 'output', 'cv-template.html');
  const outsideHtmlPath = join(dirname(manifestRoot), 'outside-cv-template.html');

  if (workspaceRelativeManifestPath(insideHtmlPath) === 'output/cv-template.html') {
    pass('PDF manifest records repo-local source HTML paths');
  } else {
    fail('PDF manifest does not normalize repo-local source HTML paths');
  }

  if (workspaceRelativeManifestPath('') === '' && workspaceRelativeManifestPath(outsideHtmlPath) === '') {
    pass('PDF manifest leaves HTML column blank when source HTML is missing or outside the repo');
  } else {
    fail('PDF manifest mishandles missing or external source HTML paths');
  }

  const injectedPageCss = injectPrintPageCss('<html><head><title>CV</title></head><body></body></html>', 'letter');
  if (
    injectedPageCss.includes('@page { size: Letter; margin: var(--page-margin, 0.6in); }') &&
    injectedPageCss.indexOf('callback-page-setup') < injectedPageCss.indexOf('</head>')
  ) {
    pass('PDF renderer injects CSS page size and margins before rendering');
  } else {
    fail('PDF renderer does not inject CSS page size/margins into the document head');
  }

  const mixedCasePageCss = injectPrintPageCss('<html><head></head><body></body></html>', 'Letter');
  if (mixedCasePageCss.includes('@page { size: Letter; margin: var(--page-margin, 0.6in); }')) {
    pass('PDF renderer treats page format case-insensitively');
  } else {
    fail('PDF renderer falls back to A4 for mixed-case letter format');
  }

  const doctypeNoHead = injectPrintPageCss('<!doctype html><html lang="en"><body></body></html>');
  if (
    doctypeNoHead.startsWith('<!doctype html>') &&
    doctypeNoHead.includes('<html lang="en">\n<head>\n<style id="callback-page-setup">') &&
    doctypeNoHead.indexOf('<head>') < doctypeNoHead.indexOf('<body>')
  ) {
    pass('PDF renderer preserves doctype when injecting page CSS into full HTML without head');
  } else {
    fail('PDF renderer may insert page CSS before doctype for full HTML without head');
  }

  const fragmentPageCss = injectPrintPageCss('<section>CV</section>');
  if (fragmentPageCss.startsWith('<style id="callback-page-setup">')) {
    pass('PDF renderer still prepends page CSS for HTML fragments');
  } else {
    fail('PDF renderer no longer handles HTML fragments with fallback CSS injection');
  }

  if (
    generatePdfScript.includes('preferCSSPageSize: true') &&
    generatePdfScript.includes("right: '0'") &&
    generatePdfScript.includes('injectPrintPageCss(html, format, opts.country)') &&
    !/page\.pdf\(\{\s*format:/s.test(generatePdfScript)
  ) {
    pass('PDF renderer uses CSS @page margins instead of Playwright margins');
  } else {
    fail('PDF renderer may clip right-aligned content by ignoring CSS page sizing');
  }
} catch (e) {
  fail(`PDF manifest path helper test crashed: ${e.message}`);
}

console.log('\n7b2. PDF renderer temporary-file cleanup');

try {
  const { renderHtmlToPdf } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-pdf-cleanup-launch-'));
  const launchError = new Error('injected browser launch failure');
  let caught;
  try {
    await renderHtmlToPdf('<html><body>PII_MARKER@example.com</body></html>', join(fixtureRoot, 'cv.pdf'), {
      baseDir: fixtureRoot,
      workspaceRoot: fixtureRoot,
      launchBrowser: async () => { throw launchError; },
    });
  } catch (error) {
    caught = error;
  }
  const leftovers = readdirSync(fixtureRoot)
    .filter((name) => name.startsWith('.callback-render-'));
  if (caught === launchError && leftovers.length === 0) {
    pass('PDF renderer removes temporary HTML when Chromium launch fails');
  } else {
    fail(`PDF renderer leaked temporary HTML after launch failure: ${leftovers.join(', ')}`);
  }
  rmSync(fixtureRoot, { recursive: true, force: true });
} catch (error) {
  fail(`PDF renderer launch-cleanup test crashed: ${error.message}`);
}

try {
  const { renderHtmlToPdf } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-pdf-cleanup-page-'));
  const pageError = new Error('injected newPage failure');
  let closeCalls = 0;
  let caught;
  try {
    await renderHtmlToPdf('<html><body>PRIVATE_CV_MARKER</body></html>', join(fixtureRoot, 'cv.pdf'), {
      baseDir: fixtureRoot,
      workspaceRoot: fixtureRoot,
      launchBrowser: async () => ({
        newPage: async () => { throw pageError; },
        close: async () => { closeCalls += 1; },
      }),
    });
  } catch (error) {
    caught = error;
  }
  const leftovers = readdirSync(fixtureRoot)
    .filter((name) => name.startsWith('.callback-render-'));
  if (caught === pageError && closeCalls === 1 && leftovers.length === 0) {
    pass('PDF renderer closes Chromium and removes temporary HTML after launch');
  } else {
    fail(`PDF renderer post-launch cleanup mismatch: close=${closeCalls}, temp=${leftovers.join(', ')}`);
  }
  rmSync(fixtureRoot, { recursive: true, force: true });
} catch (error) {
  fail(`PDF renderer post-launch cleanup test crashed: ${error.message}`);
}

// ── 7d. OUTPUT LANGUAGE CONTRACT ─────────────────────────────────

console.log('\n7d. Output language contract');

const profileExample = readTextLF('config/profile.example.yml');
if (/language:\s*\n(?:\s*#.*\n)*\s*output:\s*["']?en["']?/.test(profileExample)) {
  pass('profile.example.yml documents language.output default');
} else {
  fail('profile.example.yml is missing language.output default');
}

// Regression guard: doc assertions must survive CRLF checkouts
// (Windows core.autocrlf=true). Exercises the real read path: a CRLF fixture
// is written to disk and read back through readTextLF, so stripping the
// normalization out of readTextLF fails this check on every platform. The
// fixture lives under ROOT because readFile resolves ROOT-relative paths, and
// under the scratch prefix so that nothing walking the tree meanwhile reads it.
try {
  const crlfGuardTmp = mkdtempSync(join(ROOT, `${SCRATCH_PREFIX}crlf-guard-`));
  try {
    writeFileSync(
      join(crlfGuardTmp, 'crlf-fixture.md'),
      'language:\r\n  # Output language for human-facing prose\r\n  output: en\r\n\r\nWrite HTML to `output/cv-x.html`\r\n\r\n```bash\r\nnode engine/generate-pdf.mjs \\\r\n  output/cv-x.html \\\r\n  output/cv-x.pdf\r\n```\r\n'
    );
    const crlfGuardContent = readTextLF(`${basename(crlfGuardTmp)}/crlf-fixture.md`);
    if (
      !crlfGuardContent.includes('\r') &&
      /language:\s*\n(?:\s*#.*\n)*\s*output:\s*["']?en["']?/.test(crlfGuardContent) &&
      crlfGuardContent.match(/node engine\/generate-pdf\.mjs \\\n\s+([^\s\\]+) \\/)?.[1] === 'output/cv-x.html'
    ) {
      pass('doc assertions tolerate CRLF checkouts via readTextLF normalization');
    } else {
      fail('doc assertions break on CRLF checkouts — readTextLF normalization regressed');
    }
  } finally {
    rmSync(crlfGuardTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`CRLF regression guard crashed: ${e.message}`);
}

// ── 7e. CV SECTION ORDER CHECK IS LANGUAGE-AWARE ────────────────

// SECTION_ALIASES held English titles only, so a CV rendered in one of the
// shipped non-English modes produced zero sections comparable against the
// English cv.md: validateCvSectionOrder() saw fewer than two comparable
// sections and early-returned, and the guard silently did nothing. Polish
// (modes/pl) is covered here — a Polish CV that hoisted Education above
// Doświadczenie zawodowe used to render without complaint while the identical
// English CV was correctly rejected.

console.log('\n7e. CV section order check is language-aware');

// The table moved to engine/lib/cv-section-aliases.mjs so the cv.md checks read the
// same names; generate-pdf.mjs imports it from there.
const sectionAliasesSource = readFile('engine/lib/cv-section-aliases.mjs');

for (const header of ['podsumowanie zawodowe', 'doświadczenie zawodowe', 'wykształcenie', 'certyfikaty', 'umiejętności']) {
  if (sectionAliasesSource.includes(`['${header}',`)) {
    pass(`SECTION_ALIASES maps Polish header: ${header}`);
  } else {
    fail(`SECTION_ALIASES missing Polish header: ${header}`);
  }
}

// Same gap, same two shipped Chinese markets: modes/zh-TW and modes/zh
// rendered titles the alias table could not name, so the guard was disabled AND
// cv.sections — the documented way to correct an order — silently did nothing.
// Both scripts are required: a CV written in either renders through this table.
for (const header of ['專業摘要', '工作經歷', '學歷', '證照', '技能', '专业摘要', '工作经历', '学历', '证书', '项目']) {
  if (sectionAliasesSource.includes(`['${header}',`)) {
    pass(`SECTION_ALIASES maps Chinese header: ${header}`);
  } else {
    fail(`SECTION_ALIASES missing Chinese header: ${header}`);
  }
}

// Importing generate-pdf.mjs does not load Playwright. Keep the warning so a
// missing sibling module still skips this section instead of crashing it.
let pdfModule = null;
try {
  pdfModule = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
} catch (e) {
  warn(`Cannot import generate-pdf.mjs (${e.code || e.message}) — skipping behavioral section-order tests`);
}

if (pdfModule) {
  const { sectionKey, validateCvSectionOrder } = pdfModule;

  // Canonical keys are language-independent; only the spelling differs.
  const keyCases = [
    ['Podsumowanie zawodowe', 'summary'],
    ['Kompetencje kluczowe', 'competencies'],
    ['Kluczowe kompetencje', 'competencies'], // word-order variant
    ['Doświadczenie zawodowe', 'experience'],
    ['Przebieg kariery', 'experience'],
    ['Wykształcenie', 'education'],
    ['Certyfikaty', 'certifications'],
    ['Umiejętności', 'skills'],
    ['Wyksztalcenie', 'education'],  // diacritics stripped
    ['Umiejetnosci', 'skills'],      // diacritics stripped
    ['Work Experience', 'experience'], // English must be unchanged
    ['Core Competencies', 'competencies'],
    ['專業摘要', 'summary'],       // Traditional (modes/zh-TW)
    ['工作經歷', 'experience'],
    ['學歷', 'education'],
    ['专业摘要', 'summary'],       // Simplified (modes/zh)
    ['工作经历', 'experience'],
    ['学历', 'education'],
  ];
  let keysOk = true;
  for (const [title, expected] of keyCases) {
    const actual = sectionKey(title);
    if (actual !== expected) {
      fail(`sectionKey("${title}") = "${actual}", expected "${expected}"`);
      keysOk = false;
    }
  }
  if (keysOk) pass(`sectionKey resolves all ${keyCases.length} PL/EN/ZH heading spellings`);

  // Hermetic cv.md stand-in: passed in directly, so the test does not depend on
  // a cv.md existing in the checkout (it is gitignored).
  const cvMd = [
    '# CV', '## Professional Summary', '## Work Experience',
    '## Education', '## Certifications', '## Skills',
  ].join('\n');
  const titlesToHtml = titles => titles.map(t => `<div class="section-title">${t}</div>`).join('\n');

  const plCorrect = titlesToHtml([
    'Podsumowanie zawodowe', 'Kompetencje kluczowe', 'Doświadczenie zawodowe',
    'Wykształcenie', 'Certyfikaty', 'Umiejętności',
  ]);
  // Education hoisted above Work Experience — the divergence the guard exists to catch.
  const plMisordered = titlesToHtml([
    'Podsumowanie zawodowe', 'Wykształcenie', 'Doświadczenie zawodowe',
  ]);
  const enMisordered = titlesToHtml([
    'Professional Summary', 'Education', 'Work Experience',
  ]);
  // Education hoisted above 工作經歷 — the Chinese half.
  const zhMisordered = titlesToHtml([
    '專業摘要', '學歷', '工作經歷',
  ]);
  const zhCorrect = titlesToHtml([
    '专业摘要', '工作经历', '学历', '证书', '技能',
  ]);

  const throws = (html, opts) => {
    try { validateCvSectionOrder(html, cvMd, opts); return false; } catch { return true; }
  };

  if (throws(plMisordered)) {
    pass('Polish CV with Education before Work Experience is rejected');
  } else {
    fail('Polish CV with Education before Work Experience was NOT rejected (guard is a no-op)');
  }

  if (!throws(plCorrect)) {
    pass('Polish CV in cv.md order is accepted');
  } else {
    fail('Polish CV in cv.md order was wrongly rejected');
  }

  if (throws(enMisordered)) {
    pass('English CV order check still rejects divergence (no regression)');
  } else {
    fail('English CV order check regressed');
  }

  if (throws(zhMisordered)) {
    pass('Traditional Chinese CV with Education before Work Experience is rejected');
  } else {
    fail('Traditional Chinese CV with Education before Work Experience was NOT rejected (guard is a no-op)');
  }

  if (!throws(zhCorrect)) {
    pass('Simplified Chinese CV in cv.md order is accepted');
  } else {
    fail('Simplified Chinese CV in cv.md order was wrongly rejected');
  }

  // --allow-reorder must keep downgrading the divergence to a warning now that
  // Polish CVs actually reach this code path.
  if (!throws(plMisordered, { allowReorder: true })) {
    pass('allowReorder downgrades Polish divergence to a warning');
  } else {
    fail('allowReorder did not suppress Polish divergence');
  }
}

// ── 9. LOCAL PARSER CONTRACT ────────────────────────────────────

console.log('\n9. Local parser contract');

const scanScript = readFile('engine/scan.mjs');
if (
  scanScript.includes('typeof entry.name !== \'string\'') &&
  scanScript.includes('entry.name.trim()') &&
  scanScript.includes('entry.name.toLowerCase()')
) {
  pass('scan.mjs guards company names before filtering');
} else {
  fail('scan.mjs does not guard company names before filtering');
}

if (
  scanScript.includes("skipIds: ['local-parser']") &&
  scanScript.includes('local parser failed, used API fallback') &&
  scanScript.includes('resolveProvider(company, providers')
) {
  pass('scan.mjs falls back to ATS API when local parser fails');
} else {
  fail('scan.mjs does not fall back to ATS API when local parser fails');
}

if (fileExists('engine/providers/local-parser.mjs')) {
  pass('local-parser provider module exists');
} else {
  fail('local-parser provider module is missing');
}

// pipeline.md location column (B1): formatPipelineOffer appends location as a
// 4th pipe-delimited column when present, and degrades to the original 3-column
// form when the ATS exposes no location.
try {
  const { formatPipelineOffer, formatCompensation } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const withLoc = formatPipelineOffer({ url: 'https://x/1', company: 'Acme', title: 'SA', location: 'Remote (US)' });
  const noLoc = formatPipelineOffer({ url: 'https://x/2', company: 'BigCo', title: 'PM' });
  const blankLoc = formatPipelineOffer({ url: 'https://x/3', company: 'Co', title: 'Eng', location: '   ' });
  const nonStringLoc = formatPipelineOffer({ url: 'https://x/3b', company: 'Co', title: 'Eng', location: 42 });
  if (
    withLoc === '- [ ] https://x/1 | Acme | SA | Remote (US)' &&
    noLoc === '- [ ] https://x/2 | BigCo | PM' &&
    blankLoc === '- [ ] https://x/3 | Co | Eng' &&
    nonStringLoc === '- [ ] https://x/3b | Co | Eng'
  ) {
    pass('scan.mjs formatPipelineOffer appends location column (degrades to 3 cols when absent / non-string)');
  } else {
    fail(`scan.mjs formatPipelineOffer location column wrong: "${withLoc}" / "${noLoc}" / "${blankLoc}" / "${nonStringLoc}"`);
  }

  // pipeline.md compensation column (B3): formatCompensation renders the parsed
  // {min,max,currency} salary; formatPipelineOffer appends it as the 5th column,
  // forcing the (possibly empty) location cell so comp stays positionally 5th.
  const compRange = formatCompensation({ min: 180000, max: 220000, currency: 'USD' });
  const compSingle = formatCompensation({ min: 150000, max: 150000, currency: 'usd' });
  const compNone = formatCompensation(null);
  const compZeroMin = formatCompensation({ min: 0, max: 200000, currency: '' });
  const withComp = formatPipelineOffer({ url: 'https://x/4', company: 'Acme', title: 'AI Eng', location: 'Remote', salary: { min: 180000, max: 220000, currency: 'USD' } });
  const compNoLoc = formatPipelineOffer({ url: 'https://x/5', company: 'Acme', title: 'AI Eng', salary: { min: 180000, max: 220000, currency: 'USD' } });
  if (
    compRange === '180000-220000 USD' &&
    compSingle === '150000 usd' &&
    compNone === '' &&
    compZeroMin === '200000' &&
    withComp === '- [ ] https://x/4 | Acme | AI Eng | Remote | 180000-220000 USD' &&
    compNoLoc === '- [ ] https://x/5 | Acme | AI Eng |  | 180000-220000 USD'
  ) {
    pass('scan.mjs formatPipelineOffer appends compensation column (forces empty location cell when needed)');
  } else {
    fail(`scan.mjs compensation column wrong: "${compRange}" / "${compSingle}" / "${compNone}" / "${compZeroMin}" / "${withComp}" / "${compNoLoc}"`);
  }

  // pipeline.md optional note: formatPipelineOffer preserves an optional
  // free-text ranking signal as a labeled `| note: {text}` segment. It rides on
  // any row shape, an absent/empty note is byte-identical to today's output, and
  // the note is sanitized like every other field (a `|` cannot inject a column).
  const noteFull = formatPipelineOffer({ url: 'https://x/6', company: 'Acme', title: 'AI Eng', location: 'Remote', salary: { min: 180000, max: 220000, currency: 'USD' }, note: 'curated shortlist' });
  const noteBare = formatPipelineOffer({ url: 'https://x/7', company: 'Acme', title: 'PM', note: 'Top pick' });
  const noteAbsent = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM' });
  const noteEmpty = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM', note: '' });
  const noteNonString = formatPipelineOffer({ url: 'https://x/8', company: 'Acme', title: 'PM', note: 42 });
  const notePipe = formatPipelineOffer({ url: 'https://x/9', company: 'Acme', title: 'PM', note: 'A | B' });
  if (
    noteFull === '- [ ] https://x/6 | Acme | AI Eng | Remote | 180000-220000 USD | note: curated shortlist' &&
    noteBare === '- [ ] https://x/7 | Acme | PM | note: Top pick' &&
    noteEmpty === noteAbsent &&
    noteNonString === noteAbsent &&
    notePipe === '- [ ] https://x/9 | Acme | PM | note: A / B'
  ) {
    pass('scan.mjs formatPipelineOffer preserves an optional labeled note (absent = byte-identical, sanitized)');
  } else {
    fail(`scan.mjs note segment wrong: "${noteFull}" / "${noteBare}" / "${noteEmpty}" / "${noteNonString}" / "${notePipe}"`);
  }
} catch (err) {
  fail(`scan.mjs formatPipelineOffer import failed: ${err.message}`);
}

let fixtureRoot = null;
let originalCwd = process.cwd();
const priorPipelineEnv = process.env.CALLBACK_PIPELINE;
try {
  fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-missing-pipeline-'));
  process.env.CALLBACK_ROOT = fixtureRoot;
  // CALLBACK_PIPELINE outranks the root pinned above, and scan.mjs also loads
  // .env at import, so a developer's own value received this fixture row. An
  // empty value keeps the default path (PIPELINE_PATH reads it with ||), and
  // dotenv never overwrites a variable that is already set.
  process.env.CALLBACK_PIPELINE = '';
  const { appendToPipeline } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href + '?cachebust=' + Date.now());
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    process.chdir(fixtureRoot);
    await appendToPipeline([{ url: 'https://jobs.example.com/1', company: 'Acme', title: 'Engineer' }]);
    const pipeline = readFileSync(join(fixtureRoot, 'data', 'pipeline.md'), 'utf-8');
    if (
      pipeline.includes('# Pipeline') &&
      pipeline.includes('## Pending') &&
      pipeline.includes('- [ ] https://jobs.example.com/1 | Acme | Engineer')
    ) {
      pass('scan.mjs creates data/pipeline.md before appending offers on fresh installs');
    } else {
      fail(`scan.mjs fresh-install pipeline contents wrong: ${JSON.stringify(pipeline)}`);
    }
  } finally {
    process.chdir(originalCwd);
  }
} catch (err) {
  fail(`scan.mjs fresh-install pipeline test crashed: ${err.message}`);
} finally {
  pinSandboxDataRoot();
  if (priorPipelineEnv === undefined) delete process.env.CALLBACK_PIPELINE;
  else process.env.CALLBACK_PIPELINE = priorPipelineEnv;
  if (fixtureRoot) {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

try {
  const { appendToPipeline } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { acquirePipelineLock, LockTimeoutError } = await import(pathToFileURL(join(ROOT, 'engine/pipeline-lock.mjs')).href);
  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-pipeline-lock-'));
  const originalCwd = process.cwd();
  let prevTimeout;
  let prevRetry;
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    process.chdir(fixtureRoot);
    const pipelinePath = join(fixtureRoot, 'data', 'pipeline.md');
    // Hold the exact lock appendToPipeline() takes, then confirm it genuinely
    // blocks on it (times out) rather than racing straight through to its
    // read-modify-write. The env overrides keep this assertion in the
    // milliseconds range instead of waiting out the module's real default.
    prevTimeout = process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS;
    prevRetry = process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS;
    process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS = '200';
    process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS = '20';
    const held = await acquirePipelineLock(pipelinePath);
    try {
      // Explicit fixture path: appendToPipeline's default is anchored to
      // CALLBACK_ROOT at module load, so the chdir above no longer aims it
      // at this fixture the way the old cwd-relative default did.
      await appendToPipeline(
        [{ url: 'https://jobs.example.com/1', company: 'Acme', title: 'Engineer' }],
        { pipelinePath },
      );
      fail('appendToPipeline() proceeded while another holder had the pipeline lock — no shared exclusion');
    } catch (e) {
      if (e instanceof LockTimeoutError) pass('appendToPipeline() shares pipeline-lock.mjs — correctly blocked on a lock held elsewhere (LockTimeoutError)');
      else fail(`appendToPipeline() lock sharing: expected LockTimeoutError, got: ${e?.constructor?.name}: ${e?.message}`);
    } finally {
      held.release();
    }
  } finally {
    if (prevTimeout === undefined) delete process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS;
    else process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS = prevTimeout;
    if (prevRetry === undefined) delete process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS;
    else process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS = prevRetry;
    process.chdir(originalCwd);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`pipeline-lock.mjs sharing test crashed: ${err.message}`);
}

// URL dedup normalization: a cosmetic query-suffix variant of an
// already-processed URL (locale/tracking params, trailing slash, case) must
// still dedup against the bare form, while an identity-bearing param (e.g.
// Greenhouse's gh_jid) must NOT be stripped.
try {
  const { normalizeUrlForDedup, seenJobKey } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  const bare = 'https://acme.jobs.personio.com/job/2670127';
  const withLang = `${bare}?language=en`;
  const withTrailingSlash = `${bare}/`;
  const withUtm = `${bare}?utm_source=newsletter`;
  const ghJid = 'https://boards.greenhouse.io/acme/jobs/123?gh_jid=123';
  const malformed = 'not a url';

  if (
    normalizeUrlForDedup(withLang) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(withTrailingSlash) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(withUtm) === normalizeUrlForDedup(bare) &&
    normalizeUrlForDedup(ghJid).includes('gh_jid=123') &&
    normalizeUrlForDedup(malformed) === malformed
  ) {
    pass('scan.mjs normalizeUrlForDedup strips cosmetic params/trailing slash but preserves identity params and malformed input');
  } else {
    fail(`scan.mjs normalizeUrlForDedup wrong: withLang=${normalizeUrlForDedup(withLang)} withTrailingSlash=${normalizeUrlForDedup(withTrailingSlash)} withUtm=${normalizeUrlForDedup(withUtm)} ghJid=${normalizeUrlForDedup(ghJid)} malformed=${normalizeUrlForDedup(malformed)}`);
  }

  // Path casing: scan.mjs and scan-ats-full.mjs can reach the identical Workday
  // posting via different path casing (curated portals.yml entry vs. reverse-ATS
  // dataset). A case-sensitive key files them as two roles and pipeline.md gets
  // a duplicate, so the path is lowercased.
  const wdMixed = 'https://Kyndryl.wd5.myworkdayjobs.com/KyndrylProfessionalCareers/job/Network-Engineer_R-64949';
  const wdLower = 'https://kyndryl.wd5.myworkdayjobs.com/kyndrylprofessionalcareers/job/network-engineer_r-64949';
  if (normalizeUrlForDedup(wdMixed) === normalizeUrlForDedup(wdLower)) {
    pass('normalizeUrlForDedup collapses a case-only path difference (same posting via two scanners)');
  } else {
    fail(`normalizeUrlForDedup left a case-only duplicate: ${normalizeUrlForDedup(wdMixed)} vs ${normalizeUrlForDedup(wdLower)}`);
  }

  // ...but query values stay case-sensitive: they can be identity-bearing.
  if (normalizeUrlForDedup('https://boards.greenhouse.io/acme/jobs/9?gh_jid=AbC').includes('gh_jid=AbC')) {
    pass('normalizeUrlForDedup preserves query-value casing (identity-bearing params)');
  } else {
    fail('normalizeUrlForDedup must not lowercase query values — gh_jid is identity-bearing');
  }

  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-seen-urls-'));
  const originalCwd = process.cwd();
  try {
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    writeFileSync(
      join(fixtureRoot, 'data', 'scan-history.tsv'),
      `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\n${withLang}\t2026-07-06\tpersonio-feed\tPM\tAcme\tadded\tRemote\n`,
      'utf-8',
    );
    process.chdir(fixtureRoot);
    const { loadSeenUrls } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
    // Explicit fixture paths: scan.mjs's defaults are anchored to
    // CALLBACK_ROOT (frozen at module load), so the chdir above no longer
    // retargets them the way the old cwd-relative string defaults allowed.
    const { seen } = loadSeenUrls({}, {
      scanHistoryPath: join(fixtureRoot, 'data', 'scan-history.tsv'),
      pipelinePath: join(fixtureRoot, 'data', 'pipeline.md'),
      applicationsPath: join(fixtureRoot, 'data', 'applications.md'),
    });
    if (seen.has(seenJobKey(bare)) && seen.has(seenJobKey(withLang))) {
      pass('scan.mjs loadSeenUrls dedups a history row against a cosmetic query-suffix variant');
    } else {
      fail(`scan.mjs loadSeenUrls did not dedup query-suffix variant: has(bare)=${seen.has(seenJobKey(bare))} has(withLang)=${seen.has(seenJobKey(withLang))}`);
    }

    // Same dedupUrl-once pattern the loops of scan.mjs and
    // scan-ats-full use: a job re-fetched under either URL variant of an already-seen
    // history row must be counted as a dupe (never re-added to seenUrls).
    let dupeCount = 0;
    let newCount = 0;
    for (const jobUrl of [bare, withLang, withTrailingSlash]) {
      const dedupUrl = seenJobKey(jobUrl);
      if (seen.has(dedupUrl)) {
        dupeCount++;
      } else {
        seen.add(dedupUrl);
        newCount++;
      }
    }
    if (dupeCount === 3 && newCount === 0) {
      pass('scan.mjs main-loop dedup pattern treats every cosmetic URL variant of a seen row as a duplicate, never re-adds');
    } else {
      fail(`scan.mjs main-loop dedup pattern wrong: dupeCount=${dupeCount} newCount=${newCount} (expected 3/0)`);
    }
  } finally {
    process.chdir(originalCwd);
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`scan.mjs normalizeUrlForDedup test crashed: ${err.message}`);
}

// Company blacklist: data/blacklist.md is the user's do-not-apply
// list. parseBlacklist keys rows by the shared normalizeCompany() so matching
// is case- and punctuation-insensitive; loadBlacklist on an absent file is a
// no-op (empty Map — the scan filter never fires).
try {
  const { parseBlacklist, loadBlacklist, findBlacklistEntry } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const bl = parseBlacklist([
    '# Company Blacklist',
    '',
    '| Company | Since | Scope | Reason |',
    '|---------|-------|-------|--------|',
    '| Acme Corp. | 2026-01-15 | company | post-interview process signals |',
    '| Globex | 2026-02-01 | company | zero conversion |',
    '| ibm.com | 2026-03-01 | domain | avoid parent-company ATS hosts |',
  ].join('\n'));
  const exact = bl.get('acmecorp');
  if (
    bl.size === 3 &&
    exact && exact.reason === 'post-interview process signals' && exact.since === '2026-01-15' &&
    bl.has('globex') && bl.get('domain:ibm.com')?.scope === 'domain' && !bl.has('company')
  ) {
    pass('scan.mjs parseBlacklist parses normalized company and domain-scope rows');
  } else {
    fail(`scan.mjs parseBlacklist wrong: size=${bl.size} keys=${[...bl.keys()].join(',')}`);
  }

  // Normalization tier: the same key the tracker writers use, so an ATS feed
  // variant ("ACME-CORP", "acme corp") hits the "Acme Corp." row.
  const { normalizeCompany } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);
  if (bl.get(normalizeCompany('ACME-CORP')) === exact && bl.get(normalizeCompany('acme corp')) === exact) {
    pass('scan.mjs blacklist matching is case/punctuation-insensitive via shared normalizeCompany');
  } else {
    fail('scan.mjs blacklist matching misses case/punctuation company variants');
  }

  const domain = bl.get('domain:ibm.com');
  const domainMatch = findBlacklistEntry(bl, 'Confluent', 'https://jobs.ibm.com/engineering/123');
  const boundaryMiss = findBlacklistEntry(bl, 'Confluent', 'https://notibm.com/engineering/123');
  const legacyMatch = findBlacklistEntry(bl, 'ACME-CORP', 'https://example.com/jobs/123');
  if (domainMatch === domain && boundaryMiss === null && legacyMatch === exact) {
    pass('scan.mjs blacklist domain scope matches host suffixes without weakening company matching');
  } else {
    fail('scan.mjs blacklist domain scope does not preserve host boundaries and legacy company matching');
  }

  const fixtureRoot = mkdtempSync(join(tmpdir(), 'callback-blacklist-'));
  try {
    const absent = loadBlacklist(join(fixtureRoot, 'data', 'blacklist.md'));
    if (absent instanceof Map && absent.size === 0) {
      pass('scan.mjs loadBlacklist with absent file is a no-op empty Map (opt-in)');
    } else {
      fail('scan.mjs loadBlacklist did not return an empty Map for an absent file');
    }
    mkdirSync(join(fixtureRoot, 'data'), { recursive: true });
    writeFileSync(join(fixtureRoot, 'data', 'blacklist.md'), '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Initech | 2026-03-01 | company | example |\n', 'utf-8');
    const present = loadBlacklist(join(fixtureRoot, 'data', 'blacklist.md'));
    if (present.size === 1 && present.get('initech')?.reason === 'example') {
      pass('scan.mjs loadBlacklist reads data/blacklist.md when present');
    } else {
      fail('scan.mjs loadBlacklist did not parse a present blacklist file');
    }
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
} catch (err) {
  fail(`scan.mjs blacklist tests crashed: ${err.message}`);
}

// Blacklist wiring: skips are counted and reported (never silent), persisted to
// scan-runs.tsv by header name.
if (
  scanScript.includes('findBlacklistEntry(blacklist') &&
  scanScript.includes('totalFilteredBlacklist') &&
  scanScript.includes('skipped (blacklist)') &&
  scanScript.includes('filtered_blacklist')
) {
  pass('scan.mjs wires blacklist counter, summary line, and scan-runs column');
} else {
  fail('scan.mjs missing blacklist counter/summary/scan-runs wiring');
}


if (readFile('docs/DATA_CONTRACT.md').includes('data/blacklist.md')) {
  pass('docs/DATA_CONTRACT.md registers data/blacklist.md as user layer');
} else {
  fail('docs/DATA_CONTRACT.md does not register data/blacklist.md');
}

if (fileExists('templates/blacklist.example.md') && readFile('templates/blacklist.example.md').includes('| Company | Since | Scope | Reason |')) {
  pass('templates/blacklist.example.md ships the blacklist table seed');
} else {
  fail('templates/blacklist.example.md missing or lacks the table header');
}

if (!fileExists('scripts/parsers/cohere_jobs.py')) {
  pass('Cohere parser example is not bundled as a runtime script');
} else {
  fail('Cohere parser example is still bundled as a runtime script');
}

// templates/portals.example.yml is copied verbatim by new users — its local-parser
// example must point the script at a gitignored path, not the Git-tracked
// scripts/parsers/ (see docs/local-parser-cookbook.md).
const portalExample = readFile('templates/portals.example.yml');
if (
  portalExample.includes('script: local/example-js-company-jobs.js') &&
  portalExample.includes('script: local/example_python_company_jobs.py') &&
  !/^\s*#?\s*script:\s*['"]?scripts\/parsers\//m.test(portalExample)
) {
  pass('portals example points the local-parser script at a gitignored path');
} else {
  fail('portals example local-parser script is under the Git-tracked scripts/parsers/');
}

// Security hardening: command allowlist, in-repo script containment, careers_url/company validation.
try {
  const localParser = (await import(pathToFileURL(join(ROOT, 'engine/providers/local-parser.mjs')).href)).default;

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'rm' } }) === null) {
    pass('local-parser rejects a non-interpreter command (e.g. rm)');
  } else {
    fail('local-parser should reject a command that is not a whitelisted interpreter or in-repo script');
  }

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'python3', script: '/etc/passwd' } }) === null) {
    pass('local-parser rejects a script outside the project root');
  } else {
    fail('local-parser should reject a script path that escapes the project root');
  }

  const okEntry = localParser.detect({
    name: 'X', careers_url: 'https://x.co',
    parser: { command: 'node', script: 'engine/scan.mjs' },
  });
  if (okEntry && okEntry.url) pass('local-parser accepts a whitelisted interpreter + an in-repo script');
  else fail('local-parser should accept a whitelisted interpreter with an in-repo script');

  let rejectedUrl = false;
  try {
    await localParser.fetch({ name: 'X', careers_url: '--oops', parser: { command: 'python3', args: ['--url', '{careers_url}'] } });
  } catch (e) {
    rejectedUrl = /careers_url/.test(e.message);
  }
  if (rejectedUrl) pass('local-parser rejects a non-URL careers_url before spawning (argument injection guard)');
  else fail('local-parser should reject a careers_url that is not http(s)');

  let rejectedCompany = false;
  try {
    await localParser.fetch({ name: '--rf', careers_url: 'https://x.co', parser: { command: 'python3', args: ['--company', '{company}'] } });
  } catch (e) {
    rejectedCompany = /company/.test(e.message);
  }
  if (rejectedCompany) pass('local-parser rejects a company name that could be read as a flag');
  else fail('local-parser should reject an unsafe company name');

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'node', args: ['-e', 'process.exit(0)'] } }) === null) {
    pass('local-parser rejects inline interpreter code (node -e ...)');
  } else {
    fail('local-parser should reject inline-code flags (-e/-c/--eval)');
  }

  if (localParser.detect({ name: 'X', careers_url: 'https://x.co', parser: { command: 'node', args: ['--eval=globalThis.x=1', 'engine/scan.mjs'] } }) === null) {
    pass('local-parser rejects interpreter options before the script (node --eval=… script)');
  } else {
    fail('local-parser should reject interpreter options preceding the parser script');
  }

  if (localParser.detect({ name: 'Yahoo!', careers_url: 'https://x.co', parser: { command: 'node', script: 'engine/scan.mjs' } })?.url) {
    pass('local-parser accepts a company name with punctuation when {company} is unused');
  } else {
    fail('local-parser should not reject a fixed-script entry over an unused company placeholder');
  }
} catch (e) {
  fail(`local-parser hardening tests crashed: ${e.message}`);
}

// Reverse-scan SSRF guard: a constructed careers_url must resolve to the ATS's own host.
try {
  const { entryOnHost } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const canonical = entryOnHost('acme', 'https://jobs.lever.co/acme', (h) => h === 'jobs.lever.co');
  const offHost = entryOnHost('acme', 'https://evil.example.com/acme', (h) => h === 'jobs.lever.co');
  if (canonical && canonical.careers_url === 'https://jobs.lever.co/acme' && offHost === null) {
    pass('scan-ats-full entryOnHost keeps canonical ATS hosts and drops others (SSRF guard)');
  } else {
    fail('scan-ats-full entryOnHost should keep canonical hosts and drop non-canonical ones');
  }
} catch (e) {
  fail(`scan-ats-full host-guard test crashed: ${e.message}`);
}

// Reverse-scan date gate.
try {
  const { classifyPostingDate } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const cutoff = 1_000_000;
  const dateOk =
    classifyPostingDate({ postedAt: 2_000_000 }, cutoff) === 'keep' &&
    classifyPostingDate({ postedAt: 500_000 }, cutoff) === 'stale' &&
    classifyPostingDate({}, cutoff) === 'undated' &&
    classifyPostingDate({ postedAt: null }, cutoff) === 'undated';
  if (dateOk) pass('scan-ats-full classifyPostingDate: fresh→keep, old→stale, no-date→undated');
  else fail('scan-ats-full classifyPostingDate gate is wrong');
} catch (e) {
  fail(`scan-ats-full date-gate test crashed: ${e.message}`);
}

// Reverse-scan blacklist gate: scan-ats-full must share scan.mjs's
// user-owned do-not-apply semantics.
try {
  const { filterBlacklistedOffers } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const blacklist = new Map([
    ['acmecorp', { company: 'Acme Corp', scope: 'company', reason: 'example reason' }],
    ['ibmcom', { company: 'ibm.com', scope: 'domain', reason: 'parent ATS host' }],
  ]);
  const offers = [
    { company: 'Acme Corp.', title: 'Software Engineer', url: 'https://example.com/acme' },
    { company: 'Globex', title: 'Software Engineer', url: 'https://example.com/globex' },
    { company: 'Confluent', title: 'Software Engineer', url: 'https://jobs.ibm.com/confluent' },
    { company: 'Not IBM', title: 'Software Engineer', url: 'https://notibm.com/role' },
  ];
  const skipped = filterBlacklistedOffers(offers, blacklist);
  const ok =
    skipped.filteredBlacklist === 2 &&
    skipped.offers.length === 2 &&
    skipped.offers[0].company === 'Globex' &&
    skipped.offers[1].company === 'Not IBM';
  if (ok) pass('scan-ats-full applies company and domain blacklist scopes');
  else fail('scan-ats-full missing company/domain blacklist filter');
} catch (e) {
  fail(`scan-ats-full blacklist test crashed: ${e.message}`);
}

// ── 10. PORTALS CONFIG VALIDATOR ────────────────────────────────

console.log('\n10. Portals config validator');

try {
  const tmp = mkdtempSync(join(tmpdir(), 'callback-portals-validator-'));
  const validPath = join(tmp, 'valid.yml');
  const invalidProviderPath = join(tmp, 'invalid-provider.yml');
  const emptyKeywordPath = join(tmp, 'empty-keyword.yml');
  const duplicateCompanyPath = join(tmp, 'duplicate-company.yml');
  const badContentFilterPath = join(tmp, 'bad-content-filter.yml');
  const deadByTitleKeywordPath = join(tmp, 'dead-by-title-keyword.yml');
  const badVisaFilterPath = join(tmp, 'bad-visa-filter.yml');

  writeFileSync(validPath, `
title_filter:
  positive: ["AI"]
  negative: ["Intern"]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  writeFileSync(invalidProviderPath, `
title_filter:
  positive: ["AI"]
tracked_companies:
  - name: "Acme"
    provider: "missing-provider"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  writeFileSync(emptyKeywordPath, `
title_filter:
  positive: ["AI", "   "]
location_filter:
  allow: ["Remote", "   "]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  writeFileSync(duplicateCompanyPath, `
title_filter:
  positive: ["AI"]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
  - name: " acme "
    careers_url: "https://jobs.lever.co/acme2"
`, 'utf-8');

  // content_filter with an empty-string keyword must be rejected, same as
  // title/location filters (an empty keyword would match every description).
  writeFileSync(badContentFilterPath, `
title_filter:
  positive: ["AI"]
content_filter:
  positive: ["rust", "   "]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  // by_title_keyword.<kw> that does not match any title_filter.positive entry
  // (typo, or a keyword later removed from title_filter) is dead config — it
  // will never fire. Should warn, not error (review follow-up).
  writeFileSync(deadByTitleKeywordPath, `
title_filter:
  positive: ["AI Engineer"]
content_filter:
  by_title_keyword:
    "AI Enginer":
      positive: ["gpt"]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  // visa_filter with an empty-string keyword or a non-boolean require_mention
  // must be rejected (an empty keyword would match every description).
  writeFileSync(badVisaFilterPath, `
title_filter:
  positive: ["AI"]
visa_filter:
  require_mention: "yes"
  positive: ["h-1b", "   "]
tracked_companies:
  - name: "Acme"
    careers_url: "https://jobs.lever.co/acme"
`, 'utf-8');

  const validResult = run(NODE, ['engine/validate-portals.mjs', '--file', validPath]);
  if (validResult !== null && validResult.includes('0 errors')) {
    pass('validate-portals accepts a minimal valid portals file');
  } else {
    fail('validate-portals should accept a minimal valid portals file');
  }

  const exampleResult = run(NODE, ['engine/validate-portals.mjs', '--file', 'templates/portals.example.yml']);
  if (exampleResult !== null && exampleResult.includes('0 errors')) {
    pass('validate-portals accepts templates/portals.example.yml');
  } else {
    fail('validate-portals should accept templates/portals.example.yml');
  }

  if (runRejects(NODE, ['engine/validate-portals.mjs', '--file', invalidProviderPath], { stdout: 'tracked_companies[0].provider: unknown provider "missing-provider"' })) {
    pass('validate-portals rejects unknown explicit providers');
  } else {
    fail(`validate-portals should reject unknown explicit providers${formatRunFailure()}`);
  }

  if (runRejects(NODE, ['engine/validate-portals.mjs', '--file', emptyKeywordPath], { stdout: /title_filter\.positive\[1\]: keyword must not be empty\n.*location_filter\.allow\[1\]: keyword must not be empty/ })) {
    pass('validate-portals rejects empty title/location keywords');
  } else {
    fail(`validate-portals should reject empty title/location keywords${formatRunFailure()}`);
  }

  const duplicateCompanyResult = run(NODE, ['engine/validate-portals.mjs', '--file', duplicateCompanyPath]);
  if (duplicateCompanyResult !== null && duplicateCompanyResult.includes('1 warning')) {
    pass('validate-portals warns on duplicate enabled company names');
  } else {
    fail('validate-portals should warn on duplicate enabled company names');
  }

  if (runRejects(NODE, ['engine/validate-portals.mjs', '--file', badContentFilterPath], { stdout: 'content_filter.positive[1]: keyword must not be empty' })) {
    pass('validate-portals rejects empty content_filter keywords');
  } else {
    fail(`validate-portals should reject empty content_filter keywords${formatRunFailure()}`);
  }

  const deadByTitleKeywordResult = run(NODE, ['engine/validate-portals.mjs', '--file', deadByTitleKeywordPath]);
  if (deadByTitleKeywordResult !== null && deadByTitleKeywordResult.includes('1 warning')) {
    pass('validate-portals warns on a by_title_keyword entry with no matching title_filter.positive keyword');
  } else {
    fail('validate-portals should warn (not error) on a dead by_title_keyword entry');
  }

  if (runRejects(NODE, ['engine/validate-portals.mjs', '--file', badVisaFilterPath], { stdout: /visa_filter\.require_mention: must be a boolean when set\n.*visa_filter\.positive\[1\]: keyword must not be empty/ })) {
    pass('validate-portals rejects invalid visa_filter (empty keyword / non-boolean require_mention)');
  } else {
    fail(`validate-portals should reject invalid visa_filter${formatRunFailure()}`);
  }

  rmSync(tmp, { recursive: true, force: true });
} catch (e) {
  fail(`portals validator tests crashed: ${e.message}`);
}

// ── 10b. PORTAL SLUG VALIDATOR (verify-portals.mjs) ─────────────

console.log('\n10b. Portal slug validator');

try {
  const { deriveSlugCandidates, parseAtsSlug, verifyCompanies, classifyFetchError, boardIdentityMatches, boardTitleOwner } =
    await import(pathToFileURL(join(ROOT, 'engine/verify-portals.mjs')).href);

  const slugs = deriveSlugCandidates('Acme Corp!');
  const baseSlugs = ['acmecorp', 'acme-corp', 'acme_corp', 'acme'];
  if (baseSlugs.every((s) => slugs.includes(s)) && slugs.includes('acmeai') && slugs.includes('acme.tech')) {
    pass('verify-portals derives slug candidates from a company name');
  } else {
    fail(`verify-portals slug candidates wrong: ${JSON.stringify(slugs)}`);
  }

  if (deriveSlugCandidates('Deepset').includes('deepsetai')) {
    pass('verify-portals derives common slug suffixes (e.g. deepsetai)');
  } else {
    fail('verify-portals missing deepsetai suffix for Deepset');
  }

  // ── ASCII fold ──
  // The bug: `[a-z0-9\s]` turned an accented letter into a SEPARATOR, so
  // "Telefónica" became the two words "telef nica" and never produced
  // "telefonica" — the slug the board actually uses. --add then reported a live
  // board as missing. "Société Générale" shattered into four fragments, so even
  // the first-word heuristic yielded "soci" instead of "societe".
  const accented = [
    ['Telefónica', 'telefonica'],
    ['Société Générale', 'societegenerale'],
    ['Nestlé', 'nestle'],
    ['Ørsted', 'orsted'],   // ø does not decompose under NFD
    ['Æon', 'aeon'],        // æ expands to two letters
    // Letters NFD does not decompose: the stroke/bar is part of the glyph, so
    // stripping combining marks leaves them and [a-z0-9] deletes them. No substring luck here — "Işık" derived
    // "isk" and never "isik", so --add probed a slug no board uses.
    ['Işık', 'isik'],       // Turkish dotless ı
    ['Ħamrun', 'hamrun'],   // Maltese ħ
    ['Ŧorne', 'torne'],     // ŧ
    ['Ŋaro', 'ngaro'],      // ŋ romanises as "ng", not "n"
  ];
  const missedFold = accented.filter(([name, want]) => !deriveSlugCandidates(name).includes(want));
  if (missedFold.length === 0) {
    pass('verify-portals ASCII-folds accented names to the slug the board actually uses');
  } else {
    fail(`verify-portals slug fold missed: ${missedFold.map(([n, w]) => `${n}->${w}`).join(', ')}`);
  }

  // The fold must not turn every name into a match: a distinct company must
  // still derive a distinct slug. Without this, returning a constant passes.
  if (!deriveSlugCandidates('Telefónica').includes('vodafone') && deriveSlugCandidates('Société Générale').includes('societe')) {
    pass('verify-portals fold keeps distinct names distinct and preserves the first-word candidate');
  } else {
    fail('verify-portals fold collapsed distinct names or lost the first-word candidate');
  }

  // A name with no Latin content folds to '' — a real answer (ATS slugs are
  // ASCII), which runAdd now reports as such instead of "needs a company name".
  if (deriveSlugCandidates('楽天').length === 0 && deriveSlugCandidates('Сбербанк').length === 0) {
    pass('verify-portals derives no slug from a name with no Latin content');
  } else {
    fail('verify-portals derived an ASCII slug from a non-Latin name');
  }

  // ── First-word suffixes are probe-only, never repair candidates ──
  // Crossing the bare first word with an invented suffix does not build a
  // variant of the company's name, it builds a DIFFERENT company's name:
  // "Nimbus Data" yields `nimbusai`, `nimbustech`, `nimbuslabs`. That is fine
  // for `--add`, where a human reads the slug next to the name and picks one.
  // It is not fine for discoverAlternates, whose `suggested` fix-slugs --fix
  // writes into portals.yml unreviewed. The bare first word stays on BOTH sets
  // on purpose: it adds no token the company lacks, and boards really are often
  // just the brand (the "Diabolocom" row below relies on it).
  const probeSet = deriveSlugCandidates('Nimbus Data');
  const repairSet = deriveSlugCandidates('Nimbus Data', { firstWordSuffixes: false });
  const coined = ['nimbusai', 'nimbustech', 'nimbusio', 'nimbushq', 'nimbuslabs', 'nimbus.tech', 'nimbus.io'];
  const ownName = ['nimbusdata', 'nimbus-data', 'nimbus_data', 'nimbus', 'nimbusdataai', 'nimbusdata.io'];
  if (
    coined.every((s) => probeSet.includes(s)) &&
    ownName.every((s) => probeSet.includes(s)) &&
    coined.every((s) => !repairSet.includes(s)) &&
    ownName.every((s) => repairSet.includes(s))
  ) {
    pass('verify-portals keeps first-word suffixes for --add and drops them from the repair set');
  } else {
    fail(`verify-portals first-word-suffix split wrong: probe=${JSON.stringify(probeSet)} repair=${JSON.stringify(repairSet)}`);
  }

  // End to end: the tracked company is "Nimbus Data" and its board has 404'd.
  // The only live board belongs to "Nimbus AI". Nothing on the repair path
  // checks identity, so a coined candidate becomes a portals.yml write that
  // relabels another employer's postings. It must go unresolved instead.
  const wrongEmployerBoard = 'https://boards-api.greenhouse.io/v1/boards/nimbusai/jobs';
  const nimbusFetch = async (url) => {
    if (url === wrongEmployerBoard) return { jobs: [{ id: 7788, title: 'VP Marketing' }] };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [nimbus] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: nimbusFetch },
  );
  if (nimbus.status === 'missing' && !nimbus.suggested) {
    pass('verify-portals does not suggest a board matched only by a truncation of the name');
  } else {
    fail(`verify-portals adopted another employer's board: ${JSON.stringify(nimbus.suggested)}`);
  }

  // The other half. The bare first word stays in the repair set on
  // purpose, so "Nimbus Data" still probes `nimbus`, and narrowing the set
  // further would break the "Diabolocom" row below. The candidate
  // is not the problem; adopting it unchecked is. Greenhouse publishes the
  // board owner's name at /v1/boards/{slug}, so the repair path can ask who
  // owns the board instead of inferring identity from the slug it guessed.
  const bareOwnerUrl = 'https://boards-api.greenhouse.io/v1/boards/nimbus';
  const bareFetch = async (url) => {
    if (url === `${bareOwnerUrl}/jobs`) return { jobs: [{ id: 991, title: 'VP Marketing' }] };
    if (url === bareOwnerUrl) return { name: 'Nimbus AI', content: '' };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [bare] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: bareFetch },
  );
  // The refusal must still refuse: no top-level ats/slug, so nothing is adoptable
  // and `fix-slugs` cannot write it. A refused board is REPORTED under
  // `rejectedAlternate`, which is a record of what was found, not an
  // invitation to use it.
  if (bare.status === 'missing' && !bare.suggested?.ats && !bare.suggested?.slug
      && bare.suggested?.rejectedAlternate?.ownerReason === 'owner-mismatch') {
    pass('verify-portals refuses a live board whose Greenhouse owner is a different company');
  } else {
    fail(`verify-portals adopted a mismatched owner: ${JSON.stringify(bare.suggested)}`);
  }

  // The check must not cost the legitimate repair it exists to protect: a
  // board that really is the brand still resolves. "Stripe Inc" 404s on every
  // whole-name form and the live `stripe` board is owned by "Stripe".
  const stripeOwnerUrl = 'https://boards-api.greenhouse.io/v1/boards/stripe';
  const stripeFetch = async (url) => {
    if (url === `${stripeOwnerUrl}/jobs`) return { jobs: [{ id: 12, title: 'Engineer' }] };
    if (url === stripeOwnerUrl) return { name: 'Stripe', content: '' };
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [stripeCo] = await verifyCompanies(
    [{ name: 'Stripe Inc', careers_url: 'https://job-boards.greenhouse.io/stripe-inc' }],
    { fetchJson: stripeFetch },
  );
  if (stripeCo.suggested?.ats === 'greenhouse' && stripeCo.suggested?.slug === 'stripe') {
    pass('verify-portals still adopts a brand-only board when the owner matches');
  } else {
    fail(`verify-portals lost the legitimate brand repair: ${JSON.stringify(stripeCo.suggested)}`);
  }

  // Token-prefix, not substring: "Apex" must not match "Apexon", but a trailing
  // legal or descriptive word is the same company under a longer name.
  // Canonical equality, not prefix. A shorter tracked name is NOT evidence that a
  // longer board name is the same company: Mercury and Mercury Systems, Scale and
  // Scale AI, Northrop and Northrop Grumman are all real, distinct employers. Only
  // tokens that carry no identity (leading article, trailing legal designator) may
  // be dropped before comparing.
  const identityCases = [
    ['Stripe Inc', 'Stripe', true],           // trailing legal designator
    ['Acme', 'Acme Corp', true],              // designator on the other side
    ['Acme S.A.', 'Acme', true],              // punctuated designator
    ['The Trade Desk', 'Trade Desk', true],   // leading article
    ['The Walt Disney Company', 'Walt Disney', true],
    ['Hims & Hers', 'Hims and Hers', true],   // spaced ampersand reads as a word
    ['AT&T', 'ATT', true],                    // unspaced ampersand is punctuation
    ['Café Corp', 'Cafe', true],              // accents fold
    ['Mercury', 'Mercury Systems', false],    // real, different employer
    ['Scale', 'Scale AI', false],
    ['Northrop', 'Northrop Grumman', false],
    ['Nimbus Data', 'Nimbus', false],         // prefix only: send it to --add
    ['Nimbus Data', 'Nimbus AI', false],
    ['Apex', 'Apexon', false],                // substring, not a token
    ['Nimbus Data', '', false],
    ['', 'Nimbus', false],
  ];
  const identityBad = identityCases.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (identityBad.length === 0) {
    pass('verify-portals boardIdentityMatches requires canonical equality, not a token prefix');
  } else {
    fail(`verify-portals boardIdentityMatches wrong on: ${JSON.stringify(identityBad)}`);
  }

  // ── The ampersand rule runs BEFORE the ASCII fold ──
  // asciiFold resolves every '&' itself, so only the RAW string still separates
  // a spaced ampersand (a word: 'Hims & Hers' -> hims and hers) from an unspaced
  // one (punctuation: 'AT&T' -> att). Move the '&' rule after the fold and the
  // distinction is gone in whichever direction the fold's `punctuation` mode
  // picks: under 'delete' 'Hims & Hers' quietly loses its 'and'; under the
  // default 'space' 'AT&T' splits into two tokens. Each pair pins one direction
  // — the true row alone would still pass if the tokens collapsed the other way.
  const ampersandOrder = [
    ['Hims & Hers', 'Hims and Hers', true],   // spaced '&' became the word 'and'
    ['Hims & Hers', 'Hims Hers', false],      // ...and it is really there, not dropped
    ['AT&T', 'ATT', true],                    // unspaced '&' was deleted, not spaced out
    ['AT&T', 'AT T', false],                  // ...so it must not read as two tokens
  ];
  const ampersandBad = ampersandOrder.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (ampersandBad.length === 0) {
    pass('verify-portals handles the ampersand before folding, so spaced and unspaced stay distinct');
  } else {
    fail(`verify-portals ampersand-before-fold ordering broken on: ${JSON.stringify(ampersandBad)}`);
  }

  // The fold is `asciiFold`, not a local strip-the-combining-marks pass, so the
  // Latin letters that do NOT decompose under NFD come with it. Before this, the
  // `[^a-z0-9\s]` strip deleted them outright: 'Işık' canonicalized to [isk] and
  // never matched its own board titled "Isik".
  const nonDecomposing = [
    ['Işık Holding', 'Isik Holding', true],        // Turkish dotless ı
    ['Møller Group', 'Moller Group', true],        // ø
    ['Großmann AG', 'Grossmann', true],            // ß expands to two letters
    ['Đại Việt Corp', 'Dai Viet', true],           // đ, plus marks that do decompose
    ['Møller Group', 'Miller Group', false],       // folding must not merge employers
  ];
  const nonDecomposingBad = nonDecomposing.filter(([a, b, want]) => boardIdentityMatches(a, b) !== want);
  if (nonDecomposingBad.length === 0) {
    pass('verify-portals inherits the non-decomposing Latin fold (ı, ø, ß, đ) from asciiFold');
  } else {
    fail(`verify-portals non-decomposing fold wrong on: ${JSON.stringify(nonDecomposingBad)}`);
  }

  // Lever and Ashby answer "whose board is this" only through the board
  // page title. Tracked "Nimbus Data" 404s, the live Lever board `nimbus` is
  // titled "Nimbus AI", and the repair must refuse it exactly as Greenhouse does.
  const leverJson = async (url) => {
    if (url === 'https://api.lever.co/v0/postings/nimbus') return [{ id: 1 }];
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const leverText = async (url) => {
    if (url === 'https://jobs.lever.co/nimbus') return '<title>Nimbus AI jobs</title>';
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const [leverMismatch] = await verifyCompanies(
    [{ name: 'Nimbus Data', careers_url: 'https://job-boards.greenhouse.io/nimbusdata' }],
    { fetchJson: leverJson, fetchText: leverText },
  );
  if (leverMismatch.status === 'missing' && !leverMismatch.suggested?.ats
      && !leverMismatch.suggested?.slug
      && leverMismatch.suggested?.rejectedAlternate?.ownerReason === 'owner-mismatch') {
    pass('verify-portals refuses a Lever board whose page title names a different company');
  } else {
    fail(`verify-portals adopted a mismatched Lever owner: ${JSON.stringify(leverMismatch.suggested)}`);
  }

  // The title suffix is stripped, not required: Lever titles the board with the
  // bare name while Ashby appends "Jobs".
  if (
    boardTitleOwner('<title>deepset Jobs</title>') === 'deepset' &&
    boardTitleOwner('<title>Diabolocom</title>') === 'Diabolocom' &&
    boardTitleOwner('<title>  Lever Demo 2 jobs </title>') === 'Lever Demo 2' &&
    boardTitleOwner('<html><body>no title</body></html>') === null
  ) {
    pass('verify-portals boardTitleOwner reads the owner out of a board page title');
  } else {
    fail('verify-portals boardTitleOwner mis-parsed a board page title');
  }

  if (
    classifyFetchError({ status: 404 }) === 'slug_gone' &&
    classifyFetchError({ name: 'AbortError' }) === 'network' &&
    classifyFetchError({ status: 503 }) === 'server'
  ) {
    pass('verify-portals classifies fetch errors by kind');
  } else {
    fail('verify-portals classifyFetchError misclassified HTTP errors');
  }

  if (
    parseAtsSlug('https://job-boards.greenhouse.io/acme')?.ats === 'greenhouse' &&
    parseAtsSlug('https://jobs.ashbyhq.com/acme')?.ats === 'ashby' &&
    parseAtsSlug('https://api.lever.co/v0/postings/acme')?.slug === 'acme' &&
    parseAtsSlug('https://openai.com/careers') === null
  ) {
    pass('verify-portals recognizes ATS slugs and skips branded URLs');
  } else {
    fail('verify-portals parseAtsSlug misclassified an ATS or branded URL');
  }

  const leverSlug = parseAtsSlug('https://jobs.lever.co/acme');
  if (leverSlug?.ats === 'lever' && leverSlug?.slug === 'acme' && !leverSlug?.eu) {
    pass('verify-portals parseAtsSlug extracts lever slug from jobs.lever.co URL');
  } else {
    fail(`verify-portals parseAtsSlug lever: ${JSON.stringify(leverSlug)}`);
  }

  const leverEuSlug = parseAtsSlug('https://jobs.eu.lever.co/acme-eu');
  if (leverEuSlug?.ats === 'lever' && leverEuSlug?.slug === 'acme-eu' && leverEuSlug?.eu === true) {
    pass('verify-portals parseAtsSlug extracts lever-eu slug and sets eu:true from jobs.eu.lever.co URL');
  } else {
    fail(`verify-portals parseAtsSlug lever-eu: ${JSON.stringify(leverEuSlug)}`);
  }

  // Mock fetchJson: 200+jobs → live, 200+empty → empty, otherwise 404 → missing.
  const mockFetch = async (url) => {
    if (url.includes('/boards/live/jobs')) return { jobs: [{}, {}] };
    if (url.includes('/boards/empty/jobs')) return { jobs: [] };
    if (url.includes('/posting-api/job-board/deepsetai')) return { jobs: [{}] };
    if (url.includes('api.lever.co/v0/postings/acme-lv')) return [{}];
    if (url.includes('api.eu.lever.co/v0/postings/acme-eu')) return [{}, {}, {}];
    if (url === 'https://api.eu.lever.co/v0/postings/diabolocom') return [{}, {}];
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  // Lever and Ashby publish no owner in their posting APIs, so the repair path
  // reads the board page title instead. Injected here so the suite never
  // reaches the network: without this the defaults would fetch jobs.lever.co and
  // jobs.ashbyhq.com for real, and the fixtures would pass or fail on live data.
  const mockFetchText = async (url) => {
    if (url === 'https://jobs.ashbyhq.com/deepsetai') return '<title>deepset Jobs</title>';
    if (url === 'https://jobs.eu.lever.co/diabolocom') return '<title>Diabolocom</title>';
    const err = new Error('HTTP 404'); err.status = 404; throw err;
  };
  const results = await verifyCompanies([
    { name: 'Live', careers_url: 'https://job-boards.greenhouse.io/live' },
    { name: 'Empty', careers_url: 'https://job-boards.greenhouse.io/empty' },
    { name: 'Typo', careers_url: 'https://job-boards.greenhouse.io/nope' },
    { name: 'Deepset', careers_url: 'https://job-boards.greenhouse.io/deepset' },
    { name: 'Branded', careers_url: 'https://acme.com/careers' },
    { name: 'Off', enabled: false, careers_url: 'https://job-boards.greenhouse.io/live' },
    { name: 'Lever Live', careers_url: 'https://jobs.lever.co/acme-lv' },
    { name: 'Lever EU Live', careers_url: 'https://jobs.eu.lever.co/acme-eu' },
    { name: 'Diabolocom', careers_url: 'https://job-boards.greenhouse.io/does-not-exist-diabolocom' },
  ], { fetchJson: mockFetch, fetchText: mockFetchText });
  const byName = Object.fromEntries(results.map((r) => [r.name, r]));
  if (
    results.length === 8 &&
    byName.Live.status === 'live' && byName.Empty.status === 'empty' &&
    byName.Typo.status === 'missing' && byName.Typo.errorKind === 'slug_gone' &&
    byName.Branded.status === 'skipped' &&
    byName['Lever Live'].status === 'live' &&
    byName['Lever EU Live'].status === 'live' &&
    byName.Deepset.suggested?.ats === 'ashby' && byName.Deepset.suggested?.slug === 'deepsetai' &&
    byName.Diabolocom.suggested?.ats === 'lever' &&
    byName.Diabolocom.suggested?.slug === 'diabolocom' &&
    byName.Diabolocom.suggested?.url === 'https://api.eu.lever.co/v0/postings/diabolocom'
  ) {
    pass('verify-portals classifies live / empty / unresolved / non-ATS (disabled excluded)');
  } else {
    fail(`verify-portals classification wrong: ${JSON.stringify(byName)} (${results.length} rows)`);
  }

  // Tier 2: non-ATS companies are probed through the scanner's provider layer,
  // bounded to a few requests. Fake providers stand in for Workday/SF/etc.
  const fakeCtx = { transport: 'http', fetchJson: async () => ({}), fetchText: async () => ['x'] };
  const fakeProviders = new Map([
    ['fakeats', {
      id: 'fakeats',
      detect: (e) => (/fakeats\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        // The probe MUST bound pagination — a provider is never asked to walk a
        // whole board for a health check.
        if (ctx.maxPages !== 1) throw new Error('probe did not pass maxPages=1');
        if (e.careers_url.includes('/full')) return [{ title: 'A' }, { title: 'B' }];
        if (e.careers_url.includes('/empty')) return [];
        const err = new Error('HTTP 404'); err.status = 404; throw err;
      },
    }],
    ['pager', {
      // Ignores maxPages and paginates forever; the probe's request budget must
      // still cut it off after the budgeted pages and classify it live.
      id: 'pager',
      detect: (e) => (/pager\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        const jobs = [];
        for (let p = 0; p < 50; p++) jobs.push(...(await ctx.fetchText(`u?p=${p}`)));
        return jobs;
      },
    }],
    ['swallower', {
      // Mimics SuccessFactors CSB: burns the whole budget on discovery/locale
      // requests that yield no jobs, swallowing every fetch error internally
      // (per-locale try/catch). The probe must read "budget tripped + 0 jobs"
      // as live/partial — the endpoint answered fine — never as 'empty'.
      id: 'swallower',
      detect: (e) => (/swallower\.io/.test(e.careers_url || '') ? { url: e.careers_url } : null),
      fetch: async (e, ctx) => {
        for (let p = 0; p < 50; p++) {
          try { await ctx.fetchJson(`u?p=${p}`); } catch { break; }
        }
        return [];
      },
    }],
  ]);
  const provResults = await verifyCompanies([
    { name: 'PFull', careers_url: 'https://fakeats.io/full' },
    { name: 'PEmpty', careers_url: 'https://fakeats.io/empty' },
    { name: 'PDead', careers_url: 'https://fakeats.io/dead' },
    { name: 'PPager', careers_url: 'https://pager.io/board' },
    { name: 'PSwallow', careers_url: 'https://swallower.io/board' },
    { name: 'NoProv', careers_url: 'https://unknown.example/careers' },
  ], { fetchJson: mockFetch, providers: fakeProviders, httpCtx: fakeCtx });
  const pv = Object.fromEntries(provResults.map((r) => [r.name, r]));
  if (
    pv.PFull?.status === 'live' && pv.PFull?.jobCount === 2 &&
    pv.PEmpty?.status === 'empty' &&
    pv.PDead?.status === 'missing' && pv.PDead?.errorKind === 'slug_gone' &&
    pv.PPager?.status === 'live' && pv.PPager?.partial === true &&
    pv.PSwallow?.status === 'live' && pv.PSwallow?.partial === true &&
    pv.NoProv?.status === 'skipped'
  ) {
    pass('verify-portals probes non-ATS boards via providers, bounded to a request budget');
  } else {
    fail(`verify-portals provider-fallback wrong: ${JSON.stringify(pv)}`);
  }

  // Without a providers map, non-ATS entries must stay skipped (unchanged CLI
  // behavior for the ATS-only unit path).
  const noProv = await verifyCompanies(
    [{ name: 'X', careers_url: 'https://fakeats.io/full' }],
    { fetchJson: mockFetch },
  );
  if (noProv[0]?.status === 'skipped') {
    pass('verify-portals stays skipped for non-ATS when no providers are supplied');
  } else {
    fail(`verify-portals should skip non-ATS without providers: ${JSON.stringify(noProv)}`);
  }
} catch (e) {
  fail(`portal slug validator tests crashed: ${e.message}`);
}

// ── 10c. SLUG AUTO-FIXER (fix-slugs.mjs) ─────────────────────────

console.log('\n10c. Slug auto-fixer');

try {
  const { splitCompanyBlocks, computeFixes } = await import(
    pathToFileURL(join(ROOT, 'engine/fix-slugs.mjs')).href
  );

  const fixture = [
    'tracked_companies:',
    '',
    '  # A live company — must stay untouched',
    '  - name: Live Co',
    '    careers_url: https://job-boards.greenhouse.io/livewco',
    '    api: https://boards-api.greenhouse.io/v1/boards/livewco/jobs',
    '    notes: "Some notes here."',
    '    enabled: true',
    '',
    '  - name: Migrated Co',
    '    careers_url: https://jobs.lever.co/migratedco',
    '    notes: "Old lever board."',
    '    enabled: true',
    '',
    '  - name: Unresolved Co',
    '    careers_url: https://job-boards.greenhouse.io/typo-slug',
    '    enabled: true',
    '',
    '  - name: No Notes Co',
    '    careers_url: https://jobs.ashbyhq.com/nonotesco',
    '    enabled: true',
    '',
  ].join('\n');

  const { blocks } = splitCompanyBlocks(fixture);
  const blockNames = blocks.map((b) => b.name);
  if (
    blockNames.length === 4 &&
    blockNames.includes('Live Co') &&
    blockNames.includes('Migrated Co') &&
    blockNames.includes('Unresolved Co') &&
    blockNames.includes('No Notes Co')
  ) {
    pass('fix-slugs splits portals.yml text into per-company blocks (comments excluded)');
  } else {
    fail(`fix-slugs splitCompanyBlocks wrong: ${JSON.stringify(blockNames)}`);
  }

  // Mock verify-portals results: one resolvable ATS migration (lever->ashby),
  // one resolvable migration into Greenhouse for an entry with no api/notes
  // fields yet, one genuinely unresolved slug, and one already-live entry.
  const mockResults = [
    { name: 'Live Co', status: 'live', ats: 'greenhouse', slug: 'livewco' },
    {
      name: 'Migrated Co',
      status: 'missing',
      ats: 'lever',
      slug: 'migratedco',
      errorKind: 'slug_gone',
      suggested: { ats: 'ashby', slug: 'top-hat' },
    },
    {
      name: 'Unresolved Co',
      status: 'missing',
      ats: 'greenhouse',
      slug: 'typo-slug',
      errorKind: 'slug_gone',
      // no `suggested` — nothing resolved
    },
    {
      name: 'No Notes Co',
      status: 'missing',
      ats: 'ashby',
      slug: 'nonotesco',
      errorKind: 'slug_gone',
      suggested: { ats: 'greenhouse', slug: 'nonotesnew' },
    },
  ];

  const { text: fixedText, fixes } = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  const fixedByName = Object.fromEntries(fixes.map((f) => [f.name, f]));

  if (
    fixes.length === 2 &&
    fixedByName['Migrated Co']?.newAts === 'ashby' &&
    fixedByName['Migrated Co']?.careersUrlNew === 'https://jobs.ashbyhq.com/top-hat' &&
    fixedByName['No Notes Co']?.newAts === 'greenhouse' &&
    fixedByName['No Notes Co']?.careersUrlNew === 'https://job-boards.greenhouse.io/nonotesnew'
  ) {
    pass('fix-slugs computeFixes resolves only entries with a suggested alternate');
  } else {
    fail(`fix-slugs computeFixes wrong fix set: ${JSON.stringify(fixedByName)}`);
  }

  const parsedFixed = yaml.load(fixedText);
  const byNameFixed = Object.fromEntries(parsedFixed.tracked_companies.map((c) => [c.name, c]));
  if (
    byNameFixed['Live Co'].careers_url === 'https://job-boards.greenhouse.io/livewco' &&
    byNameFixed['Live Co'].notes === 'Some notes here.' &&
    byNameFixed['Migrated Co'].careers_url === 'https://jobs.ashbyhq.com/top-hat' &&
    !('api' in byNameFixed['Migrated Co']) &&
    byNameFixed['Migrated Co'].notes.includes('slug migrated lever->ashby 2026-07-08, verify-portals') &&
    byNameFixed['Unresolved Co'].careers_url === 'https://job-boards.greenhouse.io/typo-slug' &&
    byNameFixed['No Notes Co'].careers_url === 'https://job-boards.greenhouse.io/nonotesnew' &&
    byNameFixed['No Notes Co'].api === 'https://boards-api.greenhouse.io/v1/boards/nonotesnew/jobs' &&
    byNameFixed['No Notes Co'].notes.includes('slug migrated ashby->greenhouse 2026-07-08, verify-portals')
  ) {
    pass('fix-slugs writes resolved careers_url/api/notes and re-parses as valid YAML');
  } else {
    fail(`fix-slugs fixed-text YAML wrong: ${JSON.stringify(byNameFixed)}`);
  }

  // A resolvable-but-untouched control: an unresolved entry (no `suggested`)
  // must come out of computeFixes byte-for-byte identical to its input block.
  if (fixedText.includes('  - name: Unresolved Co\n    careers_url: https://job-boards.greenhouse.io/typo-slug\n    enabled: true')) {
    pass('fix-slugs leaves an unresolved entry (no suggestion) completely untouched');
  } else {
    fail('fix-slugs modified an unresolved entry it should have left alone');
  }

  // Bottom-to-top processing: fixing an earlier-in-file company must not
  // corrupt the line ranges of a later-in-file company still pending, even
  // when the earlier fix inserts new lines (new `api:` field, new `notes:`
  // field) that shift every line number below it.
  const orderFixture = [
    'tracked_companies:',
    '',
    '  - name: First Co',
    '    careers_url: https://jobs.lever.co/firstco',
    '    enabled: true',
    '',
    '  - name: Second Co',
    '    careers_url: https://jobs.lever.co/secondco',
    '    enabled: true',
    '',
    '  - name: Third Co',
    '    careers_url: https://jobs.lever.co/thirdco',
    '    enabled: true',
    '',
  ].join('\n');
  const orderResults = [
    { name: 'First Co', status: 'missing', ats: 'lever', slug: 'firstco', suggested: { ats: 'greenhouse', slug: 'first-gh' } },
    { name: 'Second Co', status: 'missing', ats: 'lever', slug: 'secondco', suggested: { ats: 'greenhouse', slug: 'second-gh' } },
    { name: 'Third Co', status: 'missing', ats: 'lever', slug: 'thirdco', suggested: { ats: 'ashby', slug: 'third-ashby' } },
  ];
  const { text: orderedText } = computeFixes(orderFixture, orderResults, { dateStr: '2026-07-09' });
  const orderedParsed = yaml.load(orderedText);
  const orderedByName = Object.fromEntries(orderedParsed.tracked_companies.map((c) => [c.name, c]));
  if (
    orderedByName['First Co'].careers_url === 'https://job-boards.greenhouse.io/first-gh' &&
    orderedByName['First Co'].api === 'https://boards-api.greenhouse.io/v1/boards/first-gh/jobs' &&
    orderedByName['Second Co'].careers_url === 'https://job-boards.greenhouse.io/second-gh' &&
    orderedByName['Second Co'].api === 'https://boards-api.greenhouse.io/v1/boards/second-gh/jobs' &&
    orderedByName['Third Co'].careers_url === 'https://jobs.ashbyhq.com/third-ashby' &&
    !('api' in orderedByName['Third Co'])
  ) {
    pass('fix-slugs applies fixes bottom-to-top so earlier line-count shifts never corrupt a later block');
  } else {
    fail(`fix-slugs multi-company ordering wrong: ${JSON.stringify(orderedByName)}`);
  }

  // notes: edge cases — block scalar and embedded/single quotes must not
  // corrupt the surrounding YAML.
  const notesFixture = [
    'tracked_companies:',
    '',
    '  - name: Block Co',
    '    careers_url: https://jobs.lever.co/blockco',
    '    notes: |',
    '      Line one of notes.',
    '      Line two of notes.',
    '    enabled: true',
    '',
    '  - name: Quote Co',
    '    careers_url: https://jobs.lever.co/quoteco',
    '    notes: Some "quoted" unquoted text',
    '    enabled: true',
    '',
    "  - name: Single Co",
    '    careers_url: https://jobs.lever.co/singleco',
    "    notes: 'It''s a single-quoted note'",
    '    enabled: true',
    '',
    '  - name: Commented Co',
    '    careers_url: https://jobs.lever.co/commentedco',
    '    notes: "Existing note" # do not remove this line',
    '    enabled: true',
    '',
  ].join('\n');
  const notesResults = [
    { name: 'Block Co', status: 'missing', ats: 'lever', slug: 'blockco', suggested: { ats: 'ashby', slug: 'block-ashby' } },
    { name: 'Quote Co', status: 'missing', ats: 'lever', slug: 'quoteco', suggested: { ats: 'ashby', slug: 'quote-ashby' } },
    { name: 'Single Co', status: 'missing', ats: 'lever', slug: 'singleco', suggested: { ats: 'ashby', slug: 'single-ashby' } },
    { name: 'Commented Co', status: 'missing', ats: 'lever', slug: 'commentedco', suggested: { ats: 'ashby', slug: 'commented-ashby' } },
  ];
  const { text: notesText } = computeFixes(notesFixture, notesResults, { dateStr: '2026-07-09' });
  const notesParsed = yaml.load(notesText);
  const notesByName = Object.fromEntries(notesParsed.tracked_companies.map((c) => [c.name, c]));
  if (
    notesByName['Block Co'].notes.includes('Line one of notes.') &&
    notesByName['Block Co'].notes.includes('Line two of notes.') &&
    notesByName['Block Co'].notes.includes('slug migrated lever->ashby 2026-07-09, verify-portals') &&
    notesByName['Quote Co'].notes === 'Some "quoted" unquoted text (slug migrated lever->ashby 2026-07-09, verify-portals)' &&
    notesByName['Single Co'].notes === "It's a single-quoted note (slug migrated lever->ashby 2026-07-09, verify-portals)" &&
    notesByName['Commented Co'].notes === 'Existing note (slug migrated lever->ashby 2026-07-09, verify-portals)'
  ) {
    pass('fix-slugs safely appends notes to block-scalar and quote-embedded values');
  } else {
    fail(`fix-slugs notes edge cases produced invalid/wrong content: ${JSON.stringify(notesByName)}`);
  }

  // A quoted notes value followed by a trailing `# comment` must keep that
  // comment as a real YAML comment (outside the rewritten quoted scalar),
  // not swallow it into the value — regression guard for the quote-type
  // check running before the comment was split off.
  if (notesText.includes('# do not remove this line')) {
    pass('fix-slugs preserves a trailing inline comment on a quoted notes value');
  } else {
    fail(`fix-slugs lost the trailing comment on Commented Co's notes line: ${JSON.stringify(notesText)}`);
  }

  // Regression guard: when `api:` already exists and is rewritten in place
  // (not newly inserted), a subsequently-inserted `notes:` field must land
  // AFTER it, not before it — `insertAfter` has to advance to the existing
  // api line's position, not stay pinned at careers_url.
  const apiOrderFixture = [
    'tracked_companies:',
    '',
    '  - name: Renamed GH Co',
    '    careers_url: https://job-boards.greenhouse.io/oldslug',
    '    api: https://boards-api.greenhouse.io/v1/boards/oldslug/jobs',
    '    enabled: true',
    '',
  ].join('\n');
  const apiOrderResults = [
    { name: 'Renamed GH Co', status: 'missing', ats: 'greenhouse', slug: 'oldslug', suggested: { ats: 'greenhouse', slug: 'newslug' } },
  ];
  const { text: apiOrderText } = computeFixes(apiOrderFixture, apiOrderResults, { dateStr: '2026-07-09' });
  const apiLineIdx = apiOrderText.split('\n').findIndex((l) => l.trim().startsWith('api:'));
  const notesLineIdx = apiOrderText.split('\n').findIndex((l) => l.trim().startsWith('notes:'));
  if (apiLineIdx !== -1 && notesLineIdx !== -1 && notesLineIdx > apiLineIdx) {
    pass('fix-slugs inserts a new notes field after an existing rewritten-in-place api field');
  } else {
    fail(`fix-slugs inserted notes before the existing api field: ${JSON.stringify(apiOrderText)}`);
  }

  // --dry-run must never mutate the file: computeFixes is pure (it only
  // returns text), so a caller doing dry-run simply never calls writeFileSync.
  // Verify that guarantee holds by calling computeFixes twice on the SAME base
  // input and deep-equality-checking the two independently-returned outputs —
  // comparing the input string to itself would prove nothing (strings are
  // immutable in JS; that reference can never change no matter what the
  // function does internally).
  const runA = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  const runB = computeFixes(fixture, mockResults, { dateStr: '2026-07-08' });
  if (runA.text === runB.text && JSON.stringify(runA.fixes) === JSON.stringify(runB.fixes)) {
    pass('fix-slugs computeFixes does not mutate its input text (dry-run safe)');
  } else {
    fail('fix-slugs computeFixes produced different output across two calls on the same input');
  }
} catch (e) {
  fail(`slug auto-fixer tests crashed: ${e.message}`);
}

// ── 12. ARCHIVE-POSTING ─────────────────────────────────────────

console.log('\n12. archive-posting.mjs');

// dry-run: URL-based company detection across each supported ATS
for (const [url, expected] of [
  ['https://boards.greenhouse.io/openai/jobs/123', 'openai'],
  ['https://jobs.ashbyhq.com/ElevenLabs/abc',      'elevenlabs'],
  ['https://jobs.lever.co/retool/xyz',              'retool'],
  ['https://jobs.eu.lever.co/retool-eu/xyz',         'retool-eu'],
]) {
  const out = run(NODE, ['engine/archive-posting.mjs', '--dry-run', url]);
  const { hostname } = new URL(url);
  out?.toLowerCase().includes(expected)
    ? pass(`dry-run: company detected from ${hostname}`)
    : fail(`dry-run: company not detected from ${hostname}`);
}

// dry-run: --company / --role overrides win over URL detection
const overrideOut = run(NODE, [
  'engine/archive-posting.mjs', '--dry-run',
  'https://jobs.lever.co/retool/xyz', '--company=Acme', '--role=Staff Engineer',
]);
overrideOut?.includes('Acme') && overrideOut?.includes('staff-engineer')
  ? pass('dry-run: --company and --role overrides respected')
  : fail('dry-run: --company / --role overrides not reflected in output');

// dry-run: output always contains a local:jds/ reference and today's date.
// The date the child prints is its own clock read, so it is compared against
// the day(s) spanning the call rather than one captured up-section — see
// runAcrossLocalDay() for why a single capture fails a run that crosses
// midnight.
//
// LOCAL day, not UTC: archive-posting names its capture with localToday(), so
// asserting the UTC day here passed only where the two agree — which is most of
// the day in most zones, and never in the evening west of Greenwich.
const { out: refOut, days: refDays } = runAcrossLocalDay(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123']);
refOut?.includes('local:jds/') && refDays.some((day) => refOut?.includes(day))
  ? pass('dry-run: local:jds/ reference and date emitted')
  : fail('dry-run: reference or date missing from output');

// argument validation: no args → shows help, exits 0
run(NODE, ['engine/archive-posting.mjs']) !== null
  ? pass('no-args: exits 0 (shows help)')
  : fail('no-args: should exit 0 and print help');

// argument validation: a trailing --report must not be dropped. It used to fall
// through the parser and archive the posting with no report prefix — silently
// unfindable, the exact failure --report exists to prevent.
runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123', '--report'], { stderr: '--report requires a value' })
  ? pass('trailing --report: exits non-zero instead of archiving unkeyed')
  : fail(`trailing --report: should exit 1 with "--report requires a value", not archive without a report prefix${formatRunFailure()}`);

// argument validation: both --report forms still key the capture
for (const argv of [['--report', '4'], ['--report=4']]) {
  const keyed = run(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123', ...argv]);
  keyed?.includes('jds/004-')
    ? pass(`${argv.join(' ')}: capture is keyed to the report`)
    : fail(`${argv.join(' ')}: capture missing the 004- report prefix`);
}

// argument validation: flag without URL → exits non-zero
runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run'], { stderr: 'No URL provided.' })
  ? pass('flag-without-url: exits non-zero (URL required)')
  : fail(`flag-without-url: should exit 1 with "No URL provided." when URL is missing${formatRunFailure()}`);

// argument validation: --company without URL → exits non-zero
runRejects(NODE, ['engine/archive-posting.mjs', '--company=Acme'], { stderr: 'No URL provided.' })
  ? pass('--company without URL: exits non-zero')
  : fail(`--company without URL: should exit 1 with "No URL provided."${formatRunFailure()}`);

// --report: keys the capture to a report number so it resolves on a later day
const reportEqOut = run(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report=42', 'https://boards.greenhouse.io/openai/jobs/123']);
reportEqOut?.includes('jds/042-')
  ? pass('--report=N: filename carries the zero-padded report number')
  : fail('--report=N: report prefix missing from filename');

// The space-separated form must consume its value; otherwise the bare-argument
// branch takes it as the URL and the real URL is silently dropped.
const reportSpaceOut = run(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report', '42', 'https://boards.greenhouse.io/openai/jobs/123']);
reportSpaceOut?.includes('jds/042-') && reportSpaceOut?.toLowerCase().includes('openai')
  ? pass('--report N: value consumed, URL still parsed')
  : fail('--report N: swallowed the URL or dropped the report number');

// omitting --report leaves the historical filename shape untouched — the date
// in it is the LOCAL calendar day (localToday()), the day the user was working.
const { out: noReportOut, days: noReportDays } = runAcrossLocalDay(NODE, ['engine/archive-posting.mjs', '--dry-run', 'https://boards.greenhouse.io/openai/jobs/123']);
noReportDays.some((day) => noReportOut?.includes(`jds/${day}_`))
  ? pass('no --report: filename shape unchanged')
  : fail('no --report: filename shape regressed');

runRejects(NODE, ['engine/archive-posting.mjs', '--dry-run', '--report=abc', 'https://boards.greenhouse.io/openai/jobs/123'], { stderr: 'Invalid --report value: "abc"' })
  ? pass('--report with non-numeric value: exits non-zero')
  : fail(`--report with non-numeric value: should be rejected, not ignored${formatRunFailure()}`);

runRejects(NODE, ['engine/archive-posting.mjs', '--pipeline', '--report=42'], { stderr: 'cannot be combined with --pipeline' })
  ? pass('--report with --pipeline: rejected (report keys one posting)')
  : fail(`--report with --pipeline: should exit 1 with the --pipeline conflict message${formatRunFailure()}`);

// archive-posting.mjs ends a failed run with `❌  Failed: <message>` (per URL)
// or `❌  Fatal: <message>`. Only that terminal line says why it failed; an
// earlier warning that happens to name ENOTFOUND must not turn a 404 into a
// skip, and a refused restricted-host redirect is not a network drop.
const LIVE_TERMINAL_RE = /❌\s+(?:Failed|Fatal):\s*(.*)/g;
const LIVE_NETWORK_RE = /net::ERR_(?!BLOCKED_BY_CLIENT)|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|Timeout \d+ms exceeded/;
function isLiveNetworkDrop(stdout, stderr) {
  const lines = [...`${stdout}\n${stderr}`.matchAll(LIVE_TERMINAL_RE)].map(m => m[1]);
  return lines.length > 0 && lines.every(l => LIVE_NETWORK_RE.test(l));
}
const dnsWarn = 'Blocked request to restricted destination (DNS): https://cdn.example.test/x - getaddrinfo ENOTFOUND cdn.example.test';
isLiveNetworkDrop('', '   ❌  Failed: page.goto: net::ERR_CONNECTION_RESET at https://example.test')
  && isLiveNetworkDrop('', '   ❌  Failed: page.goto: Timeout 30000ms exceeded.')
  && isLiveNetworkDrop('', '❌  Fatal: getaddrinfo ENOTFOUND example.test')
  ? pass('live archive classifier: terminal connection failure warns')
  : fail('live archive classifier: terminal connection failure should warn');
!isLiveNetworkDrop(`${dnsWarn}\n`, '   ❌  Failed: refusing to archive: HTTP 404')
  && !isLiveNetworkDrop('', '   ❌  Failed: page.goto: net::ERR_BLOCKED_BY_CLIENT at https://example.test')
  && !isLiveNetworkDrop(dnsWarn, '')
  ? pass('live archive classifier: earlier network tokens and refused redirects stay failures')
  : fail('live archive classifier: only the terminal line may classify a network drop');

// live render: gated behind Playwright executable availability
let hasBrowser = false;
try {
  const { chromium } = await import('playwright');
  hasBrowser = existsSync(chromium.executablePath());
} catch { /* playwright not installed */ }

if (!hasBrowser) {
  warn('archive render skipped — no Playwright browser in env');
} else {
  let liveJobUrl = null;
  try {
    const res = await fetch('https://boards-api.greenhouse.io/v1/boards/anthropic/jobs?content=false');
    const { jobs } = await res.json();
    const candidate = jobs?.[0]?.absolute_url ?? null;
    if (candidate) {
      const u = new URL(candidate);
      const allowed = new Set(['boards.greenhouse.io', 'job-boards.greenhouse.io']);
      if (u.protocol === 'https:' && allowed.has(u.hostname)) liveJobUrl = candidate;
    }
  } catch { /* offline — degrade gracefully */ }

  if (!liveJobUrl) {
    warn('archive render skipped — Greenhouse API unreachable');
  } else {
    // jds/ under the data root, where archive-posting.mjs writes: the
    // suite's scratch root, so the capture this makes and removes never sits
    // among the developer's own.
    const JDS_DIR = join(getCallbackRoot(), 'jds');
    const startedAt = Date.now();
    const archiveOut = run('node', ['engine/archive-posting.mjs', liveJobUrl], { timeout: 60000 });

    const archiveFailure = archiveOut === null ? lastRunFailure() : null;
    // A dropped connection to a third-party site says nothing about the script,
    // so it must not fail the suite; any other non-zero exit still does.
    const networkDrop = archiveFailure && isLiveNetworkDrop(archiveFailure.stdout, archiveFailure.stderr);
    if (networkDrop) {
      warn('live archive skipped — network error reaching the live URL');
    } else if (archiveOut === null) {
      fail('live archive: script exited non-zero on live URL');
    } else {
      pass('live archive: exited 0');

      const recent = existsSync(JDS_DIR)
        ? readdirSync(JDS_DIR)
            .filter(f => f.endsWith('.pdf'))
            .filter(f => statSync(join(JDS_DIR, f)).mtimeMs >= startedAt)
        : [];

      if (recent.length === 0) {
        fail('live archive: no PDF written to jds/ during test run');
      } else {
        const pdf = join(JDS_DIR, recent[0]);
        const { size } = statSync(pdf);
        size > 50 * 1024
          ? pass(`live archive: PDF has real content (${(size / 1024).toFixed(0)} KB)`)
          : fail(`live archive: PDF suspiciously small — likely empty page (${size} bytes)`);
        unlinkSync(pdf);
      }
    }
  }
}

// ── 13. LOCATION FILTER — always_allow tier ───────────────────────

console.log('\n13. Location filter — always_allow tier');

try {
  const {
    buildLocationFilter,
    locationHintFromUrl,
    titleSignalsRemote,
    buildContentFilter,
    buildPostingAgeFilter,
    buildPostedDateFilter,
    resolveEffectiveAfter,
    resolveEarlyStopMs,
    parseSinceDays,
    buildVisaFilter,
    buildCountryEligibilityFilter,
    shouldDedupScanHistoryRow,
    formatPipelineOffer,
    formatScanHistoryRow,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { SCAN_HISTORY_COLUMNS, parseScanHistoryLine } = await import(pathToFileURL(join(ROOT, 'engine/lib/scan-history-columns.mjs')).href);

  // ── posting-age filter (max_posting_age_days) ──
  // Opt-in freshness gate. `now` is injected so the boundary math is deterministic.
  const NOW = Date.parse('2026-07-09T00:00:00Z');
  const DAY = 24 * 60 * 60 * 1000;
  const ageFilter = buildPostingAgeFilter(45, NOW);
  if (
    ageFilter(NOW - 10 * DAY) === true && // fresh → pass
    ageFilter(NOW - 60 * DAY) === false && // older than 45d → skip
    ageFilter(NOW - 45 * DAY) === true && // exactly at the cutoff → kept (>=)
    ageFilter(undefined) === true && // no provider date → pass (don't penalize missing data)
    ageFilter(Number.NaN) === true && // malformed date → pass
    ageFilter('2026-01-01') === true // non-number → pass
  ) {
    pass('posting-age filter skips only dated offers older than N days; missing/invalid dates pass');
  } else {
    fail('posting-age filter did not gate on age / missing-date correctly');
  }
  // Absent or non-positive config → pass-all (opt-in, disabled by default).
  if (
    buildPostingAgeFilter(undefined, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(0, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(-5, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(3.5, NOW)(NOW - 9999 * DAY) === true // non-integer → disabled
  ) {
    pass('posting-age filter is opt-in: absent / 0 / negative / non-integer config disables it');
  } else {
    fail('posting-age filter should be a pass-all no-op when unconfigured or misconfigured');
  }

  // ── --since as a lower bound, and the early-stop floor derived from it ──
  // The invariant: the early-stop floor must never be NEWER than the oldest
  // posting the filters still accept, or pagination stops with eligible
  // postings unfetched.
  const SINCE_NOW = Date.parse('2026-08-01T00:00:00Z');
  const SINCE_DAY = 86_400_000;
  const JUL18 = Date.parse('2026-07-18T00:00:00Z');
  if (
    buildPostedDateFilter(null)(JUL18) === true && // no bound → pass-all
    buildPostedDateFilter('2026-07-18')(JUL18) === true && // inclusive
    buildPostedDateFilter('2026-07-18')(JUL18 - 1) === false &&
    buildPostedDateFilter('2026-07-18')(undefined) === true && // no provider date → pass (don't penalize missing data)
    buildPostedDateFilter('2026-07-18')(Number.NaN) === true
  ) {
    pass('posted-date filter gates on its day; missing dates always pass');
  } else {
    fail('posted-date filter did not gate on its day correctly');
  }
  if (
    resolveEffectiveAfter(null, SINCE_NOW) === null && // no --since → no filtering
    resolveEffectiveAfter(7, SINCE_NOW) === '2026-07-25' && // relative to now
    resolveEffectiveAfter(0, SINCE_NOW) === null && // invalid day counts contribute nothing
    resolveEffectiveAfter(Number.POSITIVE_INFINITY, SINCE_NOW) === null &&
    // Finite and positive is not sufficient: a day count this large pushes the
    // cutoff outside the representable Date range, where toISOString() throws.
    // The helper is exported, so it must return rather than raise.
    resolveEffectiveAfter(1e300, SINCE_NOW) === null
  ) {
    pass('--since resolves to an absolute lower bound');
  } else {
    fail('--since did not resolve to the day it reaches back to');
  }

  // ── --since means the SAME thing in both scanners ──────────────
  // scan-ats-full.mjs parsed it as `Number(valueOf('--since')) || 3`, which
  // swallowed every malformed operand: `abc`/`0` silently became 3 (the user
  // believes they scanned the window they typed), `-5` produced a cutoff in the
  // FUTURE so nothing was ever eligible (reads exactly like "no new postings"),
  // and `1e400` became Infinity → an -Infinity cutoff, i.e. no window at all.
  // Both CLIs now share parseSinceDays, so the flag cannot mean two things.
  {
    const bad = [
      [['--since', 'abc'], 'a non-numeric operand'],
      [['--since', '-5'], 'a negative day count'],
      [['--since', '0'], 'a zero day count'],
      [['--since', '1e400'], 'Infinity'],
      [['--since', '1e300'], 'a count outside the representable Date range'],
      [['--since'], 'a missing operand'],
      [['--since', '--json'], 'an operand that is really the next flag'],
      [['--since=7', '--since'], 'duplicate occurrences'],
    ];
    const leaked = bad.filter(([args]) => parseSinceDays(args).error === null);
    if (leaked.length === 0) {
      pass('parseSinceDays rejects every malformed --since operand instead of coercing it');
    } else {
      fail(`parseSinceDays accepted malformed --since: ${JSON.stringify(leaked.map(([a]) => a))}`);
    }
    const good =
      parseSinceDays(['--since', '7']).days === 7 &&
      parseSinceDays(['--since=7']).days === 7 &&
      // Absent is NOT an error — the default is the caller's to choose
      // (scan.mjs: no bound; scan-ats-full.mjs: 3 days).
      parseSinceDays([]).days === null && parseSinceDays([]).error === null;
    if (good) {
      pass('parseSinceDays accepts both spellings and leaves the default to the caller');
    } else {
      fail('parseSinceDays mishandled a valid --since or the absent case');
    }
    // Source-level: neither scanner may re-introduce a private coercion.
    const atsSrc = readFileSync(join(ROOT, 'engine/scan-ats-full.mjs'), 'utf-8');
    if (/parseSinceDays\(/.test(atsSrc) && !/Number\(valueOf\('--since'\)\)/.test(atsSrc)) {
      pass('scan-ats-full.mjs derives --since from the shared parser, not its own Number() coercion');
    } else {
      fail('scan-ats-full.mjs parses --since itself again — the two scanners can disagree');
    }
  }

  if (
    resolveEarlyStopMs(null, null, SINCE_NOW) === null && // no CLI window → early stop disabled
    resolveEarlyStopMs(null, 30, SINCE_NOW) === null && // config alone must not enable it
    resolveEarlyStopMs('2026-07-25', null, SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z') &&
    // max_posting_age_days is the newer bound here (Jul 27 vs Jul 25), so it
    // decides — stopping at Jul 25 would page deeper than eligibility requires,
    // which is merely wasteful; stopping NEWER than the filter would be a bug.
    resolveEarlyStopMs('2026-07-25', 5, SINCE_NOW) === SINCE_NOW - 5 * SINCE_DAY &&
    // ...and when the CLI window is the newer bound, it wins.
    resolveEarlyStopMs('2026-07-25', 60, SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z') &&
    resolveEarlyStopMs('2026-07-25', 0, SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z') && // invalid config ignored
    resolveEarlyStopMs('2026-07-25', 'abc', SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z')
  ) {
    pass('early-stop floor is the newest active lower bound, and stays off without a CLI window');
  } else {
    fail('early-stop floor is not derived from every active lower bound');
  }

  // The contract, stated as one assertion: for a range of bound combinations,
  // nothing the early-stop skips would have survived the filter anyway.
  {
    const cases = [
      { since: 7, maxAge: null },
      { since: 3, maxAge: 10 },
      { since: 14, maxAge: 5 },
    ];
    const violations = cases.filter(({ since, maxAge }) => {
      const eff = resolveEffectiveAfter(since, SINCE_NOW);
      const floor = resolveEarlyStopMs(eff, maxAge, SINCE_NOW);
      if (floor === null) return false;
      const dateOk = buildPostedDateFilter(eff);
      const ageOk = buildPostingAgeFilter(maxAge, SINCE_NOW);
      // One second older than the floor: the first posting pagination would
      // skip. It must already be ineligible.
      const justOutside = floor - 1000;
      return dateOk(justOutside) && ageOk(justOutside);
    });
    if (violations.length === 0) {
      pass('early stop never skips a dated posting the filters would have accepted');
    } else {
      fail(`early stop would skip eligible postings for: ${JSON.stringify(violations)}`);
    }
  }

  // The contract above holds for dated postings only. Undated ones pass every
  // date filter, so the early stop CAN narrow results — pinned here so that a
  // change of this behaviour is a decision, not an accident.
  {
    const { pageIsPastWindow } = await import(pathToFileURL(join(ROOT, 'engine', 'providers', 'workday.mjs')).href);
    const floor = SINCE_NOW - 7 * SINCE_DAY;
    const stale = floor - 30 * SINCE_DAY; // well past the 2-day jitter margin
    const fresh = SINCE_NOW - SINCE_DAY;
    const undated = { postedAt: undefined };

    if (
      // No window → the hint is inert, whatever the page holds.
      pageIsPastWindow([{ postedAt: stale }], null) === false &&
      // Tenants like adventhealth: no dates anywhere. Protected — this is what
      // scan.mjs's includeUndated:true keeps alive downstream.
      pageIsPastWindow([undated, undated], floor) === false &&
      // A fresh dated posting holds pagination open.
      pageIsPastWindow([{ postedAt: fresh }, undated], floor) === false &&
      // KNOWN LIMITATION: the dated postings are stale, the undated ones are
      // eligible, and pagination stops anyway. Undated postings on later pages
      // are lost. Fixing it lives in workday.mjs and costs the optimisation on
      // every mixed tenant.
      pageIsPastWindow([{ postedAt: stale }, undated], floor) === true
    ) {
      pass('early stop ignores undated postings — all-undated pages are safe, mixed pages are not');
    } else {
      fail('workday early-stop no longer matches the undated-posting behaviour this section describes');
    }
  }

  // The assertions above exercise the resolver in-process. --since is rejected
  // earlier than that, in main()'s argv parsing, so nothing above would catch a
  // regression there — hence the real binary. Each case fails before scan.mjs
  // loads config or opens a socket, so these stay offline and quick.
  //
  // stderr is matched, not just the exit code: every one of these paths exits 1,
  // and so would an unrelated startup failure. The message is what proves the
  // flag was read and refused.
  {
    const sinceCli = (...argv) => spawnSync(NODE, [join(ROOT, 'engine/scan.mjs'), ...argv], {
      cwd: ROOT,
      encoding: 'utf-8',
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const NO_VALUE = '--since expects a positive number of days, got (no value)';
    const sinceCases = [
      { argv: ['--since'], want: NO_VALUE, why: 'flag with no operand' },
      { argv: ['--since='], want: NO_VALUE, why: 'empty inline operand' },
      // The next token is a flag, not a value. Consuming it would scan the full
      // window while looking like it had honoured --since.
      { argv: ['--since', '--json'], want: NO_VALUE, why: 'operand stealing' },
      { argv: ['--since', '0'], want: 'got "0"', why: 'zero days' },
      { argv: ['--since', '-3'], want: 'got "-3"', why: 'negative days' },
      // Passes a bare `> 0` test; only Number.isFinite rejects it.
      { argv: ['--since', 'Infinity'], want: 'got "Infinity"', why: 'non-finite' },
      // Finite and positive, but the derived cutoff is outside Date's range.
      { argv: ['--since', '1e300'], want: 'is too large to express as a date', why: 'out-of-range cutoff' },
      // Reading only the first occurrence would let this one through.
      { argv: ['--since=7', '--since'], want: '--since given 2 times; pass it once', why: 'repeated flag' },
    ];
    const badCases = sinceCases.filter(({ argv, want }) => {
      const r = sinceCli(...argv);
      return r.status !== 1 || !String(r.stderr).includes(want);
    });
    if (badCases.length === 0) {
      pass('scan.mjs --since rejects bad input at the CLI (exit 1, with the reason named)');
    } else {
      fail(`scan.mjs --since accepted or misreported: ${badCases.map((c) => c.why).join(', ')}`);
    }
  }

  const filter = buildLocationFilter({
    always_allow: ['belgium', 'brussels'],
    allow: ['europe', 'emea', 'remote'],
    block: ['france', 'germany', 'united states'],
  });

  // Case 1: home-region passes regardless of other text
  if (filter('Brussels, Belgium') === true) pass('Brussels, Belgium passes (always_allow hit)');
  else fail('Brussels, Belgium should pass');

  // Case 2: always_allow wins over block (THE motivating case for this tier)
  if (filter('Remote, Belgium or France') === true) pass('Remote, Belgium or France passes (always_allow beats block)');
  else fail('Remote, Belgium or France should pass — always_allow must win over block');

  // Case 3: no always_allow hit, block still rejects
  if (filter('Paris, France') === false) pass('Paris, France is rejected (block still applies)');
  else fail('Paris, France should be rejected');

  // Case 4: empty location → pass (existing semantics, unchanged)
  if (filter('') === true) pass('empty location passes (unchanged semantics)');
  else fail('empty location should pass');

  // Case 5: case-insensitivity
  if (filter('BRUSSELS, BELGIUM') === true) pass('case-insensitive match works');
  else fail('case-insensitive match failed');

  // Case 6: backward compatibility — no always_allow key behaves like stock allow/block
  const stockFilter = buildLocationFilter({
    allow: ['europe', 'remote'],
    block: ['france'],
  });
  if (stockFilter('Remote, Belgium or France') === false) pass('without always_allow, block still wins (backward compatible)');
  else fail('without always_allow, behaviour must match stock allow/block (block wins)');

  // Case 7: null/missing locationFilter → pass-all filter (early-return path)
  const nullFilter = buildLocationFilter(null);
  if (nullFilter('Anywhere on Earth') === true && nullFilter('') === true) {
    pass('null locationFilter returns a pass-all filter (early-return path)');
  } else {
    fail('null locationFilter should return a pass-all filter');
  }

  // Case 8: string-instead-of-array → wrapped to a 1-item list
  const stringFilter = buildLocationFilter({ always_allow: 'belgium', block: ['france'] });
  if (stringFilter('Remote, Belgium or France') === true) {
    pass('always_allow as a bare string is wrapped to a single-item list');
  } else {
    fail('always_allow as a bare string should still work');
  }

  // Case 9: null/non-string items are filtered out (no crash, no false matches)
  const messyFilter = buildLocationFilter({
    always_allow: [null, 'belgium', 42, undefined],
    block: ['france', null, 7],
  });
  if (messyFilter('Brussels, Belgium') === true && messyFilter('Paris, France') === false) {
    pass('non-string entries (null, numbers, undefined) are filtered out without crashing');
  } else {
    fail('mixed-type keyword lists should not crash and should still match string entries');
  }

  // Case 9b: block_hard beats always_allow — a European city name that is a whole
  // word inside a non-European location. Word-boundary matching cannot
  // catch these because both sides are genuine whole words, and the pre-existing
  // `always_allow`-wins rule discarded the user's own country-level block entry.
  const hardFilter = buildLocationFilter({
    always_allow: ['porto', 'malta', 'amsterdam'],
    allow: ['europe', 'remote'],
    block: ['brazil', 'usa'],
    block_hard: ['brazil', 'usa'],
  });
  const homonyms = [
    ['Porto Alegre, Rio Grande do Sul, Brazil', 'city name shared with a Portuguese city'],
    ['USA - Example State - Malta', 'city name shared with a European country'],
  ];
  const leaks = homonyms.filter(([loc]) => hardFilter(loc) !== false);
  if (leaks.length === 0) {
    pass('block_hard rejects a non-European location whose city name matches always_allow');
  } else {
    fail(`block_hard failed to reject: ${leaks.map(([l]) => l).join('; ')}`);
  }

  // Case 9c: block_hard does NOT widen rejection — a genuine multi-location
  // posting must still survive a plain `block` entry, which is the whole reason
  // always_allow exists. This is the regression guard for that feature.
  if (hardFilter('Amsterdam, Netherlands') === true) {
    pass('block_hard leaves a genuine always_allow hit untouched');
  } else {
    fail('block_hard must not reject a location that only matches always_allow');
  }

  // Case 9d: additive and backward compatible — the same config with no
  // block_hard key behaves exactly as it did before this tier existed.
  const noHardFilter = buildLocationFilter({
    always_allow: ['porto', 'malta', 'amsterdam'],
    allow: ['europe', 'remote'],
    block: ['brazil', 'usa'],
  });
  if (noHardFilter('Porto Alegre, Rio Grande do Sul, Brazil') === true) {
    pass('without block_hard, always_allow still wins over block (unchanged semantics)');
  } else {
    fail('omitting block_hard must preserve the pre-existing always_allow-wins behaviour');
  }

  // Case 9e: US-targeted always_allow + blocked foreign cities must not drop
  // US homonym cities ("Dublin, OH" is Ohio, not Ireland). State names and
  // 2-letter codes both count; the foreign counterpart still rejects.
  const usHomonymFilter = buildLocationFilter({
    always_allow: ['United States', 'USA'],
    allow: [],
    block: ['Dublin', 'Paris', 'London', 'Berlin', 'Manchester', 'Cambridge'],
  });
  const usHomonymPass = [
    ['Dublin, OH', 'abbrev'],
    ['Dublin, Ohio', 'state name'],
    ['Paris, TX', 'Paris TX'],
    ['London, KY', 'London KY'],
    ['Berlin, NH', 'Berlin NH'],
    ['Cambridge, MA', 'Cambridge MA'],
  ];
  const usHomonymReject = [
    ['Dublin, Ireland', 'Dublin Ireland'],
    ['Paris, France', 'Paris France'],
    ['London, United Kingdom', 'London UK'],
    ['Berlin, Germany', 'Berlin Germany'],
    ['Cambridge, UK', 'Cambridge UK'],
  ];
  const usHomonymLeaks = usHomonymPass.filter(([loc]) => usHomonymFilter(loc) !== true);
  const usHomonymMisses = usHomonymReject.filter(([loc]) => usHomonymFilter(loc) !== false);
  if (usHomonymLeaks.length === 0) {
    pass('US always_allow treats City, ST homonyms as US (Dublin OH / Paris TX / London KY)');
  } else {
    fail(`US city homonym should pass: ${usHomonymLeaks.map(([l]) => l).join('; ')}`);
  }
  if (usHomonymMisses.length === 0) {
    pass('US always_allow still blocks the foreign counterpart (Dublin Ireland / Paris France)');
  } else {
    fail(`foreign counterpart should still reject: ${usHomonymMisses.map(([l]) => l).join('; ')}`);
  }

  // Case 9f: URL hint "City-ST" (Workday) is the same expansion.
  if (usHomonymFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Dublin-OH/Eng_R1') === true) {
    pass('US state expansion applies to the URL location hint (Dublin-OH)');
  } else {
    fail('Workday URL hint "Dublin-OH" should pass via the USPS abbrev');
  }

  // Case 9g: genuine always_allow city still passes; block_hard still wins
  // over the US expansion (country-level, never a false rejection).
  const usHomonymWithCity = buildLocationFilter({
    always_allow: ['united states', 'amsterdam'],
    allow: [],
    block: ['Dublin', 'Paris', 'London', 'Berlin'],
    block_hard: ['ireland', 'brazil', 'usa'],
  });
  if (usHomonymWithCity('Amsterdam, Netherlands') === true) {
    pass('genuine always_allow city (Amsterdam, Netherlands) still passes under US expansion');
  } else {
    fail('Amsterdam, Netherlands must still pass via always_allow amsterdam');
  }
  if (
    usHomonymWithCity('Dublin, Ireland') === false &&
    usHomonymWithCity('USA - New York - Malta') === false &&
    usHomonymWithCity('Porto Alegre, Rio Grande do Sul, Brazil') === false
  ) {
    pass('block_hard still wins over US state expansion (Ireland / USA / Brazil)');
  } else {
    fail('block_hard must still reject country-level hits when US expansion is active');
  }

  // Case 9h: no US country token → expansion is off (EU-targeted installs).
  const euFilter = buildLocationFilter({
    always_allow: ['belgium', 'brussels', 'amsterdam'],
    allow: [],
    block: ['Dublin', 'Paris', 'London'],
  });
  if (
    euFilter('Dublin, OH') === false &&
    euFilter('Paris, TX') === false &&
    euFilter('Amsterdam, Netherlands') === true
  ) {
    pass('without a US always_allow token, City, ST homonyms stay blocked (EU config unchanged)');
  } else {
    fail('EU-targeted always_allow must not grow USPS state matches');
  }

  // Case 9j: the other documented US country spellings trigger the same expansion.
  const usDot = buildLocationFilter({ always_allow: ['U.S.'], block: ['Dublin'] });
  const usDotA = buildLocationFilter({ always_allow: ['U.S.A.'], block: ['Dublin'] });
  if (usDot('Dublin, OH') === true && usDotA('Dublin, Ohio') === true) {
    pass('u.s. / u.s.a. always_allow tokens also expand USPS states');
  } else {
    fail('u.s. and u.s.a. must trigger the same US homonym rescue as United States');
  }

  // Case 9i: 2-letter codes do not match inside other words, and English
  // "or"/"in" in a multi-location string is not Oregon/Indiana. always_allow
  // is checked before block, so a leak would rescue these rather than reject.
  const usAbbrevLeakFilter = buildLocationFilter({
    always_allow: ['united states'],
    allow: ['united states', 'usa'],
    block: ['france', 'belgium', 'dublin', 'india'],
  });
  if (
    usAbbrevLeakFilter('Remote, Belgium or France') === false &&
    usAbbrevLeakFilter('Hyderabad, India') === false &&
    usAbbrevLeakFilter('Dublin, India') === false &&
    usAbbrevLeakFilter('Portland, OR') === true &&
    usAbbrevLeakFilter('Dublin, IN') === true
  ) {
    pass('USPS abbrevs do not match inside India / English or-in conjunctions');
  } else {
    fail('state abbrevs leaked: IN/OR must not match India or "Belgium or France"');
  }

  // Case 10: all-null/non-string list → empty after normalization (no false rejects)
  const allBadFilter = buildLocationFilter({ block: [null, 42, undefined], allow: ['remote'] });
  if (allBadFilter('Remote') === true) {
    pass('a block list with only non-string entries normalizes to [] (no false rejects)');
  } else {
    fail('non-string-only block list should not cause rejection');
  }

  // Case 11: empty / whitespace-only entries are dropped (would otherwise pass-all via includes(''))
  const emptyKeywordFilter = buildLocationFilter({
    always_allow: ['', '  '],
    allow: ['remote'],
    block: ['france'],
  });
  if (emptyKeywordFilter('Paris, France') === false) {
    pass('empty/whitespace always_allow entries are dropped (no pass-all via includes(""))');
  } else {
    fail('empty always_allow entries should NOT bypass block — would have made the filter pass-all');
  }

  // Case 12: surrounding whitespace is trimmed so the keyword still matches
  const whitespaceFilter = buildLocationFilter({
    always_allow: ['  Belgium  ', '\tBrussels\n'],
    block: ['france'],
  });
  if (whitespaceFilter('Remote, Belgium or France') === true) {
    pass('whitespace-padded keywords still match after trim');
  } else {
    fail('"  Belgium  " should be trimmed and still match "Remote, Belgium or France"');
  }

  // Case 13: whitespace-only location is treated as missing (pass-all-tiers)
  if (filter('   \t  ') === true) pass('whitespace-only location passes (treated as missing)');
  else fail('whitespace-only location should pass');

  // Case 14: non-string location (number/object/null) → pass without throwing
  try {
    const r1 = filter(42);
    const r2 = filter({ city: 'Brussels' });
    const r3 = filter(null);
    const r4 = filter(undefined);
    if (r1 === true && r2 === true && r3 === true && r4 === true) {
      pass('non-string location values (number, object, null, undefined) pass without throwing');
    } else {
      fail(`non-string location results: number=${r1}, object=${r2}, null=${r3}, undefined=${r4}`);
    }
  } catch (e) {
    fail(`non-string location crashed: ${e.message}`);
  }

  // Case 15: a malformed location (e.g. legacy object) does NOT bypass block when interpreted naively —
  // the guard returns true (pass) BEFORE block/allow even run, which is correct: scoring/eval happens
  // downstream from the scan filter, so malformed locations should fall through to the manual evaluation
  // step rather than being silently dropped here.
  if (filter(42) === true) pass('non-string locations are passed through to downstream evaluation, not silently dropped');
  else fail('non-string locations should pass through');

  // Case 16: URL location hint — rolled-up display strings ("5 Locations") hide the
  // real location, which the Workday URL still names. Motivating real case: Kyndryl
  // postings that render as "5 Locations" with a .../job/Hyderabad-Telangana-India/... URL.
  const urlFilter = buildLocationFilter({
    always_allow: ['united states'],
    block: ['india', 'hyderabad', 'germany'],
  });
  if (urlFilter('5 Locations', 'https://kyndryl.wd5.myworkdayjobs.com/careers/job/Hyderabad-Telangana-India/Network-Engineer_R-65193-1') === false) {
    pass('URL hint rejects a rolled-up "5 Locations" row whose canonical URL is India');
  } else {
    fail('"5 Locations" + Hyderabad URL should be rejected via the URL location hint');
  }

  // Case 17: always_allow still wins over a blocked URL hint — a genuinely US role is
  // never dropped because of what its URL happens to contain.
  if (urlFilter('New York, United States', 'https://x.wd5.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === true) {
    pass('always_allow on the display string beats a blocked URL hint');
  } else {
    fail('an explicit "United States" location must survive a blocked URL hint');
  }

  // Case 18: providers without the /job/{location}/ convention are unaffected
  if (
    locationHintFromUrl('https://jobs.ashbyhq.com/snowflake/4fe8d816') === '' &&
    locationHintFromUrl('https://boards.greenhouse.io/acme/jobs/12345') === '' &&
    locationHintFromUrl('https://app.mokahr.com/social-recruitment/acme/123#/job/4fe8d816') === '' &&
    locationHintFromUrl('https://acme.jobs.personio.com/job/12345') === '' &&
    locationHintFromUrl('not a url') === '' &&
    locationHintFromUrl('') === '' &&
    locationHintFromUrl(null) === ''
  ) {
    pass('locationHintFromUrl yields no hint for non-Workday, malformed, and empty URLs');
  } else {
    fail('locationHintFromUrl should return "" for URLs without a /job/{location}/ segment');
  }

  // Case 19: hint normalization — separators become spaces so multi-word keywords match
  if (
    locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === 'hyderabad telangana india' &&
    locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/USA---El-Segundo-CA/Eng_R1') === 'usa el segundo ca'
  ) {
    pass('URL hint normalizes separators to spaces and lowercases');
  } else {
    fail(`URL hint normalization wrong: got "${locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1')}"`);
  }

  // Case 20: omitting the url argument preserves the original location-only behaviour
  if (urlFilter('Bengaluru, India') === false && urlFilter('Austin, TX') === true) {
    pass('calling the filter without a url keeps original location-only semantics');
  } else {
    fail('single-argument calls must behave exactly as before the url-hint change');
  }

  // Case 21: keywords match on word boundaries, not raw substrings. Blocking "india"
  // must NOT reject the US locations Indian Head MD, Indiana, or Indianapolis — the
  // substring bug that silently dropped real US roles from every scan.
  const boundaryFilter = buildLocationFilter({ block: ['india', 'china', 'uk -'] });
  if (
    boundaryFilter('Indian Head, MD') === true &&
    boundaryFilter('Indianapolis, IN') === true &&
    boundaryFilter('West Lafayette, Indiana') === true &&
    boundaryFilter('Chinatown, San Francisco') === true &&
    boundaryFilter('Truck - Depot') === true
  ) {
    pass('block keywords honour word boundaries (Indiana/Indian Head/Indianapolis/Chinatown not rejected)');
  } else {
    fail('word-boundary matching failed — a substring match is silently dropping US locations');
  }

  // Case 22: ...while the genuine country matches still get blocked
  if (
    boundaryFilter('Hyderabad, India') === false &&
    boundaryFilter('India') === false &&
    boundaryFilter('Beijing, China') === false &&
    boundaryFilter('UK - London') === false
  ) {
    pass('word-boundary matching still blocks the real country/region hits');
  } else {
    fail('word-boundary matching must not weaken genuine block hits');
  }

  // Case 23: boundary matching applies to the URL hint too
  if (
    boundaryFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === false &&
    boundaryFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Indianapolis-Indiana/Eng_R1') === true
  ) {
    pass('URL hint is boundary-matched as well (Indianapolis URL survives, India URL does not)');
  } else {
    fail('URL hint must use the same word-boundary matching as the location string');
  }

  // Case 24: a remote marker in the TITLE satisfies `allow` when the location
  // names only a city/state. Radancy/TalentBrew tenants (Optum, Kaiser) report
  // the hiring office as the location and state remoteness in the title, so a
  // country/region `allow` list rejected genuinely remote US roles. Measured
  // live on careers.unitedhealthgroup.com: 14 PM-family postings, 0 passed.
  const remoteTitleFilter = buildLocationFilter({
    allow: ['remote', 'united states', 'usa', 'us', 'new york'],
    block: ['india', 'united kingdom', 'london'],
  });
  if (
    remoteTitleFilter('Costa Mesa, California', undefined, 'Sr. PBM Client Implementation Project Manager - Remote') === true &&
    remoteTitleFilter('Las Vegas, Nevada', undefined, 'Program Manager - Remote') === true &&
    remoteTitleFilter('St Louis, Missouri', undefined, 'Clinical Program Manager (Case Management) - Remote in MO') === true &&
    remoteTitleFilter('Phoenix, Arizona', undefined, 'Project Manager (Remote)') === true &&
    remoteTitleFilter('Dallas, Texas', undefined, 'IT Program Manager, Remote - US') === true
  ) {
    pass('a remote marker in the title satisfies allow when the location is city-only');
  } else {
    fail('title-stated remote roles are still being rejected for a city-only location');
  }

  // Case 25: the rescue must NOT widen `block`. It runs after the block tier, so
  // a remote title can never pull in an excluded country.
  if (
    remoteTitleFilter('Bengaluru, Karnataka, India', undefined, 'Program Manager - Remote') === false &&
    remoteTitleFilter('London, United Kingdom', undefined, 'Project Manager - Remote') === false &&
    remoteTitleFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/PM_R1', 'Program Manager - Remote') === false
  ) {
    pass('a remote title never rescues a blocked location (block still wins, URL hint included)');
  } else {
    fail('remote-title rescue must not override the block tier');
  }

  // Case 26: only a work-arrangement marker counts. "Remote Sensing" is a GIS
  // domain compound — Esri, a tracked company, posts on-site roles with exactly
  // that phrase, so a bare /remote/ test would silently admit them.
  if (
    remoteTitleFilter('Redlands, California', undefined, 'Remote Sensing Program Manager') === false &&
    remoteTitleFilter('Austin, Texas', undefined, 'Remote Monitoring Project Manager') === false &&
    titleSignalsRemote('Remote Sensing Analyst') === false &&
    titleSignalsRemote('Program Manager - Remote') === true &&
    titleSignalsRemote('Telremote Engineer') === false
  ) {
    pass('remote-title detection ignores domain compounds (Remote Sensing/Monitoring) and mid-word hits');
  } else {
    fail('remote-title detection must not fire on "Remote Sensing"-style compounds');
  }

  // Case 27a: an explicit negation must lose. "Non-Remote"/"Not Remote" satisfy
  // REMOTE_TITLE_RE on their own — the delimiter clears the lookbehind and the
  // trailing position clears the lookahead — so without a negation guard an
  // explicitly on-site role would bypass a non-empty `allow` list.
  if (
    titleSignalsRemote('Project Manager - Non-Remote') === false &&
    titleSignalsRemote('Project Manager - Not Remote') === false &&
    titleSignalsRemote('Office Manager (Non-Remote)') === false &&
    titleSignalsRemote('Program Manager - NonRemote') === false &&
    titleSignalsRemote('Program Manager - No Remote') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Project Manager - Non-Remote') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Project Manager - Not Remote') === false
  ) {
    pass('an explicit negation ("Non-Remote"/"Not Remote") never counts as a remote marker');
  } else {
    fail('negated remote titles are being admitted — an on-site role can bypass allow');
  }

  // Case 27b: the negation guard must not over-reach. `[\s-]*` spans only spaces
  // and hyphens, so a word-initial "non"/"not" in an unrelated token cannot
  // reach across to "remote".
  if (
    titleSignalsRemote('Nonprofit Program Manager - Remote') === true &&
    titleSignalsRemote('Not-for-Profit Program Manager - Remote') === true &&
    titleSignalsRemote('Nordic Program Manager - Remote') === true &&
    titleSignalsRemote('Notary Operations Manager - Remote') === true
  ) {
    pass('the negation guard does not misfire on Nonprofit/Not-for-Profit/Nordic/Notary titles');
  } else {
    fail('negation guard is over-rejecting legitimate remote titles');
  }

  // Case 27c: the negation separator must be at least as broad as the marker's
  // own delimiter lookahead. An ASCII-only [\s-] let every non-ASCII dash through
  // — en dash, em dash, non-breaking hyphen, figure dash and minus all still read
  // as remote, trivially sidestepping the guard.
  const negatedDashes = ['-', '–', '—', '‑', '‒', '−', '', ' ', '/'];
  if (negatedDashes.every((d) => titleSignalsRemote(`Project Manager - Non${d}Remote`) === false)) {
    pass('the negation guard survives Unicode dash variants (en/em/non-breaking/figure/minus)');
  } else {
    const leak = negatedDashes.filter((d) => titleSignalsRemote(`Project Manager - Non${d}Remote`) !== false);
    fail(`negated titles leak through with separator(s): ${JSON.stringify(leak)}`);
  }

  // Case 27: unchanged behavior — on-site city-only roles with no remote marker
  // stay rejected, and malformed/absent titles are inert.
  if (
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Senior Project Manager I') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, undefined) === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 42) === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, '   ') === false &&
    remoteTitleFilter('United States', undefined, 'Program Manager') === true
  ) {
    pass('on-site city-only roles stay rejected; non-string/blank titles are inert');
  } else {
    fail('remote-title rescue changed behavior for non-remote or malformed titles');
  }

  // location_filter.strict coverage lives in tests/location-filter-strict.test.mjs.
  // Keep this central harness focused on broad scan integration behavior.

  if (
    shouldDedupScanHistoryRow({ firstSeen: '2026-06-01', status: 'added' }, { recheckAfterDays: 30, today: '2026-06-10' }) === true &&
    shouldDedupScanHistoryRow({ firstSeen: '2026-05-01', status: 'added' }, { recheckAfterDays: 30, today: '2026-06-10' }) === false &&
    shouldDedupScanHistoryRow({ firstSeen: '2026-02-31', status: 'added' }, { recheckAfterDays: 30, today: '2026-06-10' }) === true &&
    shouldDedupScanHistoryRow({ firstSeen: '2026-05-01', status: 'skipped_blocked_host' }, { recheckAfterDays: 30, today: '2026-06-10' }) === true &&
    shouldDedupScanHistoryRow({ firstSeen: '2026-05-01', status: 'added' }, { today: '2026-06-10' }) === true &&
    scanScript.includes('Recheck eligible:')
  ) {
    pass('scan-history TTL rechecks old added URLs while permanent statuses stay deduped');
  } else {
    fail('scan-history TTL policy did not match expected recheck/permanent behavior');
  }

  const hostileOffer = {
    url: 'https://jobs.example.com/123|evil\nhttps://evil.example/later',
    source: 'local-parser',
    title: 'Senior Engineer | Growth\n- [ ] https://evil.example/job | EvilCorp | Injected',
    company: '=ACME\\Corp\t| R&D',
    location: '@Remote\nEU',
    requisitionId: '=R1\tDROP\nx',
    language: '@en\n-GB',
  };
  const pipelineRow = formatPipelineOffer(hostileOffer);
  const pendingLines = pipelineRow.split('\n').filter(line => /^\s*- \[ \] https?:\/\//.test(line));
  const pipelineFields = pipelineRow.split('|').map(part => part.trim());
  if (
    pendingLines.length === 1 &&
    pipelineFields.length === 4 &&
    pipelineFields[0] === '- [ ] https://jobs.example.com/123%7Cevil' &&
    pipelineFields[3] === '@Remote EU' &&
    !pipelineRow.includes('\n') &&
    !pipelineRow.includes('\t') &&
    !pipelineRow.includes('\\|') &&
    pipelineRow.includes('=ACME\\\\Corp / R&D') &&
    pipelineRow.includes('- \\[ \\] https://evil.example/job / EvilCorp / Injected')
  ) {
    pass('scan pipeline writer preserves row shape (optional location 4th col) without injected checkboxes or extra pipes');
  } else {
    fail(`scan pipeline metadata sanitizer produced unsafe row: ${pipelineRow}`);
  }

  const historyRow = formatScanHistoryRow(hostileOffer, '2026-06-18');
  const history = parseScanHistoryLine(historyRow);
  // The stored cells carry the formula escaping; parseScanHistoryLine undoes it.
  const stored = Object.fromEntries(SCAN_HISTORY_COLUMNS.map((name, i) => [name, historyRow.split('\t')[i]]));
  if (
    historyRow.split('\t').length === SCAN_HISTORY_COLUMNS.length && // every declared column, empty ones included
    !historyRow.includes('\n') && !historyRow.includes('\r') &&
    !historyRow.split('\t').some(col => /[\r\n\t]/.test(col)) &&
    history.posted_at === '' &&
    history.trust_score === '' && history.trust_flags === '' &&
    history.url === 'https://jobs.example.com/123|evil' &&
    history.title.includes('- [ ] https://evil.example/job') &&
    stored.company === "'=ACME\\Corp | R&D" &&
    stored.location === "'@Remote EU" &&
    stored.requisition_id === "'=R1 DROP x" &&
    stored.language === "'@en -GB" &&
    history.company === '=ACME\\Corp | R&D' &&
    history.location === '@Remote EU' &&
    history.requisition_id === '=R1 DROP x' &&
    history.language === '@en -GB' &&
    history.listing_key === ''
  ) {
    pass('scan-history writer preserves row shape and neutralizes spreadsheet formulas; the reader gets the values back');
  } else {
    fail(`scan-history metadata sanitizer produced unsafe TSV row: ${JSON.stringify({ stored, history })}`);
  }

  // ── postedAt persistence ──
  // Providers already parse the posting date into `offer.postedAt` (epoch ms).
  // scan-history gets it as a trailing ISO column; pipeline.md gets it as a
  // labeled `posted:` segment. Both are backward-compatible: an offer without a
  // date leaves the column empty / omits the segment (byte-identical output).
  const datedOffer = {
    url: 'https://jobs.example.com/42',
    source: 'greenhouse-api',
    title: 'Staff Engineer',
    company: 'Acme',
    location: 'Remote (US)',
    description: '',
    postedAt: Date.parse('2026-06-18T00:00:00Z'),
  };
  const datedHistory = parseScanHistoryLine(formatScanHistoryRow(datedOffer, '2026-07-09'));
  const noDateHistory = parseScanHistoryLine(formatScanHistoryRow({ ...datedOffer, postedAt: undefined }, '2026-07-09'));
  if (
    datedHistory.posted_at === '2026-06-18' &&
    datedHistory.normalized_company === 'acme' &&
    datedHistory.listing_key === '' &&
    noDateHistory.posted_at === '' &&
    noDateHistory.normalized_company === 'acme' &&
    noDateHistory.listing_key === ''
  ) {
    pass('scan-history writer appends postedAt as an ISO trailing column (empty when absent)');
  } else {
    fail(`scan-history postedAt column wrong: dated=${JSON.stringify(datedHistory)} / noDate=${JSON.stringify(noDateHistory)}`);
  }

  const datedPipeline = formatPipelineOffer(datedOffer);
  const noDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: undefined });
  const badDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: -1 });
  const nanDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: Number.NaN });
  if (
    datedPipeline === '- [ ] https://jobs.example.com/42 | Acme | Staff Engineer | Remote (US) | posted: 2026-06-18' &&
    noDatePipeline === '- [ ] https://jobs.example.com/42 | Acme | Staff Engineer | Remote (US)' &&
    badDatePipeline === noDatePipeline && // negative epoch → no segment (guarded)
    nanDatePipeline === noDatePipeline // NaN → no segment (guarded)
  ) {
    pass('pipeline writer appends a labeled posted: segment (omitted/byte-identical when date missing or invalid)');
  } else {
    fail(`pipeline postedAt segment wrong: dated="${datedPipeline}" / noDate="${noDatePipeline}" / bad="${badDatePipeline}" / nan="${nanDatePipeline}"`);
  }

  // The scanner scores every job, but shows trust only when it is flagged (below 100).
  const trustBase = { url: 'https://jobs.example.com/77', source: 'lever-api', title: 'SRE', company: 'Acme', location: 'Remote', description: '' };
  const flaggedOffer = { ...trustBase, trustScore: 60, trustFlags: ['missing_apply_url', 'suspicious_domain'] };
  const cleanOffer = { ...trustBase, trustScore: 100, trustFlags: [] };
  const untrustedOffer = { ...trustBase }; // no trust fields (trust_filter disabled)
  const flaggedHist = parseScanHistoryLine(formatScanHistoryRow(flaggedOffer, '2026-07-09'));
  const cleanHist = parseScanHistoryLine(formatScanHistoryRow(cleanOffer, '2026-07-09'));
  if (
    flaggedHist.trust_score === '60' && flaggedHist.trust_flags === 'missing_apply_url,suspicious_domain' &&
    flaggedHist.normalized_company === 'acme' &&
    flaggedHist.listing_key === '' &&
    cleanHist.trust_score === '' && cleanHist.trust_flags === '' && cleanHist.listing_key === ''
  ) {
    pass('scan-history writer appends trust score + flags trailing columns when flagged, empty otherwise');
  } else {
    fail(`scan-history trust columns wrong: flagged=${JSON.stringify(flaggedHist)} / clean=${JSON.stringify(cleanHist)}`);
  }

  const flaggedPipeline = formatPipelineOffer(flaggedOffer);
  const cleanPipeline = formatPipelineOffer(cleanOffer);
  const untrustedPipeline = formatPipelineOffer(untrustedOffer);
  const flaggedNoFlags = formatPipelineOffer({ ...trustBase, trustScore: 80, trustFlags: [] });
  const withDateAndTrust = formatPipelineOffer({ ...trustBase, postedAt: Date.parse('2026-06-18T00:00:00Z'), trustScore: 70, trustFlags: ['invalid_url'], note: 'pick' });
  if (
    flaggedPipeline === '- [ ] https://jobs.example.com/77 | Acme | SRE | Remote | trust: 60 missing_apply_url,suspicious_domain' &&
    cleanPipeline === '- [ ] https://jobs.example.com/77 | Acme | SRE | Remote' && // score 100 → no segment
    untrustedPipeline === cleanPipeline && // no trust fields → byte-identical
    flaggedNoFlags === '- [ ] https://jobs.example.com/77 | Acme | SRE | Remote | trust: 80' && // score-only when no flags
    withDateAndTrust === '- [ ] https://jobs.example.com/77 | Acme | SRE | Remote | posted: 2026-06-18 | trust: 70 invalid_url | note: pick' // stable order posted→trust→note
  ) {
    pass('pipeline writer appends a labeled trust: segment ordered posted→trust→note, byte-identical when clean/unset');
  } else {
    fail(`pipeline trust segment wrong: flagged="${flaggedPipeline}" / clean="${cleanPipeline}" / untrusted="${untrustedPipeline}" / noFlags="${flaggedNoFlags}" / combo="${withDateAndTrust}"`);
  }

  // ── content_filter ──
  // Absent config → all jobs pass.
  const noContentFilter = buildContentFilter(null);
  if (noContentFilter('any description') === true && noContentFilter('') === true) {
    pass('content_filter absent → all jobs pass');
  } else {
    fail('content_filter absent should pass all jobs');
  }

  // Empty / missing description always passes (providers without descriptions
  // must never be silently dropped).
  const cf = buildContentFilter({ positive: ['rust'], negative: ['php'] });
  if (cf('') === true && cf('   ') === true && cf(undefined) === true && cf(null) === true && cf(42) === true) {
    pass('content_filter passes empty/missing/non-string descriptions');
  } else {
    fail('content_filter should pass empty/missing/non-string descriptions');
  }

  // Negative keyword present → reject (even if a positive also matches).
  if (cf('We build in PHP and Rust') === false && cf('Legacy PHP shop') === false) {
    pass('content_filter rejects descriptions containing a negative keyword');
  } else {
    fail('content_filter should reject negative-keyword descriptions');
  }

  // Positive required when positive list is non-empty.
  if (cf('We write everything in Rust') === true && cf('A Python and Go team') === false) {
    pass('content_filter requires a positive keyword when positives are set');
  } else {
    fail('content_filter should require a positive keyword');
  }

  // Positive empty → pass after clearing negatives.
  const negOnly = buildContentFilter({ negative: ['wordpress'] });
  if (negOnly('Modern TypeScript stack') === true && negOnly('WordPress maintenance') === false) {
    pass('content_filter with only negatives blocks them and passes the rest');
  } else {
    fail('content_filter negative-only behavior wrong');
  }

  // Case-insensitive.
  const caseCf = buildContentFilter({ positive: ['Kubernetes'] });
  if (caseCf('deploys on KUBERNETES daily') === true) {
    pass('content_filter matches case-insensitively');
  } else {
    fail('content_filter should be case-insensitive');
  }

  // ── content_filter.by_title_keyword ──
  const { matchedTitleKeywords } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // matchedTitleKeywords returns the raw positive keywords that matched a title.
  const tf = { positive: ['AI Engineer', 'Instructional Designer'] };
  if (
    JSON.stringify(matchedTitleKeywords('Senior AI Engineer', tf)) === JSON.stringify(['AI Engineer']) &&
    matchedTitleKeywords('Instructional Designer II', tf).length === 1 &&
    matchedTitleKeywords('HR Coordinator', tf).length === 0
  ) {
    pass('matchedTitleKeywords returns the title_filter.positive keyword(s) that matched');
  } else {
    fail('matchedTitleKeywords did not return expected matches');
  }

  const scopedCf = buildContentFilter({
    by_title_keyword: {
      'AI Engineer': { positive: ['gpt', 'llm', 'claude'] },
    },
  });

  // A job matched via "AI Engineer" is held to the stricter override — no
  // AI-tool mention in the description → rejected, even with no global positive set.
  if (
    scopedCf('Build internal tools, no ML involved', ['AI Engineer']) === false &&
    scopedCf('Fine-tune LLM pipelines with GPT-4', ['AI Engineer']) === true
  ) {
    pass('content_filter.by_title_keyword applies its stricter rule only to jobs matched via that keyword');
  } else {
    fail('content_filter.by_title_keyword override did not gate AI Engineer jobs correctly');
  }

  // A job matched via a keyword with NO override (e.g. Instructional Designer)
  // must NOT inherit the AI Engineer override — falls back to the global rule
  // (absent here, so it passes).
  if (scopedCf('Designs onboarding curricula', ['Instructional Designer']) === true) {
    pass('content_filter.by_title_keyword does not leak onto unrelated title keywords');
  } else {
    fail('content_filter.by_title_keyword leaked its override onto an unrelated keyword');
  }

  // Global negative still applies as a backstop even when overrides exist,
  // for jobs whose matched keyword has no override entry.
  const scopedCfWithGlobal = buildContentFilter({
    negative: ['wordpress'],
    by_title_keyword: { 'AI Engineer': { positive: ['gpt'] } },
  });
  if (scopedCfWithGlobal('WordPress plugin maintenance', ['Instructional Designer']) === false) {
    pass('content_filter global negative still applies to jobs without a matching override');
  } else {
    fail('content_filter global negative should still gate jobs with no by_title_keyword override');
  }

  // A malformed by_title_keyword (an array instead of an object) must not be
  // silently iterated via Object.entries as if it were a keyed map — it
  // should be treated as absent (no overrides), same as the validator rejects it.
  const arrayGuardCf = buildContentFilter({
    positive: ['rust'],
    by_title_keyword: ['not', 'an', 'object'],
  });
  if (
    arrayGuardCf('We write everything in Rust', ['AI Engineer']) === true &&
    arrayGuardCf('A Python and Go team', ['AI Engineer']) === false
  ) {
    pass('content_filter.by_title_keyword as an array is ignored (falls back to global rule), not silently iterated');
  } else {
    fail('content_filter.by_title_keyword array should be ignored, not treated as a keyed override map');
  }

  // ── visa_filter (US work-authorization sponsorship) ──
  // Absent config (or enabled: false) → all jobs pass.
  const noVisaFilter = buildVisaFilter(null);
  const offVisaFilter = buildVisaFilter({ enabled: false, negative: ['no sponsorship'] });
  if (
    noVisaFilter('no visa sponsorship, must be authorized') === true &&
    noVisaFilter('') === true &&
    offVisaFilter('no sponsorship offered') === true
  ) {
    pass('visa_filter absent or disabled → all jobs pass');
  } else {
    fail('visa_filter absent/disabled should pass all jobs');
  }

  // Default mode (require_mention: false): drop only explicit rejections,
  // keep everything else — including jobs with no description.
  const visa = buildVisaFilter({ enabled: true });
  if (
    visa('We are unable to sponsor visas for this role') === false &&
    visa('This role does not offer visa sponsorship') === false &&
    visa('Applicants must be authorized to work with no sponsorship') === false
  ) {
    pass('visa_filter rejects postings that explicitly refuse sponsorship');
  } else {
    fail('visa_filter should reject explicit no-sponsorship postings');
  }
  if (
    visa('We happily provide visa sponsorship including H-1B') === true &&
    visa('A generic engineering role with a collaborative team') === true &&
    visa('') === true &&
    visa(undefined) === true
  ) {
    pass('visa_filter default keeps sponsoring and unstated postings');
  } else {
    fail('visa_filter default should keep sponsoring and unstated postings');
  }

  // Strict mode (require_mention: true): keep only postings that advertise
  // sponsorship; unstated / missing descriptions are rejected.
  const strictVisa = buildVisaFilter({ enabled: true, require_mention: true });
  if (
    strictVisa('We sponsor H1B1 and H-1B candidates') === true &&
    strictVisa('Relocation and visa sponsorship provided') === true
  ) {
    pass('visa_filter strict keeps postings that advertise sponsorship');
  } else {
    fail('visa_filter strict should keep sponsoring postings');
  }
  if (
    strictVisa('A generic engineering role with a collaborative team') === false &&
    strictVisa('') === false &&
    strictVisa(null) === false &&
    strictVisa('no visa sponsorship available') === false
  ) {
    pass('visa_filter strict drops unstated, empty, and no-sponsorship postings');
  } else {
    fail('visa_filter strict should drop unstated/empty/no-sponsorship postings');
  }

  // Custom keyword lists override the built-in defaults.
  const customVisa = buildVisaFilter({ enabled: true, require_mention: true, positive: ['tier 2 sponsorship'] });
  if (
    customVisa('We hold a Tier 2 sponsorship licence') === true &&
    customVisa('We sponsor H-1B visas') === false
  ) {
    pass('visa_filter honors custom positive keyword lists over defaults');
  } else {
    fail('visa_filter should honor custom positive keyword lists');
  }

  // ── visa_filter international vocabulary ──
  // Strict mode must recognize Singapore (Employment Pass / S Pass / ONE Pass /
  // Work Pass), EU Blue Card, and UK Skilled Worker sponsorship wording —
  // not just US visas.
  const intlVisa = buildVisaFilter({ enabled: true, require_mention: true });
  if (
    intlVisa('We will sponsor your Employment Pass application via MOM') === true &&
    intlVisa('S Pass sponsorship available for foreign candidates') === true &&
    intlVisa('We assist with your ONE Pass application') === true &&
    intlVisa('Work Pass sponsorship provided for this role') === true &&
    intlVisa('We support EU Blue Card applications for non-EU hires') === true &&
    intlVisa('Skilled Worker visa sponsorship available') === true
  ) {
    pass('visa_filter strict recognizes international sponsorship vocabulary');
  } else {
    fail('visa_filter strict should recognize SG/EU/UK sponsorship wording');
  }

  // Hazardous short forms are deliberately absent from the defaults: bare
  // 's pass' would fire on "Class Pass", bare 'one pass' on ordinary English.
  if (
    intlVisa('Free Class Pass to the downtown yoga studio each month') === false &&
    intlVisa('The compiler makes one pass over the syntax tree') === false
  ) {
    pass('visa_filter strict has no false positives on pass-adjacent wording');
  } else {
    fail('visa_filter strict must not treat Class Pass / one pass as sponsorship');
  }

  // Default mode must reject unambiguous international no-sponsorship phrasing.
  const intlNegVisa = buildVisaFilter({ enabled: true });
  if (intlNegVisa('Singapore citizens and permanent residents only') === false) {
    pass('visa_filter rejects international no-sponsorship phrasing');
  } else {
    fail('visa_filter should reject citizens/PR-only postings');
  }

  // "Local candidates only" usually rules out relocation, not sponsorship
  // (relocation != sponsorship), so the minimal mode keeps those postings.
  if (intlNegVisa('Local candidates only') === true) {
    pass('visa_filter default keeps "local candidates only" postings');
  } else {
    fail('visa_filter default should not treat "local candidates only" as a sponsorship refusal');
  }

  // ── country_eligibility_filter ──
  // Absent config → all jobs pass, regardless of candidate country.
  const noCountryFilter = buildCountryEligibilityFilter(null, 'Canada');
  if (
    noCountryFilter('Must be located in the United States') === true &&
    noCountryFilter('') === true
  ) {
    pass('country_eligibility_filter absent config → all jobs pass');
  } else {
    fail('country_eligibility_filter absent config should pass all jobs');
  }

  const countryCfg = {
    exclusionary: ['must be located in the united states', 'us-based candidates only'],
    inclusive: ['united states or canada', 'north america'],
  };

  // Missing / empty description → pass (no signal to act on).
  const caFilter = buildCountryEligibilityFilter(countryCfg, 'Canada');
  if (
    caFilter('') === true &&
    caFilter(undefined) === true &&
    caFilter(null) === true
  ) {
    pass('country_eligibility_filter passes jobs with no description text');
  } else {
    fail('country_eligibility_filter should pass jobs with no description text');
  }

  // Ambiguous text (no exclusionary or inclusive phrase) → pass unchanged.
  if (caFilter('A generic remote engineering role with a collaborative team') === true) {
    pass('country_eligibility_filter passes ambiguous text with no matched phrases');
  } else {
    fail('country_eligibility_filter should pass ambiguous text unchanged');
  }

  // Exclusionary phrase matched, no inclusive phrase, candidate's own
  // country ("Canada") not named anywhere → rejected.
  if (caFilter('This role is open only to US-based candidates only.') === false) {
    pass('country_eligibility_filter rejects an exclusionary-only US posting for a Canadian candidate');
  } else {
    fail('country_eligibility_filter should reject exclusionary-only postings for a non-US candidate');
  }

  // Exclusionary phrase matched, but an inclusive phrase widens eligibility → pass.
  if (caFilter('Must be located in the United States or Canada to apply.') === true) {
    pass('country_eligibility_filter passes when an inclusive phrase widens eligibility');
  } else {
    fail('country_eligibility_filter should pass when an inclusive phrase is also present');
  }

  // Exclusionary phrase matched, candidate's own country literally named
  // elsewhere in the text (even without a configured "inclusive" phrase) → pass.
  if (caFilter('US-based candidates only. Note: our Canada office handles onboarding.') === true) {
    pass('country_eligibility_filter passes when the candidate\'s own country is literally named in the text');
  } else {
    fail('country_eligibility_filter should pass when the candidate\'s own country is named in the text');
  }

  // Candidate's own location.country is "United States" → filter no-ops
  // entirely, even against an explicit US-only exclusionary phrase.
  const usFilter = buildCountryEligibilityFilter(countryCfg, 'United States');
  if (
    usFilter('US-based candidates only, no exceptions.') === true &&
    usFilter('Must be located in the United States') === true
  ) {
    pass('country_eligibility_filter no-ops for a candidate whose own country is United States');
  } else {
    fail('country_eligibility_filter should no-op entirely for a US-based candidate');
  }

} catch (e) {
  fail(`always_allow tests crashed: ${e.message}`);
}

// ── 11b. TITLE FILTER — acronym word boundaries ──────────────────
console.log('\n11b. Title filter — acronym word boundaries');
try {
  const { buildTitleFilter, compileKeyword, matchedTitleKeywords } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // Short all-letter acronyms match on WORD BOUNDARIES, not as substrings.
  const cooFilter = buildTitleFilter({ positive: ['coo'] });
  if (cooFilter('Chief Operating Officer (COO)') === true) pass('"COO" positive matches the standalone token in a title');
  else fail('"COO" should match a title containing the standalone token COO');
  if (cooFilter('Sales Coordinator') === false) pass('"COO" positive does NOT match "Coordinator" (no mid-word match)');
  else fail('"COO" must not match "Coordinator"');

  // An acronym used as a NEGATIVE keyword must not knock out an unrelated word.
  const negFilter = buildTitleFilter({ positive: [], negative: ['coo'] });
  if (negFilter('Marketing Coordinator') === true) pass('negative "COO" does not reject "Coordinator"');
  else fail('negative "COO" wrongly rejected "Coordinator"');
  if (negFilter('Group COO') === false) pass('negative "COO" still rejects a standalone "COO" title');
  else fail('negative "COO" should reject "Group COO"');

  // Multi-word phrases and non-letter keywords keep permissive substring matching.
  const phraseFilter = buildTitleFilter({ positive: ['head of'] });
  if (phraseFilter('Head of Finance & Strategy') === true) pass('multi-word "head of" still matches by substring');
  else fail('"head of" should substring-match "Head of Finance & Strategy"');

  // compileKeyword is exported and directly testable.
  if (compileKeyword('cfo')('group cfo, emea') === true && compileKeyword('cfo')('cfom') === false) {
    pass('compileKeyword("cfo") is word-boundary anchored');
  } else {
    fail('compileKeyword("cfo") boundary behavior wrong');
  }

  // ── AND-groups ───────────────────────────────────────────
  // A positive entry containing " + " requires EVERY term, in any order. The
  // substring-only list could only express exact spellings, so every variant
  // it did not literally contain was dropped with no warning.
  const andFilter = buildTitleFilter({ positive: ['director + engineering', 'vp + engineering'] });
  const shouldMatch = [
    'Director - Software Engineering',        // hyphen, not comma
    'Director Engineering (Mobile Platform)', // no separator at all
    'Senior Director, Platform Engineering',  // domain word in between
    'Director of Engineering',                // the literal spelling still works
    'VP, Software Engineering',
  ];
  const missed = shouldMatch.filter((t) => andFilter(t) !== true);
  if (missed.length === 0) pass('an AND-group matches every separator and word-order variant');
  else fail(`AND-group missed: ${JSON.stringify(missed)}`);
  if (andFilter('Director of Sales') === false && andFilter('Software Engineer') === false) {
    pass('an AND-group still requires ALL its terms — one term alone is not enough');
  } else {
    fail('AND-group matched a title carrying only one of its terms');
  }

  // The separator needs surrounding whitespace. A bare split on "+" would turn
  // the ordinary keyword "C++" into "c", which matches nearly every title —
  // trading a silent drop for a silent flood.
  const plusFilter = buildTitleFilter({ positive: ['c++'] });
  if (plusFilter('C++ Developer') === true && plusFilter('Marketing Manager') === false) {
    pass('"C++" stays a literal keyword — " + " is the group separator, not "+"');
  } else {
    fail('"C++" must not be split into an AND-group');
  }

  // Short terms inside a group keep compileKeyword's word-boundary rule.
  const vpGroup = buildTitleFilter({ positive: ['vp + engineering'] });
  if (vpGroup('VP, Engineering') === true && vpGroup('Revamp Engineering Process') === false) {
    pass('a short term inside a group is still word-boundary anchored');
  } else {
    fail('short term inside an AND-group lost its word boundary');
  }

  // Existing configs are untouched: no " + " means the old behaviour exactly.
  const legacy = buildTitleFilter({ positive: ['engineering manager'], negative: ['intern'] });
  if (legacy('Engineering Manager, Payments') === true
      && legacy('Engineering Manager Intern') === false
      && legacy('Manager, Engineering') === false) {
    pass('an entry without " + " keeps exact substring behaviour (backward compatible)');
  } else {
    fail('a plain keyword changed behaviour — the change is not backward compatible');
  }

  // matchedTitleKeywords reports the group as written, so content_filter
  // by_title_keyword overrides keep working against the same config strings.
  const kw = matchedTitleKeywords('Senior Director, Platform Engineering', { positive: ['director + engineering'] });
  if (JSON.stringify(kw) === JSON.stringify(['director + engineering'])) {
    pass('matchedTitleKeywords reports an AND-group by its raw config string');
  } else {
    fail(`matchedTitleKeywords returned ${JSON.stringify(kw)}`);
  }

  // Groups are positive-side only: on the negative side an entry is a veto, and
  // " + " must stay literal there rather than silently becoming "reject when
  // both appear" — which would veto far more than the user wrote.
  const negGroup = buildTitleFilter({ positive: [], negative: ['foo + bar'] });
  if (negGroup('Foo Bar Engineer') === true && negGroup('Widget foo + bar Lead') === false) {
    pass('" + " in a negative entry stays a literal keyword, not an AND-group');
  } else {
    fail('a negative entry containing " + " was parsed as a group');
  }

  // A malformed title_filter (null / numeric / empty entries) must not crash.
  const messyFilter = buildTitleFilter({ positive: ['cfo', null, 123, '', 'head of'] });
  if (messyFilter('Group CFO') === true && messyFilter('Marketing Coordinator') === false) {
    pass('buildTitleFilter ignores non-string/empty keyword entries without crashing');
  } else {
    fail('buildTitleFilter should ignore non-string/empty keyword entries');
  }

  // Whitespace-only keywords must be trimmed away, not compiled into matchers.
  // A bare-spaces negative keyword would otherwise reject any title containing
  // a run of spaces (e.g. "   " matches "Senior   Engineer" via includes()).
  const wsNegFilter = buildTitleFilter({ positive: [], negative: ['   '] });
  if (wsNegFilter('Senior   Engineer') === true) {
    pass('buildTitleFilter drops whitespace-only keywords instead of matching on spaces');
  } else {
    fail('buildTitleFilter should drop whitespace-only keywords');
  }
} catch (e) {
  fail(`title filter acronym tests crashed: ${e.message}`);
}

// ── 11c. TITLE FILTER OVERRIDES — per-company broadened title net ──
console.log('\n11c. Title filter overrides (scan-ats-full.mjs per-company broadening)');
try {
  const { buildTitleFilterOverrides, buildTitleFilterWithOverrides, buildTitleFilter } =
    await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  const titleFilterConfig = {
    positive: ['instructional designer', 'edtech'],
    negative: ['intern'],
  };
  const overridesConfig = [
    {
      companies: ['uwaterloo', 'UBC'], // mixed case — matching must be case-insensitive
      positive_extra: ['Administrator', 'Coordinator', 'Registrar'],
    },
  ];
  const overridesMap = buildTitleFilterOverrides(overridesConfig);
  const filter = buildTitleFilterWithOverrides(titleFilterConfig, overridesMap);

  // A company matching an override gets the broadened net applied.
  if (filter('Program Administrator', 'uwaterloo') === true) {
    pass('title_filter_overrides: an override-listed company matches on positive_extra keywords');
  } else {
    fail('title_filter_overrides: override-listed company should match on positive_extra');
  }
  if (filter('Program Administrator', 'UBC') === true) {
    pass('title_filter_overrides: company-slug matching is case-insensitive');
  } else {
    fail('title_filter_overrides: company-slug matching should be case-insensitive');
  }

  // The global negative list still applies even under an override.
  if (filter('Administrator Intern', 'uwaterloo') === false) {
    pass('title_filter_overrides: global negative keywords still reject override matches');
  } else {
    fail('title_filter_overrides: global negative list should still apply under an override');
  }

  // A company NOT in any override list is completely unaffected — regression
  // guard: the override mechanism must be a strict no-op for everyone else.
  if (filter('Program Administrator', 'some-other-company') === false) {
    pass('title_filter_overrides: a non-listed company is unaffected by positive_extra');
  } else {
    fail('title_filter_overrides: a non-listed company must not get the broadened net');
  }
  if (filter('Program Administrator', undefined) === false) {
    pass('title_filter_overrides: no company slug at all behaves like the plain global filter');
  } else {
    fail('title_filter_overrides: missing company slug should fall back to the global filter only');
  }
  // Titles that already pass the global filter still pass, override or not.
  const plain = buildTitleFilter(titleFilterConfig);
  if (filter('Instructional Designer', 'some-other-company') === plain('Instructional Designer')) {
    pass('title_filter_overrides: global-filter-passing titles are unaffected by the override mechanism');
  } else {
    fail('title_filter_overrides: global filter behavior must be identical outside overrides');
  }

  // An override with an empty/missing positive_extra does not crash and adds nothing.
  const emptyOverridesMap = buildTitleFilterOverrides([
    { companies: ['uwaterloo'], positive_extra: [] },
    { companies: ['fanshawec'] }, // positive_extra missing entirely
  ]);
  const emptyFilter = buildTitleFilterWithOverrides(titleFilterConfig, emptyOverridesMap);
  if (emptyFilter('Program Administrator', 'uwaterloo') === false && emptyFilter('Program Administrator', 'fanshawec') === false) {
    pass('title_filter_overrides: empty/missing positive_extra does not crash and adds no matches');
  } else {
    fail('title_filter_overrides: empty/missing positive_extra should be a no-op, not a crash');
  }

  // Malformed title_filter_overrides (not an array, junk entries) must not crash.
  const junkMap = buildTitleFilterOverrides('not-an-array');
  const junkMap2 = buildTitleFilterOverrides([null, 42, { companies: 'not-an-array' }, { companies: ['x'], positive_extra: 'not-an-array' }]);
  if (junkMap.size === 0 && junkMap2.size === 0) {
    pass('buildTitleFilterOverrides ignores malformed title_filter_overrides without crashing');
  } else {
    fail('buildTitleFilterOverrides should ignore malformed entries and produce an empty map');
  }

  // No overrides at all (absent config) → identical behavior to buildTitleFilter directly.
  const noOverridesFilter = buildTitleFilterWithOverrides(titleFilterConfig, buildTitleFilterOverrides(undefined));
  if (noOverridesFilter('Coordinator', 'uwaterloo') === plain('Coordinator') && noOverridesFilter('Coordinator', 'uwaterloo') === false) {
    pass('title_filter_overrides: absent title_filter_overrides is a strict no-op');
  } else {
    fail('title_filter_overrides: absent config should behave exactly like buildTitleFilter alone');
  }
} catch (e) {
  fail(`title filter overrides tests crashed: ${e.message}`);
}

// ── 12. FOLLOW-UP CADENCE LOGIC ─────────────────────────────────

console.log('\n12. Follow-up cadence logic');

try {
  // Pin the cadence source BEFORE followup-cadence.mjs is evaluated.
  // Its module-level `CADENCE = resolveCadenceConfig()` reads CALLBACK_PROFILE at
  // import time and otherwise falls back to the USER's config/profile.yml - so the
  // computeUrgency / computeNextFollowupDate cases below, which encode
  // DEFAULT_CADENCE, went red on a perfectly healthy install where the user had
  // customized followup_cadence. An earlier change pinned the two standalone suites this way;
  // this in-process import was the piece left over.
  //
  // The import below must stay DYNAMIC: ESM hoists static imports above every
  // statement in the file, so a static import would evaluate the module before this
  // assignment and the pin would silently do nothing.
  const CADENCE_FIXTURE = join(ROOT, 'tests', 'fixtures', 'profile-default-cadence.yml');
  const priorCadenceProfile = process.env.CALLBACK_PROFILE;
  process.env.CALLBACK_PROFILE = CADENCE_FIXTURE;

  let cadence;
  let cliOut = '';
  try {
    cadence = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);

    // CLI regression: the import.meta.url guard must still let the module run as a CLI.
    // Data-independent — default mode emits the result as JSON: a `metadata` object when
    // the tracker has applications, or an `{error}` object (exit 1) when it is empty.
    // Empty output would mean the guard wrongly suppressed main().
    //
    // The pin is passed explicitly: this is a FRESH process, so it re-resolves the
    // profile on its own and would otherwise read the user's config/profile.yml no
    // matter what the parent set.
    try {
      cliOut = execFileSync(NODE, [join(ROOT, 'engine/followup-cadence.mjs')], {
        cwd: ROOT,
        encoding: 'utf-8',
        timeout: 30000,
        env: { ...process.env, CALLBACK_PROFILE: CADENCE_FIXTURE },
      });
    } catch (cliErr) {
      cliOut = `${cliErr.stdout || ''}`; // exit 1 on an empty tracker is expected; keep stdout
    }
  } finally {
    // Restore immediately. followup-cadence.mjs froze CADENCE at import above, so the
    // pin has already done its job, and other modules read the same variable
    // (scan.mjs, cv-templates.mjs, providers/_profile-keywords.mjs)
    // - later sections must not silently inherit the fixture.
    if (priorCadenceProfile === undefined) delete process.env.CALLBACK_PROFILE;
    else process.env.CALLBACK_PROFILE = priorCadenceProfile;
  }

  // Guard the pin itself: if it ever stops taking effect, the two cadence-dependent
  // blocks below revert to silently asserting against whatever the developer happens
  // to have configured. This fails loudly instead.
  //
  // The module-private CADENCE is not exported, but resolveCadenceConfig() with no
  // arguments re-reads the same module-level PROFILE_FILE that CADENCE was built
  // from - which was resolved from CALLBACK_PROFILE at import time. So this is a
  // faithful proxy for "the pin was in place when the module was evaluated".
  {
    const pinned = cadence.resolveCadenceConfig();
    const drift = Object.keys(cadence.DEFAULT_CADENCE)
      .filter((k) => pinned[k] !== cadence.DEFAULT_CADENCE[k]);
    if (drift.length === 0) {
      pass('section 12 pins CALLBACK_PROFILE, so cadence resolves to the documented defaults');
    } else {
      fail(`section 12 cadence pin did not take effect - drifted keys: ${drift.join(', ')} (got ${JSON.stringify(pinned)})`);
    }
  }
  let cliJson = null;
  try { cliJson = JSON.parse(cliOut.trim()); } catch { /* leave null → fail below */ }
  if (cliJson && typeof cliJson === 'object' && ('metadata' in cliJson || 'error' in cliJson)) {
    pass('CLI still executes under the import.meta.url guard (emits result JSON)');
  } else {
    fail('CLI produced no structured JSON when run directly — import.meta.url guard may be broken');
  }

  // Date helpers
  if (cadence.addDays(cadence.parseDate('2026-05-01'), 7) === '2026-05-08') {
    pass('addDays advances a parsed date by N days (UTC)');
  } else {
    fail(`addDays produced ${cadence.addDays(cadence.parseDate('2026-05-01'), 7)}`);
  }
  if (cadence.daysBetween(cadence.parseDate('2026-05-01'), cadence.parseDate('2026-05-08')) === 7) {
    pass('daysBetween counts whole days between two dates');
  } else {
    fail('daysBetween miscounted');
  }
  if (cadence.parseDate('not-a-date') === null && cadence.parseDate('2026-05-01') instanceof Date) {
    pass('parseDate rejects malformed input and accepts ISO dates');
  } else {
    fail('parseDate validation wrong');
  }

  // extractContacts — recorded outreach is usually a NAME (LinkedIn produces no
  // email), so an email-only parser reports contacts: [] for rows that do have a
  // human attached. "no contact" then reads identically to "contact with no
  // email on file", which inverts the meaning of the field.
  {
    const nameOnly = cadence.extractContacts('reached out to recruiter Julia Masera (LinkedIn)');
    if (nameOnly.length === 1 && nameOnly[0].name === 'Julia Masera' && nameOnly[0].email === null) {
      pass('extractContacts finds a name-only contact with no email on file');
    } else {
      fail(`extractContacts name-only got ${JSON.stringify(nameOnly)}`);
    }
    if (nameOnly[0] && nameOnly[0].channel === 'linkedin') {
      pass('extractContacts carries the channel through when the notes name one');
    } else {
      fail(`extractContacts should report channel 'linkedin', got ${JSON.stringify(nameOnly[0])}`);
    }

    const emailed = cadence.extractContacts('Emailed Jane Doe at jane.doe@acme.com');
    if (emailed.length === 1 && emailed[0].email === 'jane.doe@acme.com' && emailed[0].channel === 'email') {
      pass('extractContacts still resolves an email contact (regression)');
    } else {
      fail(`extractContacts email-case got ${JSON.stringify(emailed)}`);
    }

    if (cadence.extractContacts('On-archetype fit; no submission yet').length === 0) {
      pass('extractContacts reports no contact when the notes carry none');
    } else {
      fail('extractContacts should find nothing in notes with no outreach');
    }

    // A bare capitalized word pair must not be mistaken for a contact — only a
    // named outreach verb qualifies, or the field fills with company names.
    if (cadence.extractContacts('Strong fit for Acme Corp; Series B').length === 0) {
      pass('extractContacts does not treat a capitalized company name as a contact');
    } else {
      fail(`extractContacts false-positived on a company name: ${JSON.stringify(cadence.extractContacts('Strong fit for Acme Corp; Series B'))}`);
    }

    // MULTIPLICITY: two contacts in one note, reached on DIFFERENT channels.
    // A whole-note channel scan tags both with whichever channel word appears
    // first, so the second contact is silently attributed to the wrong channel.
    {
      const two = cadence.extractContacts('Messaged recruiter Asha Beirne on LinkedIn; called hiring manager Bob Smith');
      const asha = two.find(c => c.name === 'Asha Beirne');
      const bob = two.find(c => c.name === 'Bob Smith');
      if (two.length === 2 && asha && bob) {
        pass('extractContacts finds both contacts when one note names two people');
      } else {
        fail(`extractContacts two-contact case got ${JSON.stringify(two)}`);
      }
      if (asha?.channel === 'linkedin' && bob?.channel === 'phone') {
        pass('extractContacts derives each contact channel from its own statement, not the whole note');
      } else {
        fail(`per-contact channel wrong: asha=${JSON.stringify(asha?.channel)} bob=${JSON.stringify(bob?.channel)}`);
      }
    }

    // MERGE: one outreach statement naming a person AND their email is ONE
    // contact, not an email-only contact plus a separate name-only duplicate.
    {
      const merged = cadence.extractContacts('contacted Jane Doe at jane.doe@acme.com');
      if (merged.length === 1 && merged[0].name === 'Jane Doe' && merged[0].email === 'jane.doe@acme.com') {
        pass('extractContacts merges a name and email from the same outreach statement');
      } else {
        fail(`extractContacts merge-case got ${JSON.stringify(merged)}`);
      }
    }

    // DEDUP: the same address repeated in a note is one contact, not two.
    {
      const repeated = cadence.extractContacts('emailed jane.doe@acme.com; followed up jane.doe@acme.com');
      if (repeated.length === 1) {
        pass('extractContacts deduplicates a repeated email address');
      } else {
        fail(`extractContacts repeated-email got ${JSON.stringify(repeated)}`);
      }
      // Address case must not defeat the dedup.
      const cased = cadence.extractContacts('emailed Jane.Doe@Acme.com; then jane.doe@acme.com again');
      if (cased.length === 1) {
        pass('extractContacts deduplicates emails case-insensitively');
      } else {
        fail(`extractContacts case-variant email got ${JSON.stringify(cased)}`);
      }
    }

    // The same person named twice across statements stays one contact.
    {
      const dup = cadence.extractContacts('messaged recruiter Ryan Hill; recruiter Ryan Hill replied');
      if (dup.length === 1 && dup[0].name === 'Ryan Hill') {
        pass('extractContacts does not double-count a person named in two statements');
      } else {
        fail(`extractContacts repeated-name got ${JSON.stringify(dup)}`);
      }
    }

    // LATE BRIDGE: a name-only and an email-only record can be recorded
    // separately, then a later statement names BOTH and proves they are one
    // person. Leaving two records behind reports two contacts where the note
    // itself says there is one.
    {
      const bridged = cadence.extractContacts('recruiter Ann Lee; emailed ann.lee@acme.com; contacted Ann Lee at ann.lee@acme.com');
      if (bridged.length === 1 && bridged[0].name === 'Ann Lee' && bridged[0].email === 'ann.lee@acme.com') {
        pass('extractContacts coalesces name-only and email-only records once a later statement bridges them');
      } else {
        fail(`extractContacts late-bridge got ${JSON.stringify(bridged)}`);
      }
    }

    // A hyphenated or apostrophed name is still a name. Dropping it reports
    // "no contact" for a row that names a person, which is the exact silence
    // this parser exists to remove.
    {
      const punct = cadence.extractContacts('reached out to recruiter Mary-Jane O’Brien (LinkedIn)');
      if (punct.length === 1 && punct[0].name === 'Mary-Jane O’Brien') {
        pass('extractContacts handles hyphenated and apostrophed names');
      } else {
        fail(`extractContacts punctuated-name got ${JSON.stringify(punct)}`);
      }
    }

    // An email with no name attached still yields a contact (name null).
    {
      const bare = cadence.extractContacts('sent CV to careers@acme.com');
      if (bare.length === 1 && bare[0].email === 'careers@acme.com' && bare[0].name === null) {
        pass('extractContacts keeps a bare email contact with no name');
      } else {
        fail(`extractContacts bare-email got ${JSON.stringify(bare)}`);
      }
    }

    // The summary printer reads contacts[0].email directly; a name-only contact
    // must not surface as a literal "null" in that column.
    const label = cadence.contactLabel(cadence.extractContacts('messaged recruiter Asha Beirne')[0]);
    if (label === 'Asha Beirne') {
      pass('contactLabel shows the name when the contact has no email');
    } else {
      fail(`contactLabel should fall back to the name, got ${JSON.stringify(label)}`);
    }
  }

  // parseAppliedDate — extracts the real submission date from notes (the
  // tracker `date` column is the evaluation date), case-insensitive.
  if (cadence.parseAppliedDate('Applied 2026-06-09 via Personio; raised part-time') === '2026-06-09') {
    pass('parseAppliedDate extracts "Applied YYYY-MM-DD" from notes');
  } else {
    fail(`parseAppliedDate got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-09 via Personio; raised part-time'))}`);
  }
  if (cadence.parseAppliedDate('APPLIED 2026-06-17 (German CV; jobId=104170)') === '2026-06-17') {
    pass('parseAppliedDate is case-insensitive (APPLIED)');
  } else {
    fail('parseAppliedDate should match uppercase APPLIED');
  }
  // First "Applied" date wins even when a later status date follows.
  if (cadence.parseAppliedDate('Applied 2026-06-09. No response; discarded 2026-06-18.') === '2026-06-09') {
    pass('parseAppliedDate takes the first applied date, not a later status date');
  } else {
    fail('parseAppliedDate should take the first applied date');
  }
  if (cadence.parseAppliedDate('On-archetype fit; no submission yet') === null && cadence.parseAppliedDate('') === null) {
    pass('parseAppliedDate returns null when notes carry no applied date');
  } else {
    fail('parseAppliedDate should return null without an applied date');
  }
  // "reapplied" must not be mistaken for an applied date (word boundary).
  if (cadence.parseAppliedDate('reapplied 2026-06-09 after rejection') === null) {
    pass('parseAppliedDate does not match inside "reapplied"');
  } else {
    fail('parseAppliedDate should not match the date inside "reapplied"');
  }
  // An estimated apply date is written "Applied ~YYYY-MM-DD". Without tolerating
  // the tilde the note is skipped and the cadence silently falls back to the
  // evaluation date — the same wrong-age failure the notes lookup exists to fix.
  if (cadence.parseAppliedDate('Applied ~2026-06-09 (date estimated)') === '2026-06-09') {
    pass('parseAppliedDate tolerates an estimated "Applied ~YYYY-MM-DD" date');
  } else {
    fail(`parseAppliedDate should tolerate "~", got ${JSON.stringify(cadence.parseAppliedDate('Applied ~2026-06-09 (date estimated)'))}`);
  }
  if (cadence.parseAppliedDate('reapplied ~2026-06-09 after rejection') === null) {
    pass('parseAppliedDate still refuses "reapplied" when a tilde is present');
  } else {
    fail('parseAppliedDate must not match inside "reapplied" even with a tilde');
  }
  // A note citing ANOTHER row's apply date must not win. Notes routinely
  // reference a sibling requisition's timeline for context, and that citation
  // reads exactly like this row's own date to a positional scan.
  const crossRefNote =
    'STRATEGY DECISION NEEDED: #154 Sr PM M&A is already live in the same ATS '
    + '(applied 2026-08-04) - recommend applying anyway. TIER A flagship CV '
    + 'required. APPLIED 2026-08-06 - submitted directly by Jason.';
  if (cadence.parseAppliedDate(crossRefNote) === '2026-08-06') {
    pass('parseAppliedDate ignores a date cited about another row');
  } else {
    fail(`parseAppliedDate cross-reference: got ${JSON.stringify(cadence.parseAppliedDate(crossRefNote))}, want 2026-08-06`);
  }
  // The reference's scope ends at a sentence boundary — otherwise any note that
  // mentions a sibling row would lose its own date.
  if (cadence.parseAppliedDate('Sibling #140 was slow. Applied 2026-08-06.') === '2026-08-06') {
    pass('parseAppliedDate: a sentence boundary ends the row-reference scope');
  } else {
    fail('parseAppliedDate should keep its own date after a sentence break');
  }
  // ...but a SEMICOLON is not a boundary: it joins independent clauses inside
  // one sentence, so the subject carries across it and the date is still the
  // referenced row's.
  const semicolonRef = '#154 is already live; applied 2026-08-04. Not submitted here yet.';
  if (cadence.parseAppliedDate(semicolonRef) === null) {
    pass('parseAppliedDate: a semicolon does NOT end the scope of a reference that has no date yet');
  } else {
    fail(`parseAppliedDate semicolon scope: got ${JSON.stringify(cadence.parseAppliedDate(semicolonRef))}, want null`);
  }
  // ...but once the citation HAS been given its own date, a separator does end
  // it, and what follows is this row's. This is the mixed shape the review
  // called out: the note names a sibling AND records this submission, which is
  // the common case when two roles are live at one employer. Reading the whole
  // note as the sibling's throws away a real measured date.
  //
  // It is also the pair a future simplification would silently re-break — the
  // two cases differ only by whether a date precedes the separator, so they are
  // asserted together on purpose.
  for (const [note, want, why] of [
    ['#154 Sr PM (applied 2026-08-04); applied 2026-06-15', '2026-06-15', 'semicolon, citation already dated'],
    ['#154 Sr PM (applied 2026-08-04) | applied 2026-06-15', '2026-06-15', 'pipe, citation already dated'],
    // No space after the separator. A full stop needs trailing whitespace to
    // avoid firing on "3.5", but `;` and `|` never appear inside numbers, and a
    // hand-typed note writes ";applied" as readily as "; applied".
    ['#154 Sr PM (applied 2026-08-04);applied 2026-06-15', '2026-06-15', 'unspaced semicolon'],
    ['#154 Sr PM (applied 2026-08-04)|applied 2026-06-15', '2026-06-15', 'unspaced pipe'],
    ['#154 is already live;applied 2026-08-04.', null, 'unspaced separator, citation NOT yet dated'],
    ['#154 Sr PM (applied 2026-08-04)', null, 'citation dated, nothing after it'],
  ]) {
    const got = cadence.parseAppliedDate(note);
    if (got === want) pass(`parseAppliedDate: ${why} → ${JSON.stringify(want)}`);
    else fail(`parseAppliedDate ${why}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
  // When EVERY apply-date belongs to another row, the note does not state this
  // row's date. Degrade to the labelled evaluation-date fallback rather than
  // report a real-but-foreign date as measured.
  const onlyForeign = 'Same posting as #140 (applied 2026-07-20). Not yet submitted.';
  if (cadence.parseAppliedDate(onlyForeign) === null) {
    pass('parseAppliedDate returns null when every applied date is a cross-reference');
  } else {
    fail(`parseAppliedDate should not adopt a foreign date, got ${JSON.stringify(cadence.parseAppliedDate(onlyForeign))}`);
  }
  {
    const r = cadence.resolveAppliedDate({ notes: onlyForeign, date: '2026-07-25' });
    if (r.appliedDate === '2026-07-25' && r.appDateSource === 'evaluation-date-fallback') {
      pass('resolveAppliedDate labels a cross-reference-only note as the evaluation-date fallback');
    } else {
      fail(`resolveAppliedDate cross-ref-only: got ${JSON.stringify(r)}`);
    }
  }
  // A `#NNN` carrying a req/job/posting/ref label is THIS row's ATS identifier,
  // not a pointer at another tracker row. Without this scoping the row's own
  // posting id disqualified the row's own apply date — a false positive that
  // costs a real measured date, so the extra rule earns its keep.
  for (const [note, why] of [
    ['Req #1311 - applied 2026-08-06.', 'req'],
    ['Job ID #65136; applied 2026-08-06.', 'job id'],
    ['Posting #4471 — applied 2026-08-06.', 'posting'],
    ['Ref #R2857957 applied 2026-08-06.', 'ref'],
  ]) {
    if (cadence.parseAppliedDate(note) === '2026-08-06') {
      pass(`parseAppliedDate reads a "${why}"-labelled #id as this row's own, not a cross-reference`);
    } else {
      fail(`parseAppliedDate "${why}"-labelled id: got ${JSON.stringify(cadence.parseAppliedDate(note))}, expected 2026-08-06`);
    }
  }
  // ...and the exemption must not blunt the rule it scopes: a BARE #NNN in the
  // same shape is still a cross-reference.
  if (cadence.parseAppliedDate('Sibling #1311 - applied 2026-08-06.') === null) {
    pass('parseAppliedDate still treats a bare #id in the same shape as a cross-reference');
  } else {
    fail('the req-label exemption swallowed a genuine cross-reference');
  }
  // A malformed value must be rejected, not silently truncated to a plausible
  // date. Truncating "2026-06-091" to "2026-06-09" would be reported as a
  // measured application date and quietly shift the whole cadence — worse than
  // the honest evaluation-date fallback, because nothing marks it as a guess.
  const trailingJunk = [
    ['Applied 2026-06-091', 'a trailing digit'],
    ['Applied ~2026-06-091', 'a trailing digit after a tilde'],
    ['Applied 2026-06-09-foo', 'a hyphenated suffix'],
    ['Applied 2026-06-09foo', 'an unseparated word suffix'],
    ['Applied 2026-06-09_v2', 'an underscore suffix'],
    ['Applied 2026-06-09-2026-06-10', 'an ambiguous date range'],
  ];
  for (const [notes, label] of trailingJunk) {
    if (cadence.parseAppliedDate(notes) === null) {
      pass(`parseAppliedDate rejects ${label} instead of truncating (${notes})`);
    } else {
      fail(`parseAppliedDate should reject ${label}, got ${JSON.stringify(cadence.parseAppliedDate(notes))} from ${JSON.stringify(notes)}`);
    }
  }
  // A leading digit is the mirror-image malformation and must fail the same way.
  if (cadence.parseAppliedDate('Applied 12026-06-09') === null) {
    pass('parseAppliedDate rejects a leading extra digit');
  } else {
    fail(`parseAppliedDate should reject "Applied 12026-06-09", got ${JSON.stringify(cadence.parseAppliedDate('Applied 12026-06-09'))}`);
  }
  // Rejecting a malformed candidate must not swallow a valid one later in the
  // note — the scan has to continue past the bad match, not stop at it.
  if (cadence.parseAppliedDate('Applied 2026-06-091 (typo); Applied 2026-06-17 for real') === '2026-06-17') {
    pass('parseAppliedDate skips a malformed date and takes the next valid one');
  } else {
    fail(`parseAppliedDate should skip the malformed date, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-091 (typo); Applied 2026-06-17 for real'))}`);
  }
  // A date can match the token shape and still not exist. These must not be
  // returned as MEASURED application dates: parseDate() rolls them over
  // (2026-06-31 -> 2026-07-01), so an impossible date silently becomes a real
  // but wrong one and shifts the cadence by days. The honest
  // evaluation-date fallback is strictly better than a fabricated date.
  const impossibleDates = [
    ['Applied 2026-06-31', 'a 31st in a 30-day month'],
    ['Applied 2026-02-30', 'a 30th in February'],
    ['Applied 2026-02-29', 'a 29th of February in a non-leap year'],
    ['Applied 2026-13-01', 'a 13th month'],
    ['Applied 2026-00-10', 'a zero month'],
    ['Applied 2026-06-00', 'a zero day'],
  ];
  const VALIDATE = { requireValidCalendarDate: true };
  for (const [notes, label] of impossibleDates) {
    if (cadence.parseAppliedDate(notes, VALIDATE) === null) {
      pass(`parseAppliedDate rejects ${label} when calendar validation is requested (${notes})`);
    } else {
      fail(`parseAppliedDate should reject ${label}, got ${JSON.stringify(cadence.parseAppliedDate(notes, VALIDATE))} from ${JSON.stringify(notes)}`);
    }
  }
  // Validation is OPT-IN. followup-seed.mjs depends on receiving the raw
  // candidate so it can throw INVALID_DATE and make the user fix the typo;
  // filtering unconditionally would turn that loud, fixable error into a
  // silent wrong answer.
  if (cadence.parseAppliedDate('Applied 2026-06-31') === '2026-06-31') {
    pass('parseAppliedDate returns the raw candidate by default so callers can reject it loudly');
  } else {
    fail(`parseAppliedDate default mode must not swallow an impossible date, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-31'))}`);
  }
  // A real leap day must still be accepted — the validity check must not
  // over-reject.
  if (cadence.parseAppliedDate('Applied 2024-02-29', VALIDATE) === '2024-02-29') {
    pass('parseAppliedDate accepts a real leap day under validation');
  } else {
    fail(`parseAppliedDate should accept 2024-02-29, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2024-02-29', VALIDATE))}`);
  }
  // The continued-scan contract applies to calendar-invalid candidates too.
  if (cadence.parseAppliedDate('Applied 2026-06-31; corrected: Applied 2026-06-30', VALIDATE) === '2026-06-30') {
    pass('parseAppliedDate skips an impossible date and takes the next valid one');
  } else {
    fail(`parseAppliedDate should skip the impossible date, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-31; corrected: Applied 2026-06-30', VALIDATE))}`);
  }
  // isRealCalendarDate is exported so callers share one definition of validity.
  if (cadence.isRealCalendarDate('2024-02-29') && !cadence.isRealCalendarDate('2026-02-29') && !cadence.isRealCalendarDate('nope')) {
    pass('isRealCalendarDate distinguishes a real leap day from an impossible one');
  } else {
    fail('isRealCalendarDate mis-classifies a calendar date');
  }
  // Date.UTC() maps years 0-99 onto 1900-1999, so a literal ISO year below
  // 0100 would be validated against the wrong year entirely.
  if (cadence.isRealCalendarDate('0096-02-29') && !cadence.isRealCalendarDate('0097-02-29')) {
    pass('isRealCalendarDate preserves a literal ISO year below 0100');
  } else {
    fail(`isRealCalendarDate mishandles a sub-0100 year: 0096-02-29=${cadence.isRealCalendarDate('0096-02-29')} 0097-02-29=${cadence.isRealCalendarDate('0097-02-29')}`);
  }
  // And the source must degrade to the fallback, not report a fabricated date.
  {
    const r = cadence.resolveAppliedDate({ date: '2026-06-01', notes: 'Applied 2026-06-31' });
    if (r.appliedDate === '2026-06-01' && r.appDateSource === 'evaluation-date-fallback') {
      pass('resolveAppliedDate falls back when the notes date is not a real calendar date');
    } else {
      fail(`resolveAppliedDate impossible-date case got ${JSON.stringify(r)}`);
    }
  }
  if (cadence.parseAppliedDate('Reapplied 2026-06-09; applied 2026-06-17') === '2026-06-17') {
    pass('parseAppliedDate skips a "reapplied" match and takes the next valid one');
  } else {
    fail(`parseAppliedDate should skip "reapplied" and continue, got ${JSON.stringify(cadence.parseAppliedDate('Reapplied 2026-06-09; applied 2026-06-17'))}`);
  }
  // Two valid dates: the first still wins (already covered for a status date;
  // this pins it for two literal "applied" mentions).
  if (cadence.parseAppliedDate('Applied 2026-06-09, then applied 2026-07-01 to a second req') === '2026-06-09') {
    pass('parseAppliedDate keeps the first of two "applied" dates');
  } else {
    fail(`parseAppliedDate should keep the first applied date, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-09, then applied 2026-07-01 to a second req'))}`);
  }
  // Reverse ordering: a later malformed candidate must not disturb the earlier
  // valid match the scan already found.
  if (cadence.parseAppliedDate('Applied 2026-06-09; Applied 2026-06-171 (typo)') === '2026-06-09') {
    pass('parseAppliedDate keeps a valid first date despite a later malformed one');
  } else {
    fail(`parseAppliedDate should keep the valid first date, got ${JSON.stringify(cadence.parseAppliedDate('Applied 2026-06-09; Applied 2026-06-171 (typo)'))}`);
  }
  // Boundary characters that legitimately terminate a date must keep matching —
  // a boundary guard that also rejects these would break real tracker notes.
  const validTerminators = [
    ['Applied 2026-06-09', 'end of string'],
    ['Applied 2026-06-09.', 'a period'],
    ['Applied 2026-06-09; noted', 'a semicolon'],
    ['Applied 2026-06-09)', 'a closing paren'],
    ['Applied 2026-06-09\nvia Personio', 'a newline'],
  ];
  for (const [notes, label] of validTerminators) {
    if (cadence.parseAppliedDate(notes) === '2026-06-09') {
      pass(`parseAppliedDate still matches a date terminated by ${label}`);
    } else {
      fail(`parseAppliedDate should match with ${label}, got ${JSON.stringify(cadence.parseAppliedDate(notes))} from ${JSON.stringify(notes)}`);
    }
  }
  // Nullish notes must not throw (the tracker's Notes cell can be absent).
  if (cadence.parseAppliedDate(null) === null && cadence.parseAppliedDate(undefined) === null) {
    pass('parseAppliedDate returns null for nullish notes');
  } else {
    fail('parseAppliedDate should return null for null/undefined notes');
  }

  // resolveAppliedDate — reports WHICH date the cadence is measured from, so a
  // consumer can tell a real application date from the evaluation-date proxy.
  // Without it a fallback age is indistinguishable from a measured one.
  {
    const measured = cadence.resolveAppliedDate({ date: '2026-06-01', notes: 'Applied 2026-06-09 via Personio' });
    if (measured.appliedDate === '2026-06-09' && measured.appDateSource === 'notes') {
      pass('resolveAppliedDate reports source "notes" when the apply date is recorded');
    } else {
      fail(`resolveAppliedDate notes-case got ${JSON.stringify(measured)}`);
    }

    const inferred = cadence.resolveAppliedDate({ date: '2026-06-01', notes: 'On-archetype fit; no submission yet' });
    if (inferred.appliedDate === '2026-06-01' && inferred.appDateSource === 'evaluation-date-fallback') {
      pass('resolveAppliedDate flags the evaluation-date proxy as a fallback, not a measured date');
    } else {
      fail(`resolveAppliedDate fallback-case got ${JSON.stringify(inferred)}`);
    }

    const estimated = cadence.resolveAppliedDate({ date: '2026-06-01', notes: 'Applied ~2026-06-09' });
    if (estimated.appliedDate === '2026-06-09' && estimated.appDateSource === 'notes') {
      pass('resolveAppliedDate treats an estimated "~" apply date as a recorded date, not a fallback');
    } else {
      fail(`resolveAppliedDate estimated-case got ${JSON.stringify(estimated)}`);
    }

    // A malformed note must degrade to the honest fallback, not to a truncated
    // date wearing the "notes" provenance label.
    const malformed = cadence.resolveAppliedDate({ date: '2026-06-01', notes: 'Applied 2026-06-091 (typo)' });
    if (malformed.appliedDate === '2026-06-01' && malformed.appDateSource === 'evaluation-date-fallback') {
      pass('resolveAppliedDate falls back rather than trusting a truncated apply date');
    } else {
      fail(`resolveAppliedDate malformed-case got ${JSON.stringify(malformed)}`);
    }
  }

  // analyze() output contract: every emitted entry must carry appDateSource, and
  // the value must match how the date was actually obtained. The unit tests above
  // only cover the helper — this pins the field on the JSON consumers read, which
  // is where a silently-inferred age would actually do damage.
  cadenceAppDateSourceE2e: {
    // NOT realpathed, deliberately. This used to be, because followup-cadence's
    // hand-rolled CLI guard compared a realpath-resolved import.meta.url against
    // a lexical argv[1], so macOS's symlinked tmpdir silently suppressed main()
    // and yielded empty stdout. engine/lib/is-main-module.mjs canonicalizes both sides, so the workaround can go.
    //
    // Do NOT read this as coverage of that fix: whether a symlink is involved
    // at all depends on the platform's tmpdir (it is one on macOS, usually not
    // on Linux CI), so on most runs this proves nothing about an earlier change. The
    // deliberate coverage lives in tests/main-guard-convention.test.mjs, which
    // creates its own symlink. What this line buys is the absence of a
    // workaround that would otherwise outlive its reason and mislead a reader.
    const e2eTmp = mkdtempSync(join(tmpdir(), 'co-cadence-e2e-'));
    try {
      mkdirSync(join(e2eTmp, 'engine', 'lib'), { recursive: true });
      copyFileSync(join(ROOT, 'engine/followup-cadence.mjs'), join(e2eTmp, 'engine/followup-cadence.mjs'));
      copyFileSync(join(ROOT, 'engine/tracker-parse.mjs'), join(e2eTmp, 'engine/tracker-parse.mjs'));
      copyFileSync(join(ROOT, 'engine/tracker-aliases.json'), join(e2eTmp, 'engine/tracker-aliases.json'));
      // followup-cadence now derives its status aliases from templates/states.yml
      // via tracker-utils, so the fixture has to carry both — same reason
      // tracker-aliases.json is copied for tracker-parse.mjs.
      copyFileSync(join(ROOT, 'engine/tracker-utils.mjs'), join(e2eTmp, 'engine/tracker-utils.mjs'));
      // ...and tracker-utils imports the shared lock-contention helpers, so the fixture carries that import too.
      copyFileSync(join(ROOT, 'engine/pipeline-lock.mjs'), join(e2eTmp, 'engine/pipeline-lock.mjs'));
      // ...and followup-cadence resolves user-layer paths via path-resolver.mjs
      // (CALLBACK_ROOT), so the fixture carries that too.
      copyFileSync(join(ROOT, 'engine/path-resolver.mjs'), join(e2eTmp, 'engine/path-resolver.mjs'));
      // ...and followup-cadence now resolves "today" as the LOCAL calendar day
      // via engine/lib/local-today.mjs, so the fixture carries that too.
      copyFileSync(join(ROOT, 'engine', 'lib', 'local-today.mjs'), join(e2eTmp, 'engine', 'lib', 'local-today.mjs'));
      // ...and pipeline-lock.mjs runs the shared lock protocol from
      // engine/lib/dir-lock.mjs, so the fixture carries that too.
      copyFileSync(join(ROOT, 'engine', 'lib', 'dir-lock.mjs'), join(e2eTmp, 'engine', 'lib', 'dir-lock.mjs'));
      // ...and tracker-utils imports its rename retry from engine/lib/rename-retry.mjs.
      copyFileSync(join(ROOT, 'engine', 'lib', 'rename-retry.mjs'), join(e2eTmp, 'engine', 'lib', 'rename-retry.mjs'));
      copyFileSync(join(ROOT, 'engine', 'lib', 'yaml-document.mjs'), join(e2eTmp, 'engine', 'lib', 'yaml-document.mjs'));
      // ...and followup-cadence now delegates flag validation to the shared
      // engine/lib/cli-flags.mjs helper, so the fixture carries that too.
      copyFileSync(join(ROOT, 'engine', 'lib', 'cli-flags.mjs'), join(e2eTmp, 'engine', 'lib', 'cli-flags.mjs'));
      // ...and its main-guard now comes from engine/lib/is-main-module.mjs,
      // which is what lets the copy answer "am I main?" correctly from a
      // symlinked tmpdir in the first place.
      copyFileSync(join(ROOT, 'engine', 'lib', 'is-main-module.mjs'), join(e2eTmp, 'engine', 'lib', 'is-main-module.mjs'));
      // ...and it reads the apply date from status-log.tsv with funnel-velocity.mjs's
      // ledger parser, so the fixture carries that module and its imports too.
      for (const rel of ['engine/funnel-velocity.mjs', 'engine/stats.mjs', 'engine/funnel-stages.mjs', 'engine/lib/scan-history-columns.mjs', 'engine/lib/tsv-formula-escape.mjs']) {
        copyFileSync(join(ROOT, rel), join(e2eTmp, rel));
      }
      mkdirSync(join(e2eTmp, 'templates'), { recursive: true });
      copyFileSync(join(ROOT, 'templates', 'states.yml'), join(e2eTmp, 'templates', 'states.yml'));
      // The sandbox resolves js-yaml (and the rest of followup-cadence's
      // package imports) through the repo's own installed tree. linkNodeModules
      // junction-links on Windows, where a directory symlink would need
      // SeCreateSymbolicLinkPrivilege and threw EPERM on an ordinary checkout.
      // It also refuses to link blind against a tree that was never installed:
      // symlinkSync succeeds on a missing target, the dangling link killed the
      // child with ERR_MODULE_NOT_FOUND, and the catch below reported that as a
      // crash of the appDateSource contract, which is innocent. This suite is
      // meant to run on a fresh clone with only Node, so an absent tree is a
      // skip that names itself.
      const depsReason = linkNodeModules(e2eTmp);
      if (depsReason) {
        warn(`analyze() appDateSource end-to-end check skipped: ${depsReason}`);
        break cadenceAppDateSourceE2e;
      }
      mkdirSync(join(e2eTmp, 'data'), { recursive: true });
      writeFileSync(join(e2eTmp, 'data', 'applications.md'), [
        '# Applications Tracker',
        '',
        '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
        '|---|------|---------|------|-------|--------|-----|--------|-------|',
        '| 901 | 2026-06-01 | ExactCo | Head of AI | 4.5/5 | Applied | ✅ | [901](reports/901-exactco-2026-06-01.md) | Applied 2026-06-09 via Personio |',
        '| 902 | 2026-06-02 | EstimateCo | Head of AI | 4.4/5 | Applied | ✅ | [902](reports/902-estimateco-2026-06-02.md) | Applied ~2026-06-10 (date estimated) |',
        '| 903 | 2026-06-03 | FallbackCo | Head of AI | 4.3/5 | Applied | ✅ | [903](reports/903-fallbackco-2026-06-03.md) | On-archetype fit; no apply date recorded |',
        '| 904 | 2026-06-04 | TypoCo | Head of AI | 4.2/5 | Applied | ✅ | [904](reports/904-typoco-2026-06-04.md) | Applied 2026-06-091 typo in the tracker |',
        '',
      ].join('\n'), 'utf-8');

      const e2eOut = execFileSync(NODE, [join(e2eTmp, 'engine/followup-cadence.mjs')], {
        cwd: e2eTmp,
        encoding: 'utf-8',
        timeout: 30000,
        env: ownRootEnv({ CALLBACK_PROFILE: '' }),
      });
      const e2e = JSON.parse(e2eOut.trim());
      const byNum = new Map((e2e.entries || []).map(entry => [entry.num, entry]));

      const e2eCases = [
        [901, '2026-06-09', 'notes', 'an exact "Applied YYYY-MM-DD" note'],
        [902, '2026-06-10', 'notes', 'an estimated "Applied ~YYYY-MM-DD" note'],
        [903, '2026-06-03', 'evaluation-date-fallback', 'notes with no apply date'],
        [904, '2026-06-04', 'evaluation-date-fallback', 'a malformed apply date in the notes'],
      ];
      for (const [num, expectedDate, expectedSource, label] of e2eCases) {
        const entry = byNum.get(num);
        if (entry && entry.appliedDate === expectedDate && entry.appDateSource === expectedSource) {
          pass(`analyze() emits appDateSource "${expectedSource}" for ${label}`);
        } else {
          fail(`analyze() entry #${num} (${label}) got ${JSON.stringify(entry && { appliedDate: entry.appliedDate, appDateSource: entry.appDateSource })}`);
        }
      }

      const missingSource = (e2e.entries || []).filter(entry => !['notes', 'evaluation-date-fallback'].includes(entry.appDateSource));
      if ((e2e.entries || []).length === 4 && missingSource.length === 0) {
        pass('analyze() stamps every emitted entry with a known appDateSource');
      } else {
        fail(`analyze() emitted ${(e2e.entries || []).length} entries, ${missingSource.length} without a known appDateSource`);
      }
    } catch (e2eErr) {
      fail(`analyze() appDateSource end-to-end check crashed: ${e2eErr.message}`);
    } finally {
      rmSync(e2eTmp, { recursive: true, force: true });
    }
  }

  // Status normalization (strips bold + trailing date, lowercases, maps aliases)
  if (cadence.normalizeStatus('**Applied** 2026-05-01') === 'applied') {
    pass('normalizeStatus strips bold + trailing date and lowercases');
  } else {
    fail(`normalizeStatus produced ${cadence.normalizeStatus('**Applied** 2026-05-01')}`);
  }

  const cadenceTmp = mkdtempSync(join(tmpdir(), 'co-cadence-'));
  const profilePath = join(cadenceTmp, 'profile.yml');
  writeFileSync(profilePath, [
    'followup_cadence:',
    '  applied_first_days: 11',
    '  applied_subsequent_days: 5',
    '  applied_max_followups: 4',
    '  responded_initial_days: 2',
    '  responded_subsequent_days: 6',
    '  interview_thankyou_days: 3',
  ].join('\n'));

  const profileCadence = cadence.resolveCadenceConfig({ profilePath });
  if (
    profileCadence.applied_first === 11 &&
    profileCadence.applied_subsequent === 5 &&
    profileCadence.applied_max_followups === 4 &&
    profileCadence.responded_initial === 2 &&
    profileCadence.responded_subsequent === 6 &&
    profileCadence.interview_thankyou === 3
  ) {
    pass('follow-up cadence reads profile.yml overrides');
  } else {
    fail(`profile cadence override failed: ${JSON.stringify(profileCadence)}`);
  }

  const cliCadence = cadence.resolveCadenceConfig({ profilePath, appliedDays: 9 });
  if (cliCadence.applied_first === 9 && cliCadence.applied_subsequent === 5) {
    pass('follow-up cadence CLI override wins over profile applied_first');
  } else {
    fail(`CLI cadence override failed: ${JSON.stringify(cliCadence)}`);
  }

  const malformedProfile = join(cadenceTmp, 'malformed.yml');
  writeFileSync(malformedProfile, 'followup_cadence: [');
  const fallbackCadence = cadence.resolveCadenceConfig({ profilePath: malformedProfile });
  if (fallbackCadence.applied_first === cadence.DEFAULT_CADENCE.applied_first) {
    pass('follow-up cadence ignores malformed optional profile config');
  } else {
    fail(`malformed profile did not fall back to defaults: ${JSON.stringify(fallbackCadence)}`);
  }

  rmSync(cadenceTmp, { recursive: true, force: true });

  // Urgency decision tree (CADENCE defaults: applied_first=7, max_followups=2,
  // responded_initial=1, responded_subsequent=3, interview_thankyou=1).
  // For responded/interview a logged follow-up CLEARS overdue and the clock
  // restarts from the last touch.
  const urgencyCases = [
    [['applied', 7, null, 0], 'overdue', 'applied past applied_first → overdue'],
    [['applied', 3, null, 0], 'waiting', 'applied within window → waiting'],
    [['applied', 30, null, 2], 'cold', 'applied at max follow-ups → cold'],
    [['responded', 0, null, 0], 'urgent', 'responded before responded_initial → urgent'],
    [['interview', 1, null, 0], 'overdue', 'interview past thank-you window → overdue'],
    [['responded', 5, 1, 1], 'waiting', 'responded: logged follow-up clears overdue'],
    [['responded', 5, 3, 1], 'overdue', 'responded: re-overdue responded_subsequent days after last touch'],
    [['interview', 5, 0, 1], 'waiting', 'interview: logged thank-you clears overdue'],
    [['interview', 9, 4, 1], 'overdue', 'interview: re-overdue after the subsequent cadence lapses'],
  ];
  for (const [args, expected, label] of urgencyCases) {
    const got = cadence.computeUrgency(...args);
    if (got === expected) pass(`computeUrgency: ${label}`);
    else fail(`computeUrgency ${label}: expected ${expected}, got ${got}`);
  }

  // Next follow-up date scheduling
  const nextCases = [
    [['applied', '2026-05-01', null, 0], '2026-05-08', 'first applied follow-up = appDate + applied_first'],
    [['applied', '2026-05-01', null, 2], null, 'cold (max follow-ups) → null'],
    [['interview', '2026-05-01', null, 0], '2026-05-02', 'interview = appDate + interview_thankyou'],
    [['interview', '2026-05-01', '2026-05-02', 1], '2026-05-05', 'interview after thank-you = lastFollowup + responded_subsequent'],
  ];
  for (const [args, expected, label] of nextCases) {
    const got = cadence.computeNextFollowupDate(...args);
    if (got === expected) pass(`computeNextFollowupDate: ${label}`);
    else fail(`computeNextFollowupDate ${label}: expected ${expected}, got ${got}`);
  }

  // Impossible calendar dates: regex-valid strings that yield an Invalid Date
  // (TRUTHY!) used to crash addDays().toISOString() and kill the whole analysis
  // over one bad row — parseDate must reject them and the scheduler must degrade.
  if (cadence.parseDate('2026-13-45') === null && cadence.parseDate('2026-02-31') === null) {
    pass('parseDate rejects impossible calendar dates (2026-13-45, 2026-02-31)');
  } else {
    fail('parseDate should reject impossible calendar dates');
  }
  let impossibleCrashed = false;
  let impossibleResult;
  try {
    impossibleResult = cadence.computeNextFollowupDate('applied', '2026-05-01', '2026-13-45', 1);
  } catch {
    impossibleCrashed = true;
  }
  if (!impossibleCrashed && impossibleResult === null) {
    pass('computeNextFollowupDate degrades to null on an impossible logged date (no crash)');
  } else {
    fail(`computeNextFollowupDate on impossible date: crashed=${impossibleCrashed}, result=${JSON.stringify(impossibleResult)}`);
  }

  // parseFollowupsContent — both log formats coexist in data/follow-ups.md:
  // table rows (canonical) and legacy web bullets `- YYYY-MM-DD · #NUM Co — note`.
  const mixedLog = [
    '# Follow-ups',
    '',
    '| num | appNum | date | company | role | channel | contact | notes |',
    '|---|---|---|---|---|---|---|---|',
    '| 1 | 42 | 2026-06-20 | Acme | Platform Lead | Email | jane@acme.com | Pinged recruiter |',
    '- 2026-07-02 · #68 Intelix.AI (client TBD -- Global FS) — Followed up',
    '- 2026-07-01 · #42 Acme',
    '- 2026-06-30 · Orphan Co — no app number, must be skipped',
    'random prose line, also skipped',
  ].join('\n');
  const parsedLog = cadence.parseFollowupsContent(mixedLog);
  if (parsedLog.length === 3) {
    pass('parseFollowupsContent reads table rows + attributable bullets, skips the rest');
  } else {
    fail(`parseFollowupsContent expected 3 entries, got ${parsedLog.length}: ${JSON.stringify(parsedLog)}`);
  }
  const tableRow = parsedLog.find(f => f.num === 1);
  if (tableRow && tableRow.appNum === 42 && tableRow.channel === 'Email' && tableRow.contact === 'jane@acme.com') {
    pass('parseFollowupsContent keeps full fidelity for table rows');
  } else {
    fail(`table row parsed wrong: ${JSON.stringify(tableRow)}`);
  }
  const bullet = parsedLog.find(f => f.appNum === 68);
  if (bullet && bullet.num === null && bullet.date === '2026-07-02' &&
      bullet.company === 'Intelix.AI (client TBD -- Global FS)' &&
      bullet.channel === 'Other' && bullet.notes === 'Followed up') {
    pass('parseFollowupsContent maps bullets to channel Other with company + note split on em-dash');
  } else {
    fail(`bullet parsed wrong: ${JSON.stringify(bullet)}`);
  }
  const noteless = parsedLog.find(f => f.appNum === 42 && f.num === null);
  if (noteless && noteless.date === '2026-07-01' && noteless.company === 'Acme' && noteless.notes === '') {
    pass('parseFollowupsContent accepts a bullet without the trailing — note');
  } else {
    fail(`noteless bullet parsed wrong: ${JSON.stringify(noteless)}`);
  }

  // Next-date overrides (pins): `- next #N YYYY-MM-DD (set YYYY-MM-DD)` lines
  // pin an app's next follow-up date until a follow-up logged after the pin
  // resumes the cadence. Last pin per app wins; impossible dates are ignored.
  const pinContent = [
    '| 1 | 42 | 2026-06-20 | Acme | Lead | Email |  | ping |',
    '- next #42 2026-07-10 (set 2026-07-01)',
    '- next #7 2026-07-04',
    '- next #42 2026-07-12 (set 2026-07-02)',
    '- next #9 2026-13-45 (set 2026-07-01)',
  ].join('\n');
  const pins = cadence.parseNextOverrides(pinContent);
  const pin42 = pins.get(42);
  if (pin42 && pin42.date === '2026-07-12' && pin42.setDate === '2026-07-02') {
    pass('parseNextOverrides: last pin per application wins');
  } else {
    fail(`pin #42 parsed wrong: ${JSON.stringify(pin42)}`);
  }
  const pin7 = pins.get(7);
  if (pin7 && pin7.date === '2026-07-04' && pin7.setDate === '2026-07-04' && !pins.has(9)) {
    pass('parseNextOverrides: missing set-date defaults to pin date; impossible dates ignored');
  } else {
    fail(`pin defaults/impossible handling wrong: ${JSON.stringify([pin7, pins.has(9)])}`);
  }
  if (cadence.parseFollowupsContent(pinContent).length === 1) {
    pass('pin lines are NOT counted as follow-ups');
  } else {
    fail('pin lines leaked into parseFollowupsContent');
  }
  const pinCases = [
    [[pin42, null], '2026-07-12', 'active with no follow-ups logged'],
    [[pin42, '2026-07-01'], '2026-07-12', 'active when the last touch predates the pin'],
    [[pin42, '2026-07-02'], '2026-07-12', 'same-day tie favors the pin (log-then-pin flow)'],
    [[pin42, '2026-07-03'], null, 'a follow-up logged after the pin resumes the cadence'],
    [[undefined, '2026-07-03'], null, 'no pin → null'],
  ];
  for (const [args, expected, label] of pinCases) {
    const got = cadence.resolveNextOverride(...args);
    if (got === expected) pass(`resolveNextOverride: ${label}`);
    else fail(`resolveNextOverride ${label}: expected ${expected}, got ${got}`);
  }

  // A pin may carry a trailing `— note` explaining why the date moved. Hand
  // written pins nearly always do. Anchoring the pattern right after `(set …)`
  // made those pins silently unparseable, which is the dangerous direction:
  // the deferral disappears and the row reports overdue again.
  // All three dash characters the pattern accepts are covered: em dash (what
  // this project's own docs and logs use), ASCII hyphen (what a plain-text
  // editor produces), and en dash (what macOS substitution silently turns a
  // hyphen into). The en-dash case is the one most likely to appear without
  // the author intending it, so an untested branch there is the easiest
  // regression to ship.
  const annotatedPins = cadence.parseNextOverrides([
    '- next #50 2026-08-11 (set 2026-08-04) — messaged 2026-08-04, give it a week',
    '- next #51 2026-08-11 (set 2026-08-04) - ascii hyphen note',
    '- next #52 2026-08-11 — note with no set-date',
    '- next #53 2026-08-11 (set 2026-08-04) – en-dash note',
  ].join('\n'));
  if (annotatedPins.get(50)?.date === '2026-08-11' && annotatedPins.get(50)?.setDate === '2026-08-04') {
    pass('parseNextOverrides: em-dash annotated pin still parses');
  } else {
    fail(`annotated pin dropped: ${JSON.stringify(annotatedPins.get(50))}`);
  }
  if (annotatedPins.get(51)?.date === '2026-08-11' && annotatedPins.get(52)?.setDate === '2026-08-11') {
    pass('parseNextOverrides: hyphen notes and annotated set-less pins parse');
  } else {
    fail(`annotated pin variants wrong: ${JSON.stringify([annotatedPins.get(51), annotatedPins.get(52)])}`);
  }
  if (annotatedPins.get(53)?.date === '2026-08-11' && annotatedPins.get(53)?.setDate === '2026-08-04') {
    pass('parseNextOverrides: en-dash annotated pin parses');
  } else {
    fail(`en-dash annotated pin dropped: ${JSON.stringify(annotatedPins.get(53))}`);
  }

  // Retire directives: `- cleared #N YYYY-MM-DD — reason` drops one
  // application out of the cadence without closing the application.
  const clearedContent = [
    '| 1 | 60 | 2026-07-20 | Acme | Lead | Email |  | ping |',
    '- cleared #60 2026-08-04 — no contact on file',
    '- cleared #61 2026-08-01',
    '- cleared #61 2026-08-04 — last directive wins',
    '- cleared #62 2026-13-45 — impossible date',
  ].join('\n');
  const clearedMap = cadence.parseClearedDirectives(clearedContent);
  if (clearedMap.get(60)?.setDate === '2026-08-04' && clearedMap.get(61)?.setDate === '2026-08-04' && !clearedMap.has(62)) {
    pass('parseClearedDirectives: last directive wins; impossible dates ignored');
  } else {
    fail(`cleared parsed wrong: ${JSON.stringify([...clearedMap])}`);
  }
  if (cadence.parseFollowupsContent(clearedContent).length === 1) {
    pass('cleared lines are NOT counted as follow-ups');
  } else {
    fail('cleared lines leaked into parseFollowupsContent');
  }
  const cleared60 = clearedMap.get(60);
  const retireCases = [
    [[cleared60, null], true, 'retired with no follow-ups logged'],
    [[cleared60, '2026-08-01'], true, 'stays retired when the last touch predates it'],
    [[cleared60, '2026-08-04'], true, 'same-day tie favors the retirement'],
    [[cleared60, '2026-08-05'], false, 'a follow-up logged after it revives the cadence'],
    [[undefined, '2026-08-05'], false, 'no directive → not retired'],
  ];
  for (const [args, expected, label] of retireCases) {
    const got = cadence.isRetired(...args);
    if (got === expected) pass(`isRetired: ${label}`);
    else fail(`isRetired ${label}: expected ${expected}, got ${got}`);
  }

  // End to end: a retired row leaves `entries` and stops counting as
  // actionable, but is still counted so the retirement stays visible.
  const retireTracker = [
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|---|---|---|---|---|---|---|---|',
    '| 70 | 2026-06-01 | Acme | Lead | 4.0/5 | Applied | ✅ | [70](reports/70.md) | Applied 2026-06-01 |',
    '| 71 | 2026-06-01 | Beta | Lead | 4.0/5 | Applied | ✅ | [71](reports/71.md) | Applied 2026-06-01 |',
  ].join('\n');
  const before = cadence.analyzeFromContent(retireTracker, '');
  const after = cadence.analyzeFromContent(retireTracker, '- cleared #70 2026-08-04 — no channel');
  if (before.metadata.actionable === 2 && after.metadata.actionable === 1 &&
      after.metadata.retired === 1 && !after.entries.some(e => e.num === 70)) {
    pass('analyzeFromContent: retired application leaves entries and actionable count');
  } else {
    fail(`retire integration wrong: ${JSON.stringify([before.metadata, after.metadata])}`);
  }
} catch (e) {
  fail(`follow-up cadence module crashed: ${e.message}`);
}

// ── 12. TRACKER REPORT LINK NORMALIZATION ────────────────

console.log('\n12. Tracker report-link normalization');

try {
  const { normalizeReportLink } = await import(pathToFileURL(join(ROOT, 'engine/tracker-links.mjs')).href);
  const repo = '/repo';
  const dataDir = join(repo, 'data');

  // data/ layout: root-relative TSV link → ../reports/...
  const fromTsv = normalizeReportLink('[12](reports/012-acme-2026-01-04.md)', dataDir, repo);
  if (fromTsv === '[12](../reports/012-acme-2026-01-04.md)') {
    pass('data/ layout: root-relative link rewritten to ../reports/...');
  } else {
    fail(`data/ layout normalization wrong: ${fromTsv}`);
  }

  // Idempotent: re-running on an already-normalized link must not double-prefix
  const twice = normalizeReportLink(fromTsv, dataDir, repo);
  if (twice === fromTsv) {
    pass('normalization is idempotent (no double-prefix on re-run)');
  } else {
    fail(`normalization not idempotent: ${twice}`);
  }

  // Root layout: tracker at repo root → link stays reports/...
  const atRoot = normalizeReportLink('[12](reports/012-acme-2026-01-04.md)', repo, repo);
  if (atRoot === '[12](reports/012-acme-2026-01-04.md)') {
    pass('root layout: link stays root-relative reports/...');
  } else {
    fail(`root layout normalization wrong: ${atRoot}`);
  }

  // Non-report links are left untouched — including external URLs that happen
  // to contain an embedded "/reports/" segment (must not be rewritten).
  const other = normalizeReportLink('[site](https://example.com/reports/foo.md)', dataDir, repo);
  if (other === '[site](https://example.com/reports/foo.md)') {
    pass('non-report links (incl. URLs with embedded /reports/) are left untouched');
  } else {
    fail(`non-report link altered: ${other}`);
  }

  const pipelineProcessed = normalizeReportLink('[12](reports/012-acme-2026-01-04.md)', join(repo, 'data'), repo);
  if (pipelineProcessed === '[12](../reports/012-acme-2026-01-04.md)') {
    pass('pipeline processed links are relative to data/pipeline.md');
  } else {
    fail(`pipeline processed link normalization wrong: ${pipelineProcessed}`);
  }

  // End-to-end migration against a fictional fixture tracker (no personal data)
  const tmpDir = mkdtempSync(join(tmpdir(), 'callback-migrate-'));
  try {
    mkdirSync(join(tmpDir, 'data'));
    mkdirSync(join(tmpDir, 'reports'));
    writeFileSync(join(tmpDir, 'reports', '012-acme-2026-01-04.md'), '# fixture\n');
    const tracker = join(tmpDir, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 12 | 2026-01-04 | Acme | Engineer | 4.2/5 | Evaluated | ✅ | [12](reports/012-acme-2026-01-04.md) | ok |\n');

    // Migrate by pointing the script at the fixture tracker via env override.
    run(NODE, ['engine/merge-tracker.mjs', '--migrate'], { env: { ...process.env, CALLBACK_TRACKER: tracker } });
    const after = readFileSync(tracker, 'utf-8');
    if (after.includes('[12](../reports/012-acme-2026-01-04.md)')) {
      pass('migration rewrites fixture tracker links to ../reports/...');
    } else {
      fail('migration did not rewrite fixture tracker link');
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const { resolveReportPath } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const followupTmp = mkdtempSync(join(tmpdir(), 'callback-followup-link-'));
  try {
    mkdirSync(join(followupTmp, 'data'), { recursive: true });
    mkdirSync(join(followupTmp, 'reports'), { recursive: true });
    const reportFile = join(followupTmp, 'reports', '012-acme-2026-01-04.md');
    writeFileSync(reportFile, '# fixture\n');
    const appsFile = join(followupTmp, 'data', 'applications.md');
    const resolved = resolveReportPath('[12](../reports/012-acme-2026-01-04.md)', appsFile, followupTmp);
    if (resolved === 'reports/012-acme-2026-01-04.md') {
      pass('follow-up reportPath is repo-root relative for data/ tracker links');
    } else {
      fail(`follow-up reportPath wrong: ${resolved}`);
    }
    const escaped = resolveReportPath('[99](../../outside.md)', appsFile, followupTmp);
    if (escaped === null) {
      pass('follow-up reportPath rejects links outside reports/');
    } else {
      fail(`follow-up reportPath allowed escaped link: ${escaped}`);
    }
  } finally {
    rmSync(followupTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`tracker-link normalization tests crashed: ${e.message}`);
}

// ── SHARED ROLE MATCHER ───────────
// A weak matcher collapsed sibling roles at the same company when they shared
// generic title words such as "Full Stack Engineer". Every reader shares one now.
console.log('\n🧪 Testing shared role matcher...');
try {
  const { roleFuzzyMatch, roleTokens } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);

  if (!roleFuzzyMatch('Full Stack Engineer, Foundation', 'Full Stack Engineer, Guarded Releases')) {
    pass('role matcher keeps Full Stack Engineer sibling teams distinct');
  } else {
    fail('role matcher still collapses distinct Full Stack Engineer sibling teams');
  }

  if (!roleFuzzyMatch('Staff Software Engineer, API', 'Staff Software Engineer, SDK')) {
    pass('role matcher keeps short-acronym sibling teams distinct');
  } else {
    fail('role matcher collapsed API and SDK sibling teams');
  }

  if (roleFuzzyMatch('Staff Software Engineer, API', 'Staff Software Engineer, API Platform')) {
    pass('role matcher still uses short specialty acronyms for true overlaps');
  } else {
    fail('role matcher ignored a real short-acronym overlap');
  }

  // 'product' is a baseline token: "ai" is dropped by the tokenizer (2-letter,
  // not in SHORT_SPECIALTY), so without this these titles collapse to
  // [product, manager] and merge-tracker skips one as a false duplicate.
  if (!roleFuzzyMatch('Product Manager - Marketplace', 'Product Manager - AI')) {
    pass('role matcher keeps Product Manager sibling specialties distinct');
  } else {
    fail('role matcher collapsed Product Manager - Marketplace into Product Manager - AI');
  }

  if (roleFuzzyMatch('Product Manager - Marketplace', 'Product Manager - Marketplace')) {
    pass('role matcher still matches identical Product Manager titles');
  } else {
    fail('role matcher rejected an identical Product Manager title');
  }

  // A generic base title (no suffix of its own) shares every one of its tokens
  // with a specialized sibling, so the shared tokens alone used to cross the
  // Jaccard threshold — even though the sibling's extra word is exactly the
  // signal that these are two different, separately-postable openings.
  if (!roleFuzzyMatch('Senior Analytics Engineer', 'Senior Analytics Engineer, People Analytics')) {
    pass('role matcher keeps a base title distinct from its specialized-suffix sibling');
  } else {
    fail('role matcher collapsed a base title into its specialized-suffix sibling');
  }

  // A true repost of the same base title must still match.
  if (roleFuzzyMatch('Senior Analytics Engineer', 'Senior Analytics Engineer')) {
    pass('role matcher still matches an exact-title repost');
  } else {
    fail('role matcher rejected an exact-title repost');
  }

  // Seniority omitted on one side is not a specialization suffix — still a repost.
  if (roleFuzzyMatch('Data Engineer', 'Senior Data Engineer')) {
    pass('role matcher still matches when seniority is only stated on one side');
  } else {
    fail('role matcher rejected a repost that only adds a seniority word');
  }

  // A sub-baseline qualifier on ONE side is a level disagreement, not a loose
  // rewrite: the tokenizer drops seniority words as stopwords, so these pairs
  // otherwise tokenize identically and scored a perfect Jaccard ratio, silently
  // collapsing two genuinely different requisitions.
  for (const [lower, bare] of [
    ['Associate Product Manager, TeamName', 'Product Manager, TeamName'],
    ['Junior Product Manager, TeamName', 'Product Manager, TeamName'],
    ['Entry Level Data Engineer', 'Data Engineer'],
  ]) {
    if (!roleFuzzyMatch(lower, bare)) {
      pass(`role matcher keeps "${lower}" distinct from the bare title`);
    } else {
      fail(`role matcher collapsed "${lower}" into the bare title "${bare}"`);
    }
  }

  // Direction must not matter — the lone qualifier can be on either side.
  if (!roleFuzzyMatch('Product Manager, TeamName', 'Associate Product Manager, TeamName')) {
    pass('role matcher applies the sub-baseline gate in both argument orders');
  } else {
    fail('role matcher only applied the sub-baseline gate in one argument order');
  }

  // Both sides sub-baseline at the same level is still the same opening.
  if (roleFuzzyMatch('Associate Product Manager, TeamName', 'Associate Product Manager, TeamName')) {
    pass('role matcher still matches two same-level Associate reposts');
  } else {
    fail('role matcher rejected a genuine Associate-level repost');
  }

  // A repost annotation is tracking metadata, not a specialization — must still match.
  if (roleFuzzyMatch('Learning Development Designer III', 'Learning Development Designer III (Repost)')) {
    pass('role matcher does not treat a "(Repost)" annotation as a specialization marker');
  } else {
    fail('role matcher wrongly treated a "(Repost)" annotation as a distinct sibling role');
  }

  // "Member of Technical Staff" is a boilerplate level-prefix used by several
  // companies for senior IC titles. Without stripping it, "member" and
  // "technical" leaked through as apparently-discriminating tokens and made two
  // genuinely different roles register as a fuzzy-match false positive.
  if (!roleFuzzyMatch('Member of Technical Staff, Connector Platform', 'Member of Technical Staff, Backend Platform')) {
    pass('role matcher keeps distinct "Member of Technical Staff" sibling roles apart');
  } else {
    fail('role matcher collapsed distinct "Member of Technical Staff" sibling roles');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Connector Platform', 'Member of Technical Staff, Connector Platform')) {
    pass('role matcher still matches an exact "Member of Technical Staff" repost');
  } else {
    fail('role matcher rejected an exact "Member of Technical Staff" repost');
  }

  // The MTS fix strips the literal "member of technical staff" phrase, not a
  // blanket stopword on "member"/"technical" — those words must keep their
  // normal discriminating role in titles where the phrase is not present.
  if (!roleFuzzyMatch('Technical Writer, API Docs', 'Technical Writer, Onboarding Guides')) {
    pass('role matcher still treats "technical" as discriminating outside the MTS phrase');
  } else {
    fail('role matcher over-stripped "technical" outside the MTS phrase');
  }

  // A blanket "technical" stopword would also break real reposts: stripped from
  // both sides here, only "recruiter" is left, which alone cannot clear the
  // 2-token overlap minimum. Phrase-aware stripping keeps "technical" as a
  // normal contributing token outside the MTS phrase, so the repost still matches.
  if (roleFuzzyMatch('Senior Technical Recruiter, EMEA', 'Technical Recruiter, EMEA')) {
    pass('role matcher still matches a real repost that happens to contain "technical"');
  } else {
    fail('role matcher rejected a real repost because "technical" was over-stripped');
  }

  // Stripping the MTS phrase can leave 0-1 tokens for a bare or short-suffix
  // title, which would otherwise fall short of the 2-token overlap minimum —
  // even for an exact repost of itself. The exact-match fast path in
  // roleFuzzyMatch guards this regardless of tokenization.
  if (roleFuzzyMatch('Member of Technical Staff', 'Member of Technical Staff')) {
    pass('role matcher matches a bare "Member of Technical Staff" exact repost');
  } else {
    fail('role matcher rejected a bare "Member of Technical Staff" exact repost');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Backend', 'Member of Technical Staff, Backend')) {
    pass('role matcher matches an exact repost of a short-suffix MTS title');
  } else {
    fail('role matcher rejected an exact repost of a short-suffix MTS title');
  }

  // A non-identical repost (different punctuation) with a genuinely
  // discriminating one-word suffix still needs 2+ tokens to clear the
  // overlap minimum — the "engineer" filler (a BASELINE_TOKENS entry) pads
  // that count without ever being the sole reason two titles match.
  if (roleFuzzyMatch('Member of Technical Staff, Connector', 'Member of Technical Staff - Connector')) {
    pass('role matcher matches a punctuation-variant repost of a short-suffix MTS title');
  } else {
    fail('role matcher rejected a punctuation-variant repost of a short-suffix MTS title');
  }

  if (roleFuzzyMatch('Member of Technical Staff, Connector', 'Member of Technical Staff, Backend')) {
    fail('role matcher collapsed distinct one-word-suffix MTS roles via the "engineer" filler');
  } else {
    pass('role matcher keeps distinct one-word-suffix MTS roles apart despite the "engineer" filler');
  }

  // Slashed short acronyms used to vanish in tokenization ("(CI/CD)" → "ci cd"
  // → both dropped by the length filter), so a sibling req whose ONLY
  // distinguishing qualifier is a slashed acronym tokenized identically to the
  // bare title — the subset guard never saw an extra token — and
  // merge-tracker overwrote the Applied row's title/score/report.
  if (!roleFuzzyMatch(
    'Senior Software Engineer, Infrastructure',
    'Senior Software Engineer, Infrastructure (CI/CD)'
  )) {
    pass('role matcher keeps a slash-acronym-qualified sibling req distinct');
  } else {
    fail('role matcher still collapses sibling reqs whose only qualifier is a slashed acronym');
  }

  if (roleFuzzyMatch(
    'Senior Software Engineer, Infrastructure (CI/CD)',
    'Senior Software Engineer, Infrastructure CI/CD'
  )) {
    pass('role matcher still matches the same slash-acronym role across punctuation variants');
  } else {
    fail('role matcher stopped matching identical slash-acronym roles');
  }

  // Accented Latin titles used to split at the accent instead of folding it, so
  // "Sênior" tokenized to ["s", "nior"]: "s" fell to the length filter and
  // "nior" survived as a phantom token that is in no stopword list. Every
  // downstream rule then misfired at once.
  // Assert the whole token list, not just the absence of "nior": a fix that
  // merely deleted non-ASCII would still leave a phantom ("snior") and pass a
  // negative check.
  const accentTokens = roleTokens('Software Engineer Node.js Sênior');
  const plainTokens = roleTokens('Software Engineer Node.js Senior');
  if (JSON.stringify(accentTokens) === JSON.stringify(plainTokens)) {
    pass('role tokenizer folds accents onto the plain-ASCII token list');
  } else {
    fail(`accented title tokenized differently from its plain spelling: ${JSON.stringify(accentTokens)} vs ${JSON.stringify(plainTokens)}`);
  }

  // Folding must delete combining marks only. Standalone characters such as
  // "·" are separators in a title; deleting them would glue two words into a
  // single token and turn a real repost into a duplicate row.
  const separatorTokens = roleTokens('Backend Engineer·Payments');
  if (separatorTokens.includes('payments') && !separatorTokens.some(w => w.includes('engineerpayments'))) {
    pass('accent folding leaves standalone separator characters splitting words');
  } else {
    fail(`accent folding swallowed a separator character: ${JSON.stringify(separatorTokens)}`);
  }

  // The phantom token is shared by every accented title, so it acted as a
  // discriminating overlap and pushed two unrelated roles past the Jaccard
  // threshold — exactly what the baseline-token guard exists to prevent.
  if (!roleFuzzyMatch('Software Engineer Node.js Sênior', 'Software Engineer Flutter Sênior')) {
    pass('role matcher keeps accented sibling roles distinct');
  } else {
    fail('role matcher collapsed two accented sibling roles via the phantom accent token');
  }

  // Worse than a generic collision: "Sênior" and "Júnior" both reduce to the
  // same "nior" phantom, so opposite seniority levels matched each other while
  // the seniority-disagreement gate saw no seniority token at all.
  if (!roleFuzzyMatch('Engenheiro de Dados Sênior', 'Engenheiro de Dados Júnior')) {
    pass('role matcher keeps accented Sênior and Júnior requisitions distinct');
  } else {
    fail('role matcher merged an accented Sênior req into an accented Júnior req');
  }

  // The same defect also caused false negatives: a genuine repost written once
  // with the accent and once without tokenized differently and never matched.
  if (roleFuzzyMatch('Engenheiro de Software Sênior, Pagamentos', 'Engenheiro de Software Senior, Pagamentos')) {
    pass('role matcher matches a repost across accented and unaccented spellings');
  } else {
    fail('role matcher missed a repost that differs only by an accent');
  }

  // Folding must not over-merge: accented specialty words have to survive as
  // their own distinct tokens, not collapse into one another.
  if (!roleFuzzyMatch('Ingeniero de Software Sênior, Búsqueda', 'Ingeniero de Software Sênior, Pagos')) {
    pass('role matcher keeps accented specialty suffixes distinct after folding');
  } else {
    fail('accent folding collapsed two distinct accented specialty suffixes');
  }

  // Folding is what lets the seniority gate see an accented qualifier at all.
  // Before it, "Sênior"/"Júnior" both reduced to the same "nior" phantom, which
  // survived as a non-baseline token on the qualified side only — so the
  // specialization-marker rule (strict subset + extra non-baseline word) fired
  // and returned false for BOTH. The gate itself never ran: extractSeniorities
  // saw no seniority token either way. That produced a right answer for the
  // wrong reason on "Júnior" and a plain false negative on "Sênior".
  //
  // After folding, the two cases separate on their actual meaning (an earlier change's
  // SUB_BASELINE_SENIORITY rule): "senior" is routinely added or dropped
  // between reposts of one req, while "junior" marks a genuinely lower-level
  // req with its own scope and req ID.
  if (roleFuzzyMatch('Sênior Product Manager, Marketplace', 'Product Manager, Marketplace')) {
    pass('accent folding lets a lone accented "Sênior" be read as the same req');
  } else {
    fail('accented "Sênior" still blocked a repost of the same requisition');
  }

  if (!roleFuzzyMatch('Júnior Product Manager, Marketplace', 'Product Manager, Marketplace')) {
    pass('accent folding routes a lone accented "Júnior" through the sub-baseline gate');
  } else {
    fail('accented "Júnior" collapsed a sub-baseline req into the bare title');
  }

} catch (e) {
  fail(`shared role matcher tests crashed: ${e.message}`);
}

// rebuildRow() is now shared from tracker-utils.mjs (extracted from the two
// copies introduced earlier). Unit-test the helper contract directly.
console.log('\n🧪 Testing shared tracker-utils rebuildRow()...');
try {
  const { rebuildRow } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);
  const cellsOf = (line) => line.split('|').map(s => s.trim());

  // Trailing-pipe row → unchanged round-trip.
  const withPipe = '| 5 | 2026-02-01 | Acme | Eng | 4.0/5 | Applied | ❌ | [5](r.md) | note |';
  if (rebuildRow(cellsOf(withPipe)) === withPipe) {
    pass('rebuildRow round-trips a row that already has a trailing pipe');
  } else {
    fail(`rebuildRow changed a trailing-pipe row: "${rebuildRow(cellsOf(withPipe))}"`);
  }

  // No-trailing-pipe row → last cell (notes) preserved, trailing pipe added.
  const noPipe = '| 5 | 2026-02-01 | Acme | Eng | 4.0/5 | Applied | ❌ | [5](r.md) | keepme';
  const rebuilt = rebuildRow(cellsOf(noPipe));
  if (rebuilt.includes('keepme') && rebuilt.endsWith('|')) {
    pass('rebuildRow preserves the notes cell on a row without a trailing pipe');
  } else {
    fail(`rebuildRow dropped notes on no-trailing-pipe row: "${rebuilt}"`);
  }

  // Extra column (e.g. a custom Location) → every cell preserved.
  const extra = '| 5 | 2026-02-01 | Acme | Eng | Berlin | 4.0/5 | Applied | ❌ | [5](r.md) | note |';
  const rebuiltExtra = rebuildRow(cellsOf(extra));
  if (rebuiltExtra === extra && rebuiltExtra.includes('Berlin')) {
    pass('rebuildRow preserves extra columns (custom Location)');
  } else {
    fail(`rebuildRow mangled an extra-column row: "${rebuiltExtra}"`);
  }
} catch (e) {
  fail(`tracker-utils rebuildRow unit test crashed: ${e.message}`);
}

// Mapping columns by header name lived only in merge-tracker; followup-cadence,
// analyze-patterns still parsed by fixed index, so an inserted
// Location column mis-parsed (Location read as Score, etc.). The logic is now shared
// in tracker-parse.mjs and all four readers use it.
console.log('\n🧪 Testing shared tracker-parse column mapping...');
try {
  const { resolveColumns, parseTrackerRow, LEGACY_COLMAP } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  const withLocation = [
    '| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|----------|-------|--------|-----|--------|-------|',
    '| 7 | 2026-06-28 | Acme | Eng | Berlin | 4.5/5 | Applied | ✅ | [7](r.md) | keep |',
  ];
  const cmLoc = resolveColumns(withLocation);
  const rowLoc = parseTrackerRow(withLocation[2], cmLoc);
  if (rowLoc && rowLoc.score === '4.5/5' && rowLoc.status === 'Applied' && rowLoc.location === 'Berlin') {
    pass('tracker-parse maps columns by header — inserted Location column does not shift Score/Status');
  } else {
    fail(`tracker-parse mis-parsed a Location-column row: ${JSON.stringify(rowLoc)}`);
  }

  const legacy = [
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    '| 8 | 2026-06-28 | Beta | PM | 3.0/5 | Evaluated | ❌ | [8](r.md) | n |',
  ];
  const rowLeg = parseTrackerRow(legacy[2], resolveColumns(legacy));
  if (rowLeg && rowLeg.score === '3.0/5' && rowLeg.status === 'Evaluated' && rowLeg.location === undefined) {
    pass('tracker-parse still parses the legacy fixed layout correctly');
  } else {
    fail(`tracker-parse broke the legacy layout: ${JSON.stringify(rowLeg)}`);
  }

  // No header row → falls back to legacy map; header/separator/stray rows → null.
  if (resolveColumns(['| 9 | … |']) === LEGACY_COLMAP &&
      parseTrackerRow(legacy[0], LEGACY_COLMAP) === null &&
      parseTrackerRow(legacy[1], LEGACY_COLMAP) === null &&
      parseTrackerRow('not a table row', LEGACY_COLMAP) === null) {
    pass('tracker-parse falls back to legacy map and rejects header/separator/non-rows');
  } else {
    fail('tracker-parse fallback / non-row rejection wrong');
  }
} catch (e) {
  fail(`tracker-parse unit test crashed: ${e.message}`);
}

// An earlier change "Apply to #13" is ambiguous: report numbers and tracker row numbers
// diverge, and mapping company ↔ report# ↔ tracker# ↔ PDF used to require
// opening three files. find.mjs resolves a report#, tracker#, or company/role
// fragment to the full pipeline identity in one read-only lookup.
console.log('\n🧪 Testing find.mjs pipeline identity lookup...');
try {
  const { parseTrackerRows, parsePdfIndex, findMatches } = await import(pathToFileURL(join(ROOT, 'engine/find.mjs')).href);

  // Tracker# and report# intentionally diverge: row 3 carries report 12, and a
  // different row is numbered 12 — the exact friction the tool exists to solve.
  const rows = parseTrackerRows([
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|------|---------|------|-------|--------|-----|--------|-------|',
    '| 3 | 2026-06-01 | Acme Labs | Platform Engineer | 4.2/5 | **Applied** (2026-06-02) | ✅ | [12](reports/012-acme-labs-2026-06-01.md) | strong fit |',
    '| 12 | 2026-06-10 | Globex | Data Engineer | 3.8/5 | Evaluated | ❌ | [15](reports/015-globex-2026-06-10.md) | — |',
  ].join('\n'));
  const pdfIndex = parsePdfIndex(
    '# report\tpdf\thtml\tformat\tdate — written by generate-pdf.mjs, do not edit\n' +
    '012\toutput/cv-acme-labs.pdf\toutput/cv-acme-labs.html\tats\t2026-06-01\n');

  const byTracker = findMatches(rows, '3', pdfIndex);
  if (byTracker.length === 1 && byTracker[0].company === 'Acme Labs' &&
      byTracker[0].trackerNum === 3 && byTracker[0].reportNum === '12' &&
      byTracker[0].reportPath === 'reports/012-acme-labs-2026-06-01.md' &&
      byTracker[0].status === 'Applied' &&
      byTracker[0].pdfPath === 'output/cv-acme-labs.pdf') {
    pass('find.mjs resolves a tracker# to company, report#, canonical status, and PDF path');
  } else {
    fail(`find.mjs tracker# lookup wrong: ${JSON.stringify(byTracker)}`);
  }

  // "12" is both Acme's report# and Globex's tracker# — both rows must surface
  // (with the zero-padded "012" report-link form treated as the same number).
  const ambiguous = findMatches(rows, '012', pdfIndex);
  const companies = ambiguous.map(m => m.company).sort();
  if (ambiguous.length === 2 && companies[0] === 'Acme Labs' && companies[1] === 'Globex') {
    pass('find.mjs surfaces report#/tracker# collisions as multiple matches (zero-pad normalized)');
  } else {
    fail(`find.mjs numeric collision lookup wrong: ${JSON.stringify(ambiguous)}`);
  }

  const byFragment = findMatches(rows, 'acme', pdfIndex);
  if (byFragment.length === 1 && byFragment[0].company === 'Acme Labs') {
    pass('find.mjs matches a case-insensitive company fragment');
  } else {
    fail(`find.mjs company fragment lookup wrong: ${JSON.stringify(byFragment)}`);
  }

  // Fuzzy multi-word lookup reuses role-matcher.mjs (stopwords like "remote"
  // dropped) instead of reinventing matching.
  const byFuzzy = findMatches(rows, 'remote data engineer', pdfIndex);
  if (byFuzzy.length === 1 && byFuzzy[0].company === 'Globex' && byFuzzy[0].pdfPath === null) {
    pass('find.mjs fuzzy-matches a role phrase via role-matcher and reports a missing PDF');
  } else {
    fail(`find.mjs fuzzy role lookup wrong: ${JSON.stringify(byFuzzy)}`);
  }

  if (findMatches(rows, 'no-such-company', pdfIndex).length === 0) {
    pass('find.mjs returns zero matches cleanly for an unknown query');
  } else {
    fail('find.mjs matched a query that exists nowhere in the tracker');
  }
} catch (e) {
  fail(`find.mjs unit test crashed: ${e.message}`);
}

// ── MERGE-TRACKER FUZZY DEDUP ──────────────
// roleFuzzyMatch over-matched whenever the token overlap dominated the
// SMALLER side: two distinct roles sharing a long prefix ("Full-Stack
// Engineer 5, AI Insights & Visualizations" vs "Full Stack Engineer 5, Ads
// Reporting") or a brand token ("UberEats Feed" vs "Consumer
// Fulfillment (UberEats)") collapsed onto one tracker row — silently
// dropping evaluations. The ratio now divides by the token UNION (true
// Jaccard): genuine reposts (identical token sets) still score 1.0, while
// distinct specialties fall below the 0.6 threshold.
console.log('\n🧪 Testing merge-tracker fuzzy dedup (distinct roles vs reposts)...');
try {
  const mergeTmp = mkdtempSync(join(tmpdir(), 'callback-merge-'));
  try {
    mkdirSync(join(mergeTmp, 'data'));
    mkdirSync(join(mergeTmp, 'reports'));
    const additionsDir = join(mergeTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(mergeTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | StreamCo | Full Stack Engineer 5, Ads Reporting | 4.4/5 | Evaluated | ❌ | [1](../reports/001-streamco-2026-01-04.md) | existing |\n' +
      '| 2 | 2026-01-04 | Uber | Senior Software Engineer, Consumer Fulfillment (UberEats) | 4.2/5 | Evaluated | ❌ | [2](../reports/002-uber-2026-01-04.md) | existing |\n');
    for (const n of ['001-streamco-2026-01-04', '002-uber-2026-01-04', '003-streamco-2026-01-05', '004-uber-2026-01-05', '005-streamco-2026-01-06']) {
      writeFileSync(join(mergeTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Two DISTINCT roles (long shared prefix / shared brand token) + one true repost (score bump).
    writeFileSync(join(additionsDir, '003-streamco.tsv'),
      '3\t2026-01-05\tStreamCo\tFull-Stack Engineer 5, AI Insights & Visualizations\tEvaluated\t4.6/5\t❌\t[3](reports/003-streamco-2026-01-05.md)\tdistinct role\n');
    writeFileSync(join(additionsDir, '004-uber.tsv'),
      '4\t2026-01-05\tUber\tSenior Software Engineer, UberEats Feed\tEvaluated\t4.1/5\t❌\t[4](reports/004-uber-2026-01-05.md)\tdistinct team\n');
    writeFileSync(join(additionsDir, '005-streamco.tsv'),
      '5\t2026-01-06\tStreamCo\tFull Stack Engineer 5, Ads Reporting\tEvaluated\t4.5/5\t❌\t[5](reports/005-streamco-2026-01-06.md)\trepost\n');

    const mergeResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (mergeResult === null) {
      fail('merge-tracker.mjs crashed during fuzzy dedup regression test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');

      // Distinct role sharing a long prefix must be ADDED, not folded into the existing row.
      if (merged.includes('AI Insights & Visualizations') && merged.includes('Ads Reporting')) {
        pass('distinct roles with shared prefix kept as separate rows');
      } else {
        fail('distinct role with shared prefix was merged away (silent data loss)');
      }

      // the repro: different teams under one brand token must both survive.
      if (merged.includes('UberEats Feed') && merged.includes('Consumer Fulfillment')) {
        pass('brand-token roles (UberEats Feed vs Consumer Fulfillment) kept separate');
      } else {
        fail('brand-token roles were deduped');
      }

      // True repost (identical role tokens) must still UPDATE in place — exactly one row, score bumped.
      const adsRows = merged.split('\n').filter(l => l.includes('Ads Reporting'));
      if (adsRows.length === 1 && adsRows[0].includes('4.5/5')) {
        pass('true repost still updates the existing row in place (4.4 → 4.5, no duplicate)');
      } else {
        fail(`repost handling broken: ${adsRows.length} 'Ads Reporting' rows, expected 1 updated to 4.5/5`);
      }
    }
  } finally {
    rmSync(mergeTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker fuzzy dedup tests crashed: ${e.message}`);
}

// buildRow used to emit rows from a hardcoded column list (num/date/company/
// [via]/role/[location]/score/status/pdf/report/notes/[url]), ignoring the
// actual header width. On a customized tracker with extra columns (e.g.
// `… | Materials | Apply Link | Follow-up | Notes`) every merged row came out
// NARROWER than the header, so header-driven readers (set-status.mjs) could no
// longer parse them: the row's status became unaddressable through the
// supported write path. Rows must round-trip at the header's exact width, with
// unmapped cells as '—' and the report link preserved in Notes when the layout
// has no Report column.
console.log('\n🧪 Testing merge-tracker custom header width (extra columns, no Report column)...');
try {
  const widthTmp = mkdtempSync(join(tmpdir(), 'callback-width-'));
  try {
    mkdirSync(join(widthTmp, 'data'));
    mkdirSync(join(widthTmp, 'reports'));
    const additionsDir = join(widthTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(widthTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | Materials | Apply Link | Follow-up | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----------|------------|-----------|-------|\n' +
      '| 1 | 2026-01-04 | StreamCo | Platform Engineer | 4.4/5 | Applied | ✅ | https://apply.example/1 | 2026-01-12 | existing |\n');
    for (const n of ['003-acme-2026-01-05', '004-acme-2026-01-06']) {
      writeFileSync(join(widthTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    writeFileSync(join(additionsDir, '003-acme.tsv'),
      '3\t2026-01-05\tAcme\tData Engineer\tEvaluated\t4.6/5\t❌\t[3](reports/003-acme-2026-01-05.md)\tnew eval\n');

    const widthEnv = { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir };
    const widthResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: widthEnv });
    if (widthResult === null) {
      fail('merge-tracker.mjs crashed on a 10-column custom-header tracker');
    } else {
      const lines = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.startsWith('|'));
      const headerWidth = lines[0].split('|').length;
      const acmeRow = lines.find(l => l.includes('Acme'));

      if (acmeRow && acmeRow.split('|').length === headerWidth) {
        pass('merged row matches the header’s exact column count');
      } else {
        fail(`merged row width ${acmeRow ? acmeRow.split('|').length : 'n/a'} != header width ${headerWidth} (row: ${acmeRow})`);
      }

      const cells = acmeRow ? acmeRow.split('|').map(s => s.trim()) : [];
      // Header-derived positions: 5=Score, 6=Status, 7=Materials(pdf), 8=Apply Link, 9=Follow-up, 10=Notes.
      if (cells[5] === '4.6/5' && cells[6] === 'Evaluated') {
        pass('score and status landed in their header-declared columns');
      } else {
        fail(`score/status misplaced: score cell='${cells[5]}', status cell='${cells[6]}'`);
      }

      if (cells[8] === '—' && cells[9] === '—') {
        pass('columns Callback has no field for are written as "—"');
      } else {
        fail(`unmapped columns not '—': apply link='${cells[8]}', follow-up='${cells[9]}'`);
      }

      // The merge normalizes the link relative to the tracker's directory
      // (data/ → ../reports/…), so match on label + filename, not the raw TSV path.
      if (/\[3\]\([^)]*reports\/003-acme-2026-01-05\.md\)/.test(cells[10] || '')) {
        pass('report link preserved in Notes when the layout has no Report column');
      } else {
        fail(`report link dropped: notes cell='${cells[10]}'`);
      }

      // Round-trip half: a re-evaluation of the same report must UPDATE the row
      // it just wrote (extractReportNum falls back to the Notes-embedded link),
      // not append a duplicate.
      writeFileSync(join(additionsDir, '003-acme-reeval.tsv'),
        '3\t2026-01-06\tAcme\tData Engineer\tEvaluated\t4.8/5\t❌\t[3](reports/003-acme-2026-01-05.md)\tre-eval\n');
      const rerun = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: widthEnv });
      if (rerun === null) {
        fail('merge-tracker.mjs crashed on re-evaluation against a Notes-embedded report link');
      } else {
        const after = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.includes('Acme'));
        if (after.length === 1 && after[0].includes('4.8/5')) {
          pass('re-evaluation updated the row via the Notes-embedded report link (no duplicate)');
        } else {
          fail(`re-evaluation dedup broken: ${after.length} Acme rows, expected 1 updated to 4.8/5`);
        }
      }

      // Rebuild-preservation half: updating an EXISTING row must keep the
      // user-entered values in columns Callback has no field for (the
      // seeded StreamCo row carries an Apply Link URL and a Follow-up date).
      // Without seeding from the row's current cells, the '—' fill would
      // wipe both on every update.
      writeFileSync(join(additionsDir, '004-streamco.tsv'),
        '4\t2026-01-07\tStreamCo\tPlatform Engineer\tEvaluated\t4.7/5\t❌\t[4](reports/004-acme-2026-01-06.md)\tre-eval of seeded row\n');
      const preserveRun = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: widthEnv });
      if (preserveRun === null) {
        fail('merge-tracker.mjs crashed while updating a row with populated custom columns');
      } else {
        const scRows = readFileSync(tracker, 'utf-8').split('\n').filter(l => l.includes('StreamCo'));
        // Cell-exact assertions, not whole-row substrings: they prove each value
        // sits in ITS OWN header-declared column (a substring match would pass
        // with the URL shifted under the wrong header — the very bug this suite
        // guards), and an exact equality is not URL substring "sanitization",
        // which CodeQL rightly flags as a tainted pattern to copy.
        const scCells = scRows.length === 1 ? scRows[0].split('|').map(s => s.trim()) : [];
        if (scRows.length === 1 && scCells[5] === '4.7/5'
            && scCells[8] === 'https://apply.example/1' && scCells[9] === '2026-01-12') {
          pass('update preserved user-entered Apply Link and Follow-up cells');
        } else {
          fail(`custom-column values lost on update: ${scRows[0]}`);
        }
      }
    }
  } finally {
    rmSync(widthTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker custom header width tests crashed: ${e.message}`);
}

// merge-tracker used to clobber an Applied row when a sibling req's only
// distinguishing qualifier was a slashed acronym: "(CI/CD)" tokenized to
// nothing, the fuzzy tier matched, and the update path rewrote the existing
// row's title/score/date/report. Two guards now cover it: slashed acronyms
// survive tokenization, and non-report-number matches never rewrite the title.
console.log('\n🧪 Testing merge-tracker sibling-req clobber guard (slash acronyms + title preservation)...');
try {
  const clobberTmp = mkdtempSync(join(tmpdir(), 'callback-clobber-'));
  try {
    mkdirSync(join(clobberTmp, 'data'));
    mkdirSync(join(clobberTmp, 'reports'));
    const additionsDir = join(clobberTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(clobberTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-05 | Globex | Senior Software Engineer, Infrastructure | N/A | Applied | ❌ | - | source=applied |\n' +
      '| 2 | 2026-01-08 | Acme | Senior Platform Engineer, Observability | 3.9/5 | Applied | ❌ | [2](../reports/002-acme-2026-01-08.md) | existing |\n');
    for (const n of ['002-acme-2026-01-08', '003-globex-2026-01-09', '004-acme-2026-01-09']) {
      writeFileSync(join(clobberTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Sibling req whose only qualifier is a slashed acronym → must be ADDED.
    writeFileSync(join(additionsDir, '003-globex.tsv'),
      '3\t2026-01-09\tGlobex\tSenior Software Engineer, Infrastructure (CI/CD)\tEvaluated\t4.5/5\t✅\t[3](reports/003-globex-2026-01-09.md)\tdistinct req\n');
    // True repost with reworded title → fuzzy update keeps the EXISTING title.
    writeFileSync(join(additionsDir, '004-acme.tsv'),
      '4\t2026-01-09\tAcme\tSr Platform Engineer, Observability (Remote)\tEvaluated\t4.2/5\t❌\t[4](reports/004-acme-2026-01-09.md)\trepost re-eval\n');

    const clobberResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (clobberResult === null) {
      fail('merge-tracker.mjs crashed during sibling-req clobber guard test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');

      if (merged.includes('Senior Software Engineer, Infrastructure |') && merged.includes('Infrastructure (CI/CD)')) {
        pass('slash-acronym sibling req added as its own row; Applied row untouched');
      } else {
        fail('slash-acronym sibling req clobbered the existing Applied row (regression)');
      }

      const acmeRows = merged.split('\n').filter(l => l.includes('Observability'));
      if (acmeRows.length === 1 && acmeRows[0].includes('Senior Platform Engineer, Observability') && acmeRows[0].includes('4.2/5')) {
        pass('fuzzy-tier update bumps score but preserves the existing role title');
      } else {
        fail(`fuzzy-tier title preservation broken: ${acmeRows.length} Observability rows: ${acmeRows.join(' // ')}`);
      }
    }
  } finally {
    rmSync(clobberTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker sibling-req clobber guard tests crashed: ${e.message}`);
}

// Tier-2 (entry num + company): an uncorroborated num collision must NOT
// update the row in place.
//
// Tier-2 fires only AFTER tier-1 failed, i.e. the addition carries a report
// link that did NOT match the row's while the bare num did. Report-file
// numbering and tracker-row numbering drift independently, so a tier-2 hit is
// "these two numbers coincide at this company" — a coincidence, not an
// expressed intent to update. The collision can also be manufactured: a
// hand-computed "max + 1", a legacy headerless TSV value, or a number
// re-reserved after its stale sentinel was collected. Before this was fixed the tier
// then overwrote the row's score, date, report and notes while keeping its
// title, so the result looked like a re-evaluation of a req the user never
// re-evaluated. The tier now runs the fuzzy tier's own test (a fuzzy title
// match, the cross-board seniority check when the URLs sit on different
// boards, and that tier's Via and req-number guards) and otherwise appends
// the row: a visible duplicate the user can merge beats a silent overwrite.
console.log('\n🧪 Testing merge-tracker tier-2 (entry num) collision appends...');
try {
  const { roleFuzzyMatch } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);
  const tier2Tmp = mkdtempSync(join(tmpdir(), 'callback-tier2-'));
  try {
    mkdirSync(join(tier2Tmp, 'data'));
    mkdirSync(join(tier2Tmp, 'reports'));
    const additionsDir = join(tier2Tmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(tier2Tmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 7 | 2026-02-01 | Initech | Staff Data Engineer, Batch Pipelines | 3.6/5 | Applied | ❌ | [21](../reports/021-initech-2026-02-01.md) | existing |\n');
    for (const n of ['021-initech-2026-02-01', '022-initech-2026-02-02']) {
      writeFileSync(join(tier2Tmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // num 7 collides with the existing row at the same company, but the report
    // link (22) does not match the row's (21) — so tier-1 misses and tier-2 is
    // the only tier that can match: the roles are far too different to fuzzy
    // match, which is what isolates tier-2 here.
    writeFileSync(join(additionsDir, '007-initech.tsv'),
      '7\t2026-02-02\tInitech\tTechnical Program Manager, Compliance\tEvaluated\t4.4/5\t❌\t[22](reports/022-initech-2026-02-02.md)\tnum collision, distinct role\n');

    // The isolation above is load-bearing: if these two titles ever DID fuzzy
    // match, tier-2 could satisfy the assertions below and this would silently
    // stop testing the uncorroborated collision. Assert the premise instead.
    if (!roleFuzzyMatch('Staff Data Engineer, Batch Pipelines', 'Technical Program Manager, Compliance')) {
      pass('tier-2 fixture roles do not fuzzy-match, so the tier-2 guard is what decides');
    } else {
      fail('tier-2 fixture roles now fuzzy-match — this test no longer isolates tier-2');
    }

    const tier2Result = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (tier2Result === null) {
      fail('merge-tracker.mjs crashed during tier-2 collision test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      const initechRows = merged.split('\n').filter(l => l.includes('Initech'));

      // The uncorroborated num+company collision must NOT update the row in
      // place: the addition is appended as a second row, and the original row
      // keeps its score, title and report link untouched.
      if (initechRows.length === 2
          && initechRows.some(l => l.includes('Staff Data Engineer, Batch Pipelines') && l.includes('3.6/5'))
          && initechRows.some(l => l.includes('Technical Program Manager, Compliance') && l.includes('4.4/5'))) {
        pass('tier-2 collision appends a second row instead of overwriting');
      } else {
        fail(`tier-2 collision still updates in place: ${initechRows.length} Initech rows: ${initechRows.join(' // ')}`);
      }
    }
  } finally {
    rmSync(tier2Tmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker tier-2 collision tests crashed: ${e.message}`);
}

// ── MERGE-TRACKER CROSS-CHANNEL VIA GUARD: NON-LATIN AGENCIES ─────
// normalizeCompany() strips [a-z0-9], so two different non-Latin agency
// names both collapse to '' and the cross-channel guard treated them
// as the same channel — silently merging two real submissions. The via
// comparison must use a Unicode-aware key.
console.log('\n🧪 Testing merge-tracker via guard with non-Latin agencies...');
try {
  const viaTmp = mkdtempSync(join(tmpdir(), 'callback-via-'));
  try {
    mkdirSync(join(viaTmp, 'data'));
    mkdirSync(join(viaTmp, 'reports'));
    const additionsDir = join(viaTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(viaTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Via | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|-----|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | ? | リクルート | Backend Engineer, Payments Platform | 4.0/5 | Evaluated | ❌ | [1](../reports/001-unknown-2026-01-04.md) | agency listing |\n');
    for (const n of ['001-unknown-2026-01-04', '002-unknown-2026-01-05', '003-unknown-2026-01-06']) {
      writeFileSync(join(viaTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Same role, unknown employer, DIFFERENT non-Latin agency → a real second
    // submission that must be ADDED as its own row. (Role carries a
    // discriminating token — roleFuzzyMatch rejects baseline-only titles.)
    writeFileSync(join(additionsDir, '002-unknown.tsv'),
      '2\t2026-01-05\t?\tBackend Engineer, Payments Platform\tEvaluated\t4.1/5\t❌\t[2](reports/002-unknown-2026-01-05.md)\tsecond agency\tvia=パーソル\n');
    // Same role, SAME agency re-blasting the listing → duplicate, update in place.
    writeFileSync(join(additionsDir, '003-unknown.tsv'),
      '3\t2026-01-06\t?\tBackend Engineer, Payments Platform\tEvaluated\t4.2/5\t❌\t[3](reports/003-unknown-2026-01-06.md)\tre-blast\tvia=リクルート\n');

    const viaResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (viaResult === null) {
      fail('merge-tracker.mjs crashed during non-Latin via guard test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      if (merged.includes('パーソル') && merged.includes('リクルート')) {
        pass('distinct non-Latin agencies kept as separate rows');
      } else {
        fail('distinct non-Latin agencies were merged — via key collapsed to the same empty string');
      }
      const recruitRows = merged.split('\n').filter(l => l.includes('リクルート'));
      if (recruitRows.length === 1 && recruitRows[0].includes('4.2/5')) {
        pass('same-agency re-blast still updates the existing row in place');
      } else {
        fail(`same-agency re-blast handling broken: ${recruitRows.length} リクルート rows, expected 1 updated to 4.2/5`);
      }
    }
  } finally {
    rmSync(viaTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`non-Latin via guard tests crashed: ${e.message}`);
}

// ── TURKISH DOTTED-CAPITAL CASING ──────────────────
// JS lowercases `İ` (U+0130) to `i` + COMBINING DOT ABOVE (U+0307) and the mark
// survives, so `TEKLİF` became `tekli\u0307f` and matched no alias. Uppercase
// status words are ordinary in Turkish, so every all-caps Turkish row missed.
// foldStatusInput drops U+0307 after lowercasing, which repairs 31 of the 32
// affected spellings at once; the 32nd (`İŞE ALINDI`, where dotless `ı`
// uppercases to `I` and lowercases back to dotted `i`) is covered by an alias.
console.log('\n🧪 Testing Turkish uppercase status resolution...');
try {
  const { loadCanonicalStates, foldStatusInput } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);
  const { normalizeStatus: cadenceNorm } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
  const states = loadCanonicalStates(join(ROOT, 'templates', 'states.yml'));

  // The fold must not be able to collapse two different states: no canonical
  // id/label/alias may itself contain U+0307.
  const marked = [];
  for (const st of states) {
    for (const v of [st.id, st.label, ...st.aliases]) {
      if (String(v).normalize('NFD').includes('\u0307')) marked.push(`${st.id}:${v}`);
    }
  }
  marked.length === 0
    ? pass('no canonical state value carries U+0307, so the fold cannot merge two states')
    : fail(`a canonical value contains U+0307 — folding it could collapse states: ${marked.join(', ')}`);

  // Every value, in every casing a user can produce, resolves to its own state.
  const misses = [];
  for (const st of states) {
    for (const v of [st.id, st.label, ...st.aliases]) {
      for (const typed of [String(v), String(v).toLocaleUpperCase('tr'), String(v).toUpperCase()]) {
        if (cadenceNorm(typed) !== st.id) misses.push(`${JSON.stringify(typed)}->${cadenceNorm(typed)} (want ${st.id})`);
      }
    }
  }
  misses.length === 0
    ? pass('every state resolves from its as-written, Turkish-uppercase and plain-uppercase spellings')
    : fail(`${misses.length} spelling(s) do not resolve: ${misses.slice(0, 6).join(', ')}`);

  // The specific reproductions from the review.
  const cases = [['TEKLİF', 'offer'], ['DEĞERLENDİRİLDİ', 'evaluated'], ['KABUL EDİLDİ', 'hired'], ['İŞE ALINDI', 'hired']];
  const wrong = cases.filter(([raw, want]) => cadenceNorm(raw) !== want);
  wrong.length === 0
    ? pass('the all-caps Turkish cases in review resolve correctly')
    : fail(`all-caps Turkish still failing: ${wrong.map(([r, w]) => `${r}->${cadenceNorm(r)} (want ${w})`).join(', ')}`);

  // PAIR SEMANTICS, not implementation. The assertions above prove the fold
  // repairs Turkish; they say nothing about what else it reaches. 462d2765
  // shipped this same fold as NFD -> strip -> NFC on the company key, which
  // also decomposed the PRECOMPOSED dots of z-dot, e-dot and g-dot and
  // collapsed Zubr/Zubr, Eme/Eme and Generali/Generali -- Polish, Lithuanian
  // and Maltese losing a distinction with every existing test still green
  // (undone in 5df43e7). The status fold carried the identical defect; these
  // pin the OUTCOME rather than the implementation.
  {
    const pairs = [
      ['TEKL\u0130F', 'teklif', true, 'Turkish dotted capital: the dot is a casing artifact'],
      ['KABUL ED\u0130LD\u0130', 'kabul edildi', true, 'same artifact, multi-word'],
      ['\u017Bubr', 'Zubr', false, 'Polish z-dot: the dot is a letter the user typed'],
      ['\u0116m\u0117', 'Eme', false, 'Lithuanian e-dot: same class'],
      ['\u0120enerali', 'Generali', false, 'Maltese g-dot'],
      ['\u0160koda', 'Skoda', false, 'caron typed by the user'],
      ['Nestl\u00E9', 'Nestle', false, 'accent typed by the user'],
    ];
    const wrong = pairs.filter(([a, b, mustMatch]) => (foldStatusInput(a) === foldStatusInput(b)) !== mustMatch);
    wrong.length === 0
      ? pass('foldStatusInput folds the casing artifact only - typed dots and accents still separate')
      : fail(`foldStatusInput pair semantics wrong: ${wrong.map(([a, b, m]) => `${a}/${b} expected ${m ? 'match' : 'differ'}`).join('; ')}`);
  }

  foldStatusInput('TEKLİF') === 'teklif'
    ? pass('foldStatusInput strips the combining dot JS introduces')
    : fail(`foldStatusInput('TEKLİF') = ${JSON.stringify(foldStatusInput('TEKLİF'))}, expected "teklif"`);
} catch (e) {
  fail(`Turkish casing guard crashed: ${e.message}`);
}

// ── ROLE TITLES IN NON-LATIN SCRIPTS ──────────────────────
// roleTokens ran an [a-z0-9\s] strip, so every non-Latin role title tokenized
// to []. merge-tracker's dedup then never matched two spellings of the SAME
// role at the same company, and a re-evaluation was appended as a duplicate row
// instead of updating the existing one — while the Latin equivalent merged
// cleanly. normalizeTitle also stripped every \p{Mn}, folding Devanagari
// matras, Cyrillic breve and Japanese dakuten onto their bases.
console.log('\n🧪 Testing role tokenization across scripts...');
try {
  const { roleTokens, roleFuzzyMatch } = await import(pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href);

  const empty = ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A', '\u0938\u0949\u092B\u094D\u091F\u0935\u0947\u092F\u0930 \u0907\u0902\u091C\u0940\u0928\u093F\u092F\u0930'].filter((t) => roleTokens(t).length === 0);
  empty.length === 0
    ? pass('space-separated non-Latin role titles produce tokens')
    : fail(`role titles still tokenize to nothing: ${empty.join(', ')}`);

  const samePairs = [
    ['Backend Engineer, Payments', 'Backend Engineer (Payments)'],
    ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A, \u043F\u043B\u0430\u0442\u0435\u0436\u0438', '\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A (\u043F\u043B\u0430\u0442\u0435\u0436\u0438)'],
  ];
  const notMatched = samePairs.filter(([a, b]) => !roleFuzzyMatch(a, b));
  notMatched.length === 0
    ? pass('the same role written with different punctuation matches in every script')
    : fail(`same-role pairs did not match: ${notMatched.map(([a]) => a).join('; ')}`);

  const diffPairs = [
    ['Backend Engineer', 'Data Scientist'],
    ['\u0411\u044D\u043A\u0435\u043D\u0434-\u0440\u0430\u0437\u0440\u0430\u0431\u043E\u0442\u0447\u0438\u043A', '\u0410\u043D\u0430\u043B\u0438\u0442\u0438\u043A \u0434\u0430\u043D\u043D\u044B\u0445'],
  ];
  const wronglyMatched = diffPairs.filter(([a, b]) => roleFuzzyMatch(a, b));
  wronglyMatched.length === 0
    ? pass('different roles stay distinct in every script')
    : fail(`widening merged different roles: ${wronglyMatched.map(([a, b]) => `${a}/${b}`).join('; ')}`);

  // Marks that carry meaning survive; Latin accent-folding is unchanged.
  const marks = [
    ['\u0915\u0902\u092A\u0928\u0940', '\u0915\u092A\u0928\u0940', false, 'Devanagari matra'],
    ['\u0419\u043E\u0433\u0443\u0440\u0442', '\u0418\u043E\u0433\u0443\u0440\u0442', false, 'Cyrillic breve'],
    ['S\u00EAnior Backend Engineer', 'Senior Backend Engineer', true, 'Latin accent folding'],
  ];
  const markWrong = marks.filter(([a, b, must]) => (roleTokens(a).join(' ') === roleTokens(b).join(' ')) !== must);
  markWrong.length === 0
    ? pass('meaningful marks survive while Latin accents still fold')
    : fail(`mark handling wrong: ${markWrong.map(([a, b, m, why]) => `${a}/${b} expected ${m ? 'same' : 'different'} (${why})`).join('; ')}`);
} catch (e) {
  fail(`role tokenization guard crashed: ${e.message}`);
}

// ── MERGE-TRACKER: DISTINCT NON-LATIN COMPANIES ───────────
// Sibling of the via guard, one column over. normalizeCompany() stripped
// [a-z0-9], so EVERY non-Latin company name folded to '' and compared equal to
// every other one — merge-tracker's company+role fallback then treated
// applications at two different companies as the same row and silently
// overwrote one. applications.md is gitignored with no .bak, so the losing
// evaluation was unrecoverable.
console.log('\n🧪 Testing merge-tracker with distinct non-Latin companies...');
try {
  const { normalizeCompany } = await import(pathToFileURL(join(ROOT, 'engine/tracker-utils.mjs')).href);

  // Unit: distinct scripts must produce distinct, non-empty keys.
  const keys = ['アクメ株式会社', 'グロベックス合同会社', 'Яндекс', '北京字节跳动'].map(normalizeCompany);
  if (keys.every(k => k !== '') && new Set(keys).size === keys.length) {
    pass('normalizeCompany gives every non-Latin company a distinct non-empty key');
  } else {
    fail(`non-Latin company keys collapsed: ${JSON.stringify(keys)}`);
  }
  // Combining marks must SURVIVE the fold. Indic matras have no precomposed
  // form, so a key that strips \p{M} makes Devanagari कंपनी and कपनी (and क
  // and का) identical — re-introducing, for the shipped hi/ar locales, exactly
  // the collision this fix removes for ja/zh/ru. This is why normalizeCompany
  // delegates to normalizeTextKey (which keeps \p{M}) rather than to a
  // company-local fold (review).
  const markPairs = [['कंपनी', 'कपनी'], ['क', 'का']];
  if (markPairs.every(([a, b]) => normalizeCompany(a) !== normalizeCompany(b))) {
    pass('company keys keep combining marks, so Devanagari names differing only in matras stay distinct');
  } else {
    fail('combining marks stripped from the company key — Indic names differing only in matras now collide');
  }
  // The `?` unknown-employer marker MUST still fold to '' — the cross-channel guard depends on those rows sharing one key.
  if (normalizeCompany('?') === '' && normalizeCompany('—') === '') {
    pass('punctuation-only company still folds to the empty key, preserving the guard');
  } else {
    fail('punctuation-only company no longer folds to empty — the cross-channel guard is broken');
  }
  // NFKC: full-width and half-width spellings are the same company.
  if (normalizeCompany('ＡＣＭＥ') === normalizeCompany('ACME')) {
    pass('NFKC folds full-width and half-width company spellings together');
  } else {
    fail('full-width company name did not fold to its half-width spelling');
  }
  // Latin path unchanged.
  if (normalizeCompany('Acme Inc.') === 'acmeinc' && normalizeCompany('ACME, INC') === 'acmeinc') {
    pass('Latin company keys are unchanged by the Unicode-aware fold');
  } else {
    fail('Latin company key changed — existing dedup/selector behaviour would shift');
  }

  // End-to-end: two different non-Latin companies, fuzzy-matching role titles.
  const coTmp = mkdtempSync(join(tmpdir(), 'callback-nonlatin-co-'));
  try {
    mkdirSync(join(coTmp, 'data'));
    mkdirSync(join(coTmp, 'reports'));
    const additionsDir = join(coTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(coTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | アクメ株式会社 | Backend Engineer, Payments Platform | 4.0/5 | Evaluated | ❌ | [1](../reports/001-acme-2026-01-04.md) | first company |\n');
    for (const n of ['001-acme-2026-01-04', '002-globex-2026-01-05']) {
      writeFileSync(join(coTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // DIFFERENT company, same role title → a real second application that must
    // be ADDED, not silently merged over the first.
    writeFileSync(join(additionsDir, '002-globex.tsv'),
      '2\t2026-01-05\tグロベックス合同会社\tBackend Engineer, Payments Platform\tEvaluated\t4.1/5\t❌\t[2](reports/002-globex-2026-01-05.md)\tsecond company\n');

    const coResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (coResult === null) {
      fail('merge-tracker.mjs crashed during non-Latin company test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      if (merged.includes('アクメ株式会社') && merged.includes('グロベックス合同会社')) {
        pass('two different non-Latin companies stay two rows');
      } else {
        fail('a non-Latin company was silently overwritten by a different one — the evaluation is unrecoverable');
      }
      const rows = merged.split('\n').filter(l => l.startsWith('| ') && /\| \d+ \|/.test(l));
      if (rows.length === 2) {
        pass('merge-tracker added the second non-Latin company instead of merging');
      } else {
        fail(`expected 2 tracker rows after merge, got ${rows.length}`);
      }
    }
  } finally {
    rmSync(coTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`non-Latin company tests crashed: ${e.message}`);
}

// ── MERGE-TRACKER TSV COLUMN-ORDER TOLERANCE ─────────────
// Batch TSVs write (status, score); applications.md is (score, status). A
// generator that swaps the two must not merge silently — the score column is
// identified by content pattern, and an undecidable pair is skipped loudly.
console.log('\n🧪 Testing merge-tracker TSV column-order tolerance...');
try {
  const { resolveScoreStatus, looksLikeScoreCell } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  // Unit: content-pattern discriminator
  if (looksLikeScoreCell('4.2/5') && looksLikeScoreCell('5/5') && looksLikeScoreCell('N/A') && looksLikeScoreCell('DUP') && looksLikeScoreCell('**3.5/5**')) {
    pass('looksLikeScoreCell accepts score cells (incl. N/A, DUP, bolded)');
  } else {
    fail('looksLikeScoreCell rejected a valid score cell');
  }
  if (!looksLikeScoreCell('Evaluated') && !looksLikeScoreCell('Applied') && !looksLikeScoreCell('')) {
    pass('looksLikeScoreCell rejects status labels and blanks');
  } else {
    fail('looksLikeScoreCell matched a non-score cell');
  }

  const std = resolveScoreStatus('Evaluated', '4.2/5');
  const swp = resolveScoreStatus('4.2/5', 'Evaluated');
  if (std && std.score === '4.2/5' && std.status === 'Evaluated' &&
      swp && swp.score === '4.2/5' && swp.status === 'Evaluated') {
    pass('resolveScoreStatus maps both column orders to the same result');
  } else {
    fail(`resolveScoreStatus order handling: std=${JSON.stringify(std)} swp=${JSON.stringify(swp)}`);
  }
  if (resolveScoreStatus('Evaluated', 'Applied') === null && resolveScoreStatus('4.2/5', '5/5') === null) {
    pass('resolveScoreStatus returns null when neither or both cells look like a score');
  } else {
    fail('resolveScoreStatus should be undecidable for two statuses or two scores');
  }

  // Em dash / hyphen recognized as score-cell sentinels, matching the
  // tracker's own "no data" convention used in every other column, alongside
  // the pre-existing N/A / DUP sentinels — for backfilled no-score entries
  // (e.g. a rejection email for a role never run through an evaluation).
  if (looksLikeScoreCell('—') && looksLikeScoreCell('-')) {
    pass('looksLikeScoreCell accepts em-dash and hyphen sentinels');
  } else {
    fail('looksLikeScoreCell rejected the em-dash/hyphen sentinels');
  }
  const backfilled = resolveScoreStatus('—', 'Rejected');
  const backfilledSwapped = resolveScoreStatus('Rejected', '—');
  if (backfilled && backfilled.score === '—' && backfilled.status === 'Rejected' &&
      backfilledSwapped && backfilledSwapped.score === '—' && backfilledSwapped.status === 'Rejected') {
    pass('resolveScoreStatus resolves a backfilled em-dash score against a status in either order');
  } else {
    fail(`resolveScoreStatus backfilled em-dash handling: std=${JSON.stringify(backfilled)} swp=${JSON.stringify(backfilledSwapped)}`);
  }
  // The guard must still refuse truly ambiguous rows: two sentinel-like
  // cells give no way to tell score from status.
  if (resolveScoreStatus('—', '-') === null && resolveScoreStatus('—', 'N/A') === null) {
    pass('resolveScoreStatus still refuses two sentinel-like cells as ambiguous (guard intact)');
  } else {
    fail('resolveScoreStatus should stay undecidable for two sentinel-like cells');
  }

  // End-to-end: a swapped-column TSV merges correctly; an undecidable one is skipped.
  const colTmp = mkdtempSync(join(tmpdir(), 'callback-colorder-'));
  try {
    mkdirSync(join(colTmp, 'data'));
    mkdirSync(join(colTmp, 'reports'));
    const additionsDir = join(colTmp, 'additions');
    mkdirSync(additionsDir);
    const tracker = join(colTmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-04 | AnchorCo | Platform Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-anchorco-2026-01-04.md) | existing |\n');
    for (const n of ['001-anchorco-2026-01-04', '002-swapco-2026-01-05', '003-ambigco-2026-01-05', '004-boldco-2026-01-05']) {
      writeFileSync(join(colTmp, 'reports', `${n}.md`), '# fixture\n');
    }
    // Swapped order: score BEFORE status (4.6/5 then Evaluated).
    writeFileSync(join(additionsDir, '002-swapco.tsv'),
      '2\t2026-01-05\tSwapCo\tData Engineer\t4.6/5\tEvaluated\t❌\t[2](reports/002-swapco-2026-01-05.md)\tswapped cols\n');
    // Undecidable: two status-like cells, no score → must be skipped, not merged.
    writeFileSync(join(additionsDir, '003-ambigco.tsv'),
      '3\t2026-01-05\tAmbigCo\tAnalyst\tEvaluated\tApplied\t❌\t[3](reports/003-ambigco-2026-01-05.md)\tno score\n');
    // Bold score cell → detected AND persisted write-canonical (unbolded).
    writeFileSync(join(additionsDir, '004-boldco.tsv'),
      '4\t2026-01-05\tBoldCo\tSRE\tEvaluated\t**4.7/5**\t❌\t[4](reports/004-boldco-2026-01-05.md)\tbold score\n');

    const mergeResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir } });
    if (mergeResult === null) {
      fail('merge-tracker.mjs crashed during column-order test');
    } else {
      const merged = readFileSync(tracker, 'utf-8');
      const swapRow = merged.split('\n').find(l => l.includes('SwapCo')) || '';
      // buildRow writes `| … | score | status | … |`, so the score must land in the
      // score column and status in the status column despite the swapped input.
      if (swapRow.includes('| 4.6/5 | Evaluated |')) {
        pass('swapped-column TSV merges with score and status in the correct columns');
      } else {
        fail(`swapped TSV mis-merged: "${swapRow.trim()}"`);
      }
      if (!merged.includes('AmbigCo')) {
        pass('undecidable score/status row is skipped, not merged (no silent swap)');
      } else {
        fail('undecidable row was merged instead of skipped');
      }
      const boldRow = merged.split('\n').find(l => l.includes('BoldCo')) || '';
      if (boldRow.includes('| 4.7/5 | Evaluated |') && !boldRow.includes('**')) {
        pass('bold score cell is persisted write-canonical (unbolded) in the merged row');
      } else {
        fail(`bold score not canonicalized on write: "${boldRow.trim()}"`);
      }
    }
  } finally {
    rmSync(colTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker column-order tests crashed: ${e.message}`);
}

// ── MERGE-TRACKER PDF FLAG SYNC ─────────────────────────
// generate-pdf.mjs can run after the tracker row already exists. The
// gitignored data/pdf-index.tsv manifest is the source of truth that the row's
// PDF was generated, so merge-tracker should flip only matching ❌ cells to ✅.
console.log('\n🧪 Testing merge-tracker PDF flag sync from data/pdf-index.tsv...');
try {
  // A manifest row only means PDF-ready while its file is on disk, so a
  // fixture lists the files it expects to exist. The deleted-PDF cases live in
  // tests/merge-tracker.test.mjs.
  const runPdfSyncFixture = (name, trackerRow, pdfIndex = null, additions = [], pdfFiles = []) => {
    const tmp = mkdtempSync(join(tmpdir(), `callback-merge-pdf-${name}-`));
    mkdirSync(join(tmp, 'data'), { recursive: true });
    const additionsDir = join(tmp, 'additions');
    const tracker = join(tmp, 'data', 'applications.md');
    writeFileSync(tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      trackerRow + '\n');
    if (pdfIndex !== null) writeFileSync(join(tmp, 'data', 'pdf-index.tsv'), pdfIndex);
    for (const file of pdfFiles) {
      mkdirSync(dirname(join(tmp, file)), { recursive: true });
      writeFileSync(join(tmp, file), '%PDF-1.4\n');
    }
    if (additions.length > 0) {
      mkdirSync(additionsDir, { recursive: true });
      for (const addition of additions) {
        writeFileSync(join(additionsDir, addition.name), addition.content);
      }
    }

    try {
    const result = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
      env: { ...process.env, CALLBACK_TRACKER: tracker, CALLBACK_ADDITIONS: additionsDir },
    });
    const merged = readFileSync(tracker, 'utf-8');
    return { result, merged };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  };

  const matching = runPdfSyncFixture(
    'match',
    '| 7 | 2026-01-04 | Acme | Engineer | 4.2/5 | Evaluated | ❌ | [12](../reports/012-acme-2026-01-04.md) | ok |',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '012\toutput/cv-acme.pdf\toutput/cv-acme.html\tletter\t2026-01-04\n',
    [],
    ['output/cv-acme.pdf'],
  );
  if (matching.result !== null && matching.merged.includes('| ✅ | [12](../reports/012-acme-2026-01-04.md) |')) {
    pass('merge-tracker flips a stale ❌ PDF cell when pdf-index.tsv has the row report number');
  } else {
    fail('merge-tracker did not flip the matching PDF cell from ❌ to ✅');
  }

  const nonMatching = runPdfSyncFixture(
    'miss',
    '| 8 | 2026-01-05 | Globex | Analyst | 3.8/5 | Evaluated | ❌ | [22](../reports/022-globex-2026-01-05.md) | ok |',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '023\toutput/cv-other.pdf\toutput/cv-other.html\tletter\t2026-01-05\n',
  );
  if (nonMatching.result !== null && nonMatching.merged.includes('| ❌ | [22](../reports/022-globex-2026-01-05.md) |')) {
    pass('merge-tracker leaves PDF ❌ when the report number is absent from pdf-index.tsv');
  } else {
    fail('merge-tracker produced a false-positive PDF sync for a missing report number');
  }

  const missingManifest = runPdfSyncFixture(
    'missing',
    '| 9 | 2026-01-06 | Initech | Manager | 3.9/5 | Evaluated | ❌ | [31](../reports/031-initech-2026-01-06.md) | ok |',
  );
  if (missingManifest.result !== null && missingManifest.merged.includes('| ❌ | [31](../reports/031-initech-2026-01-06.md) |')) {
    pass('merge-tracker runs successfully when data/pdf-index.tsv does not exist');
  } else {
    fail('merge-tracker crashed or changed the PDF cell when pdf-index.tsv was missing');
  }

  const newAddition = runPdfSyncFixture(
    'new-addition',
    '',
    '# report\tpdf\thtml\tformat\tdate\n' +
      '041\toutput/cv-umbrella.pdf\toutput/cv-umbrella.html\tletter\t2026-01-07\n',
    [{
      name: '001-umbrella.tsv',
      content: '1\t2026-01-07\tUmbrella\tEngineer\t4.1/5\tEvaluated\t❌\t[41](../reports/041-umbrella-2026-01-07.md)\tok\n',
    }],
    ['output/cv-umbrella.pdf'],
  );
  if (newAddition.result !== null && newAddition.merged.includes('| 1 | 2026-01-07 | Umbrella | Engineer | 4.1/5 | Evaluated | ✅ | [41](../reports/041-umbrella-2026-01-07.md) | ok |')) {
    pass('merge-tracker applies pdf-index.tsv to a newly merged tracker row in the same run');
  } else {
    fail('merge-tracker left a newly merged row at ❌ despite a matching pdf-index.tsv entry');
  }

  // A re-evaluation REPLACES the row's report link, and the PDF flag describes
  // that report. Inheriting the old flag across the change carried the
  // superseded report's ✅ onto a report with no PDF: the row then claimed a
  // tailored CV exists, and the only PDF on disk belonged to the evaluation
  // that had just been superseded.
  const reevalRow = '| 3 | 2026-01-04 | Acme | Backend Engineer, Payments | 4.5/5 | Evaluated | ✅ | [1](../reports/001-acme-2026-01-04.md) | first |';
  const reevalTsv = (n) => ({
    name: `00${n}-acme.tsv`,
    content: `${n}\t2026-02-01\tAcme\tBackend Engineer, Payments\tEvaluated\t3.9/5\t❌\t[${n}](reports/00${n}-acme-2026-02-01.md)\tre-eval\n`,
  });

  const staleFlag = runPdfSyncFixture(
    'reeval-stale',
    reevalRow,
    '# report\tpdf\thtml\tformat\tdate\n1\toutput/acme-1.pdf\t\t\t2026-01-04\n',
    [reevalTsv(2)],
  );
  const staleRow = staleFlag.merged.split('\n').find((l) => l.startsWith('| 3 ')) || '';
  if (staleFlag.result !== null && /\[2\]/.test(staleRow) && staleRow.split('|')[7].trim() === '❌') {
    pass('a re-eval that changes the report clears a ✅ the new report has no PDF for');
  } else {
    fail(`stale PDF flag survived a report change: ${staleRow.trim()}`);
  }

  // The `—`-to-`[2]` variant. extractReportNum returns null for `—`, so a guard
  // demanding BOTH sides be truthy fell straight back to duplicate.pdf and
  // inherited the stale ✅ exactly as before the fix. A `—` row carrying a ✅ is
  // ordinary — it is a tracker entry added before its evaluation.
  const dashRow = '| 4 | 2026-01-04 | Acme | Backend Engineer, Payments | 4.5/5 | Evaluated | ✅ | — | backfilled |';
  const dashFlag = runPdfSyncFixture(
    'reeval-dash',
    dashRow,
    '# report\tpdf\thtml\tformat\tdate\n',
    [reevalTsv(2)],
  );
  const dashResult = dashFlag.merged.split('\n').find((l) => l.startsWith('| 4 ')) || '';
  if (dashFlag.result !== null && /\[2\]/.test(dashResult) && dashResult.split('|')[7].trim() === '❌') {
    pass('a re-eval from a report-less (—) row clears the inherited ✅ too');
  } else {
    fail(`stale PDF flag survived a —-to-[2] report change: ${dashResult.trim()}`);
  }

  const keptFlag = runPdfSyncFixture(
    'reeval-kept',
    reevalRow,
    '# report\tpdf\thtml\tformat\tdate\n1\toutput/acme-1.pdf\t\t\t2026-01-04\n2\toutput/acme-2.pdf\t\t\t2026-02-01\n',
    [reevalTsv(2)],
    ['output/acme-1.pdf', 'output/acme-2.pdf'],
  );
  const keptRow = keptFlag.merged.split('\n').find((l) => l.startsWith('| 3 ')) || '';
  if (keptFlag.result !== null && /\[2\]/.test(keptRow) && keptRow.split('|')[7].trim() === '✅') {
    pass('a re-eval keeps ✅ when the NEW report does have a generated PDF');
  } else {
    fail(`re-eval wrongly cleared a valid PDF flag: ${keptRow.trim()}`);
  }
} catch (e) {
  fail(`merge-tracker PDF flag sync test crashed: ${e.message}`);
}

// ── MERGE-TRACKER REPORT-NUMBER COLLISION ─────────────────
// The report-number dedup check was not company-guarded: a TSV for NewCo
// with report [1] would find the existing tracker row [1] for OtherCo and
// update it in-place instead of appending NewCo as a new row.
console.log('\n🧪 Testing merge-tracker report-number cross-company collision...');
try {
  const col912Tmp = mkdtempSync(join(tmpdir(), 'callback-merge-912-'));
  try {
    mkdirSync(join(col912Tmp, 'data'));
    mkdirSync(join(col912Tmp, 'reports'));
    const col912Additions = join(col912Tmp, 'additions');
    mkdirSync(col912Additions);

    const col912Tracker = join(col912Tmp, 'data', 'applications.md');
    writeFileSync(col912Tracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-01 | OtherCo | Staff Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-otherco-2026-01-01.md) | original |\n');
    writeFileSync(join(col912Tmp, 'reports', '001-otherco-2026-01-01.md'), '# fixture\n');
    writeFileSync(join(col912Tmp, 'reports', '001-newco-2026-01-05.md'), '# fixture\n');

    // NewCo TSV also carries report number [1] — cross-company collision
    writeFileSync(join(col912Additions, '001-newco.tsv'),
      '1\t2026-01-05\tNewCo\tNew Role\tEvaluated\t2.7/5\t❌\t[1](reports/001-newco-2026-01-05.md)\tcollision\n');

    const col912Result = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
      env: { ...process.env, CALLBACK_TRACKER: col912Tracker, CALLBACK_ADDITIONS: col912Additions },
    });
    if (col912Result === null) {
      fail('merge-tracker crashed during report-number collision test');
    } else {
      const col912Merged = readFileSync(col912Tracker, 'utf-8');
      const col912Rows = col912Merged.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| #') && !l.startsWith('|---'));
      const expectedOtherCoRow = '| 1 | 2026-01-01 | OtherCo | Staff Engineer | 4.0/5 | Evaluated | ❌ | [1](../reports/001-otherco-2026-01-01.md) | original |';

      if (col912Rows.length === 2) {
        pass('report-number collision: merged tracker has exactly 2 rows');
      } else {
        fail(`report-number collision: expected 2 rows, got ${col912Rows.length}`);
      }

      if (col912Rows.some(r => r.trim() === expectedOtherCoRow.trim())) {
        pass('report-number collision: existing OtherCo row left untouched (exact match)');
      } else {
        fail('report-number collision: OtherCo row was overwritten by NewCo addition');
      }

      const expectedNewCoRow = '| 2 | 2026-01-05 | NewCo | New Role | 2.7/5 | Evaluated | ❌ | [1](../reports/001-newco-2026-01-05.md) | collision |';
      if (col912Rows.some(r => r.trim() === expectedNewCoRow.trim())) {
        pass('report-number collision: NewCo appended as a new entry with correct data');
      } else {
        fail('report-number collision: NewCo entry was swallowed or has incorrect data');
      }
    }
  } finally {
    rmSync(col912Tmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker report-number collision test crashed: ${e.message}`);
}

// ── MERGE-TRACKER STALE-NUMBER COLLISION WITH AN EXISTING ROW ────
// Different from the test above: that one is a same-run collision where
// the incoming TSV's num equals an EXISTING row's num (addition.num <= maxNum,
// already handled by the old ++maxNum fallback). This one exercises the actual
// the gap: an existing row's number is invisible to the plain maxNum scan
// (merge-tracker's own header/separator-skip heuristic excludes any row whose
// company/role text happens to contain "Empresa" or "---" — a real Spanish-
// market company name is a realistic trigger), so the naive
// `addition.num > maxNum` check trusted a colliding number as free. The fix
// builds a Set of every number actually on the tracker (independent of that
// heuristic) and refuses to trust a number already in it.
console.log('\n🧪 Testing merge-tracker stale-number collision with a hidden existing row...');
try {
  const staleNumTmp = mkdtempSync(join(tmpdir(), 'callback-merge-1704-'));
  try {
    mkdirSync(join(staleNumTmp, 'data'));
    const staleNumAdditions = join(staleNumTmp, 'additions');
    mkdirSync(staleNumAdditions);

    const staleNumTracker = join(staleNumTmp, 'data', 'applications.md');
    // Row #9's company text contains "Empresa" — merge-tracker's existingApps
    // loop skips this line entirely (the same heuristic it uses to skip the
    // Spanish-locale header row), so its number is NOT counted toward the old
    // plain maxNum scan.
    writeFileSync(staleNumTracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 9 | 2026-01-02 | Empresa Digital SA | Analyst | 3.5/5 | Evaluated | ❌ | — | original |\n');

    // Stale TSV for an unrelated company also embeds num=9 — numerically
    // "ahead" of the naive maxNum(0) computed from the hidden row, but already
    // used.
    writeFileSync(join(staleNumAdditions, '001-newco.tsv'),
      '9\t2026-01-10\tNewCo\tFresh Role\tEvaluated\t2.9/5\t❌\t—\tstale number\n');

    const staleNumResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
      env: { ...process.env, CALLBACK_TRACKER: staleNumTracker, CALLBACK_ADDITIONS: staleNumAdditions },
    });
    if (staleNumResult === null) {
      fail('merge-tracker crashed during stale-number collision test');
    } else {
      const staleNumMerged = readFileSync(staleNumTracker, 'utf-8');
      const staleNumRows = staleNumMerged.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| #') && !l.startsWith('|---'));

      if (staleNumRows.length === 2) {
        pass('stale-number collision: merged tracker has exactly 2 rows');
      } else {
        fail(`stale-number collision: expected 2 rows, got ${staleNumRows.length}`);
      }

      const numsUsed = staleNumRows.map(r => parseInt(r.split('|')[1].trim(), 10));
      if (new Set(numsUsed).size === numsUsed.length) {
        pass('stale-number collision: no two rows share a tracker number');
      } else {
        fail(`stale-number collision: duplicate tracker number produced — ${numsUsed.join(', ')}`);
      }

      if (staleNumRows.some(r => r.includes('Empresa Digital SA') && /^\| 9 \|/.test(r))) {
        pass('stale-number collision: hidden existing row #9 (Empresa Digital SA) untouched');
      } else {
        fail(`stale-number collision: existing #9 row was overwritten\n${staleNumMerged}`);
      }

      if (staleNumRows.some(r => r.includes('NewCo') && !/^\| 9 \|/.test(r))) {
        pass('stale-number collision: NewCo bumped to a truly free number instead of reusing #9');
      } else {
        fail(`stale-number collision: NewCo was not bumped off the colliding number\n${staleNumMerged}`);
      }
    }
  } finally {
    rmSync(staleNumTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker stale-number collision test crashed: ${e.message}`);
}

// ── MERGE-TRACKER RESERVED-NUMBER FIDELITY ──────────────
// Parallel workers may reserve numbers in order but finish out of order. A
// free reserved number remains valid even when a later number has already
// reached the tracker; merge-tracker must preserve it, and only renumber on a
// real collision (with a visible warning).
console.log('\n🧪 Testing merge-tracker reserved-number fidelity...');
try {
  const reservedTmp = mkdtempSync(join(tmpdir(), 'callback-merge-reserved-'));
  try {
    mkdirSync(join(reservedTmp, 'data'));
    const reservedAdditions = join(reservedTmp, 'additions');
    mkdirSync(reservedAdditions);
    const reservedTracker = join(reservedTmp, 'data', 'applications.md');
    writeFileSync(reservedTracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 10 | 2026-01-10 | LaterCo | Engineer | 4.0/5 | Evaluated | ❌ | — | finished first |\n');

    writeFileSync(join(reservedAdditions, '005-early.tsv'),
      '5\t2026-01-05\tEarlyCo\tEngineer\tEvaluated\t4.1/5\t❌\t[5](reports/005-early-2026-01-05.md)\treserved first\n');
    const preserveResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
      env: { ...process.env, CALLBACK_TRACKER: reservedTracker, CALLBACK_ADDITIONS: reservedAdditions },
    });
    const afterPreserve = readFileSync(reservedTracker, 'utf-8');
    if (preserveResult !== null && /^\| 5 \|[^\n]*\| EarlyCo \|/m.test(afterPreserve)) {
      pass('merge-tracker preserves a free reserved ID below the current maximum');
    } else {
      fail(`merge-tracker renumbered a free reserved ID\n${afterPreserve}`);
    }

    writeFileSync(join(reservedAdditions, '005-collision.tsv'),
      '5\t2026-01-11\tCollisionCo\tAnalyst\tEvaluated\t3.8/5\t❌\t—\tstale reservation\n');
    const collisionResult = spawnSync(NODE, [join(ROOT, 'engine/merge-tracker.mjs'), '--allow-headerless'], {
      cwd: ROOT,
      encoding: 'utf-8',
      env: { ...process.env, CALLBACK_TRACKER: reservedTracker, CALLBACK_ADDITIONS: reservedAdditions },
    });
    const afterCollision = readFileSync(reservedTracker, 'utf-8');
    const collisionOutput = `${collisionResult.stdout || ''}\n${collisionResult.stderr || ''}`;
    if (collisionResult.status === 0
        && /^\| 11 \|[^\n]*\| CollisionCo \|/m.test(afterCollision)
        && /#5[^\n]*(?:already|collision)[^\n]*#11/i.test(collisionOutput)) {
      pass('merge-tracker renumbers only a real collision and warns with both IDs');
    } else {
      fail(`merge-tracker collision fallback was not loud and deterministic\n${collisionOutput}\n${afterCollision}`);
    }
  } finally {
    rmSync(reservedTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker reserved-number fidelity test crashed: ${e.message}`);
}

// ── DEDUP BLINDNESS FROM `---` / "Empresa" IN A DATA ROW ─────────
// Readers recognized the markdown separator row with `line.includes('---')`,
// which also matched any DATA row whose free text contained three hyphens — a
// URL slug like `Senior-Engineer---Platform-Team`, an em dash typed as
// `---` — or, via the sibling `.includes('Empresa')` guard, a Spanish-market
// company name. Such a row never reached `existingApps`, so it was invisible to
// duplicate detection: re-evaluating that exact role appended a second row
// instead of updating the first in place.
//
// An earlier change fixed the NUMBERING half of this (the separate usedNumbers pass, so the
// hidden row's number is never reissued) and deliberately left `existingApps`
// alone. This covers the dedup half, and pins the row-format check that shares
// the same heuristic.
console.log('\n🧪 Testing dedup blindness from `---` / "Empresa" in a data row...');
try {
  const hyphenTmp = mkdtempSync(join(tmpdir(), 'callback-dedup-hyphen-'));
  try {
    const hData = join(hyphenTmp, 'data');
    const hReports = join(hyphenTmp, 'reports');
    const hAdditions = join(hyphenTmp, 'additions');
    mkdirSync(hData);
    mkdirSync(hReports);
    mkdirSync(hAdditions);

    const hTracker = join(hData, 'applications.md');
    const hHeader =
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n';
    // Row #2 hides behind `---` (URL slug); row #1 hides behind "Empresa"
    // (a Spanish company name). Both must be visible to dedup.
    const hRows =
      '| 2 | 2026-01-05 | Acme Corp | Director, Data Platform | 4.3/5 | Evaluated | ❌ | ' +
      '[2](../reports/002-acme-corp-2026-01-05.md) | URL slug says Senior-Engineer---Platform-Team. |\n' +
      '| 1 | 2026-01-05 | Empresa Ejemplo | Data Lead | 3.9/5 | Evaluated | ❌ | ' +
      '[1](../reports/001-empresa-ejemplo-2026-01-05.md) | Madrid hybrid. |\n';
    writeFileSync(hTracker, hHeader + hRows);
    for (const r of ['002-acme-corp-2026-01-05.md', '001-empresa-ejemplo-2026-01-05.md']) {
      writeFileSync(join(hReports, r), '# fixture\n');
    }

    // Re-evaluation of BOTH existing roles at a higher score. Correct behavior
    // is two in-place updates and zero new rows.
    writeFileSync(join(hAdditions, '002-acme-corp.tsv'),
      '2\t2026-01-06\tAcme Corp\tDirector, Data Platform\tEvaluated\t4.8/5\t❌\t' +
      '[2](reports/002-acme-corp-2026-01-05.md)\tre-evaluated after JD update\n');
    writeFileSync(join(hAdditions, '001-empresa-ejemplo.tsv'),
      '1\t2026-01-06\tEmpresa Ejemplo\tData Lead\tEvaluated\t4.1/5\t❌\t' +
      '[1](reports/001-empresa-ejemplo-2026-01-05.md)\tre-evaluated after JD update\n');

    const hOut = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
      env: { ...process.env, CALLBACK_TRACKER: hTracker, CALLBACK_ADDITIONS: hAdditions },
    });

    if (hOut === null) {
      fail('merge-tracker crashed on the `---`/"Empresa" fixture');
    } else {
      if (/Existing: 2 entries/.test(hOut)) {
        pass('rows containing `---` and "Empresa" are both visible to merge-tracker');
      } else {
        fail(`merge-tracker did not see both rows — expected "Existing: 2 entries", got: ${hOut.split('\n').find(l => l.includes('Existing:')) || '(none)'}`);
      }

      const hMerged = readFileSync(hTracker, 'utf-8');
      const hDataRows = hMerged.split('\n').filter(l => /^\|\s*\d+\s*\|/.test(l));

      if (hDataRows.length === 2) {
        pass('re-evaluating a `---`/"Empresa" row updates in place, no duplicate row appended');
      } else {
        fail(`expected 2 rows after two in-place updates, got ${hDataRows.length}`);
      }

      if (/4\.8\/5/.test(hMerged) && /4\.1\/5/.test(hMerged)) {
        pass('both re-evaluated scores landed on the existing rows');
      } else {
        fail('re-evaluated scores did not reach the existing rows');
      }

      // The separator row must still be found, or new rows land in the wrong
      // place (or nowhere) — the structural match has to keep working.
      if (hMerged.includes('|---|------|')) {
        pass('table separator row survives the merge intact');
      } else {
        fail('table separator row was consumed or rewritten');
      }
    }

    // A FULLY localized header must map through the alias table, not fall back
    // to LEGACY_COLMAP. On a plain 9-column table the fallback happens
    // to line up and hides the bug; with a Location column inserted, the Score
    // cell is read from Location instead — an ES tracker scored "Remote".
    // `date` is not in REQUIRED_HEADER_FIELDS, so a missing `fecha` alias does
    // not fail the header — it resolves with no date column and every row comes
    // back with an empty date. Assert the Fecha column is actually
    // resolved, not silently absent.
    const trackerParse = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const esHeader = '| # | Fecha | Empresa | Puesto | Location | Score | Status | PDF | Report | Notes |';
    const esMap = trackerParse.detectColumns([esHeader]);
    if (esMap && esMap.date === 2 && esMap.score === 6 && esMap.company === 3 && esMap.role === 4 && esMap.location === 5) {
      pass('a fully localized header maps through the alias table');
    } else {
      fail(`localized header did not map: ${JSON.stringify(esMap)}`);
    }

    // The two readers must agree on every shape, or validation skips as
    // furniture what column detection cannot parse.
    const headerShapes = [
      ['| # | Date | Company | Role | Score | Status | PDF | Report | Notes |', true],
      ['| # | Date | Company | Role | Location | Score | Status | PDF | Report | Notes |', true],
      ['| # | Fecha | Empresa | Puesto | Score | Status | PDF | Report | Notes |', true],
      [esHeader, true],
      ['| 4 | 2026-01-05 | Company | Short Row |', false],
      ['| 5 | 2026-01-05 | Empresa | Also Short |', false],
      ['| 6 | 2026-01-05 | Acme Corp | Director | 4.0/5 | Evaluated | ❌ | — | note |', false],
      ['|---|------|---------|------|-------|--------|-----|--------|-------|', false],
    ];
    const disagreements = headerShapes.filter(([line, expected]) => {
      const isHeader = trackerParse.isHeaderRow(line);
      const detects = trackerParse.detectColumns([line]) !== null;
      return isHeader !== detects || isHeader !== expected;
    });
    if (disagreements.length === 0) {
      pass('isHeaderRow and detectColumns agree on every header shape');
    } else {
      fail(`isHeaderRow/detectColumns disagree on: ${disagreements.map(d => d[0].slice(0, 40)).join(' | ')}`);
    }
  } finally {
    rmSync(hyphenTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`dedup blindness test crashed: ${e.message}`);
}

// ── MERGE-TRACKER REQ/JOB-NUMBER DEDUP GUARD ─────────────────────
// Tier-3 dedup (company + fuzzy role match) had no req/job-number awareness:
// two distinct postings at the same company with similarly-worded titles were
// silently collapsed into one row whenever a req/job number in the Notes
// column was the only thing distinguishing them. Covers: (a) same-looking
// titles + different req numbers → NOT a duplicate, (b) same-looking titles +
// same req number → still a duplicate, (c) no req number on either side →
// existing fuzzy-match behavior unchanged, (d) req number on only one side →
// falls back to fuzzy-match behavior (cannot prove a mismatch without both).
console.log('\n🧪 Testing merge-tracker req/job-number dedup guard...');
try {
  const reqTmp = mkdtempSync(join(tmpdir(), 'callback-merge-1524-'));
  try {
    mkdirSync(join(reqTmp, 'data'));
    mkdirSync(join(reqTmp, 'reports'));
    const reqAdditions = join(reqTmp, 'additions');
    mkdirSync(reqAdditions);
    const reqTracker = join(reqTmp, 'data', 'applications.md');
    writeFileSync(reqTracker,
      '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-01 | Fabrikam | Learning Development Designer III | 3.8/5 | Evaluated | ❌ | [1](../reports/001-fabrikam-2026-01-01.md) | Req R_1000001 |\n' +
      '| 2 | 2026-01-01 | Fabrikam | Curriculum Program Coordinator | 3.5/5 | Evaluated | ❌ | [2](../reports/002-fabrikam-2026-01-01.md) | no req number here |\n' +
      '| 3 | 2026-01-01 | Northwind | Operations Analyst | 3.6/5 | Evaluated | ❌ | [3](../reports/003-northwind-2026-01-01.md) | Job 2026-55501 |\n');
    for (const n of [
      '001-fabrikam-2026-01-01', '002-fabrikam-2026-01-01', '003-northwind-2026-01-01',
      '004-fabrikam-2026-01-02', '005-fabrikam-2026-01-02', '006-fabrikam-2026-01-02', '007-northwind-2026-01-02',
    ]) {
      writeFileSync(join(reqTmp, 'reports', `${n}.md`), '# fixture\n');
    }

    // (a) Same-looking title, DIFFERENT req number → must NOT be treated as a duplicate.
    writeFileSync(join(reqAdditions, '004-fabrikam.tsv'),
      '4\t2026-01-02\tFabrikam\tLearning Development Curriculum Designer\tEvaluated\t4.5/5\t❌\t[4](reports/004-fabrikam-2026-01-02.md)\tReq R_1000002 — distinct posting\n');
    // (b) Same-looking title, SAME req number → still a duplicate (lower score → skipped, row untouched).
    writeFileSync(join(reqAdditions, '005-fabrikam.tsv'),
      '5\t2026-01-02\tFabrikam\tLearning Development Designer III (Repost)\tEvaluated\t3.0/5\t❌\t[5](reports/005-fabrikam-2026-01-02.md)\tReq R_1000001 — same posting repost\n');
    // (c) No req number on either side → existing fuzzy-match behavior unchanged (still deduped).
    writeFileSync(join(reqAdditions, '006-fabrikam.tsv'),
      '6\t2026-01-02\tFabrikam\tCurriculum Program Coordinator II\tEvaluated\t3.9/5\t❌\t[6](reports/006-fabrikam-2026-01-02.md)\tno req number, higher score\n');
    // (d) Req number on only one side → cannot prove a mismatch, falls back to fuzzy-match (still deduped).
    writeFileSync(join(reqAdditions, '007-northwind.tsv'),
      '7\t2026-01-02\tNorthwind\tOperations Analyst\tEvaluated\t3.2/5\t❌\t[7](reports/007-northwind-2026-01-02.md)\tno req number on this side\n');

    const reqResult = run(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], { env: { ...process.env, CALLBACK_TRACKER: reqTracker, CALLBACK_ADDITIONS: reqAdditions } });
    if (reqResult === null) {
      fail('merge-tracker.mjs crashed during req/job-number dedup guard test');
    } else {
      const reqMerged = readFileSync(reqTracker, 'utf-8');
      const reqRows = reqMerged.split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| #') && !l.startsWith('|---'));

      // (a) Different req numbers: distinct posting added as a NEW row, existing #1 left untouched.
      const distinctRow = reqRows.find(r => r.includes('Learning Development Curriculum Designer'));
      const originalRow1 = reqRows.find(r => r.includes('Learning Development Designer III') && !r.includes('(Repost)') && !r.includes('Curriculum Designer'));
      if (distinctRow && originalRow1 && originalRow1.includes('3.8/5') && originalRow1.includes('R_1000001')) {
        pass('(#1524a) different req numbers on similar titles → NOT deduped, both rows present');
      } else {
        fail('(#1524a) different req numbers on similar titles were incorrectly deduped');
      }

      // (b) Same req number: still recognized as a duplicate — no separate "(Repost)" row,
      // and since the new score (3.0) is lower than the existing (3.8), the existing row is left as-is.
      const repostRow = reqRows.find(r => r.includes('(Repost)'));
      if (!repostRow && originalRow1 && originalRow1.includes('3.8/5')) {
        pass('(#1524b) same req number on similar titles → still deduped (skipped, lower score)');
      } else {
        fail('(#1524b) same req number should have been deduped away, not added as a new row');
      }

      // (c) No req number on either side: existing fuzzy-match-only behavior preserved — deduped and
      // updated in place (higher score), not appended as a new row.
      const coordinatorRows = reqRows.filter(r => r.includes('Curriculum Program Coordinator'));
      if (coordinatorRows.length === 1 && coordinatorRows[0].includes('3.9/5')) {
        pass('(#1524c) no req number on either side → fuzzy-match behavior unchanged (updated in place)');
      } else {
        fail(`(#1524c) fuzzy-match-only behavior regressed: expected 1 'Curriculum Program Coordinator' row at 3.9/5, got ${coordinatorRows.length}`);
      }

      // (d) Req number on only one side (existing row has "Job 2026-55501", addition has none):
      // cannot prove a mismatch without both numbers, so falls back to fuzzy match → still deduped
      // into exactly one row. The addition's score (3.2) is lower than the existing (3.6), so the
      // existing row is left as-is rather than updated.
      const opsAnalystRows = reqRows.filter(r => r.includes('Operations Analyst'));
      if (opsAnalystRows.length === 1 && opsAnalystRows[0].includes('3.6/5')) {
        pass('(#1524d) req number on only one side → falls back to fuzzy match, still deduped');
      } else {
        fail(`(#1524d) one-sided req number should fall back to fuzzy match: expected 1 'Operations Analyst' row at 3.6/5, got ${opsAnalystRows.length}`);
      }
    }
  } finally {
    rmSync(reqTmp, { recursive: true, force: true });
  }
} catch (e) {
  fail(`merge-tracker req/job-number dedup guard test crashed: ${e.message}`);
}

// ── MERGE-TRACKER CONCURRENT WRITES ─────────────────────
// Report-number reservation is atomic now, but tracker merges are a
// separate read/modify/write step. If two merge-tracker processes read the same
// old applications.md snapshot and then write back independently, one process
// can erase the row added by the other. This fixture gives each process a
// different additions dir and pauses the first process after it has read the
// tracker, making the old race deterministic.
console.log('\n🧪 Testing merge-tracker concurrent writes...');
try {
  let retries = 1;
  while (retries >= 0) {
    const mergeTmp = mkdtempSync(join(tmpdir(), 'callback-merge-lock-'));
    /**
     * Spawn one isolated `merge-tracker.mjs` process against the temporary fixture.
     *
     * Each spawned process receives the same tracker path and lock path but a
     * different additions directory. Without serialization, both processes can
     * read the same old tracker and the later write can lose the other row. The
     * first worker also sends an IPC readiness message after reading the tracker
     * and before its test hold, which lets the test launch the second worker at
     * the exact old race point instead of relying on scheduler timing.
     *
     * @param {string} additionsDir - Directory containing this process's TSV row.
     * @param {number} [holdMs=0] - Optional post-read delay injected into the merge.
     * @returns {{ready: Promise<void>, result: Promise<{code:number|null,stdout:string,stderr:string}>}}
     * Worker readiness and final process result promises.
     */
    function spawnMerge(additionsDir, holdMs = 0) {
      let markReady;
      let readyMarked = false;
      const ready = new Promise(resolve => { markReady = resolve; });
      const result = new Promise(resolve => {
        const child = spawn(NODE, ['engine/merge-tracker.mjs', '--allow-headerless'], {
          cwd: ROOT,
          env: {
            ...process.env,
            CALLBACK_TRACKER: join(mergeTmp, 'data', 'applications.md'),
            CALLBACK_ADDITIONS: additionsDir,
            CALLBACK_BATCH_STATE: join(mergeTmp, 'batch-state.tsv'),
            CALLBACK_TRACKER_LOCK: join(mergeTmp, 'callback-merge-tracker-fixture.lock'),
            CALLBACK_MERGE_HOLD_MS: String(holdMs),
            CALLBACK_MERGE_READY_IPC: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        });
        let stdout = '';
        let stderr = '';
        const resolveReady = () => {
          if (readyMarked) return;
          readyMarked = true;
          markReady();
        };
        child.stdout.on('data', chunk => { stdout += chunk; });
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('message', msg => {
          if (msg?.type === 'merge-tracker-ready') resolveReady();
        });
        child.on('error', err => {
          resolveReady();
          resolve({ code: -1, stdout, stderr: String(err) });
        });
        child.on('close', code => {
          resolveReady();
          resolve({ code, stdout, stderr });
        });
      });
      return { ready, result };
    }

    /**
     * Fail fast when a worker never reaches the deterministic race checkpoint.
     *
     * A missing readiness signal would otherwise hang the test suite. Timing out
     * turns that broken test contract into a normal assertion failure with a clear
     * message.
     *
     * @param {Promise<void>} ready - Worker readiness promise.
     * @param {number} timeoutMs - Maximum milliseconds to wait.
     * @returns {Promise<void>} Resolves when ready arrives before the timeout.
     */
    function waitForReady(ready, timeoutMs) {
      return Promise.race([
        ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('merge worker did not signal readiness')), timeoutMs)),
      ]);
    }

    try {
      mkdirSync(join(mergeTmp, 'data'));
      mkdirSync(join(mergeTmp, 'reports'));
      const additionsA = join(mergeTmp, 'additions-a');
      const additionsB = join(mergeTmp, 'additions-b');
      mkdirSync(additionsA);
      mkdirSync(additionsB);

      writeFileSync(join(mergeTmp, 'data', 'applications.md'),
        '# Applications Tracker\n\n' +
        '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
        '|---|------|---------|------|-------|--------|-----|--------|-------|\n');
      writeFileSync(join(mergeTmp, 'reports', '010-alpha-2026-01-07.md'), '# fixture\n');
      writeFileSync(join(mergeTmp, 'reports', '011-beta-2026-01-07.md'), '# fixture\n');
      writeFileSync(join(additionsA, '010-alpha.tsv'),
        '10\t2026-01-07\tAlpha\tPlatform Engineer\tEvaluated\t4.1/5\t❌\t[10](reports/010-alpha-2026-01-07.md)\tfirst concurrent merge\n');
      writeFileSync(join(additionsB, '011-beta.tsv'),
        '11\t2026-01-07\tBeta\tData Engineer\tEvaluated\t4.2/5\t❌\t[11](reports/011-beta-2026-01-07.md)\tsecond concurrent merge\n');

      const first = spawnMerge(additionsA, 350);
      await waitForReady(first.ready, 10_000); // Widen to 10s
      const second = spawnMerge(additionsB, 0);
      const [firstResult, secondResult] = await Promise.all([first.result, second.result]);

      if (firstResult.code === 0 && secondResult.code === 0) {
        pass('concurrent merge processes both exited successfully');
      } else {
        throw new Error(`concurrent merge process failed: first=${firstResult.code} second=${secondResult.code} stderr=${firstResult.stderr || secondResult.stderr}`);
      }

      const merged = readFileSync(join(mergeTmp, 'data', 'applications.md'), 'utf-8');
      if (merged.includes('Alpha') && merged.includes('Beta')) {
        pass('concurrent tracker merges preserve rows from both processes');
      } else {
        throw new Error(`concurrent tracker merge lost a row: ${merged}`);
      }
      break;
    } catch (e) {
      if (retries > 0) {
        warn(`merge-tracker concurrent write test flaked (${e.message}). Retrying once...`);
        retries -= 1;
      } else {
        fail(`merge-tracker concurrent write test crashed: ${e.message}`);
        break;
      }
    } finally {
      rmSync(mergeTmp, { recursive: true, force: true });
    }
  }
} catch (e) {
  fail(`merge-tracker concurrent write test crashed: ${e.message}`);
}

// ── 12. COLD-START TRIGGER ──────────────────────────────────────

console.log('\n12. Cold-start trigger (deterministic onboarding state)');

try {
  // Virgin env: none of the 4 user-layer prerequisites present → must onboard.
  const virgin = mkdtempSync(join(tmpdir(), 'co-cold-'));
  const v = JSON.parse(run(NODE, ['engine/doctor.mjs', '--json', '--target', virgin]) || '{}');
  if (
    v.onboardingNeeded === true &&
    Array.isArray(v.missing) &&
    v.missing.length === 4 &&
    Array.isArray(v.warnings)
  ) {
    pass('Virgin env → onboarding triggered (4 prerequisites missing)');
  } else {
    fail(`Virgin env not flagged for onboarding: ${JSON.stringify(v)}`);
  }
  rmSync(virgin, { recursive: true, force: true });

  // Fully provisioned env: all 4 present → must NOT onboard.
  const ready = mkdtempSync(join(tmpdir(), 'co-ready-'));
  mkdirSync(join(ready, 'config'), { recursive: true });
  mkdirSync(join(ready, 'modes'), { recursive: true });
  for (const f of ['cv.md', 'config/profile.yml', 'modes/_profile.md', 'portals.yml']) {
    writeFileSync(join(ready, f), 'x');
  }
  const r = JSON.parse(run(NODE, ['engine/doctor.mjs', '--json', '--target', ready]) || '{}');
  if (r.onboardingNeeded === false && Array.isArray(r.warnings)) {
    pass('Provisioned env → no onboarding');
  } else {
    fail(`Provisioned env falsely flagged for onboarding: ${JSON.stringify(r)}`);
  }
  rmSync(ready, { recursive: true, force: true });
} catch (e) {
  fail(`Cold-start trigger test crashed: ${e.message}`);
}

// ── 19. FONT INLINING ────────────────────────────────────

console.log('\n19. Font inlining (data: URLs)');

try {
  // Importing must not trigger the CLI (the import.meta.url guard); it
  // exposes inlineLocalFonts, which renderHtmlToPdf runs before setContent.
  const { inlineLocalFonts } = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);

  // Chromium blocks file:// subresources from setContent() pages (the page
  // stays at about:blank), so ./fonts refs must become data: URLs.
  const fontFile = readdirSync(join(ROOT, 'templates', 'fonts')).find(f => f.endsWith('.woff2'));
  const inlined = await inlineLocalFonts(
    `<style>@font-face { src: url('./fonts/${fontFile}') format('woff2'); }</style>`
  );
  if (inlined.includes('data:font/woff2;base64,') && !inlined.includes('./fonts/')) {
    pass('local ./fonts references are inlined as data: URLs');
  } else {
    fail('./fonts reference was not inlined as a data: URL — fonts will silently fall back');
  }

  // A missing font file must not corrupt the HTML or throw.
  const missing = await inlineLocalFonts(`<style>src: url('./fonts/does-not-exist.woff2');</style>`);
  if (missing.includes(`url('./fonts/does-not-exist.woff2')`)) {
    pass('missing font files keep their original reference');
  } else {
    fail('missing font file mangled the url() reference');
  }

  // Traversal outside templates/fonts/ must never be inlined — neither via ".."
  // segments nor via absolute names (resolve() returns those verbatim).
  const traversal = await inlineLocalFonts(`<style>src: url('./fonts/../cv.md');</style>`);
  if (traversal.includes(`url('./fonts/../cv.md')`)) {
    pass('path traversal outside templates/fonts/ is not inlined');
  } else {
    fail('path traversal escaped the templates/fonts/ directory');
  }
  const absolute = await inlineLocalFonts(`<style>src: url('./fonts//etc/passwd');</style>`);
  if (absolute.includes(`url('./fonts//etc/passwd')`)) {
    pass('absolute-path escape (./fonts//etc/passwd) is not inlined');
  } else {
    fail('absolute-path reference escaped the templates/fonts/ directory');
  }
} catch (e) {
  fail(`font inlining test crashed: ${e.message}`);
}

// ── 21. CJK CV RENDERING (Japanese + Simplified Chinese) ─────────

console.log('\n21. CJK CV rendering (lang="ja" font fallback)');

try {
  // The bundled webfonts are Latin-only, so a Japanese CV (html lang="ja")
  // needs a CJK system-font fallback or it renders as tofu (□) in headless
  // Chromium. This mirrors the existing lang="ar" handling.
  const template = readFileSync(join(ROOT, 'templates', 'cv-template.html'), 'utf-8');

  if (/html\[lang="ja"\]\s+body/.test(template)) {
    pass('cv-template.html has a lang="ja" body rule for CJK text');
  } else {
    fail('cv-template.html is missing a lang="ja" font fallback — Japanese CVs render as tofu (□)');
  }

  // The fallback must name a real CJK font family, not just rely on sans-serif
  // (the generic sans-serif has no CJK glyphs on minimal/CI environments).
  const cjkFonts = ['Hiragino Sans', 'Yu Gothic', 'Noto Sans CJK JP', 'Noto Sans JP', 'Meiryo', 'MS PGothic'];
  const jaBlock = template.slice(template.indexOf('html[lang="ja"]'));
  if (cjkFonts.some((f) => jaBlock.includes(f))) {
    pass('lang="ja" rules name a concrete CJK font family');
  } else {
    fail('lang="ja" rules do not name any CJK font family — CJK fallback will not work');
  }

  for (const templateName of ['cv-template.html']) {
    const zhTemplate = readFileSync(join(ROOT, 'templates', templateName), 'utf-8');
    const zhStart = zhTemplate.indexOf('html[lang="zh-CN"] body');
    const zhBlock = zhStart >= 0 ? zhTemplate.slice(zhStart) : '';
    const zhFonts = ['PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC'];

    if (zhStart >= 0 && zhFonts.some((font) => zhBlock.includes(font))) {
      pass(`${templateName} has concrete zh-CN font fallbacks`);
    } else {
      fail(`${templateName} is missing concrete zh-CN font fallbacks`);
    }

    if (/line-break:\s*strict/.test(zhBlock) && /overflow-wrap:\s*break-word/.test(zhBlock)) {
      pass(`${templateName} applies strict Chinese line breaking without clipping long mixed tokens`);
    } else {
      fail(`${templateName} is missing zh-CN line-breaking safeguards`);
    }

    if (/html\[lang="zh-CN"\]\s+\.contact-row/.test(zhBlock)) {
      pass(`${templateName} applies an explicit zh-CN fallback to contact details`);
    } else {
      fail(`${templateName} is missing an explicit zh-CN contact-row fallback`);
    }
  }

} catch (e) {
  fail(`CJK rendering test crashed: ${e.message}`);
}

// ── 27. ATS LIGATURE SUPPRESSION ────────────────────────────────

console.log('\n27. ATS ligature suppression');

try {
  // Headless Chromium substitutes fi/fl/ffi with the Unicode ligature glyphs
  // U+FB01/FB02/FB03 at PDF layout time. PDF text extractors (what ATS reads)
  // decode them back to those codepoints, so "verification" parses as
  // "veriﬁcation" and a literal keyword search misses it. The templates disable
  // common, contextual, and discretionary ligatures in CSS so the output stays
  // font-independent. A live render-and-extract test is font and OS dependent
  // (the bug only appears where a ligature-bearing font is installed), so it is
  // not reliable in CI; this guards the CSS source, which is the fix itself.
  const LIGATURE_TEMPLATES = [
    'cv-template.html',
  ];
  const variantRe = /font-variant-ligatures:\s*none/;
  const featureRe = /font-feature-settings:\s*"liga"\s*0\s*,\s*"clig"\s*0\s*,\s*"dlig"\s*0/;

  for (const name of LIGATURE_TEMPLATES) {
    const css = readFileSync(join(ROOT, 'templates', name), 'utf-8');
    if (variantRe.test(css) && featureRe.test(css)) {
      pass(`${name} disables ligatures (font-variant-ligatures + font-feature-settings)`);
    } else {
      fail(`${name} is missing ligature suppression (PDF text extraction would read "veriﬁcation" not "verification")`);
    }
  }
} catch (e) {
  fail(`ATS ligature suppression test crashed: ${e.message}`);
}

// ── 28. OPTIONAL PROFILE PHOTO (opt-in, DACH/European) ────

console.log('\n28. Optional profile photo (opt-in, DACH/European)');

try {
  const cvTemplate = readFileSync(join(ROOT, 'templates', 'cv-template.html'), 'utf-8');

  // The opt-in photo must exist as a .cv-photo CSS rule.
  if (/\.cv-photo\s*\{/.test(cvTemplate)) {
    pass('cv-template.html defines a .cv-photo rule');
  } else {
    fail('cv-template.html is missing a .cv-photo rule, so the opt-in photo is not wired');
  }

  // It MUST be floated (taken out of normal flow) so a present photo is wrapped
  // by the text beside it (the classic DACH top-corner photo) and an absent one
  // leaves the layout unchanged. Anchor the check to the .cv-photo rule block so
  // it cannot accidentally read another rule (e.g. the lang="ar" float:left
  // mirror) via offset slicing.
  const photoRule = cvTemplate.match(/\.cv-photo\s*\{[^}]*\}/);
  if (photoRule && /float:\s*right/.test(photoRule[0])) {
    pass('.cv-photo floats right (text wraps when present; absent ⇒ unchanged layout)');
  } else {
    fail('.cv-photo must float so a present photo sits beside the text and an absent one does not shift the layout');
  }

  // The photo is an opt-in {{PHOTO}} slot, empty by default. The agent fills it
  // only when config/profile.yml sets candidate.photo; otherwise it stays empty.
  if (cvTemplate.includes('{{PHOTO}}')) {
    pass('cv-template.html exposes a {{PHOTO}} opt-in slot (empty by default)');
  } else {
    fail('cv-template.html is missing the {{PHOTO}} opt-in slot');
  }

  // The slot MUST sit before the header (outside .header): the float anchors at
  // the top of the page, and removing the line when absent cannot then perturb
  // the header's own structure. Guards against a regression that moves the slot
  // inside .header (which would shift the photoless layout).
  const photoIdx = cvTemplate.indexOf('{{PHOTO}}');
  const headerIdx = cvTemplate.indexOf('<!-- HEADER -->');
  if (photoIdx !== -1 && headerIdx !== -1 && photoIdx < headerIdx) {
    pass('{{PHOTO}} slot precedes the header (outside .header — keeps the photoless layout intact)');
  } else {
    fail('{{PHOTO}} slot must sit before <!-- HEADER --> so an absent photo leaves the header unchanged');
  }

  // The shipped template must NOT carry an active <img>: photos are opt-in,
  // never the default (recruiters in the US/UK/many markets penalize photos).
  if (!/<img[^>]*class="cv-photo"/.test(cvTemplate)) {
    pass('default template has no active <img class="cv-photo"> (opt-in, not default)');
  } else {
    fail('cv-template.html ships an active photo <img> — photos must be opt-in, never default');
  }

  // RTL (Arabic) must mirror the photo to the opposite corner, like the other
  // lang="ar" rules in this template.
  if (/html\[lang="ar"\]\s+\.cv-photo/.test(cvTemplate)) {
    pass('lang="ar" mirrors .cv-photo to the opposite corner');
  } else {
    fail('cv-template.html is missing an RTL mirror for .cv-photo');
  }

} catch (e) {
  fail(`profile photo test crashed: ${e.message}`);
}

// ── 29. CUSTOM INSTRUCTIONS extension point (user-layer) ────

console.log('\n29. Custom instructions extension point (modes/_custom.md)');

try {
  // The template MUST ship — it seeds the user file on first run.
  if (existsSync(join(ROOT, 'modes', '_custom.template.md'))) {
    pass('modes/_custom.template.md exists (seed for the user custom-instructions file)');
  } else {
    fail('modes/_custom.template.md is missing — the custom-instructions seed is not shipped');
  }

  // The user file MUST be in USER_PATHS so an update never overwrites the
  // user's house rules — that is the whole point.
  const { USER_PATHS } = await import(pathToFileURL(join(ROOT, 'engine', 'lib', 'user-paths.mjs')).href);
  if (USER_PATHS.includes('modes/_custom.md')) {
    pass('modes/_custom.md is in USER_PATHS (custom rules survive an update)');
  } else {
    fail('modes/_custom.md is NOT in USER_PATHS — custom instructions would be wiped on update');
  }
} catch (e) {
  fail(`custom instructions test crashed: ${e.message}`);
}


// ── 45. SCAN COOLDOWN FILTER ──────────────────────────────────

console.log('\n45. Scan cooldown filter');
try {
  const { addDays, buildCooldownFilter, shouldDedupScanHistoryRow } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // addDays tests
  if (addDays('2026-06-24', 180) === '2026-12-21') {
    pass('addDays computes date correctly (180 days)');
  } else {
    fail(`addDays expected 2026-12-21 but got ${addDays('2026-06-24', 180)}`);
  }

  // shouldDedupScanHistoryRow tests
  const activeCo = shouldDedupScanHistoryRow({ firstSeen: '2026-06-24', status: 'cooldown:CompanyA:2026-12-21' }, { today: '2026-06-25' });
  const expiredCo = shouldDedupScanHistoryRow({ firstSeen: '2026-06-24', status: 'cooldown:CompanyA:2026-12-21' }, { today: '2026-12-22' });
  if (activeCo === true && expiredCo === false) {
    pass('shouldDedupScanHistoryRow dedups active cooldowns and lets expired ones through');
  } else {
    fail(`shouldDedupScanHistoryRow wrong: activeCo=${activeCo}, expiredCo=${expiredCo}`);
  }

  // buildCooldownFilter tests
  const windows = {
    CompanyA: {
      same_role_days: 180,
      cross_role_bucket: 'all_EM_roles',
      applied_to: ['Senior Software Engineer'],
      last_apply_date: '2026-06-01',
    }
  };

  const filterToday = '2026-06-15'; // within 180 days from 2026-06-01 (cooldownUntil = 2026-11-28)
  const filterExpired = '2026-12-01'; // expired
  const filterBoundary = '2026-11-28'; // exactly cooldownUntil

  const cooldownFilterActive = buildCooldownFilter(windows, filterToday);
  const cooldownFilterExpired = buildCooldownFilter(windows, filterExpired);
  const cooldownFilterBoundary = buildCooldownFilter(windows, filterBoundary);

  // Exact/substring role match test
  const jobSameRole = { company: 'Company A', title: 'Senior Software Engineer' };
  const jobSubRole = { company: 'CompanyA Corp', title: 'Lead Senior Software Engineer' };
  const jobOtherRole = { company: 'Company A', title: 'Staff QA Engineer' };
  const jobCrossRole = { company: 'Company A', title: 'Engineering Manager' };

  if (cooldownFilterActive(jobSameRole).skip === true &&
      cooldownFilterActive(jobSubRole).skip === true &&
      cooldownFilterActive(jobOtherRole).skip === false &&
      cooldownFilterActive(jobCrossRole).skip === true) {
    pass('cooldownFilter active skips same role, substring role, and cross role bucket matches');
  } else {
    fail(`cooldownFilter active: sameRole=${cooldownFilterActive(jobSameRole).skip}, subRole=${cooldownFilterActive(jobSubRole).skip}, otherRole=${cooldownFilterActive(jobOtherRole).skip}, crossRole=${cooldownFilterActive(jobCrossRole).skip}`);
  }

  if (cooldownFilterExpired(jobSameRole).skip === false) {
    pass('cooldownFilter does not skip when cooldown window has expired');
  } else {
    fail('cooldownFilter skipped job after expiration');
  }

  // Boundary day test
  if (cooldownFilterBoundary(jobSameRole).skip === false) {
    pass('cooldownFilter does not skip on boundary day (today === cooldownUntil)');
  } else {
    fail('cooldownFilter skipped job on boundary day');
  }

  // Lookalike company test
  const jobLookalikeCompany = { company: 'CompanyAlpha', title: 'Senior Software Engineer' };
  if (cooldownFilterActive(jobLookalikeCompany).skip === false) {
    pass('cooldownFilter does not match lookalike company (CompanyAlpha vs CompanyA)');
  } else {
    fail('cooldownFilter matched lookalike company');
  }

} catch (e) {
  fail(`cooldown filter tests crashed: ${e.message}`);
}


// ── 45b. SCAN COMPANY+ROLE DEDUP (alias + title normalization) ───────
// Guards scan-time duplicate identity: the scanner keys company+role dedup on
// the provider's company name (often the ATS org, e.g. "Intercom") which may
// differ from the tracker brand ("Fin"), and on a title that a company mutates
// per requisition/location ("Engineer (Berlin)"). buildCompanyCanonicalizer +
// normalizeRoleForDedup collapse both so the same role is not re-evaluated.

console.log('\n45b. Scan company+role dedup (alias + title normalization)');
try {
  const {
    buildCompanyCanonicalizer,
    normalizeRoleForDedup,
    companyRoleDedupKey,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // -- Company alias canonicalization --
  const canon = buildCompanyCanonicalizer({ Fin: ['Intercom', 'Intercom Inc'] });
  if (canon('Intercom') === 'fin' && canon('intercom inc') === 'fin' && canon('Fin') === 'fin') {
    pass('buildCompanyCanonicalizer maps every alias and the canonical name to the canonical label');
  } else {
    fail(`alias canonicalization wrong: Intercom=${canon('Intercom')} "Intercom Inc"=${canon('intercom inc')} Fin=${canon('Fin')}`);
  }
  if (canon('Acme Corp') === 'acme corp') pass('unknown company passes through as lowercased text (unchanged behavior)');
  else fail(`unknown company should pass through: got ${canon('Acme Corp')}`);

  // Malformed / empty alias maps must not crash and must degrade to plain lowercase.
  const emptyCanon = buildCompanyCanonicalizer(undefined);
  const arrayCanon = buildCompanyCanonicalizer(['not', 'a', 'map']);
  const messyCanon = buildCompanyCanonicalizer({ '': ['x'], Fin: [null, 'Intercom', 42] });
  if (emptyCanon('Intercom') === 'intercom' && arrayCanon('Intercom') === 'intercom' && messyCanon('Intercom') === 'fin') {
    pass('canonicalizer tolerates undefined/array/messy alias config without crashing');
  } else {
    fail(`canonicalizer robustness wrong: empty=${emptyCanon('Intercom')} array=${arrayCanon('Intercom')} messy=${messyCanon('Intercom')}`);
  }

  const canonicalCollisionA = buildCompanyCanonicalizer({ Fin: ['Intercom'], Intercom: [] });
  const canonicalCollisionB = buildCompanyCanonicalizer({ Intercom: [], Fin: ['Intercom'] });
  if (canonicalCollisionA('Intercom') === 'intercom' && canonicalCollisionB('Intercom') === 'intercom') {
    pass('canonical company identities win alias collisions regardless of config order');
  } else {
    fail(`canonical alias collision is order-dependent: first=${canonicalCollisionA('Intercom')} second=${canonicalCollisionB('Intercom')}`);
  }

  const ambiguousAliasA = buildCompanyCanonicalizer({ Fin: ['Shared ATS'], Acme: ['Shared ATS'] });
  const ambiguousAliasB = buildCompanyCanonicalizer({ Acme: ['Shared ATS'], Fin: ['Shared ATS'] });
  if (ambiguousAliasA('Shared ATS') === 'shared ats' && ambiguousAliasB('Shared ATS') === 'shared ats') {
    pass('ambiguous aliases fail open instead of merging companies by config order');
  } else {
    fail(`ambiguous alias should pass through: first=${ambiguousAliasA('Shared ATS')} second=${ambiguousAliasB('Shared ATS')}`);
  }

  // -- Title normalization (location suffix + punctuation + requisition-agnostic) --
  if (normalizeRoleForDedup('AI Infrastructure Engineer (Berlin)') === normalizeRoleForDedup('AI Infrastructure Engineer')) {
    pass('normalizeRoleForDedup strips a trailing location tag "(Berlin)"');
  } else {
    fail(`trailing location tag not stripped: "${normalizeRoleForDedup('AI Infrastructure Engineer (Berlin)')}"`);
  }
  if (normalizeRoleForDedup('Platform Engineer [Remote]') === normalizeRoleForDedup('Platform Engineer')) {
    pass('normalizeRoleForDedup strips a trailing remote tag "[Remote]"');
  } else {
    fail(`trailing remote tag not stripped: "${normalizeRoleForDedup('Platform Engineer [Remote]')}"`);
  }
  if (normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)') === 'senior engineer senior') {
    pass('normalizeRoleForDedup strips location suffixes while preserving level qualifiers');
  } else {
    fail(`location suffix/level qualifier handling wrong: "${normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)')}"`);
  }
  if (normalizeRoleForDedup('Engineer (Senior)') !== normalizeRoleForDedup('Engineer (Junior)')) {
    pass('normalizeRoleForDedup keeps trailing seniority variants distinct');
  } else {
    fail('trailing seniority variants over-merged distinct roles');
  }
  if (normalizeRoleForDedup('Engineering Manager, AI Models  Infrastructure') === normalizeRoleForDedup('Engineering Manager — AI Models Infrastructure')) {
    pass('normalizeRoleForDedup collapses punctuation/whitespace (comma vs em-dash, double space)');
  } else {
    fail('punctuation/whitespace not normalized');
  }
  // A mid-title parenthetical is NOT a trailing tag; its words are kept so two
  // genuinely different disciplines do not collapse.
  if (normalizeRoleForDedup('Engineer (Backend), Platform') !== normalizeRoleForDedup('Engineer (Frontend), Platform')) {
    pass('normalizeRoleForDedup keeps mid-title parentheticals distinct (no over-merge)');
  } else {
    fail('mid-title parentheticals over-merged distinct roles');
  }

  // -- End-to-end: the exact URL-new duplicate pairs that leaked before --
  const cases = [
    ['Intercom', 'AI Infrastructure Engineer (Berlin)', 'Fin', 'AI Infrastructure Engineer'],
    ['Intercom', 'Engineering Manager, AI Models Infrastructure', 'Fin', 'Engineering Manager, AI Models Infrastructure'],
    ['Intercom', 'Senior Product Engineer', 'Fin', 'Senior Product Engineer'],
  ];
  let allMatch = true;
  for (const [scanCo, scanTitle, trackCo, trackTitle] of cases) {
    const scanKey = companyRoleDedupKey(scanCo, scanTitle, canon);
    const trackKey = companyRoleDedupKey(trackCo, trackTitle, canon);
    if (scanKey !== trackKey) { allMatch = false; break; }
  }
  if (allMatch) pass('companyRoleDedupKey matches scan-side (Intercom + location-suffixed title) to tracker-side (Fin) across URL-new duplicate pairs');
  else fail('companyRoleDedupKey failed to unify a real-world URL-new duplicate pair');

  // Without an alias, distinct companies must still stay distinct.
  if (companyRoleDedupKey('Acme', 'Engineer', canon) !== companyRoleDedupKey('Globex', 'Engineer', canon)) {
    pass('companyRoleDedupKey keeps unrelated companies distinct');
  } else {
    fail('companyRoleDedupKey collapsed two unrelated companies');
  }
} catch (e) {
  fail(`scan company+role dedup tests crashed: ${e.message}`);
}


// ── 45c. SCAN DEDUP/MATCH KEYS ARE UNICODE-AWARE ─────────────────────
// Those routed the tracker-side keys through
// normalizeTextKey, but scan.mjs still carried two private [a-z0-9] strips.
// On a non-Latin pipeline that strip erases the whole string, so:
//   - normalizeRoleForDedup keyed EVERY Japanese title to '', making two
//     genuinely different roles at one company share a dedupe key — the scan
//     then discarded the second as already-seen.
//   - companyMatch cleaned both sides to '' and its `c1 === c2` equality check
//     reported two unrelated companies as a match.
// Both directions are asserted: distinct inputs must stay distinct, and the
// controls confirm the checks still fire on genuinely identical input.

console.log('\n45c. Scan dedup/match keys are Unicode-aware (non-Latin pipelines)');
try {
  const {
    normalizeRoleForDedup,
    companyRoleDedupKey,
    companyMatch,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { normalizeTextKey } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);

  // -- Discrimination: distinct non-Latin roles must not share a dedupe key --
  const beKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const feKey = companyRoleDedupKey('株式会社アカネ', 'フロントエンドエンジニア');
  if (beKey !== feKey) {
    pass('companyRoleDedupKey keeps two distinct Japanese roles at one company apart');
  } else {
    fail(`distinct Japanese roles collapsed to one dedupe key: ${JSON.stringify(beKey)}`);
  }

  // The role half must actually carry the title, not an empty remainder.
  if (normalizeRoleForDedup('バックエンドエンジニア') !== '') {
    pass('normalizeRoleForDedup preserves a non-Latin title instead of keying it to ""');
  } else {
    fail('normalizeRoleForDedup erased a non-Latin title');
  }

  // -- Discrimination: unrelated non-Latin companies must not match --
  if (companyMatch('株式会社アカネ', '合同会社ゾロ') === false) {
    pass('companyMatch keeps two unrelated Japanese companies apart');
  } else {
    fail('companyMatch reported two unrelated Japanese companies as a match');
  }

  // An empty/absent company on both sides is "no signal", never "identical".
  if (companyMatch('', '') === false && companyMatch(null, undefined) === false) {
    pass('companyMatch treats empty/absent company names as no-match, not as equal');
  } else {
    fail('companyMatch matched two empty/absent company names');
  }

  // -- Controls: the checks must still fire on equivalent input --
  // Comparing a call against itself would be a tautology (a pure function on
  // the same arguments), so these vary the surface form instead — half-width
  // katakana and full-width spacing — and additionally require the shared key
  // to carry the role. Equality alone would still hold if both sides keyed to
  // '', which is precisely the bug being fixed.
  const ctrlKey = companyRoleDedupKey('株式会社アカネ', 'バックエンドエンジニア');
  const ctrlKeyVariant = companyRoleDedupKey('株式会社アカネ', '　ﾊﾞｯｸｴﾝﾄﾞｴﾝｼﾞﾆｱ　');
  if (ctrlKey === ctrlKeyVariant && ctrlKey !== '株式会社アカネ::') {
    pass('control: equivalent Japanese company+role (half-width kana, full-width spacing) still dedupes to one non-empty key');
  } else {
    fail(`control failed: ${JSON.stringify(ctrlKey)} vs ${JSON.stringify(ctrlKeyVariant)}`);
  }
  if (companyMatch('株式会社アカネ', '　株式会社ｱｶﾈ　') === true) {
    pass('control: equivalent Japanese company names (half-width kana, full-width spacing) still match');
  } else {
    fail('control failed: equivalent Japanese company names no longer match');
  }

  // NFKC folds half-width katakana onto the canonical form, so the same title
  // typed either way is one role rather than two.
  // Assert non-empty as well as equal: with the old [a-z0-9] strip both sides
  // keyed to '' and an equality-only assertion would have passed vacuously.
  const halfWidthKey = normalizeRoleForDedup('ｴﾝｼﾞﾆｱ');
  if (halfWidthKey !== '' && halfWidthKey === normalizeRoleForDedup('エンジニア')) {
    pass('normalizeRoleForDedup folds half-width katakana onto full-width (NFKC)');
  } else {
    fail(`half-width/full-width katakana keys wrong: ${JSON.stringify(halfWidthKey)}`);
  }

  // The NFKC pass in normalizeRoleForDedup runs BEFORE the trailing-suffix loop,
  // which is the only thing it is there for: normalizeTextKey already NFKCs at
  // the end, so any assertion on the final key alone cannot detect whether the
  // early pass exists. Full-width brackets are the observable difference — the
  // suffix matcher only recognizes ASCII "(" / "[", so without the early fold
  // "Engineer （Remote）" keeps its tag and keys as 'engineer remote'.
  if (normalizeRoleForDedup('Engineer （Remote）') === 'engineer'
      && normalizeRoleForDedup('Engineer ［Berlin］') === 'engineer') {
    pass('normalizeRoleForDedup strips full-width bracketed location/remote tags (NFKC before suffix loop)');
  } else {
    fail(`full-width bracketed suffix not stripped: ${JSON.stringify(normalizeRoleForDedup('Engineer （Remote）'))}`);
  }

  // -- Regression: Latin behavior and the space-separated key shape are unchanged --
  if (normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)') === 'senior engineer senior') {
    pass('regression: Latin role keys keep their space-separated shape');
  } else {
    fail(`Latin role key shape changed: ${JSON.stringify(normalizeRoleForDedup('Senior Engineer (Senior) (Berlin, Germany)'))}`);
  }
  if (companyMatch('Acme Inc.', 'acme inc') === true && companyMatch('Acme', 'Zoro Inc') === false) {
    pass('regression: Latin companyMatch still matches equivalents and rejects unrelated names');
  } else {
    fail('Latin companyMatch behavior changed');
  }

  // -- Accented Latin: the containment fallback must survive keeping the accent --
  // Before this change the [a-z0-9] strip turned é into a space, which left the
  // \b anchors sitting on ASCII letters, so 'Nestlé Deutschland' vs 'Nestlé'
  // matched. Preserving the accent breaks \b (it is ASCII-only in JS even under
  // the u flag), so the anchors are Unicode lookarounds. A pure-ASCII assertion
  // cannot detect this — the accent has to be at a word edge.
  const accented = [
    ['Nestlé Deutschland', 'Nestlé'],
    ['Ørsted Energy', 'Ørsted'],
    ['Zoë Ltd', 'Zoë'],
    ['Telefónica Tech', 'Telefónica'],   // accent mid-word: matched on main too
  ];
  const accentedMiss = accented.filter(([a, b]) => companyMatch(a, b) !== true);
  if (accentedMiss.length === 0) {
    pass('companyMatch still matches accented Latin names at a word edge (Nestlé, Ørsted, Zoë)');
  } else {
    fail(`accented Latin containment lost: ${JSON.stringify(accentedMiss)}`);
  }

  // The boundary must still bound: a prefix that is not a whole word stays out.
  if (companyMatch('Acme', 'Acmetric Ltd') === false && companyMatch('Nestlé', 'Danone') === false) {
    pass('companyMatch keeps the containment fallback bounded (no bare-substring matching)');
  } else {
    fail('containment fallback over-matched: a non-word-boundary prefix was accepted');
  }

  // The anchor class must be the same one normalizeTextKey keeps, so a mark or
  // a digit at the edge is a letter to the boundary too. Both witnesses put the
  // character *immediately* after the candidate: a case where the next
  // character is a space passes whatever the anchor class is, and would assert
  // nothing. Each one flips if its class is dropped from the lookarounds.
  const matraWitness = companyMatch('टाटा कंपनीी', 'टाटा कंपनी');       // \p{M}
  const digitWitness = companyMatch('Acme2 Ltd', 'Acme');               // \p{N}
  if (matraWitness === false && digitWitness === false) {
    pass('companyMatch anchors treat combining marks and digits as letters (no split mid-word)');
  } else {
    fail(`anchor class too narrow: matra=${matraWitness} digit=${digitWitness} (both should be false)`);
  }
  // Positive direction: a genuine non-Latin containment with a space boundary.
  if (companyMatch('कंपनी सॉफ्टवेयर', 'कंपनी') === true) {
    pass('companyMatch matches a Devanagari name at a space boundary');
  } else {
    fail('Devanagari containment lost at a space boundary');
  }

  // normalizeTextKey's separator arg must not disturb its existing callers.
  if (normalizeTextKey('株式会社アカネ') === '株式会社アカネ'
      && normalizeTextKey('Acme, Inc.') === 'acmeinc'
      && normalizeTextKey('Acme, Inc.', ' ') === 'acme inc') {
    pass('normalizeTextKey default stays solid-key; separator arg only affects opt-in callers');
  } else {
    fail('normalizeTextKey separator arg changed default behavior');
  }
  if (normalizeTextKey(null) === '' && normalizeTextKey(undefined) === '') {
    pass('normalizeTextKey keys null/undefined to "" rather than "null"/"undefined"');
  } else {
    fail(`normalizeTextKey mis-keys nullish input: ${JSON.stringify(normalizeTextKey(null))}`);
  }
} catch (e) {
  fail(`scan Unicode dedup/match key tests crashed: ${e.message}`);
}


// ── 54. _http.mjs — error messages are status code + reason phrase only ──
// WAF challenge pages (seen live: Workday 429s) carry no actionable text —
// whether it is raw HTML markup or a human-readable challenge page ("Security
// Check ... Support ID: ... Client IP: ..."), neither tells the caller
// anything useful. The status code and its standard reason phrase carry the
// signal instead; the raw body is still attached as err.body for callers
// that parse it (engine/providers/jobicy.mjs does, for its own error detail
// extraction).

console.log('\n54. _http.mjs — error message is status + reason phrase only');

try {
  const { fetchJson } = await import(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href);
  const originalFetch = globalThis.fetch;

  const mockFetch = (status, statusText, body, headers = {}) => async () => ({
    ok: false,
    status,
    statusText,
    text: async () => body,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  });

  try {
    globalThis.fetch = mockFetch(429, 'Too Many Requests', '<!DOCTYPE html><html><body><style>body{color:red}</style>Security Check Enable JavaScript and cookies to continue Support ID: 0000000000000000 – Client IP: 203.0.113.42</body></html>', { 'content-type': 'text/html; charset=utf-8' });
    let err;
    try { await fetchJson('https://example.com/api'); } catch (e2) { err = e2; }
    if (err?.message === 'HTTP 429 Too Many Requests') {
      pass('_http.mjs builds the error message from status + reason phrase only');
    } else {
      fail(`error message = ${JSON.stringify(err?.message)}, expected "HTTP 429 Too Many Requests"`);
    }
    if (err && !/Security Check|Support ID|Client IP|<style>|<html/i.test(err.message)) {
      pass('_http.mjs excludes the response body from the error message entirely (HTML or plain text)');
    } else {
      fail(`error message should not contain any body text: ${JSON.stringify(err?.message)}`);
    }
    if (err?.status === 429) pass('_http.mjs sets err.status from the response');
    else fail(`err.status = ${JSON.stringify(err?.status)}, expected 429`);
    if (err?.body?.includes('Support ID')) {
      pass('_http.mjs still attaches the raw body as err.body for callers that need it (e.g. engine/providers/jobicy.mjs)');
    } else {
      fail(`err.body missing or altered: ${JSON.stringify(err?.body)}`);
    }

    // No statusText available (some mocked/edge responses omit it) — falls
    // back to just the status code, no trailing space or "undefined".
    globalThis.fetch = mockFetch(503, '', 'irrelevant body');
    let noReasonErr;
    try { await fetchJson('https://example.com/api'); } catch (e2) { noReasonErr = e2; }
    if (noReasonErr?.message === 'HTTP 503') {
      pass('_http.mjs falls back to just the status code when statusText is empty');
    } else {
      fail(`error message = ${JSON.stringify(noReasonErr?.message)}, expected "HTTP 503"`);
    }

    // Retry-After header is captured onto the error for callers (workday.mjs) to use.
    globalThis.fetch = mockFetch(429, 'Too Many Requests', '', { 'retry-after': '7' });
    let retryAfterErr;
    try { await fetchJson('https://example.com/api'); } catch (e2) { retryAfterErr = e2; }
    if (retryAfterErr?.retryAfter === '7') pass('_http.mjs captures the Retry-After header onto the error');
    else fail(`err.retryAfter = ${JSON.stringify(retryAfterErr?.retryAfter)}, expected "7"`);
  } finally {
    globalThis.fetch = originalFetch;
  }
} catch (e) {
  fail(`_http.mjs error message tests crashed: ${e.message}`);
}

// ── 55. CORE↔WEB CONTRACT FREEZE ────────────────────────────────
// The first-party web (web/) READS these exact core formats. This section
// freezes each surface's canonical shape: a PR that changes a surface must
// ALSO edit these assertions, which makes the change loud in the diff and
// forces the web-coordination step (prefer ADDITIVE — append new columns/
// statuses/blocks at the end; renaming, removing or reordering is BREAKING
// and needs the web updated in lockstep).
console.log('\n55. Core↔web contract freeze');
try {
  // 55.1b tracker URL CELL form. The header label stays `URL`; what
  // changed is the cell, which merge-tracker now writes as `[label](href)`.
  //
  // This belongs in the freeze section for the reason the section exists: the
  // cell is read outside merge-tracker too — by the shared Node row parser and,
  // were the web ever to start reading it, the web. A reader that has not
  // learned the link form does not fail loudly; `normalizeUrl('[l](u)')` is '',
  // and '' means "no URL", so the row silently loses its exact-match dedup
  // tier. Freezing the writer AND both readers here makes any future change to
  // the form edit this assertion.
  const mergeSrc = readFileSync(join(ROOT, 'engine/merge-tracker.mjs'), 'utf-8');
  const parseSrc = readFileSync(join(ROOT, 'engine/tracker-parse.mjs'), 'utf-8');
  const urlCellReaders = [
    ["tracker-parse.mjs exports the shared extractor", /export function extractCellUrl\(/.test(parseSrc)],
    ["merge-tracker.mjs writes the cell through formatUrlCell", /put\('url', formatUrlCell\(/.test(mergeSrc)],
    ["merge-tracker.mjs reads the href before keying", /url: COLMAP\.url != null \? extractCellUrl\(/.test(mergeSrc)],
    ["tracker-parse.mjs returns the href on parsed rows", /url: extractCellUrl\(at\('url'\)\)/.test(parseSrc)],
  ];
  // The greps above prove the extraction is WRITTEN, not that it WINS. A later
  // `row.url = at('url')` in parseTrackerRow overwrote the href with the raw
  // cell after a merge from main, and every grep still passed. So also assert
  // the behaviour: the shared parser hands back the href for a linked cell.
  // scan.mjs's same-title requisition dedup reads row.url from here.
  {
    const { resolveColumns, parseTrackerRow } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const href = 'https://jobs.ashbyhq.com/acme/8a65908d';
    const lines = [
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
      '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
      `| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ❌ | — | n | [ashby](${href}) |`,
    ];
    const got = parseTrackerRow(lines[2], resolveColumns(lines))?.url;
    urlCellReaders.push([`parseTrackerRow returns the href for a linked cell (got ${JSON.stringify(got)})`, got === href]);
  }
  const brokenReaders = urlCellReaders.filter(([, ok]) => !ok).map(([label]) => label);
  if (brokenReaders.length === 0) {
    pass('tracker URL cell: written as a markdown link, and every reader extracts the href');
  } else {
    fail(`tracker URL cell contract broken — ${brokenReaders.join('; ')}. A reader that misses the link form reads the row as having NO url and silently drops it to fuzzy dedup`);
  }

  // 55.2 scan-history.tsv header prefix (engine/lib/scan-history-columns.mjs, the
  // scanner's header and row order → the web's first_seen map)
  const { SCAN_HISTORY_COLUMNS: scanHistoryColumns } = await import(pathToFileURL(join(ROOT, 'engine/lib/scan-history-columns.mjs')).href);
  const SCAN_HISTORY_PREFIX = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';
  if (scanHistoryColumns.slice(0, 7).join('\t') === SCAN_HISTORY_PREFIX) {
    pass('scan-history.tsv columns keep the canonical 7-col prefix (append-only beyond it)');
  } else {
    fail('scan-history.tsv column prefix changed — BREAKING for web readers; appending new columns at the END is the additive path');
  }

  // 55.3 canonical statuses (templates/states.yml → web status pills/actions)
  const statesSrc = readFileSync(join(ROOT, 'templates', 'states.yml'), 'utf-8');
  // Every id in states.yml, hardcoded ON PURPOSE — deriving this list from the
  // file it guards would make the check vacuous. It protected only 6 of the 9,
  // so `responded`, `skip` and `hired` could be deleted from states.yml and this
  // check still passed while claiming it "keeps every canonical status id".
  // 55.3b below reads states.yml dynamically, so it inherits any such loss
  // instead of catching it: with `hired` removed both checks went green while
  // set-status.mjs would reject the terminal-success state as invalid.
  const CANONICAL_STATE_IDS = ['evaluated', 'speculative', 'applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'discarded', 'skip'];
  const missingStates = CANONICAL_STATE_IDS.filter((s) => !new RegExp(`^  - id: ${s}$`, 'm').test(statesSrc));
  if (missingStates.length === 0) {
    pass('templates/states.yml keeps every canonical status id (new ids may be appended)');
  } else {
    fail(`templates/states.yml lost canonical status id(s): ${missingStates.join(', ')} — BREAKING for the web status mapping`);
  }

  // 55.3b The list the app falls back to when states.yml cannot be read must
  // carry every canonical state. `Hired` once drifted out of such a copy, and a
  // landed job could not be recorded.
  const aclPath = join(ROOT, 'web', 'src', 'lib', 'core', 'states.ts');
  if (existsSync(aclPath)) {
    const stateLabels = [...statesSrc.matchAll(/^\s+label:\s*"?([A-Za-z]+)"?\s*$/gm)].map((m) => m[1]);
    const aclSrc = readFileSync(aclPath, 'utf-8');
    const block = aclSrc.match(/const CANONICAL_STATES\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? '';
    const present = new Set([...block.matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]));
    const missing = stateLabels.filter((label) => !present.has(label));
    if (stateLabels.length === 0) fail('templates/states.yml has no label to compare the app with');
    else if (missing.length > 0) fail(`web/src/lib/core/states.ts CANONICAL_STATES is missing: ${missing.join(', ')}`);
    else if (!/const FALLBACK[^=]*=\s*CANONICAL_STATES\b/.test(aclSrc)) fail('web/src/lib/core/states.ts FALLBACK no longer comes from CANONICAL_STATES, so nothing checks it');
    else pass('the app\'s fallback list of statuses covers every state in states.yml');
  }

  // 55.3c the cadence copy is GONE — the web now derives its baseline from the
  // core. Two halves: the core must still EMIT the pure defaults that
  // the web's /api/followups/cadence reads, and the web must not quietly
  // reintroduce a local table (a fallback copy drifts exactly like the original
  // did — states.ts FALLBACK).
  {
    // Assert the EMITTED payload, not just the source text: a regex over the
    // source proves the literal is present, not that the contract the web
    // parses is intact. analyzeFromContent() is the same code path --json
    // prints, driven from strings so it needs no tracker on disk.
    const { analyzeFromContent, DEFAULT_CADENCE } = await import(pathToFileURL(join(ROOT, 'engine/followup-cadence.mjs')).href);
    const emitted = analyzeFromContent(
      '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-06-01 | Acme | Engineer | 4.2/5 | Applied | ❌ | [1](../reports/001-acme.md) | t |\n',
      '',
    );
    const defaults = emitted?.cadenceDefaults;
    const cadKeys = Object.keys(DEFAULT_CADENCE);
    const schemaOk = defaults && typeof defaults === 'object'
      && cadKeys.length > 0
      && cadKeys.every((k) => k === 'interview_followups'
        ? defaults[k] === true
        : Number.isInteger(defaults[k]) && defaults[k] >= 0)
      && Object.keys(defaults).length === cadKeys.length;
    if (schemaOk) {
      pass('followup-cadence --json emits a complete cadenceDefaults for the web to derive from');
    } else {
      fail(`cadenceDefaults payload broken — the web cadence form loses its baseline: ${JSON.stringify(defaults)}`);
    }
    // Every key the web maps must exist under the core's un-suffixed spelling.
    const webKeys = ['applied_first_days', 'applied_subsequent_days', 'applied_max_followups', 'responded_initial_days', 'responded_subsequent_days', 'interview_thankyou_days'];
    const mapped = webKeys.every((k) => {
      const coreKey = k === 'applied_max_followups' ? k : k.replace(/_days$/, '');
      return Number.isInteger(defaults?.[coreKey]);
    });
    if (mapped) {
      pass('every web PROFILE_CADENCE_KEY maps onto a core cadenceDefaults key');
    } else {
      fail('the web _days key mapping no longer lines up with the core cadenceDefaults keys');
    }
    // The defaults are a CONSTANT, so an empty tracker must not withhold them.
    // That is the first-run state (onboarding creates a header-only tracker),
    // and it is precisely when the web form has no profile overrides to fall
    // back on, so a missing baseline leaves every field blank.
    const emptyEmitted = analyzeFromContent(
      '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n',
      '',
    );
    const emptyDefaults = emptyEmitted?.cadenceDefaults;
    // Value equality, not just shape. Returning CADENCE here (defaults PLUS the
    // user's profile overrides) would satisfy every structural check while
    // handing the form one of the user's own overrides as the baseline they
    // would be reverting to, which is the mistake exactly.
    const emptyOk = emptyDefaults && typeof emptyDefaults === 'object'
      && Object.keys(emptyDefaults).length === cadKeys.length
      && cadKeys.every((k) => emptyDefaults[k] === DEFAULT_CADENCE[k]);
    if (emptyOk) {
      pass('followup-cadence emits cadenceDefaults even when the tracker is empty');
    } else {
      fail(`an empty tracker withholds cadenceDefaults, so a first-run web cadence form renders blank: ${JSON.stringify(emptyEmitted)}`);
    }
    // The error must SURVIVE alongside the defaults: stats.mjs short-circuits on
    // result.error before it reads entries, so dropping it while adding the
    // defaults would hand that caller a payload with no entries to iterate.
    if (emptyEmitted?.error === 'No applications found in tracker.') {
      pass('the empty-tracker payload still reports its error alongside the defaults');
    } else {
      fail(`the empty-tracker error was lost, so callers that branch on result.error now fall through: ${JSON.stringify(emptyEmitted)}`);
    }
    const webFollowups = join(ROOT, 'web', 'src', 'lib', 'followups.ts');
    if (existsSync(webFollowups)) {
      const webSrc = readFileSync(webFollowups, 'utf-8');
      if (!/export const CADENCE_DEFAULTS/.test(webSrc)) {
        pass('web/src/lib/followups.ts keeps no hand-copied cadence table');
      } else {
        fail('CADENCE_DEFAULTS was reintroduced in web/src/lib/followups.ts — derive from the core instead');
      }
    }
  }

  // 55.6 The app's own unit suites run from this required check too.
  const webTests = join(ROOT, 'web', 'tests');
  if (!existsSync(webTests)) {
    warn('web/ not present in this checkout, skipping its unit suites');
  } else {
    const webUnits = listTree(webTests, { match: /\.test\.mjs$/ }).map((abs) => relative(ROOT, abs)).sort();
    const WEB_UNIT_BUDGET_MS = Math.max(180_000, webUnits.length * 1_000);
    if (webUnits.length === 0) {
      fail('web/tests contains no *.test.mjs, so nothing checks the app');
    } else if (run(NODE, ['--experimental-strip-types', '--test', ...webUnits], { timeout: WEB_UNIT_BUDGET_MS }) !== null) {
      pass(`the app's ${webUnits.length} unit suites pass`);
    } else {
      const how = describeRunEnd(lastRunFailure(), WEB_UNIT_BUDGET_MS);
      fail(`the app's unit suites failed (${how}) (run: npm test in web/, or node --test ${webUnits.join(' ')})${formatRunFailure()}`);
    }
  }

  // 55.7 The company/role matching key: casing artifacts fold, typed marks do not.
  {
    const { normalizeTextKey: key } = await import(pathToFileURL(join(ROOT, 'engine/tracker-parse.mjs')).href);
    const pairs = [
      // [a, b, mustMatch, why]
      ['İstanbul Tekstil', 'Istanbul Tekstil', true, 'Turkish dotted capital: the dot is an artifact of toLowerCase, not typed'],
      ['Türk İlaç', 'Türk Ilaç', true, 'same artifact mid-word'],
      ['Żubr', 'Zubr', false, 'Polish ż: the dot is a letter the user typed'],
      ['Ėmė', 'Eme', false, 'Lithuanian ė: same class as ż'],
      ['Ġenerali', 'Generali', false, 'Maltese ġ, and Generali is a different real company'],
      ['Škoda', 'Skoda', false, 'the original collision this key exists to prevent'],
      ['Nestlé', 'Nestle', false, 'accent typed by the user'],
      ['İŞ BANKASI', 'Is Bankasi', false, 'Ş is a different letter, not a casing artifact'],
    ];
    const wrong = [];
    for (const [a, b, mustMatch, why] of pairs) {
      const matched = key(a, '') === key(b, '');
      if (matched !== mustMatch) {
        wrong.push(`${JSON.stringify(a)} vs ${JSON.stringify(b)}: ${matched ? 'match' : 'differ'}, expected ${mustMatch ? 'match' : 'differ'} (${why})`);
      }
    }
    if (wrong.length === 0) {
      pass(`company-key pair semantics hold on all ${pairs.length} pairs (casing artifacts fold, typed marks do not)`);
    } else {
      fail(`company-key pair semantics BROKEN — ${wrong.length}: ${wrong.slice(0, 3).join(' | ')}`);
    }
    if (key('Škoda', ' ') !== key('Koda', ' ') && key('日本電産', ' ') !== '') pass('company keys keep Škoda apart from Koda, and Japanese names are not empty');
    else fail('the company-key rules regressed: Škoda collides with Koda, or Japanese names key to empty');
  }

} catch (e) {
  fail(`core↔web contract freeze section crashed: ${e.message}`);
}

// ── 20. PATH RESOLUTION LAYER AND OVERRIDES ───────────────────

console.log('\n20. Path resolution layer and overrides');

try {
  const { getCallbackRoot } = await import(pathToFileURL(join(ROOT, 'engine/path-resolver.mjs')).href);

  // 1. The default, with nothing set, is checked in step 6 below, against a
  //    copy of the resolver: asked of this checkout it is the marker's target
  //    for anyone who has a .callback-data file, and failed for them.
  try {
    // 2. CALLBACK_ROOT should override the resolved path
    const testOverridePath = join(ROOT, 'test-override-path');
    process.env.CALLBACK_ROOT = testOverridePath;
    const overriddenRoot = getCallbackRoot();
    if (overriddenRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_ROOT override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenRoot}, expected ${testOverridePath}`);
    }
    process.env.CALLBACK_ROOT = '';

    // 3. CALLBACK_DATA_DIR should override the resolved path
    process.env.CALLBACK_DATA_DIR = testOverridePath;
    const overriddenDataDirRoot = getCallbackRoot();
    if (overriddenDataDirRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_DATA_DIR override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenDataDirRoot}, expected ${testOverridePath}`);
    }
  } finally {
    // Back to the suite's own data root. Restoring by deleting, as the steps
    // below used to, left every later section resolving to the developer's.
    pinSandboxDataRoot();
  }

  // 4. Test doctor.mjs respects target directory or target override when CALLBACK_ROOT is set
  const tempTarget = mkdtempSync(join(ROOT, `${SCRATCH_PREFIX}co-temp-target-`));
  // The override goes in the child's env, here and below, not in this
  // process's: nothing then has to be put back.
  try {
    const r = JSON.parse(run(NODE, ['engine/doctor.mjs', '--json'], {
      env: { ...process.env, CALLBACK_ROOT: tempTarget, CALLBACK_DATA_DIR: '' },
    }) || '{}');
    if (r.onboardingNeeded === true && r.missing.includes('cv.md')) {
      pass('doctor.mjs respects CALLBACK_ROOT default root check');
    } else {
      fail(`doctor.mjs with CALLBACK_ROOT override failed: ${JSON.stringify(r)}`);
    }

    // 4b. Test doctor.mjs respects CALLBACK_DATA_DIR override
    const rDataDir = JSON.parse(run(NODE, ['engine/doctor.mjs', '--json'], {
      env: { ...process.env, CALLBACK_ROOT: '', CALLBACK_DATA_DIR: tempTarget },
    }) || '{}');
    if (rDataDir.onboardingNeeded === true && rDataDir.missing.includes('cv.md')) {
      pass('doctor.mjs respects CALLBACK_DATA_DIR override check');
    } else {
      fail(`doctor.mjs with CALLBACK_DATA_DIR override failed: ${JSON.stringify(rDataDir)}`);
    }
  } finally {
    rmSync(tempTarget, { recursive: true, force: true });
  }

  // 5. Test .callback-data marker file resolution
  //
  // Against a copy of path-resolver.mjs, never the checkout's own marker. The
  // resolver looks for the marker beside itself, so a copy in a scratch
  // directory reads a scratch marker. This used to write the repo-root marker
  // and put the developer's back afterwards, inside a `catch {}`: an
  // interrupted or failed restore left every script resolving to a temp
  // directory that no longer existed, and said nothing.
  // realpathSync: the copy locates itself through import.meta.url, which Node
  // gives as a real path, and macOS's temp directory is a symlink.
  const tempMarkerCode = realpathSync(mkdtempSync(join(tmpdir(), 'co-temp-marker-code-')));
  const tempMarkerRoot = mkdtempSync(join(tmpdir(), 'co-temp-marker-data-'));
  try {
    mkdirSync(join(tempMarkerCode, 'engine'));
    copyFileSync(join(ROOT, 'engine/path-resolver.mjs'), join(tempMarkerCode, 'engine/path-resolver.mjs'));
    const { getCallbackRoot: getRootWithMarker } = await import(pathToFileURL(join(tempMarkerCode, 'engine/path-resolver.mjs')).href);
    // The marker, and the default behind it, only apply when neither variable
    // is set.
    delete process.env.CALLBACK_ROOT;
    delete process.env.CALLBACK_DATA_DIR;
    const defaultRoot = getRootWithMarker();
    if (defaultRoot === tempMarkerCode) {
      pass('getCallbackRoot() defaults to codebase root when environment variables are unset');
    } else {
      fail(`getCallbackRoot() returned ${defaultRoot}, expected ${tempMarkerCode}`);
    }

    writeFileSync(join(tempMarkerCode, MARKER_FILE), tempMarkerRoot, 'utf-8');
    const resolved = getRootWithMarker();
    if (resolved === tempMarkerRoot) {
      pass('getCallbackRoot() respects .callback-data marker file');
    } else {
      fail(`getCallbackRoot() with marker returned ${resolved}, expected ${tempMarkerRoot}`);
    }
  } finally {
    pinSandboxDataRoot();
    rmSync(tempMarkerCode, { recursive: true, force: true });
    rmSync(tempMarkerRoot, { recursive: true, force: true });
  }

  // 6. Test resolveTrackerPathForWrite
  const { resolveTrackerPathForWrite: getWriteTracker } = await import(pathToFileURL(join(ROOT, 'engine/path-resolver.mjs')).href + '?cachebust=' + Date.now());
  const expectedWritePath = join(ROOT, 'data/applications.md');
  const actualWritePath = getWriteTracker(ROOT);
  if (actualWritePath === expectedWritePath) {
    pass('resolveTrackerPathForWrite() returns the canonical data/applications.md path deterministically');
  } else {
    fail(`resolveTrackerPathForWrite() returned ${actualWritePath}, expected ${expectedWritePath}`);
  }

} catch (e) {
  fail(`Path resolution layer test crashed: ${e.message}`);
}

console.log('\n56. Fingerprint core — JD cross-listing detection');
try {
  const { fingerprintText, similarity, findCrossListings, normalizeJdText, FINGERPRINT_MIN_TEXT } =
    await import(pathToFileURL(join(ROOT, 'engine/fingerprint-core.mjs')).href);

  // A realistic-length JD body (well past FINGERPRINT_MIN_TEXT).
  const baseJd = Array.from({ length: 40 }, (_, i) =>
    `requirement ${i}: build and operate distributed ingestion pipelines with strong ownership of reliability and observability`
  ).join('. ');

  const fp = fingerprintText(baseJd);
  if (/^[0-9a-f]{16}$/.test(fp)) pass('fingerprintText returns 16 hex chars for a real JD body');
  else fail(`fingerprintText returned ${JSON.stringify(fp)}`);
  if (fingerprintText(baseJd) === fp) pass('fingerprintText is deterministic');
  else fail('fingerprintText should be deterministic');

  if (fingerprintText('too short to mean anything') === '') {
    pass(`fingerprintText returns '' under ${FINGERPRINT_MIN_TEXT} normalized chars (no body → no signal)`);
  } else {
    fail('fingerprintText should refuse short texts');
  }

  // Degenerate case: passes the min-length gate but normalizes to <3 tokens
  // (e.g. an unspaced CJK body — one giant token), so no shingle is ever
  // hashed. Must return '' like other unfingerprintable inputs, not an
  // all-zero hash that would score 1.0 against every other degenerate body.
  const unspacedCjkJd = '当社は分散システムの構築と運用を担うシニアデータエンジニアを募集しています信頼性と可観測性に強いオーナーシップを持ちインジェストパイプラインを設計実装運用できる方を歓迎します'.repeat(3);
  const unrelatedBlob = 'x'.repeat(FINGERPRINT_MIN_TEXT + 50);
  if (fingerprintText(unspacedCjkJd) === '' && fingerprintText(unrelatedBlob) === '') {
    pass("fingerprintText returns '' when normalized text has <3 tokens (no shingles → no signal)");
  } else {
    fail(`fingerprintText emitted a fingerprint with <3 tokens: ${JSON.stringify(fingerprintText(unspacedCjkJd))}`);
  }
  if (similarity(fingerprintText(unspacedCjkJd), fingerprintText(unrelatedBlob)) < 0.92) {
    pass('two degenerate <3-token bodies never score as cross-listings');
  } else {
    fail('degenerate <3-token bodies matched each other at similarity ≥ 0.92');
  }

  // Agency re-post: same body, minor cosmetic edits (intro swapped, HTML added).
  const agencyJd = '<p>Our client, a market leader, is hiring!</p>' + baseJd.replace('requirement 3', 'requirement three');
  const simNear = similarity(fp, fingerprintText(agencyJd));
  if (simNear >= 0.92) pass(`near-verbatim re-post scores ≥ 0.92 (got ${simNear.toFixed(3)})`);
  else fail(`near-verbatim re-post scored ${simNear.toFixed(3)}, expected ≥ 0.92`);

  const otherJd = Array.from({ length: 40 }, (_, i) =>
    `duty ${i}: design compensation frameworks and partner with regional HR leadership on annual review cycles`
  ).join('. ');
  const simFar = similarity(fp, fingerprintText(otherJd));
  if (simFar < 0.85) pass(`unrelated JD scores below threshold (got ${simFar.toFixed(3)})`);
  else fail(`unrelated JD scored ${simFar.toFixed(3)}, expected < 0.85`);

  if (similarity(fp, '') === 0 && similarity('', '') === 0 && similarity(fp, 'zzzz') === 0) {
    pass('similarity treats empty/malformed fingerprints as non-matching');
  } else {
    fail('similarity should return 0 for empty/malformed fingerprints');
  }

  if (normalizeJdText('<b>Senior&nbsp;Engineer</b> https://x.co — (m/f/d)!') === 'senior engineer m f d') {
    pass('normalizeJdText strips tags, entities, URLs, punctuation');
  } else {
    fail(`normalizeJdText wrong: ${JSON.stringify(normalizeJdText('<b>Senior&nbsp;Engineer</b> https://x.co — (m/f/d)!'))}`);
  }

  // findCrossListings: different company within window matches; same company
  // (re-post, detect-reposts territory) and stale rows do not.
  const offers = [{ url: 'https://agency.example/j/1', company: 'Hays', title: 'Data Engineer', fingerprint: fp }];
  const history = [
    { url: 'https://acme.example/careers/9', dateStr: '2026-06-20', company: 'Acme', title: 'Data Engineer', fingerprint: fingerprintText(agencyJd) },
    { url: 'https://hays.example/j/0', dateStr: '2026-06-25', company: 'Hays', title: 'Data Engineer', fingerprint: fp },
    { url: 'https://old.example/j/2', dateStr: '2025-01-01', company: 'Globex', title: 'Data Engineer', fingerprint: fp },
    { url: 'https://nofp.example/j/3', dateStr: '2026-06-25', company: 'Initech', title: 'Data Engineer', fingerprint: '' },
  ];
  const found = findCrossListings(offers, history, { today: '2026-07-06' });
  if (found.length === 1 && found[0].row.company === 'Acme' && found[0].score >= 0.92) {
    pass('findCrossListings flags a different-company near-duplicate within the window');
  } else {
    fail(`findCrossListings returned ${JSON.stringify(found.map(m => ({ c: m.row.company, s: m.score })))}`);
  }
  if (findCrossListings([{ url: 'x', company: 'Hays', title: 't', fingerprint: '' }], history, { today: '2026-07-06' }).length === 0) {
    pass('findCrossListings skips offers without a fingerprint');
  } else {
    fail('findCrossListings should skip fingerprint-less offers');
  }
} catch (e) {
  fail(`fingerprint core tests crashed: ${e.message}`);
}

console.log('\n57. Scan history — fingerprint column');
try {
  const { formatScanHistoryRow } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { parseScanHistoryLine } = await import(pathToFileURL(join(ROOT, 'engine/lib/scan-history-columns.mjs')).href);
  const longJd = Array.from({ length: 40 }, (_, i) => `requirement ${i}: build reliable pipelines with observability`).join('. ');
  const withBody = parseScanHistoryLine(formatScanHistoryRow(
    { url: 'https://x.example/j/1', source: 'lever', title: 'Data Engineer', company: 'Acme', location: 'Remote', description: longJd },
    '2026-07-06',
  ));
  if (/^[0-9a-f]{16}$/.test(withBody.fingerprint) && withBody.normalized_company === 'acme' && withBody.listing_key === '') {    pass('formatScanHistoryRow appends a fingerprint column for described offers');
  } else {
    fail(`formatScanHistoryRow row: fingerprint=${JSON.stringify(withBody.fingerprint)}, normalized_company=${JSON.stringify(withBody.normalized_company)}`);
  }
  const withoutBody = parseScanHistoryLine(formatScanHistoryRow(
    { url: 'https://x.example/j/2', source: 'greenhouse', title: 'Data Engineer', company: 'Acme', location: '' },
    '2026-07-06',
  ));
  if (withoutBody.fingerprint === '' && withoutBody.normalized_company === 'acme' && withoutBody.listing_key === '') {    pass('formatScanHistoryRow leaves the fingerprint empty when no description is available');
  } else {
    fail(`formatScanHistoryRow (no body) row: fingerprint=${JSON.stringify(withoutBody.fingerprint)}, normalized_company=${JSON.stringify(withoutBody.normalized_company)}`);
  }
} catch (e) {
  fail(`scan-history fingerprint tests crashed: ${e.message}`);
}

console.log('\n59. CV template resolver (cv-templates.mjs)');
{
  // The unit suite moved to tests/ and is auto-discovered; what stays
  // here is the CLI surface, which discovery does not cover.
  const listed = run(NODE, ['engine/cv-templates.mjs', 'list']);
  if (listed && listed.includes('"name"')) pass('CLI: list cv returns JSON');
  else fail('CLI: list cv did not return JSON');

  // Hermetic: point at a nonexistent profile so this exercises the unset -> base
  // fallback regardless of the developer's real config/profile.yml (cv.template).
  const noProfile = { env: { ...process.env, CALLBACK_PROFILE: join(tmpdir(), 'callback-no-such-profile.yml') } };
  const resolved = run(NODE, ['engine/cv-templates.mjs', 'resolve'], noProfile);
  if (resolved && resolved.endsWith('cv-template.html')) pass('CLI: resolve cv (unset) -> base template');
  else fail(`CLI: resolve cv (unset) unexpected: ${resolved}`);
}


console.log('\n59c. The exported script budget matches the one run() enforces');
{
  const helpersSrc = readFileSync(join(ROOT, 'tests', 'helpers.mjs'), 'utf-8');
  const enforced = [...helpersSrc.matchAll(/execFileSync\(\s*exe\s*,\s*args\s*,\s*\{[^}]*?timeout:\s*([1-9]\d*)\s*(?=[,}])/g)];
  if (enforced.length !== 1) {
    fail(`expected exactly one timeout literal in run()'s execFileSync call, found ${enforced.length}`
      + ' — if that call was refactored or duplicated, update this check alongside it');
  } else if (Number(enforced[0][1]) === DEFAULT_SCRIPT_TIMEOUT_MS) {
    pass(`run()'s enforced timeout (${enforced[0][1]}ms) matches the exported DEFAULT_SCRIPT_TIMEOUT_MS`);
  } else {
    fail(`budget drift: run() enforces ${enforced[0][1]}ms but DEFAULT_SCRIPT_TIMEOUT_MS is ${DEFAULT_SCRIPT_TIMEOUT_MS}ms`);
  }
}

console.log('\nTest layout guard (provider tests live in tests/providers/)');
try {
  const src = readFileSync(join(ROOT, 'tests/test-all.mjs'), 'utf-8');
  // Split markers so this guard never matches its own source.
  const emDash = 'Provider ' + '—';
  const hyphen = 'Provider ' + '- ';
  if (!src.includes(emDash) && !src.includes(hyphen)) {
    pass('no provider sections re-added to test-all.mjs');
  } else {
    fail('provider test section found in test-all.mjs — add a tests/providers/{name}.test.mjs file instead (auto-discovered, no registration)');
  }

  // Scan-run persistence (PR-2): appender writes header once, one row per run.
  const { appendScanRunSummary, SCAN_RUNS_HEADER } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const runsTmp = mkdtempSync(join(tmpdir(), 'scanruns-'));
  const runsFile = join(runsTmp, 'scan-runs.tsv');
  const counters = {
    timestamp: '2026-07-03T14:02:11Z', status: 'completed', companies: 45, boards: 3, found: 120,
    filteredTitle: 40, filteredTier: 5, filteredLocation: 20, filteredPostingAge: 3, filteredSalary: 2,
    filteredContent: 6, filteredCooldown: 1, dupes: 38, newAdded: 8, errors: 0,
    filteredBlacklist: 4, filteredVisa: 7, filteredPostedDate: 2,
    boardsFailed: 5, boardsRecovered: 6,
  };
  appendScanRunSummary(counters, runsFile);
  appendScanRunSummary({ ...counters, timestamp: '2026-07-04T09:00:00Z' }, runsFile);
  const runRows = readFileSync(runsFile, 'utf-8').trim().split('\n');
  if (runRows[0] === SCAN_RUNS_HEADER.trim() && runRows.length === 3
      && runRows[1].startsWith('2026-07-03T14:02:11Z\tcompleted\t45\t3\t120\t')
      // filtered_blacklist + filtered_visa + filtered_posted_date + filtered_country_eligibility
      // + boards_failed + boards_recovered land in the six trailing columns
      // (filtered_country_eligibility defaults to 0 — not supplied above).
      && runRows[1].endsWith('\t4\t7\t2\t0\t5\t6')
      && runRows[2].startsWith('2026-07-04T09:00:00Z\t')) {
    pass('appendScanRunSummary writes the header once, appends one row per run');
  } else {
    fail(`appendScanRunSummary wrong file contents: ${JSON.stringify(runRows)}`);
  }
  rmSync(runsTmp, { recursive: true, force: true });

  // Scan-run persistence, missing parent directory: filePath nested inside a
  // directory that does not exist yet, proving appendScanRunSummary creates its
  // own parent rather than relying on a folder some earlier step happened to make.
  {
    const nestedTmp = mkdtempSync(join(tmpdir(), 'scanruns-nested-'));
    const nestedFile = join(nestedTmp, 'nested', 'deep', 'scan-runs.tsv');
    appendScanRunSummary(counters, nestedFile);
    const nestedRows = readFileSync(nestedFile, 'utf-8').trim().split('\n');
    if (nestedRows[0] === SCAN_RUNS_HEADER.trim() && nestedRows.length === 2
      && nestedRows[1].startsWith('2026-07-03T14:02:11Z\tcompleted\t45\t3\t120\t')) {
      pass('appendScanRunSummary creates a missing nested parent directory and writes header + row');
    } else {
      fail(`appendScanRunSummary with missing nested parent: wrong file contents: ${JSON.stringify(nestedRows)}`);
    }
    rmSync(nestedTmp, { recursive: true, force: true });
  }

  // computeRunStats: header-name parsing, torn rows skipped, failed runs
  // excluded from averages.
  const stats = await import(pathToFileURL(join(ROOT, 'engine/stats.mjs')).href);
  const runsTsv = [
    'timestamp\tstatus\tcompanies\tboards\tfound\tfiltered_title\tfiltered_tier\tfiltered_location\tfiltered_salary\tfiltered_content\tfiltered_cooldown\tdupes\tnew_added\terrors',
    '2026-07-01T08:00:00Z\tcompleted\t45\t3\t100\t30\t5\t20\t2\t6\t1\t30\t6\t0',
    '2026-07-03T08:00:00Z\tcompleted\t45\t3\t140\t50\t5\t20\t2\t6\t1\t46\t10\t1',
    '2026-07-03T09:00:00Z\tfailed\t45\t3\t0\t0\t0\t0\t0\t0\t0\t0\t0\t1',
    '2026-07-03T10:0', // torn row from a crashed append — must be skipped, not crash
  ].join('\r\n');
  const r = stats.computeRunStats(runsTsv);
  // filtered row1 = 30+5+20+2+6+1 = 64; row2 = 50+5+20+2+6+1 = 84; sum 148
  // found sum (completed only) = 240 → filterRemovalPct = 148/240 = 61.7
  // avgFound = 240/2 = 120; avgNew = (6+10)/2 = 8; failed run excluded from averages
  if (r.totalRuns === 3 && r.failedRuns === 1 && r.lastRunDate === '2026-07-03'
      && r.avgFoundPerRun === 120 && r.avgNewPerRun === 8 && r.filterRemovalPct === 61.7) {
    pass('computeRunStats aggregates scan-runs.tsv by header name, skips torn rows (CRLF input)');
  } else {
    fail(`computeRunStats wrong output: ${JSON.stringify(r)}`);
  }
  if (stats.computeRunStats('timestamp\tstatus\n') === null && stats.computeRunStats('') === null) {
    pass('computeRunStats returns null for empty/unknown-schema files');
  } else {
    fail('computeRunStats should return null for empty/unknown-schema input');
  }

  const portalsYml = 'tracked_companies:\n  - name: Acme\n  - name: GlobalCorp\n  - name: DeadInc\n  - name: NetworkDead\njob_boards: []';
  const portalHealthTsv = 'timestamp\tcompany\tstatus\n' +
    '2026-07-01\tDeadInc\tslug_gone\n' +
    '2026-07-02\tDeadInc\tslug_gone\n' +
    '2026-07-03\tDeadInc\tslug_gone\n' +
    '2026-07-01\tNetworkDead\tnetwork\n' +
    '2026-07-02\tNetworkDead\tnetwork\n' +
    '2026-07-03\tNetworkDead\tnetwork\n' +
    '2026-07-01\tGlobalCorp\tnetwork\n' +
    '2026-07-02\tGlobalCorp\treachable\n' +
    '2026-07-01\tUnconfiguredDead\tnetwork\n' +
    '2026-07-02\tUnconfiguredDead\tnetwork\n' +
    '2026-07-03\tUnconfiguredDead\tnetwork\n';
  const p = stats.computePortalStats(portalsYml, null, [], portalHealthTsv);
  if (p && p.persistentlyDead === 2) {
    pass('computePortalStats tracks persistentlyDead count from portal-health.tsv streaks');
  } else {
    fail('computePortalStats failed to compute persistentlyDead streaks');
  }
  const pNull = stats.computePortalStats(portalsYml, null, [], null);
  if (pNull && pNull.persistentlyDead === 0) {
    pass('computePortalStats gracefully handles null portalHealthTsv');
  } else {
    fail('computePortalStats failed on null portalHealthTsv');
  }

  // auth/server/unknown statuses count toward the persistent-dead streak too
  // (previously they were recorded as 'reachable' and never escalated): a WAF
  // 403ing the scanner every run is coverage decay exactly like a dead slug.
  const portalsYml2 = 'tracked_companies:\n  - name: WafBlocked\n  - name: FlakyServer\njob_boards: []';
  const authHealthTsv = 'timestamp\tcompany\tstatus\n' +
    '2026-07-01\tWafBlocked\tauth\n' +
    '2026-07-02\tWafBlocked\tauth\n' +
    '2026-07-03\tWafBlocked\tauth\n' +
    '2026-07-01\tFlakyServer\tserver\n' +
    '2026-07-02\tFlakyServer\treachable\n' + // recovery resets the streak
    '2026-07-03\tFlakyServer\tserver\n';
  const p2 = stats.computePortalStats(portalsYml2, null, [], authHealthTsv);
  if (p2 && p2.persistentlyDead === 1) {
    pass('computePortalStats counts auth/server streaks as persistently dead; recovery resets');
  } else {
    fail(`computePortalStats auth/server streaks wrong: ${JSON.stringify(p2?.persistentlyDead)}`);
  }

  // A streak from an entry that is no longer probed (moved to
  // scan_method: websearch, provider dropped, renamed) must not stand as a
  // permanent 🚨 — nothing it can write will ever clear it. Staleness is
  // relative to the newest row in the file, not the wall clock.
  const portalsYml3 = 'tracked_companies:\n  - name: MovedToWebsearch\n  - name: StillFailing\njob_boards: []';
  const staleHealthTsv = 'timestamp\tcompany\tstatus\n' +
    '2026-07-01\tMovedToWebsearch\tslug_gone\n' +
    '2026-07-02\tMovedToWebsearch\tslug_gone\n' +
    '2026-07-03\tMovedToWebsearch\tslug_gone\n' +
    '2026-08-10\tStillFailing\tslug_gone\n' +
    '2026-08-11\tStillFailing\tslug_gone\n' +
    '2026-08-12\tStillFailing\tslug_gone\n';
  const p3 = stats.computePortalStats(portalsYml3, null, [], staleHealthTsv);
  if (p3 && p3.persistentlyDead === 1) {
    pass('computePortalStats ignores failure streaks from entries no longer probed');
  } else {
    fail(`computePortalStats stale-streak gate wrong: ${JSON.stringify(p3?.persistentlyDead)}`);
  }

  // scan.mjs computeConsecutiveFailures — same inverted rule at the source:
  // any non-healthy status increments, reachable/empty reset, and a legacy
  // 4-status TSV computes identical streaks to before the change.
  const { computeConsecutiveFailures } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const streaks = computeConsecutiveFailures([
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'B', status: 'server' },
    { company: 'B', status: 'empty' },     // empty is healthy → resets
    { company: 'C', status: 'slug_gone' }, // legacy status still counts
    { company: 'C', status: 'network' },
    { company: 'D', status: 'reachable' },
  ]);
  if (streaks.get('A') === 3 && streaks.get('B') === 0 && streaks.get('C') === 2 && streaks.get('D') === 0) {
    pass('computeConsecutiveFailures: auth/server/unknown count, reachable/empty reset, legacy statuses unchanged');
  } else {
    fail(`computeConsecutiveFailures wrong streaks: ${JSON.stringify([...streaks])}`);
  }
} catch (e) {
  fail(`test layout guard: ${e.message}`);
}

console.log('\n62. User path drift-guard (no codebase-root path resolution for user-layer files)');
try {
  const USER_SEGMENTS = [
    'data', 'reports', 'output',
    'cv.md', 'article-digest.md', 'portals.yml',
    'config/profile.yml',
    'applications.md', 'pipeline.md', 'active-interviews.md', 'follow-ups.md',
    'scan-history.tsv', 'scan-runs.tsv', 'salary-observations.tsv',
    'assessments.tsv', 'pdf-index.tsv', 'batch-state.tsv',
  ];
  const segAlt = USER_SEGMENTS.map(s => s.replace(/\./g, () => '\\.').replace(/\//g, () => '[/\\\\]')).join('|');

  const listScripts = (dir) => {
    const out = [];
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      const p = join(dir, name);
      const statResult = statSync(p);
      if (statResult.isDirectory()) continue;
      if (!name.endsWith('.mjs')) continue;
      if (/-tests?\.mjs$/.test(name) || /\.test\.mjs$/.test(name)) continue;
      out.push(p);
    }
    return out;
  };

  const violations = [];

  for (const file of listScripts(ROOT)) {
    const src = readFileSync(file, 'utf8');
    const lines = src.split('\n');

    const codeRootVars = new Set();
    for (const m of src.matchAll(/const\s+(\w+)\s*=\s*dirname\(fileURLToPath\(import\.meta\.url\)\)/g)) codeRootVars.add(m[1]);
    for (const m of src.matchAll(/const\s+(\w+)\s*=\s*process\.cwd\(\)/g)) codeRootVars.add(m[1]);
    if (codeRootVars.size === 0) continue;

    const varAlt = [...codeRootVars].join('|');
    const joinRe = new RegExp(`\\b(?:join|resolve)\\(\\s*(?:${varAlt})\\s*,\\s*'(?:${segAlt})`, 'g');

    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) return;
      let m;
      joinRe.lastIndex = 0;
      while ((m = joinRe.exec(line)) !== null) {
        violations.push({ file: file.replace(ROOT + '\\', '').replace(ROOT + '/', ''), line: i + 1, root: m[1], code: trimmed.slice(0, 90) });
      }
    });
  }

  if (violations.length === 0) {
    pass('all user-layer paths resolve through getCallbackRoot() (no silent split)');
  } else {
    fail(`${violations.length} user-layer path(s) built from the CODEBASE root instead of getCallbackRoot():\n` +
      violations.map(v => `    ${v.file}:L${v.line} (${v.root}) ${v.code}`).join('\n')
    );
  }
} catch (e) {
  fail(`user path drift-guard check crashed: ${e.message}`);
}

// ---------------------------------------------------------------------------
console.log('\n72. formatRunFailure keeps the END of an over-long stream');

try {
  // A red run is the only time this output is read, so what it keeps decides
  // whether a CI failure is actionable. It kept the head. For the suites here,
  // which print a tick per assertion, the head is the setup that PASSED and the
  // tail carries the `Results:` line and the newest cases — so the later a case
  // was added, the more certain it was to be cut.
  //
  // Drive it through a real failing run() rather than by reaching into the
  // module's private lastFailure, so this covers the path CI actually takes.
  const CAP = 1200;
  const HEAD = 'HEAD-MARKER-AN-EARLY-STACK-WOULD-SIT-HERE';
  const marker = 'TAIL-MARKER-THE-RESULTS-LINE-SITS-HERE';
  const FILL = 8000;
  // One line, no newlines. formatRunFailure re-indents every newline in the
  // clipped text, which would inflate any length measured off the rendered
  // string; a newline-free payload keeps the arithmetic below exact.
  //
  // Exit from the write CALLBACK, not the next statement: stdout to a pipe is
  // async, and process.exit() discards whatever has not flushed — which would
  // silently shrink the fixture and make the cap assertion pass for the wrong
  // reason.
  const okOut = run(NODE, ['-e',
    `process.stdout.write('${HEAD}' + 'x'.repeat(${FILL}) + '${marker}', () => process.exit(1));`]);
  const streamLen = HEAD.length + FILL + marker.length;

  if (okOut !== null) {
    fail('formatRunFailure fixture: the child was expected to exit non-zero');
  } else {
    const rendered = formatRunFailure(CAP);

    if (rendered.includes(marker)) {
      pass('formatRunFailure keeps the tail of an over-long stdout (the failure summary)');
    } else {
      fail('formatRunFailure dropped the tail — a red run loses its newest assertions and its Results line');
    }

    // Never zero head: an early stack trace is the other common shape, and
    // keeping only the tail would just invert the bug rather than fix it.
    if (rendered.includes(HEAD)) {
      pass('formatRunFailure still keeps the head (an early stack trace survives too)');
    } else {
      fail('formatRunFailure dropped the head — tail-only inverts the original defect');
    }

    if (/\.\.\. \(\d+ more chars elided\)/.test(rendered)) {
      pass('formatRunFailure marks the elision with the dropped-character count');
    } else {
      fail('formatRunFailure elides silently — a reader cannot tell output is missing');
    }

    // The cap is a promise about the returned string, so the marker's own
    // width has to come out of the budget rather than sit on top of it.
    //
    // Measure via the reported dropped-count rather than off `rendered`: the
    // caller re-indents newlines and prefixes ` (exit N)\n    stdout: `, so the
    // rendered length is not the clipped length. kept = streamLen - dropped is
    // exact, and this fixture has no newlines of its own to be re-indented.
    const elided = rendered.match(/\.\.\. \((\d+) more chars elided\)/);
    if (!elided) {
      fail('formatRunFailure cap check: no elision marker to measure against');
    } else {
      const dropped = Number(elided[1]);
      const markerLen = `\n    ... (${dropped} more chars elided)\n`.length;
      const clipped = (streamLen - dropped) + markerLen;
      if (clipped <= CAP) {
        pass(`formatRunFailure keeps the clipped stream within maxChars, marker included (${clipped} <= ${CAP})`);
      } else {
        fail(`formatRunFailure overruns its own cap: ${clipped} chars returned for maxChars=${CAP} (marker not budgeted)`);
      }
    }

    // Squeeze the content budget down to exactly two characters — the smallest
    // that can still hold both ends. Math.floor(budget * 0.35) is 0 below
    // budget 3, so without a floor the head vanishes here and the tail takes
    // everything, which is the inversion this whole case exists to prevent.
    //
    // Own fixture with single-character boundaries that appear nowhere else in
    // the rendered output — not in ` (exit 1)`, not in `stdout: `, not in the
    // marker — so "both ends survived" is asserted precisely rather than by
    // matching a letter that could have come from anywhere.
    const TINY_FILL = 500;
    const okTiny = run(NODE, ['-e',
      `process.stdout.write('<' + 'x'.repeat(${TINY_FILL}) + '>', () => process.exit(1));`]);
    if (okTiny !== null) {
      fail('formatRunFailure tiny-budget fixture: the child was expected to exit non-zero');
    } else {
      const tinyLen = TINY_FILL + 2;
      const tinyCap = `\n    ... (${tinyLen} more chars elided)\n`.length + 2;
      const tiny = formatRunFailure(tinyCap);
      if (tiny.includes('<') && tiny.includes('>')) {
        pass('formatRunFailure keeps both ends even at a two-character content budget');
      } else {
        fail(`formatRunFailure drops an end at a two-character budget (head=${tiny.includes('<')}, tail=${tiny.includes('>')})`);
      }
    }
  }
} catch (e) {
  fail(`formatRunFailure clipping check: ${e.message}`);
}

// ── INLINE SECTIONS: END ────────────────────────────────────────

if (INLINE_CHILD !== null) {
  inlineSectionsCompleted = true;
  inlineRunnerFailed = Boolean(process.exitCode);
  // Whatever is still queued for a pipe is lost to an exit; the parent prints
  // the suites straight after, so a cut here would be a hole in mid-log.
  await new Promise((resolve) => process.stdout.write('', resolve));
  await new Promise((resolve) => process.stderr.write('', resolve));
  // exit(), as finish() does: a section may have left a handle open.
  process.exit(0);
}

await runDiscovered();

finish();
