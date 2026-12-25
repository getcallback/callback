// find.mjs and jd-similarity.mjs read their flags through the shared
// validateFlags() from engine/lib/cli-flags.mjs, like the rest of the CLIs. Both used to
// answer --help before looking at the other flags, so `--help --bogus` printed
// usage at exit 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { ROOT, describeSpawn } from './helpers.mjs';
import { exitedNonZero } from './helpers/describe-spawn.mjs';

function run(script, args, cwd = ROOT) {
  const env = { ...process.env };
  delete env.FORCE_COLOR;
  return spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    env,
  });
}


for (const script of ['engine/find.mjs', 'engine/jd-similarity.mjs']) {
  test(`${script}: --help next to an unknown flag names the flag instead of printing help`, () => {
    const r = run(script, ['--help', '--bogus']);
    assert.ok(exitedNonZero(r), describeSpawn(r));
    assert.match(r.stderr, /unrecognized flag\(s\): --bogus/, describeSpawn(r));
    assert.equal(r.stdout, '', describeSpawn(r));
  });

  test(`${script}: --help alone still prints the usage at exit 0`, () => {
    const r = run(script, ['--help']);
    assert.equal(r.status, 0, describeSpawn(r));
    assert.match(r.stdout, /Usage/, describeSpawn(r));
  });
}

