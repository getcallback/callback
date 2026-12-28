// The writers of applications.md share one lock.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acquireTrackerLock, openTrackerTransaction } from '../engine/tracker-utils.mjs';
import { describeWriterTimeout } from './helpers/writer-timeout.mjs';
import { waitForContentionMarker } from './helpers/tracker-contention-marker.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const NODE = process.execPath;
const CONCURRENT_ROW = '| 99 | 2026-01-03 | ConcurrentCo | Keeper | 4.3/5 | Applied | ❌ | [99](reports/099-concurrent.md) | preserve me |';
// The first case that never sees the contention marker pays the whole lock timeout.
// The rest then fail at once and name it, so the suite stays under its 30s cap.
let markerFirstMissed = null;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
// Unref'd, so a pending timer does not keep the file alive after the last test.
const deadline = (ms) => new Promise(resolve => setTimeout(resolve, ms).unref());

// How long the harness waits for a child: generous for slow Windows runners, and well under the
// 30s cap, so a hung writer is reported as its own case. The timeouts under test are passed elsewhere.
const HARNESS_WAIT_MS = 10_000;

// Short is safe: the lock's deadline starts after the module has loaded.
const PROBE_LOCK_TIMEOUT_MS = 50;

// A suite killed for time sends SIGTERM here, so kill the writers too (best effort: Windows sends none).
const liveChildren = new Set();

function startNode(args, options) {
  const child = spawn(NODE, args, options);
  liveChildren.add(child);
  child.once('close', () => liveChildren.delete(child));
  return child;
}

