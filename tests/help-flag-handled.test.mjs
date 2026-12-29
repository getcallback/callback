// `--help` prints help on every CLI that has one, and the script does not run.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedFiles } from './helpers/mjs-files.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const FIXED = [
  'engine/calibrate.mjs',
  'engine/fetch-jd.mjs',
];

// The CLIs might not stop at --help, so each child gets its own data root and every variable
// that points outside it is cleared.
const sandboxes = [];
function makeRoot(populated) {
  const dir = mkdtempSync(join(tmpdir(), 'co-help-'));
  sandboxes.push(dir);
  mkdirSync(join(dir, 'data'), { recursive: true });
  if (!populated) return dir;

  // Filled, so that a script that runs anyway prints something else than on an empty root.
  writeFileSync(join(dir, 'cv.md'), '# CV\n\nLed a team of 12 and cut costs by 30%.\n');
  writeFileSync(
    join(dir, 'data', 'applications.md'),
    '# Applications Tracker\n\n' +
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n' +
      '|---|------|---------|------|-------|--------|-----|--------|-------|\n' +
      '| 1 | 2026-01-05 | Northwind Robotics | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/001-x.md) | fixture |\n',
  );
  return dir;
}

after(() => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function runIn(root, script, args) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: root,
    encoding: 'utf-8',
    timeout: 60_000,
    env: {
      ...process.env,
      CALLBACK_ROOT: root,
      CALLBACK_DATA_DIR: '',
      CALLBACK_TRACKER: '',
      CALLBACK_PROFILE: '',
      CALLBACK_REPORTS_DIR: '',
    },
  });
  assert.equal(r.error, undefined, `${script} failed to spawn: ${r.error?.message}`);
  return r;
}

const EMPTY_ROOT = makeRoot(false);
const FULL_ROOT = makeRoot(true);

function help(script) {
  return runIn(EMPTY_ROOT, script, ['--help']);
}

