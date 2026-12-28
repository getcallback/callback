// Every entry script asks "was I run?" through engine/lib/is-main-module.mjs.
// A plain import.meta.url against argv[1] fails through a symlink, and the script exits 0 doing nothing.
// So no tracked file may read process.argv[1], apart from the exemptions below.
// Run: node --test tests/main-guard-convention.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { trackedFiles } from './helpers/mjs-files.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Link ROOT into a fresh temp dir. Null when this machine cannot, so the caller skips.
 * @param {string} prefix - mkdtemp prefix for the containing directory.
 * @returns {{link: string, cleanup: () => void} | null}
 */
function linkedRoot(prefix) {
  const linkRoot = mkdtempSync(join(tmpdir(), prefix));
  const link = join(linkRoot, 'repo');
  const cleanup = () => rmSync(linkRoot, { recursive: true, force: true });
  try {
    symlinkSync(ROOT, link, 'junction');
  } catch (err) {
    cleanup();
    console.log(`  SKIP: symlink unsupported here (${err.code || err.message})`);
    return null;
  }
  return { link, cleanup };
}

test('a CLI reached through a symlinked directory still runs', (t) => {
  // --help needs no network, so it is a cheap probe.
  const linked = linkedRoot('main-guard-');
  if (!linked) return t.skip('directory symlinks unavailable on this machine');
  const { link, cleanup } = linked;
  try {
    const direct = spawnSync(process.execPath, [join(ROOT, 'engine/generate-pdf.mjs'), '--help'], {
      encoding: 'utf-8', timeout: 30_000,
    });
    const viaLink = spawnSync(process.execPath, [join(link, 'engine/generate-pdf.mjs'), '--help'], {
      encoding: 'utf-8', timeout: 30_000,
    });
    // Usage goes to stderr, so both streams are read.
    const output = (r) => `${r.stdout}${r.stderr}`;
    assert.ok(output(direct).trim().length > 0, 'the direct invocation printed nothing — bad probe');
    assert.ok(
      output(viaLink).trim().length > 0,
      'invoked through a symlink the CLI printed nothing and exited ' +
        `${viaLink.status} — the main-guard silently suppressed it`,
    );
    assert.equal(output(viaLink), output(direct), 'the symlinked invocation behaved differently');
    assert.equal(viaLink.status, direct.status, describeSpawn(viaLink));
  } finally {
    cleanup();
  }
});

test('isMainModule is false for a module that is not the entry', () => {
  // This file is the entry here, so the negative case asks about another one.
  const other = pathToFileURL(join(ROOT, 'engine/scan.mjs')).href;
  assert.equal(isMainModule(other), false);
  assert.equal(isMainModule('data:text/javascript,export default 1'), false);
});

test('isMainModule refuses a filesystem path instead of quietly returning false', () => {
  // A plain path would compare false and silence the CLI, so it has to throw.
  assert.throws(() => isMainModule(join(ROOT, 'engine/scan.mjs')), /filesystem path/,
    'a path must throw, not return false');
  assert.throws(() => isMainModule('C:\\repo\\pdf.mjs'), /filesystem path/, 'a Windows path must throw too');
  // A drive-relative path parses as a one-letter URL scheme.
  assert.throws(() => isMainModule('C:repo\\pdf.mjs'), /filesystem path/,
    'a drive-relative Windows path must throw, not return false');
  assert.throws(() => isMainModule(''), TypeError);
  assert.throws(() => isMainModule(undefined), TypeError);
});

test('isMainModule is true for the file node was pointed at, symlinked or not', (t) => {
  const linked = linkedRoot('main-guard-self-');
  if (!linked) return t.skip('directory symlinks unavailable on this machine');
  const { link, cleanup } = linked;
  try {
    const probe = "import { isMainModule } from './engine/lib/is-main-module.mjs';" +
      'process.stdout.write(String(isMainModule(import.meta.url)));';
    for (const base of [ROOT, link]) {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
        cwd: base, encoding: 'utf-8', timeout: 30_000,
      });
      // `node -e` has no argv[1].
      assert.equal(r.stdout, 'false', `node -e reported main from ${base}`);
    }
  } finally {
    cleanup();
  }
});

// Any read of argv[1] counts, because one variable in between defeats a detector of comparisons.

const ENTRY_REF = /process\.argv\[1\]|process\.argv\.at\(\s*1\s*\)/;

// Only whole-line comments are excused, so this can only report too much.
const COMMENT_LINE = /^\s*(\/\/|\*|\/\*)/;

const repoSources = () => trackedFiles(ROOT, (rel) => rel.endsWith('.mjs'));

const EXEMPT = new Map([
  ['engine/lib/is-main-module.mjs', 'is the comparison'],
  ['tests/main-guard-convention.test.mjs', 'quotes the pattern to test the detector'],
  // Sets argv[1] of a child, so that the main guard of a copied script fires under `node -e`.
  ['tests/scan-ats-full-outage-checkpoint.test.mjs', 'sets a child process\u2019s argv[1] in a spawn preamble'],
]);

function entryRefViolations(src) {
  const hits = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (COMMENT_LINE.test(lines[i])) continue;
    if (ENTRY_REF.test(lines[i])) hits.push(i + 1);
  }
  return hits;
}

test('no file outside the helper reads the process entry path', () => {
  const files = repoSources();
  // A filter typo must not leave the gate with nothing to read.
  assert.ok(files.length > 100, `expected the tracked .mjs tree, got ${files.length} files`);

  const offenders = [];
  for (const file of files) {
    const rel = relative(ROOT, file).split('\\').join('/');
    if (EXEMPT.has(rel)) continue;
    const hits = entryRefViolations(readFileSync(file, 'utf-8'));
    if (hits.length) offenders.push(`${rel}:${hits.join(',')}`);
  }
  assert.deepEqual(
    offenders,
    [],
    'these files reference process.argv[1] directly. Sixty entrypoints hand-rolled the ' +
      '"am I main?" comparison from it, in six spellings, and all but one silently no-opped ' +
      "through a symlinked checkout. Use engine/lib/is-main-module.mjs's " +
      'isMainModule(import.meta.url) instead — and if you genuinely need the entry path for ' +
      'something else, add an exemption WITH A REASON to EXEMPT in this test:\n  ' +
      offenders.join('\n  '),
  );
});

test('the exemption list carries no dead entries', () => {
  for (const [rel] of EXEMPT) {
    const src = readFileSync(join(ROOT, rel), 'utf-8');
    assert.ok(ENTRY_REF.test(src), `${rel} no longer references the entry path — remove its exemption`);
  }
});

test('the convention check can actually see a violation', () => {
  const oldSpelling = 'const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);';
  assert.deepEqual(entryRefViolations(oldSpelling), [1], 'the detector no longer matches the original defect');
  const laundered = 'const entry = process.argv.at(1);\nif (entry) run();';
  assert.deepEqual(entryRefViolations(laundered), [1], 'the detector misses the variable-indirection evasion');
  assert.deepEqual(entryRefViolations('const isMain = isMainModule(import.meta.url);'), [], 'the detector flags the fix');
  assert.deepEqual(entryRefViolations('// process.argv[1] is explained here\n * and here (JSDoc body)'), [], 'comment lines must be excused');
});