function killLiveChildren() {
  for (const child of liveChildren) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

process.once('exit', killLiveChildren);
for (const signal of ['SIGTERM', 'SIGINT']) {
  // `once` removed the listener, so the signal now ends the process.
  process.once(signal, () => {
    killLiveChildren();
    process.kill(process.pid, signal);
  });
}

function trackerTable(rows) {
  return `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
${rows.join('\n')}
`;
}

/**
//  * Hold the tracker lock, start a writer, and report what it did. The assertions are in writerCase().
//  * The verify callbacks run here, while the fixture folder still exists.
//  */
async function runWhileLocked({
  name,
  script,
  args = [],
  content,
  stdin = '',
  verify,
  verifyConcurrent,
  verifyOutput,
  mutateWhileLocked,
  beforeMutationOutput = null,
  isolateDataRoot = false,
}) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-writer-lock-'));
  const tracker = join(dir, 'applications.md');
  const lockDir = join(dir, `callback-merge-tracker-${name}.lock`);
  const db = join(dir, 'applications.db');
  writeFileSync(tracker, content);

  const childEnv = {
    ...process.env,
    CALLBACK_TRACKER: tracker,
    CALLBACK_TRACKER_DB: db,
    CALLBACK_TRACKER_LOCK: lockDir,
    CALLBACK_TRACKER_LOCK_RETRY_MS: '20',
    // For writers that read other data files too: a developer's own data must not change the result.
    ...(isolateDataRoot ? { CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '', CALLBACK_FOLLOWUPS: '' } : {}),
  };
  const launchWriter = (timeoutMs, markerPath = null) => {
    let stdout = '';
    let stderr = '';
    const resolvedArgs = args.map(arg => arg === '{tracker}' ? tracker : arg);
    const child = startNode([join(ROOT, script), ...resolvedArgs], {
      cwd: ROOT,
      env: {
        ...childEnv,
        // For tests only: the writer leaves this marker when it finds the lock held.
        ...(markerPath ? {
          NODE_ENV: 'test',
          CALLBACK_TRACKER_TEST_LOCK_WAIT_MARKER: markerPath,
        } : {}),
        CALLBACK_TRACKER_LOCK_TIMEOUT_MS: String(timeoutMs),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const launchedAt = Date.now();
    // 'exit' can come well before 'close', so a timeout can tell a writer that finished.
    let exitedAt = null;
    child.once('exit', () => { exitedAt = Date.now(); });
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    let closed = false;
    const closePromise = new Promise(resolve => child.once('close', code => {
      closed = true;
      resolve({ code });
    }));
    child.stdin.end(stdin);
    return {
      child,
      closePromise,
      launchedAt,
      exitedAt: () => exitedAt,
      closed: () => closed,
      output: () => ({ stdout, stderr }),
    };
  };
  const waitForWriter = async (run, timeoutMs) => {
    let result = await Promise.race([
      run.closePromise,
      deadline(timeoutMs).then(() => null),
    ]);
    if (result === null) {
      const exitedBeforeKill = run.exitedAt();
      run.child.kill('SIGKILL');
      result = await run.closePromise;
      return { ...result, timedOut: true, exitedAt: exitedBeforeKill };
    }
    return { ...result, timedOut: false, exitedAt: run.exitedAt() };
  };

  const evidence = {
    probe: null, reachedPrompt: null, watched: false, marker: null, reachedLockAt: null, markerNotAwaited: null, lockDir, run: null,
    cleanupError: null,
  };
  try {
    const lock = await acquireTrackerLock(lockDir, {
      timeoutMs: 2_000,
      retryMs: 20,
      staleMs: 5_000,
      tracker,
    });

    const probe = launchWriter(PROBE_LOCK_TIMEOUT_MS);
    const probeResult = await waitForWriter(probe, HARNESS_WAIT_MS);
    const probeOutput = probe.output();
    evidence.probe = {
      ...probeResult,
      output: `${probeOutput.stdout}${probeOutput.stderr}`,
      trackerAfter: readFileSync(tracker, 'utf-8'),
    };

    const markerPath = beforeMutationOutput ? null : join(dir, `${name}.lock-waiting.json`);
    const run = launchWriter(3_000, markerPath);
    evidence.runPid = run.child.pid;
    try {
      if (beforeMutationOutput) {
        const promptDeadline = Date.now() + HARNESS_WAIT_MS;
        while (!run.output().stdout.includes(beforeMutationOutput) && Date.now() < promptDeadline) {
          await sleep(10);
        }
        evidence.reachedPrompt = run.output().stdout.includes(beforeMutationOutput);
      } else {
        // The row is changed only after the writer has tried the lock. Changing it right after spawn() would
        // land before the writer reads, and a writer that reads before locking would pass. The marker it
        // leaves stays on disk, so it cannot be missed. Writers that stop at a prompt have not tried yet.
        evidence.watched = true;
        if (markerFirstMissed) {
          evidence.markerNotAwaited = markerFirstMissed;
        } else {
          evidence.marker = await waitForContentionMarker(markerPath, HARNESS_WAIT_MS, { stopWhen: run.closed });
          if (evidence.marker) evidence.reachedLockAt = Date.now();
          else markerFirstMissed = name;
        }
      }
      // Another writer's row: a writer that read before locking would erase it.
      const nextContent = mutateWhileLocked
        ? mutateWhileLocked(content, CONCURRENT_ROW)
        : `${content.trimEnd()}\n${CONCURRENT_ROW}\n`;
      writeFileSync(tracker, nextContent);
    } finally {
      lock.release();
    }
    const releasedAt = Date.now();

    const result = await waitForWriter(run, HARNESS_WAIT_MS);
    const { stdout, stderr } = run.output();
    const after = existsSync(tracker) ? readFileSync(tracker, 'utf-8') : '';
    evidence.run = {
      ...result,
      timing: {
        launchedAt: run.launchedAt,
        reachedLockAt: evidence.reachedLockAt,
        markerExpected: evidence.watched && !evidence.markerNotAwaited,
        releasedAt,
        exitedAt: result.exitedAt,
        waitMs: HARNESS_WAIT_MS,
      },
      stdout,
      stderr,
      after,
      updated: verify(after),
      concurrentKept: verifyConcurrent(after),
      outputMatches: verifyOutput(stdout, stderr, tracker),
    };
    return evidence;
  } finally {
    // Windows can refuse this removal (EPERM). Keep the error, so it does not replace what the writer did.
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      evidence.cleanupError = err;
    }
  }
}

// One test per writer, with a subtest for each claim.
function writerCase({
  verifyConcurrent = after => after.includes(CONCURRENT_ROW),
  verifyOutput = () => true,
  completion = 'completes the intended update after lock release',
  ...options
}) {
  const { name, content } = options;
  // Each message names the case: test-all.mjs prints it without the parent test.
  const say = (message) => `${name}: ${message}`;
  test(name, async (t) => {
    const outcome = runWhileLocked({ ...options, verifyConcurrent, verifyOutput });
    outcome.catch(() => {});

    await t.test('contends on the shared lock before reading or writing', async () => {
      const { probe } = await outcome;
      const detail = `exit=${probe.code}, timedOut=${probe.timedOut}\n${probe.output}`;
      assert.equal(probe.timedOut, false, say(`lock contention probe hung (${detail})`));
      assert.notEqual(probe.code, 0, say(`lock contention probe exited 0 while the lock was held (${detail})`));
      assert.ok(probe.output.includes('Timed out waiting for tracker lock'),
        say(`lock contention probe did not time out on the lock (${detail})`));
      assert.equal(probe.trackerAfter, content, say('lock contention probe changed the tracker without the lock'));
    });

    // A writer waiting at a prompt has not reached the lock yet.
    if (!options.beforeMutationOutput) {
      await t.test('signals contention durably after creating the recover guard', async () => {
        const { marker, markerNotAwaited, lockDir, runPid } = await outcome;
        assert.equal(markerNotAwaited, null,
          say(`not waited for: the writer in ${markerNotAwaited} never left its contention marker, `
          + 'so this case did not spend 3s learning the same thing (see that case for the cause)'));
        assert.ok(marker,
          say('the writer left no contention marker, so the fixture mutation was not ordered after its read — '
          + 'the CALLBACK_TRACKER_TEST_LOCK_WAIT_MARKER hook in tracker-utils.mjs is gone, renamed, or no '
          + 'longer reached on contention'));
        assert.equal(marker.lockDir, lockDir, say('the marker names a different lock'));
        assert.equal(marker.guardCreated, true, say('the marker does not record the recover guard being created'));
        // A writer that writes through set-status.mjs contends in that child.
        assert.equal(options.delegatesWrite ? marker.ppid : marker.pid, runPid,
          say('the marker came from a different process'));
      });
    }

    await t.test(completion, async () => {
      const { run, reachedPrompt } = await outcome;
      assert.notEqual(reachedPrompt, false, say('did not reach the pre-lock review prompt before the fixture mutation'));
      const detail = `exit=${run.code}, timedOut=${run.timedOut}\n${run.stdout}${run.stderr}\n${run.after}`;
      assert.equal(run.timedOut, false, say(`writer did not exit in time after lock release: `
        + `${run.timedOut ? describeWriterTimeout(run.timing) : ''} (${detail})`));
      assert.equal(run.code, 0, say(`writer failed after lock release (${detail})`));
      assert.ok(run.updated, say(`writer did not make its update (${detail})`));
      assert.ok(run.concurrentKept, say(`writer lost the row committed while it waited (${detail})`));
      assert.ok(run.outputMatches, say(`writer output is not what was expected (${detail})`));
    });

    await t.test('removes its fixture directory', async () => {
      const { cleanupError } = await outcome;
      assert.equal(cleanupError, null,
        say(`could not remove the fixture directory (${cleanupError?.code}: ${cleanupError?.message})`));
    });
  });
}

// set-status.mjs is the main writer. This fails if it reads the tracker before taking the lock.
writerCase({
  name: 'set-status',
  script: 'engine/set-status.mjs',
  args: ['--row', '1', 'Applied', '--note', 'sent CV'],
  content: trackerTable([
    '| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Evaluated | ❌ | [1](reports/001-acme.md) | seed |',
  ]),
  verify: content => content.includes('| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied |')
    && content.includes('| seed; sent CV |'),
  verifyOutput: stdout => stdout.includes('set Evaluated → Applied'),
});

// followup-seed.mjs only reads the tracker and writes follow-ups.md under its own lock. So it must
// finish while the tracker lock is held, and leave the tracker byte for byte as it was.
test('followup-seed: seeds follow-ups under its own lock while the tracker lock is held, and writes no tracker bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-followup-seed-lock-'));
  const tracker = join(dir, 'applications.md');
  const followups = join(dir, 'follow-ups.md');
  const trackerLockDir = join(dir, 'callback-merge-tracker-followup-seed.lock');
  const followupsLockDir = join(dir, 'callback-followups-seed.lock');
  const content = trackerTable([
    '| 1 | 2026-01-01 | Acme | Engineer | 4.0/5 | Applied | ❌ | [1](reports/001-acme.md) | Applied 2026-01-01 |',
  ]);
  writeFileSync(tracker, content);

  try {
    const lock = await acquireTrackerLock(trackerLockDir, {
      timeoutMs: 2_000,
      retryMs: 20,
      staleMs: 5_000,
      tracker,
    });

    const lockedContent = `${content.trimEnd()}\n${CONCURRENT_ROW}\n`;
    writeFileSync(tracker, lockedContent);
    // An atomic rewrite with the same bytes still moves the mtime.
    const lockedMtimeMs = statSync(tracker).mtimeMs;

    let stdout = '';
    let stderr = '';
    let result;
    try {
      const child = startNode(['--input-type=module', '--eval', `import { seedFollowup } from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine/followup-seed.mjs')).href)};\nconsole.log(JSON.stringify(await seedFollowup(1)));`], {
        cwd: ROOT,
        env: {
          ...process.env,
          CALLBACK_TRACKER: tracker,
          CALLBACK_FOLLOWUPS: followups,
          CALLBACK_FOLLOWUPS_LOCK: followupsLockDir,
          CALLBACK_FOLLOWUPS_LOCK_RETRY_MS: '20',
          CALLBACK_FOLLOWUPS_LOCK_TIMEOUT_MS: '3000',
          // Short, so a seeder that did take the shared lock fails fast.
          CALLBACK_TRACKER_LOCK: trackerLockDir,
          CALLBACK_TRACKER_LOCK_TIMEOUT_MS: '500',
          CALLBACK_TRACKER_LOCK_RETRY_MS: '20',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      child.stdin.end();
      const closePromise = new Promise(resolve => child.once('close', code => resolve({ code })));
      result = await Promise.race([closePromise, deadline(HARNESS_WAIT_MS).then(() => null)]);
      if (result === null) {
        child.kill('SIGKILL');
        result = await closePromise;
      }
    } finally {
      // Released only after the child is done.
      lock.release();
    }

    const after = readFileSync(tracker, 'utf-8');
    const trackerUntouched = after === lockedContent && statSync(tracker).mtimeMs === lockedMtimeMs;
    const seeded = existsSync(followups) ? readFileSync(followups, 'utf-8') : '';
    const detail = `exit=${result.code}\n${stdout}${stderr}\n${after}`;
    assert.equal(result.code, 0, `followup-seed did not complete while the tracker lock was held (${detail})`);
    assert.ok(trackerUntouched, `followup-seed wrote tracker bytes (${detail})`);
    assert.ok(seeded.includes('- next #1 '), `followup-seed did not seed follow-ups.md (${detail})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tracker lock release retries after owner.json was removed by partial cleanup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-lock-release-'));
  const lockDir = join(dir, 'tracker.lock');
  let removeAttempts = 0;
  try {
    const lock = await acquireTrackerLock(lockDir, {
      timeoutMs: 1_000,
      retryMs: 20,
      staleMs: 5_000,
      tracker: join(dir, 'applications.md'),
      removeLock: path => {
        removeAttempts++;
        if (removeAttempts === 1) {
          rmSync(join(path, 'owner.json'));
          throw new Error('transient cleanup failure');
        }
        rmSync(path, { recursive: true, force: true });
      },
    });

    let firstError = null;
    try {
      lock.release();
    } catch (err) {
      firstError = err;
    }
    const partialCleanupPreservedDir = existsSync(lockDir)
      && !existsSync(join(lockDir, 'owner.json'));
    lock.release();
    assert.match(firstError?.message ?? '', /transient cleanup failure/);
    assert.ok(partialCleanupPreservedDir, 'partial cleanup should leave the lock directory without owner.json');
    assert.equal(removeAttempts, 2);
    assert.ok(!existsSync(lockDir), 'the retried release should remove the lock directory');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stale tracker lock handle preserves a replacement after partial cleanup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-lock-replacement-'));
  const lockDir = join(dir, 'tracker.lock');
  let removeAttempts = 0;
  try {
    const lock = await acquireTrackerLock(lockDir, {
      timeoutMs: 1_000,
      retryMs: 20,
      staleMs: 5_000,
      tracker: join(dir, 'applications.md'),
      removeLock: path => {
        removeAttempts++;
        rmSync(join(path, 'owner.json'));
        throw new Error('transient cleanup failure');
      },
    });
    try { lock.release(); } catch {}

    rmSync(lockDir, { recursive: true, force: true });
    mkdirSync(lockDir);
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
      pid: process.pid,
      token: 'replacement-owner',
    }));
    lock.release();

    const owner = JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf-8'));
    assert.equal(owner.token, 'replacement-owner', 'the stale handle touched the replacement lock');
    assert.equal(removeAttempts, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tracker transaction close preserves completed writes and reports cleanup failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-transaction-close-'));
  const tracker = join(dir, 'applications.md');
  const lockDir = join(dir, 'tracker.lock');
  const originalConsoleError = console.error;
  let warning = '';
  try {
    writeFileSync(tracker, 'before');
    const transaction = await openTrackerTransaction(tracker, {
      lockDir,
      removeLock: () => { throw new Error('injected cleanup failure'); },
    });
    transaction.replace('after');
    console.error = (...args) => { warning += args.join(' '); };
    const closeError = transaction.close();
    const repeatedCloseError = transaction.close();
    let rejectedClosedRead = false;
    try { transaction.read(); } catch { rejectedClosedRead = true; }

    console.error = originalConsoleError;
    assert.equal(readFileSync(tracker, 'utf-8'), 'after');
    assert.equal(closeError?.message, 'injected cleanup failure');
    assert.equal(repeatedCloseError, closeError);
    assert.ok(rejectedClosedRead, 'a closed transaction must refuse to read');
    assert.ok(warning.includes('lock cleanup failed'), `missing cleanup warning (warning=${JSON.stringify(warning)})`);
  } finally {
    console.error = originalConsoleError;
    rmSync(dir, { recursive: true, force: true });
  }
});

// A lock has no owner.json for a moment after mkdir, so a new ownerless folder must not be reclaimed,
// and a really old one must.

function backdate(path, ms) {
  const when = new Date(Date.now() - ms);
  utimesSync(path, when, when);
}

// The folder is backdated past staleMs but inside the grace period, so the clock cannot decide the result.
// retryMs above timeoutMs gives one pass: fast mkdir and rmdir can raise EPERM on Windows.
const ONE_PASS = { timeoutMs: 150, retryMs: 200 };
const INSIDE_GRACE_MS = 100;   // ownerless for 100ms: past staleMs, well inside the 1s floor
const SMALL_STALE_MS = 10;

test('ownerless lock inside the grace period is not stolen by a small staleMs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-ownerless-'));
  const lockDir = join(dir, 'tracker.lock');
  try {
    // A winner that has made the folder and not yet written owner.json.
    mkdirSync(lockDir);
    backdate(lockDir, INSIDE_GRACE_MS);
    let acquired = null;
    let err = null;
    try {
      acquired = await acquireTrackerLock(lockDir, {
        ...ONE_PASS, staleMs: SMALL_STALE_MS, tracker: join(dir, 'applications.md'),
      });
    } catch (e) {
      err = e;
    }
    acquired?.release();
    assert.equal(err?.code, 'LOCK_TIMEOUT',
      `ownerless lock inside the grace period was stolen (staleRecovered=${acquired?.staleRecovered}, err=${err?.code})`);
    assert.ok(existsSync(lockDir), 'ownerless lock inside the grace period was removed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ownerless lock older than the grace period is still recovered', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-ownerless-aged-'));
  const lockDir = join(dir, 'tracker.lock');
  try {
    mkdirSync(lockDir);
    backdate(lockDir, 60_000);
    const lock = await acquireTrackerLock(lockDir, {
      timeoutMs: 1_000, retryMs: 20, staleMs: 1, tracker: join(dir, 'applications.md'),
    });
    lock.release();
    assert.ok(lock.staleRecovered, 'aged ownerless lock was not recovered — the grace period must not disable recovery');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('recover guard held by a live caller is not evicted by a small staleMs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-guard-live-'));
  const lockDir = join(dir, 'tracker.lock');
  const guardDir = `${lockDir}.recover`;
  try {
    // The guard is held by another caller: taking it would let two callers decide and delete at once.
    mkdirSync(lockDir);
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: 999999999, token: 'dead', tracker: 'x' }));
    mkdirSync(guardDir);
    backdate(guardDir, INSIDE_GRACE_MS);

    let acquired = null;
    let err = null;
    try {
      acquired = await acquireTrackerLock(lockDir, {
        ...ONE_PASS, staleMs: SMALL_STALE_MS, tracker: join(dir, 'applications.md'),
      });
    } catch (e) {
      err = e;
    }
    const guardSurvived = existsSync(guardDir);
    acquired?.release();
    assert.equal(err?.code, 'LOCK_TIMEOUT',
      `live recover guard was evicted (staleRecovered=${acquired?.staleRecovered}, err=${err?.code}, guard=${guardSurvived})`);
    assert.ok(guardSurvived, 'live recover guard was removed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
