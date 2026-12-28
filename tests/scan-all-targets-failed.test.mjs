// A scan in which every target failed exits 2, not 0. The targets are local parsers that no provider
// claims, so there is no API to fall back to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = join(ROOT, 'engine/scan.mjs');

const FAILING = [
  '  - name: Failing Co',
  '    careers_url: https://self-hosted.example.com/careers',
  '    parser:',
  '      command: node',
  '      script: tests/fixtures/failing-parser.mjs',
];
const WORKING = [
  '  - name: Working Co',
  '    careers_url: https://self-hosted.example.com/jobs',
  '    parser:',
  '      command: node',
  '      script: tests/providers/_fixture-local-parser.mjs',
];

function portals(...entries) {
  const companies = entries.length ? ['tracked_companies:', ...entries.flat()] : ['tracked_companies: []'];
  return ['title_filter:', '  positive:', '    - "Engineer"', ...companies, 'job_boards: []', ''].join('\n');
}

function runScan(portalsYml, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'co-scan-all-failed-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'config'), { recursive: true });
  writeFileSync(join(dir, 'config', 'profile.yml'), '{}\n');
  writeFileSync(join(dir, 'portals.yml'), portalsYml);
  // By prefix, so a new CALLBACK_* variable cannot point at real data.
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('CALLBACK_')) delete env[name];
  const result = spawnSync(process.execPath, [SCAN, '--quiet', ...args], {
    cwd: dir,
    env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml') },
    encoding: 'utf-8',
  });
  return { dir, result };
}

const lastLine = (text) => text.trim().split('\n').at(-1) || '';

test('exits 2 when every target failed', () => {
  const { dir, result } = runScan(portals(FAILING));
  try {
    assert.equal(result.status, 2, describeSpawn(result));
    assert.match(lastLine(result.stderr), /^Error: every scan target failed \(1 of 1\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exits 0 when at least one target was read', () => {
  const { dir, result } = runScan(portals(FAILING, WORKING), ['--dry-run']);
  try {
    assert.equal(result.status, 0, describeSpawn(result));
    assert.match(result.stdout, /Failing Co/, 'the failure is still reported');
    assert.doesNotMatch(result.stderr, /every scan target failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('exits 0 when no target was configured', () => {
  const { dir, result } = runScan(portals(), ['--dry-run']);
  try {
    assert.equal(result.status, 0, describeSpawn(result));
    assert.doesNotMatch(result.stderr, /every scan target failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an entry whose provider cannot be resolved counts as a failed target', () => {
  const unknown = ['  - name: Broken Co', '    provider: provider-that-does-not-exist'];
  const { dir, result } = runScan(portals(unknown), ['--dry-run']);
  try {
    assert.equal(result.status, 2, describeSpawn(result));
    assert.match(lastLine(result.stderr), /every scan target failed \(1 of 1\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
