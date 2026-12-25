// tests/reserve-report-num-concurrency.test.mjs: two reservations of four numbers
// that contend for the tracker lock get disjoint, contiguous ranges.
//
// This case lived in test-all.mjs as two spawns left to race on their own,
// with one retry on an overlap. Nothing showed the two had met at the lock,
// and a real overlap passed whenever the retry happened not to collide.
//
// Here the test holds the tracker lock itself, so neither child can reach the
// critical section until it lets go. Each child runs with the test-only
// CALLBACK_TRACKER_TEST_LOCK_WAIT_MARKER hook (tracker-utils.mjs), which
// writes a marker once that child has found the lock held. The lock is
// released only after both markers exist: from then on the two children race
// each other for it. The first in gets 001-004 and the second 005-008, every
// run. An overlap fails outright; there is no retry.
//
// A reservation that scanned occupancy before taking the lock would scan an
// empty directory in both children, which is the race this pins: the
// sentinel's O_EXCL create then has to catch it.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { acquireTrackerLock } from '../engine/tracker-utils.mjs';
import { waitForContentionMarker } from './helpers/tracker-contention-marker.mjs';

const RESERVE = `import { reserveReportNumbers } from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine/reserve-report-num.mjs')).href)};
console.log((await reserveReportNumbers(4)).join(' '));`;
// How long the harness waits for a child to start or finish: machine speed,
// not a value under test.
const HARNESS_WAIT_MS = 10_000;

const dir = mkdtempSync(join(tmpdir(), 'callback-reserve-conc-'));
const tracker = join(dir, 'applications.md');
// trackerLockDirFor honors CALLBACK_TRACKER_LOCK only under tmpdir() and
// with this prefix; any other name sends the children to the hashed default.
const lockDir = join(dir, 'callback-merge-tracker-reserve-conc.lock');
writeFileSync(tracker, '# Applications Tracker\n\n'
  + '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n'
  + '|---|------|---------|------|-------|--------|-----|--------|-------|\n');

const children = [];

function startReserve(label) {
  const marker = join(dir, `${label}.lock-waiting.json`);
  const child = spawn(NODE, ['--input-type=module', '--eval', RESERVE], {
    cwd: dir,
    env: {
      ...process.env,
      CALLBACK_ROOT: dir,
      CALLBACK_DATA_DIR: '',
      CALLBACK_FOLLOWUPS: '',
      CALLBACK_REPORTS_DIR: join(dir, 'reports'),
      CALLBACK_TRACKER: tracker,
      CALLBACK_TRACKER_LOCK: lockDir,
      CALLBACK_TRACKER_LOCK_RETRY_MS: '20',
      CALLBACK_TRACKER_LOCK_TIMEOUT_MS: String(HARNESS_WAIT_MS),
      CALLBACK_BATCH_STATE: join(dir, 'batch-state.tsv'),
      NODE_ENV: 'test',
      CALLBACK_TRACKER_TEST_LOCK_WAIT_MARKER: marker,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let stdout = '';
  let stderr = '';
  let exited = false;
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const done = new Promise(resolve => child.once('close', code => {
    exited = true;
    resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() });
  }));
  return { label, marker, done, exited: () => exited };
}

try {
  const lock = await acquireTrackerLock(lockDir, { timeoutMs: 2_000, retryMs: 20, staleMs: 60_000, tracker });
  let released = false;
  try {
    const runs = [startReserve('x'), startReserve('y')];
    const markers = await Promise.all(runs.map(run => waitForContentionMarker(
      run.marker, HARNESS_WAIT_MS, { stopWhen: run.exited },
    )));
    const missing = runs.filter((_, i) => !markers[i]).map(run => run.label);
    if (missing.length) {
      fail(`reservation ${missing.join(' and ')} never waited on the held tracker lock`);
    } else {
      pass('both reservations wait on the held tracker lock');
    }

    lock.release();
    released = true;
    const results = await Promise.all(runs.map(run => Promise.race([
      run.done,
      new Promise(resolve => setTimeout(() => resolve(null), HARNESS_WAIT_MS).unref()),
    ])));

    if (results.some(r => r === null || r.code !== 0)) {
      fail(`a reservation did not finish cleanly: ${JSON.stringify(results)}`);
    } else {
      const ranges = results.map(r => r.stdout).sort();
      if (ranges[0] === '1 2 3 4' && ranges[1] === '5 6 7 8') {
        pass('contending reservations are disjoint and contiguous');
      } else {
        fail(`contending reservations: got ${ranges.join(' vs ')}, want 1 2 3 4 vs 5 6 7 8`);
      }
    }
  } finally {
    if (!released) lock.release();
  }
} finally {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  rmSync(dir, { recursive: true, force: true });
}
