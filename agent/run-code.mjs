/**
 * Runs the code someone writes in interview practice, on tests, and says what came out. It runs in the browser Callback already has for making PDFs: a headless page of its own with no network,
 * no files and nothing of theirs in it, closed when the tests end. JavaScript is the browser's, Python is CPython built for browsers (Pyodide), and SQL is the SQLite inside that.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { browserLaunchOptions } from '../engine/lib/browser-launch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..', 'web', 'node_modules');

/** The languages I can run, and what whoever writes a problem in one has to know. */
export const RUNS = Object.freeze({
  Python: 'Python 3.14 with its standard library and nothing else.',
  JavaScript: 'JavaScript as a browser runs it, with no page to draw on and no packages. A test of something that waits is an async function called on the spot, and what it resolves to is checked.',
  TypeScript: 'TypeScript, run as JavaScript with no page to draw on and no packages. A test of something that waits is an async function called on the spot, and what it resolves to is checked.',
  SQL: 'SQLite 3.39. Window functions and WITH work, and dates are text such as 2026-03-14.',
});

const BOOT_MS = 30_000;
/** In KB: the 8 MB that Python has on a Mac and on Linux. A browser gives an eighth, and a function with a cache that calls itself 300 times needs more. */
const STACK = 8_000;
const TOO_MUCH = 'It used more memory than I give it.';
const PAGE = 'https://run.invalid'; // a name that can never exist, answered from the files below
const RULES = `default-src 'none'; script-src ${PAGE} 'unsafe-eval'; connect-src ${PAGE}; worker-src ${PAGE}`;
const file = (type, ...at) => [type, path.join(...at)];
const FILES = {
  '/worker.js': file('text/javascript', HERE, 'sandbox', 'worker.js'), '/cases.py': file('text/plain', HERE, 'sandbox', 'cases.py'),
  ...Object.fromEntries([['pyodide.mjs', 'text/javascript'], ['pyodide.asm.mjs', 'text/javascript'], ['pyodide.asm.wasm', 'application/wasm'], ['python_stdlib.zip', 'application/zip'], ['pyodide-lock.json', 'application/json']]
    .map(([name, type]) => [`/${name}`, file(type, WEB, 'pyodide', name)])),
};

/** Runs inside the page, and tells each result as it comes. A worker that goes quiet for too long is stopped, and the next test starts in a new one. */
function runInPage({ job, bootMs, eachMs }) {
  return new Promise((resolve) => {
    const told = [];
    const tell = (i, result) => { told.push(self.tell(i, result)); };
    let stopped = 0;
    const start = (from) => {
      const worker = self.ready ?? new Worker('/worker.js');
      self.ready = null; // a worker runs one set of tests
      let at = from;
      let timer;
      const end = (result) => {
        clearTimeout(timer);
        worker.terminate();
        if (result) tell(at, result);
        if (result?.stopped) stopped += 1;
        if (at + 1 >= job.cases.length || stopped === 2) Promise.all(told).then(() => resolve());
        else start(at + 1);
      };
      const wait = (ms) => {
        clearTimeout(timer);
        timer = setTimeout(end, ms, { ok: false, stopped: Math.ceil(ms / 1000) });
      };
      worker.onerror = (event) => end({ ok: false, error: event.message });
      worker.onmessage = ({ data }) => {
        if (data.over) return end(data.over);
        if ('next' in data) at = data.next;
        else tell(at = data.i, data.result);
        if (data.i === job.cases.length - 1) end();
        else wait(Math.max(eachMs, 10 * (data.right ?? 0))); // a busy computer slows a right answer down too
      };
      wait(bootMs);
      worker.postMessage({ job, from });
    };
    start(0);
  });
}

/** A worker has room for half the calls that Node has. A page has ten times as much, so a test that went too deep runs there once more. Null when it does not end, or takes the page down. */
async function inPage(context, job, i, ms) {
  const page = await context.newPage();
  try {
    await page.goto(PAGE);
    await page.addScriptTag({ url: '/worker.js' });
    return await Promise.race([page.evaluate(({ job, i }) => globalThis.script(job, job.cases[i], () => {}), { job, i }), pause(ms, null, { ref: false })]);
  } catch {
    return null;
  } finally {
    await page.close();
  }
}

