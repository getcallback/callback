// tests/cli-flag-validation.test.mjs — CLIs must reject a mistyped flag
// instead of answering from their defaults.
//
// The failure class engine/lib/cli-flags.mjs exists to end: an unrecognized flag is
// ignored, the value flag it was meant to be falls back to its default, and
// the script reports a result for inputs nobody asked for at exit 0. Already
// fixed in scan-ats-full.mjs, reply-watch.mjs,
// scan.mjs, doctor.mjs and application-artifacts.mjs.
//
// HERMETIC: paths use tmpdir fixtures; nothing reads or writes the real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// `env` overrides entries of the inherited environment; pass CALLBACK_ROOT
// here for any script that reads the tracker, so the child never touches the
// checkout's data/ (or whatever root the developer's env already points at).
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

// Each script paired with a realistic typo of one of ITS OWN flags
const SCRIPTS = [
  ['engine/validate-portals.mjs', '--fiel'],
  ['engine/validate-portals.mjs', '--self-tst'],
  ['engine/verify-portals.mjs', '--stict'],
  ['engine/verify-portals.mjs', '--flie'],
  ['engine/salary-gap.mjs', '--sumary'],
  ['engine/salary-gap.mjs', '--relocaton'],
];

for (const [script, typo] of SCRIPTS) {
  test(`${script} rejects ${typo} instead of falling back to its default`, () => {
    const r = runScript(script, typo, 'some-value');
    assert.equal(r.status, 1, describeSpawn(r, `${script} ${typo} exited ${r.status}, want 1`));
    assert.match(r.all, /unrecognized flag/i, `${script} did not name the unrecognized flag`);
    assert.ok(r.all.includes(typo), `${script} did not echo ${typo} back`);
  });
}

// --- analyze-patterns specific: numeric value flags must be strict ----------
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

// --- missing operand for a RECOGNIZED value-taking flag ------------
//
// A different defect than an unrecognized flag: the flag is spelled right,
// but nothing (or another flag) follows it, so flagValue()/indexOf() reads
// the wrong thing as the value and the script proceeds on it silently at
// exit 0 — doctor.mjs diagnosing a directory literally named "--json" is the
// sharpest case. validateFlags's `requireOperand` option closes this for
// callers that opt in; each case below fails inside validateFlags itself,
// before any data/ access, so — like the --today/--summary case above — no
// fixture is needed.

test('doctor: --target --json does not diagnose a directory named "--json"', () => {
  const r = runScript('engine/doctor.mjs', '--target', '--json');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--target requires a value/);
});

test('detect-reposts: --window --summary does not silently fall back to the default window', () => {
  const r = runScript('engine/detect-reposts.mjs', '--window', '--summary');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--window requires a value/);
});

test('process-quality: --file --min-threshold does not read --min-threshold as a path', () => {
  const r = runScript('engine/process-quality.mjs', '--file', '--min-threshold');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--file requires a value/);
});

test('process-quality: --min-threshold --summary does not silently fall back to threshold 1', () => {
  const r = runScript('engine/process-quality.mjs', '--min-threshold', '--summary');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--min-threshold requires a value/);
});

// archive-posting.mjs hand-rolls its own argv loop rather than going through
// validateFlags, so its --company/--role handling needed its own adjacency
// check (the same class of bug through a different door — see archive-posting.mjs).
test('archive-posting: --company --pipeline does not set the company slug to "--pipeline"', () => {
  const r = runScript('engine/archive-posting.mjs', 'https://example.com/job', '--company', '--pipeline');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--company requires a value/);
});

test('archive-posting: --role --dry-run does not set the role slug to "--dry-run"', () => {
  const r = runScript('engine/archive-posting.mjs', 'https://example.com/job', '--role', '--dry-run');
  assert.equal(r.status, 1, describeSpawn(r, `want exit 1, got ${r.status}`));
  assert.match(r.all, /--role requires a value/);
});

// merge-tracker.mjs read every flag with process.argv.includes() and never
// looked for one it did not know, so `--dryrun` ran the real merge: it rewrote
// applications.md and moved the TSV into merged/, the outcome --dry-run exists
// to prevent. Like the rank-pipeline cases above these are not SCRIPTS rows: a
// regression would merge into whatever tracker the environment points at, so
// each case gets a throwaway tracker, additions dir, lock, index and reports dir.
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

// validate-portals.mjs read --file with nothing else before
// There was no --help, and a mistyped flag was dropped, so
// `--fiel templates/portals.example.yml` validated the user's own portals.yml
// instead and exited 0 with its counts. The path on the first output line was
// the only hint that the named file was never read — the exact failure class
// engine/lib/cli-flags.mjs exists to end.
test('validate-portals.mjs --help exits 0 and prints usage without validating', () => {
  const r = runScript('engine/validate-portals.mjs', '--help');
  assert.equal(r.status, 0, describeSpawn(r, `validate-portals.mjs --help exited ${r.status}, want 0`));
  assert.match(r.all, /Usage:/i, 'validate-portals.mjs --help printed no usage block');
  assert.doesNotMatch(r.all, /errors, \d+ warnings/, '--help still ran the validation');
});

