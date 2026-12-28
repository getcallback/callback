// A board that fails on a transient error (timeout, reset, 5xx) during the
// concurrent sweep gets one more attempt, alone, after the sweep — the
// contention that caused the failure is gone by then (Marvell, 2026-11-07:
// four page-0 timeouts mid-sweep, a clean 26 s read on its own). A permanent
// failure is not retried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = join(ROOT, 'engine/scan.mjs');

function setUp(script, boards, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'co-scan-transient-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'config'), { recursive: true });
  writeFileSync(join(dir, 'config', 'profile.yml'), '{}\n');
  writeFileSync(join(dir, 'portals.yml'), [
    'title_filter:', '  positive:', '    - "Engineer"',
    'tracked_companies:',
    ...Array.from({ length: boards }, (_, i) => [
      `  - name: Flaky Co${i || ''}`,
      `    careers_url: https://self-hosted.example.com/careers${i || ''}`,
      '    parser:', '      command: node', `      script: ${script}`,
    ]).flat(),
    'job_boards: []', '',
  ].join('\n'));
  const marker = join(dir, 'runs.txt');
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('CALLBACK_')) delete env[name];
  // Without the marker file the flaky parser fails every time.
  return { dir, marker, command: [process.execPath, [SCAN, '--dry-run', '--json'], {
    cwd: dir,
    env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml'), ...(boards === 1 && { CO_TEST_PARSER_MARKER: marker }), ...extra },
  }] };
}

function run(script, boards = 1) {
  const { dir, marker, command: [node, args, options] } = setUp(script, boards);
  const result = spawnSync(node, args, { ...options, encoding: 'utf-8' });
  let runs = 0;
  try { runs = readFileSync(marker, 'utf-8').trim().split('\n').filter(Boolean).length; } catch { /* never ran */ }
  return { dir, result, runs };
}

test('a board that failed on a transient error is retried once, alone, and its jobs count', () => {
  const { dir, result, runs } = run('tests/fixtures/flaky-parser.mjs');
  try {
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(runs, 2, 'one failed attempt in the sweep, one retry after it');
    assert.match(result.stderr, /retrying 1 board\(s\) that failed on a transient error/);
    assert.match(result.stdout + result.stderr, /Total jobs found:\s+1\b/);
    assert.doesNotMatch(result.stdout + result.stderr, /Errors \(\d+\)|Network errors/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a permanent failure is not retried', () => {
  const { dir, result, runs } = run('tests/fixtures/failing-parser.mjs');
  try {
    assert.equal(runs, 1, describeSpawn(result));
    assert.doesNotMatch(result.stderr, /retrying/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('when every board fails there is no connection, and none is tried again', () => {
  const { dir, result } = run('tests/fixtures/flaky-parser.mjs', 10);
  try {
    assert.doesNotMatch(result.stderr, /retrying/, describeSpawn(result));
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.failed_boards.length, 10);
    assert.equal(receipt.no_connection, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('boards that answer with an error were reached, so they are tried again', async () => {
  const { dir, command: [node, args, options] } = setUp('tests/fixtures/flaky-parser.mjs', 10, { CO_TEST_PARSER_ERROR: 'HTTP 503' });
  try {
    const scan = spawn(node, args, options);
    let said = '';
    scan.stderr.setEncoding('utf8').on('data', (text) => {
      said += text;
      if (said.includes('scan: retrying')) scan.kill(); // each of the ten would wait three seconds
    });
    await new Promise((resolve) => scan.on('close', resolve));
    assert.match(said, /retrying 10 board\(s\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
