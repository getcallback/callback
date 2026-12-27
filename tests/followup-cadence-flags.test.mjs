// followup-cadence.mjs must handle help and reject unknown flags before it
// reads report inputs. A typo must never fall through to a plausible JSON report at exit 0.
//
// followup-cadence.mjs's tracker/follow-ups paths are fixed to CALLBACK's
// own data/ dir, so
// these tests only assert on flag validation itself — everything checked here
// happens before analyze() ever touches disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRIPT = join(ROOT, 'engine/followup-cadence.mjs');

function runCadence(...args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: 'utf-8',
    timeout: 30_000,
  });
  assert.equal(result.error, undefined, `followup-cadence.mjs failed to spawn: ${result.error?.message}`);
  assert.equal(result.signal, null, `followup-cadence.mjs was killed by ${result.signal} (timeout?)`);
  return { ...result, all: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

test('--help prints usage and exits 0', () => {
  const result = runCadence('--help');
  assert.equal(result.status, 0, describeSpawn(result, `expected exit 0, got ${result.status}`));
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /node engine\/followup-cadence\.mjs/);
});

test('-h prints usage and exits 0', () => {
  const result = runCadence('-h');
  assert.equal(result.status, 0, describeSpawn(result, `expected exit 0, got ${result.status}`));
  assert.match(result.stdout, /Usage:/);
});

test('an unknown flag exits 1 and names the flag', () => {
  const result = runCadence('--summry');
  assert.equal(result.status, 1, describeSpawn(result, `expected exit 1, got ${result.status}`));
  assert.match(result.stderr, /unrecognized flag\(s\): --summry/);
  assert.match(result.stderr, /Valid flags:/);
});

test('--help plus an unknown flag still fails', () => {
  const result = runCadence('--help', '--bogus');
  assert.equal(result.status, 1, describeSpawn(result, `expected exit 1, got ${result.status}`));
  assert.match(result.stderr, /unrecognized flag\(s\): --bogus/);
  assert.doesNotMatch(result.stdout, /Usage:/);
});
