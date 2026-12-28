// scan.mjs must not scan on --help or an unknown flag. CALLBACK_PORTALS points at a missing file, so
// "portals.yml not found" would show that a live scan was attempted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NO_PORTALS = join(tmpdir(), 'callback-no-such-portals.yml');
const PORTALS_NOT_FOUND = /portals\.yml not found/i;

function runScan(...args) {
  const r = spawnSync(process.execPath, [join(ROOT, 'engine/scan.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
    env: { ...process.env, CALLBACK_PORTALS: NO_PORTALS },
  });
  assert.equal(r.error, undefined, `scan.mjs failed to spawn: ${r.error?.message}`);
  assert.equal(r.signal, null, `scan.mjs was killed by ${r.signal} (timeout?)`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('--help prints usage and exits 0, without reaching the portals check', () => {
  const r = runScan('--help');
  assert.equal(r.status, 0, describeSpawn(r, `expected exit 0, got ${r.status}`));
  assert.match(r.stdout, /Usage:/);
  assert.match(r.stdout, /node engine\/scan\.mjs/);
  assert.doesNotMatch(r.all, PORTALS_NOT_FOUND, '--help must exit before any scan logic runs');
});

test('-h prints usage and exits 0, without reaching the portals check', () => {
  const r = runScan('-h');
  assert.equal(r.status, 0, describeSpawn(r, `expected exit 0, got ${r.status}`));
  assert.match(r.stdout, /Usage:/);
  assert.doesNotMatch(r.all, PORTALS_NOT_FOUND);
});

test('an unrecognized flag errors and exits 1, without reaching the portals check', () => {
  const r = runScan('--bogus-flag');
  assert.ok(exitedNonZero(r), describeSpawn(r, `expected non-zero exit, got 0`));
  assert.match(r.stderr, /unrecognized flag\(s\): --bogus-flag/);
  assert.match(r.stderr, /Valid flags:/);
  assert.doesNotMatch(r.all, PORTALS_NOT_FOUND, 'an unrecognized flag must not fall through to a live scan');
});

test('--help plus an unrecognized flag still errors (unrecognized check runs before --help)', () => {
  const r = runScan('--help', '--bogus-flag');
  assert.ok(exitedNonZero(r), describeSpawn(r, `expected non-zero exit, got 0`));
  assert.match(r.stderr, /unrecognized flag\(s\): --bogus-flag/);
  assert.doesNotMatch(r.stdout, /Usage:/, '--help must not print/exit 0 while an unrecognized flag is present');
});

test('a mistyped known flag (--dryrun for --dry-run) is rejected, not silently ignored', () => {
  const r = runScan('--dryrun');
  assert.ok(exitedNonZero(r), describeSpawn(r, `expected non-zero exit, got 0`));
  assert.match(r.stderr, /unrecognized flag\(s\): --dryrun/);
  assert.doesNotMatch(r.all, PORTALS_NOT_FOUND, 'a mistyped flag must not fall through to a live scan');
});

test('a genuinely empty argv still reaches normal scan logic (regression: recognized flags are unaffected)', () => {
  const r = runScan();
  assert.match(r.all, PORTALS_NOT_FOUND, 'no flags at all must proceed past flag validation into the real run');
});
