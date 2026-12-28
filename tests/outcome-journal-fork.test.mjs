// One application, one outcome journal, also when the tracker row's text is edited between entries.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outcomeDirsFor, resolveOutcomeDir } from '../engine/lib/outcome-dir.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const TRACKER = (role) => [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  `| 1 | 2026-01-05 | Acme | ${role} | 4.6/5 | Interview | ❌ | — | notes |`,
].join('\n');

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'callback-outcome-fork-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  return dir;
}

function record(dir, args) {
  const r = spawnSync(process.execPath, [join(ROOT, 'engine/outcome.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, CALLBACK_TRACKER: join(dir, 'data', 'applications.md') },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  // outcome.mjs writes the journal before the tracker, so only the exit status shows a failure.
  assert.equal(r.status, 0, describeSpawn(r, `outcome.mjs ${args.join(' ')} exited ${r.status}: ${r.stderr || r.stdout}`));
  return r;
}

test('a role edit between two recordings does not fork the journal', () => {
  const dir = sandbox();
  try {
    writeFileSync(join(dir, 'data', 'applications.md'), TRACKER('Senior Backend Engineer'));
    record(dir, ['1', 'interview_progress', '--stage', 'Tech Screen']);

    writeFileSync(join(dir, 'data', 'applications.md'), TRACKER('Sr. Backend Engineer'));
    record(dir, ['1', 'rejected']);

    const dirs = readdirSync(join(dir, 'data', 'outcomes'));
    assert.deepEqual(dirs, ['1_acme_senior-backend-engineer'], `journal forked across ${dirs.length} directories`);

    // Both entries, in order.
    const log = readFileSync(join(dir, 'data', 'outcomes', dirs[0], 'outcome.md'), 'utf-8');
    const types = [...log.matchAll(/^- \*\*Outcome Type\*\*: (\S+)/gm)].map((m) => m[1]);
    assert.deepEqual(types, ['interview_progress', 'rejected']);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a first recording still names the directory from the slugs', () => {
  const dir = sandbox();
  try {
    writeFileSync(join(dir, 'data', 'applications.md'), TRACKER('Staff Data Engineer'));
    record(dir, ['1', 'rejected']);
    assert.deepEqual(readdirSync(join(dir, 'data', 'outcomes')), ['1_acme_staff-data-engineer']);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('an existing split resolves to the most recently written journal, not the first-sorting one', () => {
  // An existing split is not repaired, but the newest folder is picked, not the first by name.
  const dir = sandbox();
  try {
    const outcomes = join(dir, 'data', 'outcomes');
    for (const name of ['1_acme_senior-backend-engineer', '1_acme_sr-backend-engineer']) {
      mkdirSync(join(outcomes, name), { recursive: true });
      writeFileSync(join(outcomes, name, 'outcome.md'), '## Entry: x\n');
    }
    // The first by name is the older one, so that order and time disagree.
    const old = new Date('2026-01-01T00:00:00Z');
    utimesSync(join(outcomes, '1_acme_senior-backend-engineer', 'outcome.md'), old, old);

    assert.deepEqual(outcomeDirsFor(outcomes, 1), ['1_acme_sr-backend-engineer', '1_acme_senior-backend-engineer']);
    assert.equal(resolveOutcomeDir(outcomes, 1, '1_acme_new').name, '1_acme_sr-backend-engineer');
    assert.equal(resolveOutcomeDir(outcomes, 1, '1_acme_new').existing.length, 2, 'the split must be reported to the caller');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a directory with no journal never outranks one that has entries', () => {
  const dir = sandbox();
  try {
    const outcomes = join(dir, 'data', 'outcomes');
    mkdirSync(join(outcomes, '1_acme_with-journal'), { recursive: true });
    writeFileSync(join(outcomes, '1_acme_with-journal', 'outcome.md'), '## Entry: x\n');
    const older = new Date('2020-01-01T00:00:00Z');
    utimesSync(join(outcomes, '1_acme_with-journal', 'outcome.md'), older, older);
    mkdirSync(join(outcomes, '1_acme_artifacts-only'), { recursive: true });
    writeFileSync(join(outcomes, '1_acme_artifacts-only', 'submitted_cv.md'), '# cv\n');

    assert.equal(outcomeDirsFor(outcomes, 1)[0], '1_acme_with-journal');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('the prefix match is on the whole number, not a numeric prefix', () => {
  // `1_` must not claim `12_…`.
  const dir = sandbox();
  try {
    const outcomes = join(dir, 'data', 'outcomes');
    for (const name of ['1_acme_role', '12_globex_role', '100_initech_role']) {
      mkdirSync(join(outcomes, name), { recursive: true });
      writeFileSync(join(outcomes, name, 'outcome.md'), '## Entry: x\n');
    }
    assert.deepEqual(outcomeDirsFor(outcomes, 1), ['1_acme_role']);
    assert.deepEqual(outcomeDirsFor(outcomes, 12), ['12_globex_role']);
    assert.deepEqual(outcomeDirsFor(outcomes, 100), ['100_initech_role']);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a missing outcomes root is not an error', () => {
  const dir = sandbox();
  try {
    assert.deepEqual(outcomeDirsFor(join(dir, 'data', 'outcomes'), 1), []);
    assert.equal(resolveOutcomeDir(join(dir, 'data', 'outcomes'), 1, '1_a_b').name, '1_a_b');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});
