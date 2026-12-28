// --flag=value must be read, and a flag with no operand refused. CALLBACK_PORTALS points at a missing
// file, so no run can reach the network or write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NO_PORTALS = join(tmpdir(), 'callback-no-such-portals.yml');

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

test('--company=VALUE reaches the filter (regression for the = form)', () => {
  const r = runScan('--company=acme');
  assert.doesNotMatch(r.all, /--company requires a value/);
  assert.match(r.all, /portals\.yml not found|not found/i);
});

test('--company with no operand is rejected', () => {
  const r = runScan('--company');
  assert.match(r.all, /--company requires a value/);
  assert.ok(exitedNonZero(r), describeSpawn(r, 'expected a non-zero exit'));
});