for (const script of FIXED) {
  test(`${script} --help prints usage and exits 0`, () => {
    const r = help(script);
    assert.equal(r.status, 0, describeSpawn(r, `exited ${r.status}: ${r.stderr.slice(0, 200)}`));
    assert.match(r.stdout, /^Usage:/m, `no usage block:\n${r.stdout.slice(0, 200)}`);
  });

  test(`${script} --help does not run the script`, () => {
    // Help does not depend on the data, so the same output on an empty and on a filled root shows that
    // the work did not run.
    const empty = runIn(EMPTY_ROOT, script, ['--help']);
    const full = runIn(FULL_ROOT, script, ['--help']);
    assert.equal(
      full.stdout,
      empty.stdout,
      `${script} --help produced different output against a populated data root, so it read the data ` +
        `instead of stopping at the flag:\n--- empty ---\n${empty.stdout.slice(0, 300)}\n--- populated ---\n${full.stdout.slice(0, 300)}`,
    );
    assert.doesNotMatch(empty.stdout, /^\s*\{/, `it printed JSON as well as usage:\n${empty.stdout.slice(0, 200)}`);
  });

  test(`${script} --help names only flags it accepts`, () => {
    const src = readFileSync(join(ROOT, script), 'utf-8');
    const documented = [...help(script).stdout.matchAll(/^\s+(--[a-z0-9-]+)/gm)].map((m) => m[1]);
    assert.ok(documented.length > 0, 'the usage block lists no flags');
    const phantom = documented.filter((f) => f !== '--help' && !src.includes(`'${f}'`));
    assert.deepEqual(phantom, [], `${script} documents flag(s) it does not accept: ${phantom.join(', ')}`);
  });
}

test('-h is accepted wherever --help is, and suppresses the same work', () => {
  // The short alias can be wired to another branch, so -h gets the same proof as --help.
  for (const script of FIXED) {
    const short = runIn(EMPTY_ROOT, script, ['-h']);
    assert.equal(short.status, 0, describeSpawn(short, `${script} -h exited ${short.status}: ${short.stderr.slice(0, 200)}`));
    assert.match(short.stdout, /^Usage:/m, `${script} -h did not print usage`);

    const shortFull = runIn(FULL_ROOT, script, ['-h']);
    assert.equal(
      shortFull.stdout,
      short.stdout,
      `${script} -h read the data root instead of stopping at the flag`,
    );
    assert.equal(short.stdout, help(script).stdout, `${script} answers -h and --help differently`);
  }
});

// CLIs that still ignore --help. The list may only get shorter.
const KNOWN_WITHOUT_HELP = new Set([
  'engine/lib/h1b/install.mjs',
]);

/**
 * Source with comments and template literals blanked, so that a mention of the flag does not count.
 *
 * @param {string} src
 * @returns {string}
 */
function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')       // block comments
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')     // line comments (not a URL's //)
    .replace(/`(?:\\.|[^`\\])*`/g, '``')        // template literals (usage text lives here)
    .replace(/'(?:\\.|[^'\\\n])*'/g, (m) => m)  // single-quoted: KEPT, this is how flags are written
    .replace(/"(?:\\.|[^"\\\n])*"/g, (m) => m); // double-quoted: kept for the same reason
}

/**
 * The CLIs under `root` that discard `--help`, and the allowlisted ones that no longer do.
 * Only files that git knows are graded.
 *
 * @param {string} root - A git working tree.
 * @returns {{offenders: string[], fixed: string[]}}
 */
function helpFlagFindings(root) {
  const offenders = [];
  const fixed = [];
  for (const abs of trackedFiles(root, (rel) => rel.endsWith('.mjs'))) {
    const rel = relative(root, abs).split(sep).join('/');
    if (/(^|\/)tests\//.test(rel)) continue;
    if (/-tests\.mjs$|(^|\/)test-|(^|\/)playwright/.test(rel)) continue;
    const code = codeOnly(readFileSync(abs, 'utf-8'));
    // Code only: is-main-module.mjs shows the call in its own JSDoc.
    if (!code.includes('isMainModule(import.meta.url)')) continue;   // not a CLI
    // The allowlist holds basenames, so both the path and the basename are accepted.
    const key = KNOWN_WITHOUT_HELP.has(rel) ? rel : rel.split('/').pop();
    const handles = /'--help'|"--help"/.test(code);
    if (!handles && !KNOWN_WITHOUT_HELP.has(key)) offenders.push(rel);
    if (handles && KNOWN_WITHOUT_HELP.has(key)) fixed.push(key);
  }
  return { offenders: offenders.sort(), fixed: fixed.sort() };
}

test('no NEW CLI silently swallows --help, and the allowlist only shrinks', () => {
  const { offenders, fixed } = helpFlagFindings(ROOT);
  assert.deepEqual(
    offenders,
    [],
    `these CLIs discard --help, so the flag falls through and the script runs instead:\n  ${offenders.join('\n  ')}`,
  );
  assert.deepEqual(
    fixed,
    [],
    `these now handle --help and should be removed from KNOWN_WITHOUT_HELP:\n  ${fixed.join('\n  ')}`,
  );
});

test('the ratchet grades tracked CLIs only, not a plugin installed into plugins.local/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-help-tracked-'));
  sandboxes.push(dir);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  git('init', '-q');
  const noHelp = 'if (isMainModule(import.meta.url)) run(process.argv.slice(2));\n';
  writeFileSync(join(dir, '.gitignore'), 'plugins.local/\n');
  mkdirSync(join(dir, 'plugins.local', 'probe'), { recursive: true });
  writeFileSync(join(dir, 'plugins.local', 'probe', 'cli.mjs'), noHelp);
  writeFileSync(join(dir, 'shipped-cli.mjs'), noHelp);
  git('add', '-A');

  // The control: tracked, the same source is reported.
  assert.deepEqual(helpFlagFindings(dir), { offenders: ['shipped-cli.mjs'], fixed: [] });
});

test('docs/SCRIPTS.md names the scripts that take --dry-run or --write, and no other script there does', () => {
  const page = readFileSync(join(ROOT, 'docs/SCRIPTS.md'), 'utf-8');
  const line = page.split('\n').find((one) => one.includes('take `--dry-run`')) ?? '';
  const [dry, write] = line.split('changes nothing.').map((part) => [...part.matchAll(/`([a-z][a-z-]+)`/g)].map(([, name]) => name).sort());
  const named = [...new Set([...page.matchAll(/node engine\/([a-z\d-]+)\.mjs/g)].map(([, name]) => name))].sort();
  const taking = (flag) => named.filter((name) => new RegExp(`['"]${flag}['"]`).test(readFileSync(join(ROOT, 'engine', `${name}.mjs`), 'utf-8')));
  assert.deepEqual(dry, taking('--dry-run'));
  assert.deepEqual(write, taking('--write'));
});
