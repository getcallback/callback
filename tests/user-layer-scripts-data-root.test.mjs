// The person's files in merge-tracker.mjs and
// reserve-report-num.mjs follow the data root (getCallbackRoot(): CALLBACK_ROOT /
// CALLBACK_DATA_DIR > .callback-data marker > repo root), while the app's own
// files (batch/, templates/) stay on the code checkout.
//
// Every case runs the real CLI as a child process from a disposable code root
// holding only the script's import closure, so reading the wrong root cannot be
// masked by the repository's own user-layer files. Each code root also carries a
// decoy user-layer file that a __dirname-relative lookup would pick up instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ADDITION_LABELS } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
// The node_modules that actually serves the repo's packages. A worktree has
// none of its own and resolves from an ancestor checkout, so it is located by
// resolution rather than assumed to be ROOT/node_modules.
const NODE_MODULES = (() => {
  const pkg = createRequire(join(ROOT, 'package.json')).resolve('js-yaml/package.json');
  return pkg.slice(0, pkg.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length);
})();
const MODES = ['CALLBACK_ROOT', 'CALLBACK_DATA_DIR', 'marker'];
// Anything that could point a child at the developer's real files, or change
// the code path under test, is cleared before the per-case env is applied.
const CLEARED_ENV = [
  'CALLBACK_ROOT', 'CALLBACK_DATA_DIR', 'CALLBACK_TRACKER', 'CALLBACK_PROFILE',
  // merge-tracker.mjs moves the TSVs it merges out of the additions directory,
  // and reserve-report-num.mjs writes a sentinel into the reports directory.
  'CALLBACK_ADDITIONS', 'CALLBACK_REPORTS_DIR', 'CALLBACK_FOLLOWUPS',
  'CALLBACK_PDF_INDEX', 'CALLBACK_TRACKER_LOCK',
];

/** Relative-import closure of `entry` (static and literal dynamic imports). */
function importClosure(entry) {
  const seen = new Set();
  const stack = [resolve(ROOT, entry)];
  const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)|^import\s*['"](\.[^'"]+)['"]/gm;
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of readFileSync(file, 'utf-8').matchAll(IMPORT_RE)) {
      const target = resolve(dirname(file), m[1] || m[2] || m[3]);
      if (existsSync(target)) stack.push(target);
    }
  }
  return [...seen].map((f) => relative(ROOT, f).split(sep).join('/'));
}

/**
 * Build {code, data} roots under one temp dir. The code root gets `entry`'s
 * import closure (plus a node_modules junction when the closure needs npm
 * packages); the data root starts empty.
 */
function fixture(t, entry, { nodeModules = false, assets = [] } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'callback-ul-root-')));
  const code = join(dir, 'code');
  const data = join(dir, 'data-root');
  mkdirSync(code);
  mkdirSync(data);
  for (const file of [...importClosure(entry), ...assets]) {
    mkdirSync(dirname(join(code, file)), { recursive: true });
    copyFileSync(join(ROOT, file), join(code, file));
  }
  const link = join(code, 'node_modules');
  if (nodeModules) symlinkSync(NODE_MODULES, link, 'junction');
  t.after(() => {
    // Drop the junction first so cleanup can never reach into the real node_modules.
    if (nodeModules) {
      try { unlinkSync(link); } catch { try { rmdirSync(link); } catch { /* already gone */ } }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { dir, code, data };
}

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Child env selecting the data root via `mode`; the marker lives in the code root. */
function envFor(mode, { code, data }, extra = {}) {
  const env = { ...process.env };
  for (const key of CLEARED_ENV) delete env[key];
  if (mode === 'marker') writeFileSync(join(code, '.callback-data'), data);
  else env[mode] = data;
  return { ...env, ...extra };
}

function run(f, script, args, env, input) {
  const result = spawnSync(process.execPath, [join(f.code, script), ...args], {
    cwd: f.dir, // neither root, so a cwd-relative path cannot pass by accident
    env,
    input,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  assert.equal(result.error, undefined, `${script} failed to spawn: ${result.error?.message}`);
  assert.equal(result.signal, null, `${script} was killed by ${result.signal}`);
  return { ...result, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

// ── merge-tracker.mjs / reserve-report-num.mjs ───────────────────────────────

/** The next report number, asked for by a script in the code root. */
function reserveOne(f, env) {
  write(join(f.code, 'reserve-one.mjs'), "import { formatReportNumber, reserveReportNumbers } from './engine/reserve-report-num.mjs';\nconsole.log(formatReportNumber((await reserveReportNumbers(1))[0]));\n");
  return run(f, 'reserve-one.mjs', [], env);
}

const TRACKER = '# Applications Tracker\n\n'
  + '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n'
  + '|---|------|---------|------|-------|--------|-----|--------|-------|\n';

for (const mode of MODES) {
  test(`merge-tracker.mjs adds the row to the tracker of the data root (${mode})`, (t) => {
    const f = fixture(t, 'engine/merge-tracker.mjs', { nodeModules: true, assets: ['templates/states.yml', 'engine/tracker-aliases.json'] });
    for (const root of [f.code, f.data]) write(join(root, 'data', 'applications.md'), TRACKER);
    write(join(f.data, 'batch', 'tracker-additions', '005-acme.tsv'),
      `${ADDITION_LABELS}5\t2026-11-02\tAcme\tData Engineer\tEvaluated\t4.6/5\t❌\t—\tnew\n`);
    const result = run(f, 'engine/merge-tracker.mjs', [], envFor(mode, f));
    assert.equal(result.status, 0, describeSpawn(result));
    assert.match(readFileSync(join(f.data, 'data', 'applications.md'), 'utf-8'), /\| 5 \| 2026-11-02 \| Acme \|/);
    assert.equal(readFileSync(join(f.code, 'data', 'applications.md'), 'utf-8'), TRACKER);
  });

  test(`reserve-report-num.mjs counts the reports of the data root (${mode})`, (t) => {
    const f = fixture(t, 'engine/reserve-report-num.mjs', { nodeModules: true, assets: ['engine/tracker-aliases.json'] });
    write(join(f.code, 'reports', '007-globex-2026-11-02.md'), '# Globex\n');
    write(join(f.data, 'reports', '001-acme-2026-11-02.md'), '# Acme\n');
    const result = reserveOne(f, envFor(mode, f));
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(result.stdout.trim(), '002', result.output);
  });
}
