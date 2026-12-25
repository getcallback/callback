// tests/scan-flag-forms.test.mjs — scan.mjs must read --flag=value, not only
// --flag value, and must reject a flag passed with no operand.
//
// `args.indexOf('--company')` returns -1 for `--company=acme`, so the filter
// resolved to null — indistinguishable from the flag never having been passed.
// The run then scanned every company and reported a clean result, which is the
// failure mode engine/lib/cli-flags.mjs was written to end.
//
// HERMETIC: every run pins CALLBACK_PORTALS at a path that does not exist, so
// scan.mjs stops at its portals check and can never load providers, reach the
// network, or write scan state — regardless of whether the developer running
// the suite has a real portals.yml. Each assertion also checks the subprocess
// actually ran (no spawn error, no signal), so a timeout cannot pass silently.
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
  // A bare indexOf missed this too, silently scanning every tracked company.
  const r = runScan('--company=acme');
  assert.doesNotMatch(r.all, /--company requires a value/);
  assert.match(r.all, /portals\.yml not found|not found/i);
});

test('--company with no operand is rejected', () => {
  const r = runScan('--company');
  assert.match(r.all, /--company requires a value/);
  assert.ok(exitedNonZero(r), describeSpawn(r, 'expected a non-zero exit'));
});
