// An empty tracker is a new user, not a failure: the analysis scripts agree and exit 0.
// Every input exists and is empty. A missing file is a legitimate non-zero.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const ANALYSIS_SCRIPTS = [
  'engine/calibrate.mjs',
  'engine/analyze-patterns.mjs',
];

function emptyButValid() {
  const dir = mkdtempSync(join(tmpdir(), 'callback-emptytracker-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  writeFileSync(join(dir, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|---|---|---|---|---|---|---|---|',
    '',
  ].join('\n'));
  return dir;
}

function exitCodes(dir) {
  const out = {};
  for (const script of ANALYSIS_SCRIPTS) {
    const r = spawnSync(process.execPath, [join(ROOT, script)], {
      cwd: dir, encoding: 'utf-8', timeout: 60_000,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' },
    });
    assert.equal(r.error, undefined, `${script} failed to spawn: ${r.error?.message}`);
    out[script] = r.status;
  }
  return out;
}

test('every analysis script agrees on what an empty tracker means', () => {
  const dir = emptyButValid();
  try {
    const codes = exitCodes(dir);
    const distinct = [...new Set(Object.values(codes))];
    assert.equal(
      distinct.length,
      1,
      'the analysis scripts disagree on the exit code for an empty tracker, so `&&` chaining and the '
      + `batch runners see a fresh install as a broken command:\n${
        Object.entries(codes).map(([s, c]) => `  ${s}: exit ${c}`).join('\n')}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('and that shared meaning is success', () => {
  // The scripts could also agree on exit 1, which would be wrong for a new user.
  const dir = emptyButValid();
  try {
    for (const [script, code] of Object.entries(exitCodes(dir))) {
      assert.equal(code, 0, `${script} exits ${code} on an empty tracker`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a real failure still exits non-zero', () => {
  // Only "no data" is excused: an unreadable tracker must still fail.
  const dir = mkdtempSync(join(tmpdir(), 'callback-badtracker-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    mkdirSync(join(dir, 'data', 'applications.md'), { recursive: true });
    const r = spawnSync(process.execPath, [join(ROOT, 'engine/analyze-patterns.mjs')], {
      cwd: dir, encoding: 'utf-8', timeout: 60_000,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' },
    });
    assert.ok(exitedNonZero(r), describeSpawn(r, 'an unreadable tracker was reported as success'));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});
