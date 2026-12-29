// A board that fails on a transient error (timeout, reset, 5xx) during the
// concurrent sweep gets one more attempt after the sweep — the
// contention that caused the failure is gone by then (Marvell, 2026-11-07:
// four page-0 timeouts mid-sweep, a clean 26 s read on its own). A permanent
// failure is not retried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCAN = join(ROOT, 'engine/scan.mjs');

function setUp(script, boards) {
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
    env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml'), ...(boards === 1 && { CO_TEST_PARSER_MARKER: marker }) },
  }] };
}

function run(script, boards = 1) {
  const { dir, marker, command: [node, args, options] } = setUp(script, boards);
  const result = spawnSync(node, args, { ...options, encoding: 'utf-8' });
  let runs = 0;
  try { runs = readFileSync(marker, 'utf-8').trim().split('\n').filter(Boolean).length; } catch { /* never ran */ }
  return { dir, result, runs };
}

test('a board that failed on a transient error is retried once, and its jobs count', () => {
  const { dir, result, runs } = run('tests/fixtures/flaky-parser.mjs');
  try {
    assert.equal(result.status, 0, describeSpawn(result));
    assert.equal(runs, 2, 'one failed attempt in the sweep, one retry after it');
    assert.match(result.stderr, /retrying 1 board\(s\) that failed on a transient error/);
    const receipt = JSON.parse(result.stdout);
    assert.deepEqual([receipt.found, receipt.errors, receipt.failed_boards], [1, [], []]);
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

/** The receipt of a scan in which nodesk.mjs and stapply.mjs read as `preload` says. */
function scanWith(preload, portals) {
  const dir = mkdtempSync(join(tmpdir(), 'co-scan-transient-'));
  try {
    writeFileSync(join(dir, 'portals.yml'), JSON.stringify(portals)); // JSON is YAML
    const url = (name) => JSON.stringify(new URL(`../engine/providers/${name}.mjs`, import.meta.url).href);
    writeFileSync(join(dir, 'preload.mjs'), `import nodesk from ${url('nodesk')};\nimport stapply from ${url('stapply')};\n${preload}`);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('CALLBACK_SCAN')));
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(dir, 'preload.mjs')).href, SCAN, '--dry-run', '--json'], { cwd: dir, env: { ...env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: join(dir, 'portals.yml') }, encoding: 'utf-8' });
    return { said: result.stderr, receipt: JSON.parse(result.stdout || assert.fail(describeSpawn(result))) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('boards that answer with an error were reached, so they are tried again, five at a time', () => {
  const { said, receipt } = scanWith(`
    const tried = new Set();
    let [active, peak] = [0, 0];
    nodesk.fetch = async ({ name }) => {
      if (!tried.has(name)) { tried.add(name); throw Object.assign(new Error('HTTP 503'), { status: 503 }); }
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
      return [];
    };
    process.on('exit', () => process.stderr.write(\`\${peak} at a time\\n\`));`, { tracked_companies: Array.from({ length: 12 }, (_, n) => ({ name: `Flaky Co ${n}`, provider: 'nodesk' })) });
  assert.match(said, /retrying 12 board\(s\)[\s\S]*\n5 at a time\n/);
  assert.deepEqual([receipt.failed_boards, receipt.recovered_boards.length], [[], 12]);
});

test('the hour that the lid was closed is not taken from the time of a board', async (t) => {
  const { withTimeout } = await import('../engine/providers/_connection-scope.mjs');
  const [wait, clock] = [globalThis.setTimeout, Date.now];
  t.after(() => { [globalThis.setTimeout, Date.now] = [wait, clock]; });
  // The lid closes after half a minute. What was due meanwhile comes when it opens again.
  const [closed, opened] = [30_000, 3_630_000];
  let now = 0;
  Date.now = () => now;
  globalThis.setTimeout = (done, ms) => {
    const due = now + ms;
    return wait(() => { now = Math.max(now, due > closed ? Math.max(due, opened) : due); done(); }, 0);
  };
  await assert.rejects(withTimeout(new Promise(() => {}), 300_000, 'nodesk'), /timed out after 300s/);
  assert.equal(now, opened + 260_000);
});

test('a board that never ends is given up after its time, and the others are still read', () => {
  // The clock jumps over a wait of five seconds or more.
  const { said, receipt } = scanWith(`
    const [wait, now] = [setTimeout, Date.now];
    let ahead = 0;
    Date.now = () => now() + ahead;
    globalThis.setTimeout = (done, ms, ...rest) => (ms < 5_000 ? wait(done, ms, ...rest) : wait(() => { ahead += ms; done(); }, 2));
    nodesk.fetch = async ({ name }) => (name === 'Stuck Co' ? new Promise(() => {}) : []);
    stapply.fetch = () => new Promise(() => {});`, { tracked_companies: [{ name: 'Stuck Co', provider: 'nodesk' }, { name: 'Next Co', provider: 'nodesk' }], job_boards: [{ name: 'Open index', provider: 'stapply' }] });
  assert.deepEqual(receipt.failed_boards.map(({ company, reason }) => [company, reason]).sort(), [['Open index', 'stapply: timed out after 1800s'], ['Stuck Co', 'nodesk: timed out after 300s']]);
  assert.deepEqual(receipt.board_counts, [{ company: 'Next Co', jobs: 0 }]);
  assert.doesNotMatch(said, /retrying/, 'it had its time');
});

test('two boards under one name are each named when they were read only in part', () => {
  const { receipt } = scanWith(`
    nodesk.fetch = async ({ careers_url: at }) => Object.assign([], { truncated: { reason: at.endsWith('/one') ? 'fetch-error' : 'page-cap' } });`,
  { tracked_companies: ['one', 'two'].map((at) => ({ name: 'Acme', provider: 'nodesk', careers_url: `https://acme.test/${at}` })) });
  assert.deepEqual(receipt.partial.toSorted((a, b) => a.reason.localeCompare(b.reason)), [{ company: 'Acme', reason: 'fetch-error' }, { company: 'Acme', reason: 'page-cap' }]);
});