test('validate-portals.mjs -h exits 0 and prints usage', () => {
  const r = runScript('engine/validate-portals.mjs', '-h');
  assert.equal(r.status, 0, describeSpawn(r, `validate-portals.mjs -h exited ${r.status}, want 0`));
  assert.match(r.all, /Usage:/i, 'validate-portals.mjs -h printed no usage block');
});

test('validate-portals.mjs --help --bogus still errors', () => {
  const r = runScript('engine/validate-portals.mjs', '--help', '--bogus');
  assert.equal(r.status, 1, describeSpawn(r, `validate-portals.mjs --help --bogus exited ${r.status}, want 1`));
  assert.match(r.all, /unrecognized flag/i);
});

// requireOperand: without it, `--file --help` reads --help as the
// file path (flagValue() returns args[idx+1] unconditionally), and a bare
// trailing --file reaches resolve('') — the current directory — which the
// reader then rejects with a raw filesystem error instead of a usage error.
// Same shape, same fix as verify-portals.mjs.
for (const [form, args] of [
  ['a trailing --file', ['--file']],
  ['--file --help', ['--file', '--help']],
]) {
  test(`validate-portals.mjs rejects ${form} instead of validating`, () => {
    const r = runScript('engine/validate-portals.mjs', ...args);
    assert.equal(r.status, 1, describeSpawn(r, `validate-portals.mjs ${args.join(' ')} exited ${r.status}, want 1`));
    assert.match(r.all, /--file requires a value/);
    assert.doesNotMatch(r.all, /errors, \d+ warnings/, 'a missing operand still ran the validation');
  });
}

// An explicit but empty `--file=` is rejected as a missing operand by requireOperand.
test('validate-portals.mjs rejects an empty --file= as a missing operand', () => {
  const r = runScript('engine/validate-portals.mjs', '--file=');
  assert.equal(r.status, 1, describeSpawn(r, `validate-portals.mjs --file= exited ${r.status}, want 1`));
  assert.match(r.all, /--file requires a value/, 'the empty --file= must report a missing operand');
  assert.doesNotMatch(r.all, /unrecognized flag/i, '--file= must not read as an unrecognized flag');
});

// The two working paths test-all.mjs already depends on, pinned here so the
// flag validation cannot regress them: --file must still accept its value in
// both spellings and exit 0 on the shipped example.
for (const [form, args] of [
  ['--file <path>', ['--file', 'templates/portals.example.yml']],
  ['--file=<path>', ['--file=templates/portals.example.yml']],
]) {
  test(`validate-portals.mjs still validates the example file with ${form}`, () => {
    const r = runScript('engine/validate-portals.mjs', ...args);
    assert.equal(r.status, 0, describeSpawn(r, `validate-portals.mjs ${args.join(' ')} exited ${r.status}, want 0`));
    assert.match(r.all, /portals\.example\.yml/, 'the named file was not the one read');
    assert.doesNotMatch(r.all, /unrecognized flag|requires a value/i);
  });
}

test('salary-gap.mjs --help --bogus still errors', () => {
  const r = runScript('engine/salary-gap.mjs', '--help', '--bogus');
  assert.equal(r.status, 1, describeSpawn(r, `salary-gap.mjs --help --bogus exited ${r.status}, want 1`));
  assert.match(r.all, /unrecognized flag/i);
});

// A value flag with no operand used to take the NEXT flag as its value:
// `--posting-location --home-location X` compared against a city named
// "--home-location" and exited 0.
test('salary-gap.mjs rejects a value flag whose operand is another flag', () => {
  const root = mkdtempSync(join(tmpdir(), 'co-salary-gap-flags-'));
  try {
    const r = runScriptWithEnv({ CALLBACK_ROOT: root }, 'engine/salary-gap.mjs',
      '--relocation', '--gross', '100000', '--posting-location', '--home-location', 'Toronto, ON');
    assert.equal(r.status, 1, describeSpawn(r, `exited ${r.status}, want 1`));
    assert.match(r.all, /--posting-location requires a value/);
    assert.equal(r.stdout, '', 'it printed a comparison anyway');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// cv-templates.mjs exits 2 for a usage error: exit 1 already means the
// resolve/lint itself failed, and pdf/cover read that distinction.
test('cv-templates.mjs rejects a mistyped flag', () => {
  const r = runScript('engine/cv-templates.mjs', 'resolve', '--fallbck');
  assert.equal(r.status, 2, describeSpawn(r, `exited ${r.status}, want 2`));
  assert.match(r.all, /unrecognized flag/i);
  assert.ok(r.all.includes('--fallbck'), 'did not echo the typo back');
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

for (const flag of ['--help', '-h']) {
  test(`cv-templates.mjs ${flag} exits 0 and prints usage`, () => {
    const r = runScript('engine/cv-templates.mjs', flag);
    assert.equal(r.status, 0, describeSpawn(r, `exited ${r.status}, want 0`));
    assert.match(r.stdout, /^Usage:/m);
  });
}

test('cv-templates.mjs --help --bogus still errors', () => {
  const r = runScript('engine/cv-templates.mjs', '--help', '--bogus');
  assert.equal(r.status, 2, describeSpawn(r, `exited ${r.status}, want 2`));
  assert.match(r.all, /unrecognized flag/i);
});
