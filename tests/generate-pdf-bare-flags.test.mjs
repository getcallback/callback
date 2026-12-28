// generate-pdf refuses a bare --format, --kind or --report instead of dropping it.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT, NODE } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const workspaces = [];
after(() => {
  for (const dir of workspaces) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'callback-pdf-bare-flags-'));
  workspaces.push(dir);
  for (const sub of ['config', 'data', 'output']) mkdirSync(join(dir, sub), { recursive: true });
  writeFileSync(join(dir, 'config', 'profile.yml'), 'name: Test Candidate\npage_format: a4\n');
  return dir;
}

function runPdf(...flags) {
  const dir = workspace();
  const env = { ...process.env };
  // Inherited overrides would point at real files; names are case-insensitive on Windows.
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('CALLBACK_')) delete env[key];
  env.CALLBACK_ROOT = dir;
  return spawnSync(NODE, [join(ROOT, 'engine/generate-pdf.mjs'), join(dir, 'absent.html'), join(dir, 'output', 'cv.pdf'), ...flags], {
    env, encoding: 'utf-8', timeout: 30000,
  });
}

test('a bare --format fails instead of falling back to the profile sheet', () => {
  for (const flags of [['--format', 'letter'], ['--format']]) {
    const res = runPdf(...flags);
    assert.equal(res.status, 1, describeSpawn(res));
    assert.match(res.stderr, /Invalid format ""/, describeSpawn(res));
    assert.doesNotMatch(res.stdout, /📏 Format:/, describeSpawn(res));
  }
});

// Only the last occurrence counts.
test('a bare or empty --kind or --report fails instead of being guessed', () => {
  for (const [name, value] of [['kind', 'cover'], ['report', '7']]) {
    for (const flags of [[`--${name}`], [`--${name}=`], [`--${name}=${value}`, `--${name}`]]) {
      const res = runPdf(...flags);
      assert.equal(res.status, 1, describeSpawn(res));
      assert.match(res.stderr, new RegExp(`Invalid --${name} ""`), describeSpawn(res));
      assert.doesNotMatch(res.stdout, /📏 Format:/, describeSpawn(res));
    }
    const valued = runPdf(`--${name}`, `--${name}=${value}`);
    assert.match(valued.stdout, /📏 Format:/, describeSpawn(valued));
  }
});

test('--format=letter is unchanged', () => {
  const format = runPdf('--format=letter');
  assert.match(format.stdout, /📏 Format: LETTER/, describeSpawn(format));
});
