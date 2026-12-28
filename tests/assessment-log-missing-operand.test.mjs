// A flag without its value must be refused, not given the next flag as its value, or the log keeps a row that says "--report".
import { pass, fail, ROOT, NODE } from './helpers.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const check = (name, fn) => {
  try { fn(); pass(name); } catch (error) { fail(`${name}: ${error.message}`); }
};

function run(args) {
  const root = mkdtempSync(join(tmpdir(), 'assessment-operand-'));
  try {
    mkdirSync(join(root, 'data'));
    const result = spawnSync(NODE, [join(ROOT, 'engine/assessment-log.mjs'), 'add', ...args], {
      cwd: root, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, CALLBACK_ROOT: root, CALLBACK_TRACKER: '' },
    });
    const log = join(root, 'data', 'assessments.tsv');
    return { result, log: existsSync(log) ? readFileSync(log, 'utf8') : null };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const base = ['--kind', 'take-home', '--company', 'Acme', '--platform', 'Email', '--subject', 'Excel'];

check('a value flag followed by another flag is refused and nothing is written', () => {
  const { result, log } = run([...base, '--subject', '--report', '7']);
  assert.ok(exitedNonZero(result), describeSpawn(result, 'expected a missing-operand rejection'));
  assert.match(result.stderr, /--subject requires a value/);
  assert.equal(log, null);
});

check('a trailing value flag with no operand is refused', () => {
  const { result, log } = run([...base, '--deadline']);
  assert.ok(exitedNonZero(result), describeSpawn(result, 'expected a missing-operand rejection'));
  assert.match(result.stderr, /--deadline requires a value/);
  assert.equal(log, null);
});

check('an option that is gone stops the script by name', () => {
  for (const flag of ['--threshold', '--score', '--stale', '--requirements-url', '--proof']) {
    const { result, log } = run([...base, flag, '70']);
    assert.ok(exitedNonZero(result), describeSpawn(result, `${flag} was taken`));
    assert.ok(result.stderr.includes(`unrecognized flag(s): ${flag}.`), result.stderr);
    assert.equal(log, null);
  }
});

check('a normal add still writes its row', () => {
  const { result, log } = run([...base, '--report', '7', '--deliverable', 'file']);
  assert.equal(result.status, 0, describeSpawn(result, 'expected add to succeed'));
  assert.match(log, /\tAcme\t7\tEmail\tExcel\t-\t-\t\ttake-home\t-\tfile\t-\t-\t-\n/);
});

check('the --flag=value spelling and a "-" operand still work', () => {
  const { result, log } = run([...base, '--deliverable=file', '--report', '-']);
  assert.equal(result.status, 0, describeSpawn(result, 'expected add to succeed'));
  assert.match(log, /\tAcme\t-\tEmail\tExcel\t-\t-\t\ttake-home\t-\tfile\t-\t-\t-\n/);
});