/** Take the types away with the compiler the app is built with. A line it cannot read is their mistake, said with its number. */
async function withoutTypes({ code, solution, cases }) {
  const dir = mkdtempSync(path.join(tmpdir(), `callback-${process.pid}-`));
  const parts = { code, ...(solution !== null && { solution }), ...Object.fromEntries(cases.map(({ run }, i) => [`test${i}`, run])) };
  try {
    for (const [name, text] of Object.entries(parts)) writeFileSync(path.join(dir, `${name}.ts`), text, { mode: 0o600 });
    const said = await new Promise((resolve) => {
      execFile(process.execPath, [path.join(WEB, 'typescript', 'bin', 'tsc'), '--ignoreConfig', '--noCheck', '--noResolve', '--noLib', '--target', 'esnext', '--module', 'esnext', '--moduleDetection', 'force', '--outDir', path.join(dir, 'out'), ...Object.keys(parts).map((name) => path.join(dir, `${name}.ts`))], { cwd: dir }, (_, out) => resolve(out));
    });
    const [, line, problem] = said.match(/\bcode\.ts\((\d+),\d+\): error TS1\d+: (.+)$/m) ?? [];
    if (line) return { problem: { ok: false, error: `SyntaxError: ${problem}`, line: Number(line) } };
    const read = (name) => readFileSync(path.join(dir, 'out', `${name}.js`), 'utf8').replace(/^export \{\};$/m, '');
    return { code: read('code'), solution: solution === null ? null : read('solution'), cases: cases.map((test, i) => ({ ...test, run: read(`test${i}`) })) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** A browser with an empty page and a worker that knows nothing yet. `python`: the worker starts it at once, which takes seconds. */
async function openPage(python) {
  const browser = await chromium.launch(browserLaunchOptions({ headless: true, proxy: { server: 'http://127.0.0.1:9' }, args: [`--js-flags=--max-old-space-size=512 --stack-size=${STACK} --wasm-stack-switching-stack-size=${STACK}`] }));
  try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    await context.route('**/*', (route) => {
      const { origin, pathname } = new URL(route.request().url());
      const [contentType, at] = (origin === PAGE && FILES[pathname]) || [];
      if (at) return route.fulfill({ contentType, headers: { 'content-security-policy': RULES }, body: readFileSync(at) });
      return origin === PAGE && pathname === '/' ? route.fulfill({ contentType: 'text/html', headers: { 'content-security-policy': RULES }, body: '<!doctype html>' }) : route.abort();
    });
    const page = await context.newPage();
    await page.goto(PAGE);
    if (python) await page.evaluate(() => { self.ready = new Worker('/worker.js'); self.ready.postMessage({ ready: true }); });
    return { browser, context, page };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

/** The page for the next press of "Run". Nobody has used it, and it closes by itself when nobody presses. */
let spare = null;
const close = (opened) => opened.then(({ browser }) => browser.close()).catch(() => {});
function keepSpare(python, ms) {
  const mine = (spare ??= { python, opened: openPage(python) });
  mine.opened.catch(() => {}); // the next press opens its own, and says what is wrong
  clearTimeout(mine.timer);
  mine.timer = setTimeout(() => { if (spare === mine) spare = null; close(mine.opened); }, ms).unref();
}
/** They are writing code, so the first press finds a page too. Each time they go on writing, it stays longer. */
export const getReady = (/** @type {string} */ language) => keepSpare(!/Script$/.test(language), 2 * 60_000);
async function takePage(python) {
  const mine = spare;
  spare = null;
  clearTimeout(mine?.timer);
  const kept = mine?.python === python && await mine.opened.catch(() => null);
  if (kept && await Promise.race([kept.page.evaluate(() => true).catch(() => false), pause(1_000, false, { ref: false })])) return kept;
  if (mine) close(mine.opened);
  return openPage(python);
}

const plain = (source) => source.replace(/^export\s*\{[^}]*\}/gm, '').replace(/^export\s+(?:default\s+|(?=(?:async|function|class|const|let|var)\b))/gm, '');

/**
 * Run `code` on every test. With a `solution`, an answer is right when it equals the solution's; without one, when it equals the test's own `expect`. `run` is code whose last line gives the value, or for SQL the tables. `any_order`: the problem says that the order of a list does not matter.
 * @param {{ language: string, code: string, solution?: string | null, any_order?: boolean, cases: { run: string, expect?: string | null }[] }} job
 * @returns {Promise<{ ok: boolean, got?: string, should?: string, error?: string, line?: number | null, ms?: number, printed?: string,
 *   stopped?: number, skipped?: boolean, broken?: string, mixed?: boolean }[]>} one for each test, in order. `broken`: the test itself is at fault. `stopped`: the seconds it had.
 *   `skipped`: I had to stop before it. `mixed`: not right, and only because the same things come in another order.
 * `spareMs`: how long a page stays open for the next run, for someone who tries, changes a line and tries again.
 */
export async function runCases({ language, code, solution = null, any_order = false, cases }, { bootMs = BOOT_MS, eachMs = 5_000, allMs = 120_000, spareMs = 0 } = {}) {
  const python = !/Script$/.test(language);
  const opened = takePage(python);
  opened.catch(() => {}); // said below, where it is waited for
  let job = { language, code, solution, any_order, cases: cases.map(({ run, expect = null }) => ({ run, expect })) };
  try {
    if (language === 'TypeScript') {
      const { problem, ...stripped } = await withoutTypes(job);
      if (problem) return cases.map(() => problem);
      job = { ...job, ...stripped };
    }
    if (!python) job = { ...job, code: plain(job.code), solution: job.solution && plain(job.solution) };
    const { context, page } = await opened;
    const results = []; // kept out here, because too much memory takes the page down with everything in it
    await page.exposeFunction('tell', (i, result) => { results[i] = result; });
    const crashed = new Promise((resolve) => { page.once('crash', () => resolve(TOO_MUCH)); });
    // Windows holds on to a page that ran out of memory and says nothing. The page only waits for its worker, so one that does not answer is gone.
    const quiet = (async () => {
      while (await Promise.race([page.evaluate(() => true).catch(() => false), pause(10_000, false, { ref: false })])) await pause(1_000, null, { ref: false });
      return TOO_MUCH;
    })();
    const late = new Promise((resolve) => { setTimeout(resolve, allMs, 'All the tests together took too long.').unref(); });
    const error = await Promise.race([page.evaluate(runInPage, { job, bootMs, eachMs }).catch(() => crashed), crashed, quiet, late]);
    if (error) results[results.length] = { ok: false, error }; // the one it was on
    const all = cases.map((_, i) => results[i] ?? { ok: false, skipped: true });
    for (const [i, { error, broken = error }] of all.entries()) if (/^RangeError: Maximum call stack/.test(broken)) all[i] = await inPage(context, job, i, 2 * eachMs) ?? all[i];
    return language === 'TypeScript' ? all.map(({ line, ...rest }) => rest) : all; // without the types, the lines have moved
  } finally {
    const closed = close(opened); // what came out does not wait for it
    if (spareMs) closed.then(() => keepSpare(python, spareMs));
  }
}
