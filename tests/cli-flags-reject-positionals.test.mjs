import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Flag-only CLIs used to silently discard a stray positional argument:
// `weekly-digest.mjs --summry` (a flag whose dashes were lost in editing, or a
// word pasted by mistake) ran the default report at exit 0 with the typo
// invisible. validateFlags now rejects positionals for callers that opt in.

const FLAG_ONLY_SCRIPTS = [
  'engine/analyze-patterns.mjs',
  'engine/github-evidence.mjs',
  'engine/funnel-velocity.mjs',
  'engine/salary-gap.mjs',
];

for (const script of FLAG_ONLY_SCRIPTS) {
  test(`${script} rejects a stray positional argument`, () => {
    const r = spawnSync(process.execPath, [join(ROOT, script), 'stray-positional'], { encoding: 'utf8' });
    assert.ok(exitedNonZero(r), describeSpawn(r, 'a stray positional must be a usage error, not silently ignored'));
    assert.match(r.stderr, /unexpected argument\(s\): stray-positional/);
  });
}

test('rejectPositionals is opt-in: default keeps positionals allowed', () => {
  const exits = [];
  const origExit = process.exit;
  const origErr = console.error;
  process.exit = (code) => { exits.push(code); throw new Error('exit'); };
  console.error = () => {};
  try {
    assert.throws(() => validateFlags(['--json', 'file.ics'], ['--json', '--help', '-h'], 'usage', { rejectPositionals: true }));
    assert.deepEqual(exits, [1], 'unknown positional rejected when opted in');
    exits.length = 0;
    validateFlags(['--json', 'file.ics'], ['--json', '--help', '-h'], 'usage');
    assert.deepEqual(exits, [], 'positional allowed by default');
  } finally {
    process.exit = origExit;
    console.error = origErr;
  }
});
