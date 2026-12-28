// A mistyped flag is refused instead of being answered from the defaults. Only temporary files are used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Pass CALLBACK_ROOT for a script that reads the tracker.
function runScriptWithEnv(env, script, ...args) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, ...env },
  });
  assert.equal(r.error, undefined, `${script} failed to spawn: ${r.error?.message}`);
  assert.equal(r.signal, null, `${script} was killed by ${r.signal} (timeout?)`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function runScript(script, ...args) {
  return runScriptWithEnv({}, script, ...args);
}

for (const [form, args] of [
  ['space-separated', ['--min-threshold', 'abc']],
  ['negative', ['--min-threshold', '-5']],
  ['decimal', ['--min-threshold', '1.5']],
  ['extra characters', ['--min-threshold', '10abc']],
  ['unsafe integer', ['--min-threshold=9007199254740992']],
]) {
  test(`analyze-patterns rejects ${form} threshold values`, () => {
    const r = runScript('engine/analyze-patterns.mjs', ...args);
    assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
    assert.match(r.all, /--min-threshold requires a non-negative integer, got/);
  });
}

for (const [form, args] of [
  ['space-separated', ['--min-vendor-n', 'abc']],
  ['zero', ['--min-vendor-n', '0']],
  ['negative', ['--min-vendor-n=-1']],
  ['decimal', ['--min-vendor-n=1.5']],
  ['unsafe integer', ['--min-vendor-n', '9007199254740992']],
]) {
  test(`analyze-patterns rejects ${form} vendor sample values`, () => {
    const r = runScript('engine/analyze-patterns.mjs', ...args);
    assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
    assert.match(r.all, /--min-vendor-n requires a positive integer, got/);
  });
}

test('analyze-patterns rejects a trailing --min-threshold without an operand', () => {
  const r = runScript('engine/analyze-patterns.mjs', '--min-threshold');
  assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
  assert.match(r.all, /--min-threshold requires a value/);
});

test('analyze-patterns rejects a trailing --min-vendor-n without an operand', () => {
  const r = runScript('engine/analyze-patterns.mjs', '--min-vendor-n');
  assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
  assert.match(r.all, /--min-vendor-n requires a value/);
});

// A known flag with no value, or with the next flag as its value.

// archive-posting.mjs parses argv itself.
test('archive-posting: --company --dry-run does not set the company slug to "--dry-run"', () => {
  const r = runScript('engine/archive-posting.mjs', 'https://example.com/job', '--company', '--dry-run');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--company requires a value/);
});

test('archive-posting: --role --dry-run does not set the role slug to "--dry-run"', () => {
  const r = runScript('engine/archive-posting.mjs', 'https://example.com/job', '--role', '--dry-run');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--role requires a value/);
});

// Each case gets a throwaway tracker: a miss here would run a real merge.
function runMergeTracker(root, ...args) {
  const r = spawnSync(process.execPath, [join(ROOT, 'engine/merge-tracker.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
    env: {
      ...process.env,
      CALLBACK_ROOT: root,
      CALLBACK_TRACKER: join(root, 'applications.md'),
      CALLBACK_ADDITIONS: join(root, 'tracker-additions'),
      CALLBACK_TRACKER_LOCK: join(root, 'lock'),
      CALLBACK_TRACKER_DB: join(root, 'applications.db'),
      CALLBACK_REPORTS: join(root, 'reports'),
    },
  });
  assert.equal(r.error, undefined, `merge-tracker.mjs failed to spawn: ${r.error?.message}`);
  assert.equal(r.signal, null, `merge-tracker.mjs was killed by ${r.signal} (timeout?)`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('merge-tracker.mjs rejects --dryrun instead of merging into the tracker', () => {
  const root = mkdtempSync(join(tmpdir(), 'callback-merge-tracker-'));
  try {
    mkdirSync(join(root, 'tracker-additions'));
    mkdirSync(join(root, 'reports'));
    const tracker = join(root, 'applications.md');
    const before = '# Applications Tracker\n\n'
      + '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n'
      + '|---|------|---------|------|-------|--------|-----|--------|-------|\n'
      + '| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ✅ | — | seed row |\n';
    writeFileSync(tracker, before);
    const tsv = join(root, 'tracker-additions', '2-globex.tsv');
    writeFileSync(tsv, '2\t2026-02-02\tGlobex\tManager\tApplied\tN/A\t✅\t—\tnew row\n');
    const r = runMergeTracker(root, '--dryrun');
    assert.equal(r.status, 1, describeSpawn(r, `merge-tracker.mjs --dryrun exited ${r.status}, want 1`));
    assert.match(r.all, /unrecognized flag\(s\): --dryrun/, 'merge-tracker.mjs did not name --dryrun');
    assert.equal(readFileSync(tracker, 'utf-8'), before, '--dryrun changed applications.md');
    assert.equal(readFileSync(tsv, 'utf-8').startsWith('2\t'), true, '--dryrun moved the TSV out of tracker-additions');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('merge-tracker.mjs --help exits 0 and prints usage', () => {
  const root = mkdtempSync(join(tmpdir(), 'callback-merge-tracker-'));
  try {
    const r = runMergeTracker(root, '--help');
    assert.equal(r.status, 0, describeSpawn(r, `merge-tracker.mjs --help exited ${r.status}, want 0`));
    assert.match(r.all, /Usage: node engine\/merge-tracker\.mjs \[options\]/, 'merge-tracker.mjs --help printed no usage block');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const flag of ['--help', '-h']) {
  test(`generate-pdf.mjs ${flag} prints usage without requiring file paths`, () => {
    const r = runScript('engine/generate-pdf.mjs', flag);
    assert.equal(r.status, 0, describeSpawn(r, `exited ${r.status}, want 0`));
    assert.match(r.stdout, /^Usage: node engine\/generate-pdf\.mjs /m);
  });
}

test('generate-pdf.mjs with no arguments still reports missing paths', () => {
  const r = runScript('engine/generate-pdf.mjs');
  assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
  assert.match(r.stderr, /^Usage: node engine\/generate-pdf\.mjs /m);
});
