// pipeline-lock.mjs guards appendToPipeline()'s read, change and write of data/pipeline.md.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, readFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { execFileSync, spawn } from 'node:child_process';
import {
  createLockWaitPolicy, lockRecoveryVerdict, OWNERLESS_GRACE_MS,
  RECOVER_LIVE, RECOVER_STALE, RECOVER_VANISHED, tryAcquireDirLockSync,
} from '../engine/lib/dir-lock.mjs';
import { acquirePipelineLock, LockTimeoutError } from '../engine/pipeline-lock.mjs';
import { trackedFiles } from './helpers/mjs-files.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = dirname(dirname(SELF));

// Keeps `lockDir` busy, with a new owner every `everyMs`. The swap is synchronous, so a waiter in this process
// never sees it free. Returns stop() and the handoff count.
function churnLock(lockDir, everyMs) {
  let handoffs = 0;
  const takeIt = () => {
    rmSync(lockDir, { recursive: true, force: true });
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
      pid: process.pid, token: `handoff-${handoffs++}`, started_at: new Date().toISOString(),
    }), 'utf-8');
  };
  takeIt();
  const timer = setInterval(takeIt, everyMs);
  return {
    handoffs: () => handoffs,
    stop() {
      clearInterval(timer);
      rmSync(lockDir, { recursive: true, force: true });
    },
  };
}

// The same from a worker thread, for tests of the extension rule: a stall of the main thread must not stop
// the handoffs, or the lock reads as wedged. owner.json is swapped by rename, so it never looks free.
async function churnLockInWorker(lockDir, everyMs) {
  const worker = new Worker(`
    const { mkdirSync, writeFileSync } = require('node:fs');
    const { join } = require('node:path');
    const { workerData, parentPort } = require('node:worker_threads');
    (async () => {
      const { renameSyncWithRetry } = await import(workerData.trackerUtilsUrl);
      const owner = join(workerData.lockDir, 'owner.json');
      const staged = join(workerData.lockDir, 'owner.json.next');
      let handoffs = 0;
      const stamp = () => JSON.stringify({
        pid: process.pid, token: 'handoff-' + handoffs++, started_at: new Date().toISOString(),
      });
      mkdirSync(workerData.lockDir, { recursive: true });
      writeFileSync(owner, stamp(), 'utf-8');
      parentPort.postMessage('ready');
      setInterval(() => {
        writeFileSync(staged, stamp(), 'utf-8');
        renameSyncWithRetry(staged, owner);
      }, workerData.everyMs);
    })();
  `, {
    eval: true,
    workerData: {
      lockDir,
      everyMs,
      trackerUtilsUrl: pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'engine/tracker-utils.mjs')).href,
    },
  });
  await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
  });
  return {
    async stop() {
      await worker.terminate();
      const { token } = JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf-8'));
      rmSync(lockDir, { recursive: true, force: true });
      return Number(token.replace('handoff-', ''));
    },
  };
}

// Has to outlast the longest gap a stalled runner leaves between two handoffs (over 100ms on windows-latest).
const EXTENSION_WINDOW_MS = 500;

function fixtureRoot() {
  const root = mkdtempSync(join(tmpdir(), 'callback-pipeline-lock-'));
  mkdirSync(join(root, 'data'), { recursive: true });
  return root;
}

function backdate(dir, ms) {
  const when = new Date(Date.now() - ms);
  utimesSync(dir, when, when);
}

function writeCrashedHolder(lockDir) {
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
    pid: 2147483000, // not a live pid
    token: 'crashed-holder-token',
    started_at: new Date(Date.now() - 60 * 60_000).toISOString(),
  }), 'utf-8');
}

test('acquirePipelineLock: a live holder blocks a second acquirer, which times out', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const held = await acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20 });
    try {
      await assert.rejects(
        () => acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20 }),
        (err) => err instanceof LockTimeoutError,
      );
    } finally {
      held.release();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: configurable timing — the contention timeout is not a hard-coded multi-second wait', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const held = await acquirePipelineLock(p, { timeoutMs: 150, retryMs: 20 });
    try {
      const startedAt = Date.now();
      // It must be the timeout: any other instant throw would pass too.
      await assert.rejects(
        () => acquirePipelineLock(p, { timeoutMs: 150, retryMs: 20 }),
        (err) => err instanceof LockTimeoutError,
      );
      const elapsed = Date.now() - startedAt;
      assert.ok(elapsed >= 100, `timeout returned too early after ${elapsed}ms — the caller timeout was not actually awaited`);
      assert.ok(elapsed < 2000, `expected the caller timeout to be honored, waited ${elapsed}ms`);
    } finally {
      held.release();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: creates a missing parent data/ directory instead of throwing ENOENT (fresh install)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'callback-pipeline-lock-fresh-'));
  try {
    // No data/ directory at all, the plugins.mjs cmdRun path.
    const p = join(root, 'data', 'pipeline.md');
    assert.equal(existsSync(dirname(p)), false);
    const lock = await acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20 });
    lock.release();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: stale-reclaim is serialized — a second reclaimer cannot delete the winner\'s fresh lock and double-hold', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    writeCrashedHolder(lockDir);

    const [a, b] = await Promise.allSettled([
      acquirePipelineLock(p, { timeoutMs: 1000, retryMs: 15, staleMs: 1 }),
      acquirePipelineLock(p, { timeoutMs: 1000, retryMs: 15, staleMs: 1 }),
    ]);

    const winners = [a, b].filter((r) => r.status === 'fulfilled');
    assert.equal(winners.length, 1, 'exactly one acquirer may hold the reclaimed lock at a time');
    // The loser must have lost by waiting, or the count above would lie.
    const failures = [a, b].filter((r) => r.status === 'rejected');
    assert.ok(
      failures[0].reason instanceof LockTimeoutError,
      `the losing acquirer must fail with LockTimeoutError, got: ${failures[0].reason}`,
    );
    winners.forEach((w) => w.value.release());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a just-created ownerless lock is never judged stale, however small the caller staleMs', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    // mkdir done, owner.json not written yet: age alone must not make this reclaimable.
    mkdirSync(lockDir, { recursive: true });

    await assert.rejects(
      () => acquirePipelineLock(p, { timeoutMs: 200, retryMs: 20, staleMs: 0 }),
      (err) => err instanceof LockTimeoutError,
    );
    assert.ok(existsSync(lockDir), 'a contender destroyed a lock created microseconds ago');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: an ownerless lock older than the grace floor is still reclaimable', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    // A really abandoned lock with no owner still has to age out.
    mkdirSync(lockDir, { recursive: true });
    backdate(lockDir, OWNERLESS_GRACE_MS * 3);

    const lock = await acquirePipelineLock(p, { timeoutMs: 500, retryMs: 20, staleMs: 1 });
    lock.release();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: the grace floor never shortens a larger caller-supplied staleMs', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    // The floor is a lower bound, not a replacement for the caller's staleMs.
    mkdirSync(lockDir, { recursive: true });
    backdate(lockDir, OWNERLESS_GRACE_MS * 2);

    await assert.rejects(
      () => acquirePipelineLock(p, { timeoutMs: 200, retryMs: 20, staleMs: 60 * 60_000 }),
      (err) => err instanceof LockTimeoutError,
    );
    assert.ok(existsSync(lockDir), 'the caller asked for an hour of patience and got the floor instead');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a live recover guard is not deleted out from under the caller inside it', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;
    const guardDir = `${lockDir}.recover`;

    writeCrashedHolder(lockDir);
    // Another caller holds the guard. It has no owner.json, so it is judged by age alone, and a fresh one
    // must not be reclaimable.
    mkdirSync(guardDir);

    await assert.rejects(
      () => acquirePipelineLock(p, { timeoutMs: 200, retryMs: 20, staleMs: 1 }),
      (err) => err instanceof LockTimeoutError,
    );
    assert.ok(existsSync(guardDir), 'a contender deleted a live recover guard, defeating reclaim serialization');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a recover guard abandoned by a crashed process still ages out', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;
    const guardDir = `${lockDir}.recover`;

    // A process killed while it held the guard must not stop stale recovery for ever.
    writeCrashedHolder(lockDir);
    mkdirSync(guardDir);
    backdate(guardDir, OWNERLESS_GRACE_MS * 3);

    const lock = await acquirePipelineLock(p, { timeoutMs: 1000, retryMs: 20, staleMs: 1 });
    lock.release();
    assert.equal(existsSync(guardDir), false, 'the abandoned recover guard should have been cleaned up');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The verdict is asserted directly: reproducing the race across processes needs a rival to win within microseconds.
test('lockRecoveryVerdict: an absent directory is VANISHED, never STALE — "gone" is not a licence to delete', () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_VANISHED);
    // A caller that deletes only on STALE cannot destroy a lock it never saw.
    assert.notEqual(lockRecoveryVerdict(lockDir, 1), RECOVER_STALE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('lockRecoveryVerdict: STALE, LIVE and the grace floor keep their existing meanings', () => {
  const root = fixtureRoot();
  const liveChild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' });
  try {
    const dead = join(root, 'data', 'dead.lock');
    writeCrashedHolder(dead);
    assert.equal(lockRecoveryVerdict(dead, 1), RECOVER_STALE, 'a crashed holder is still reclaimable');

    // A live owner must be another process: our own pid without a handle is a leftover.
    const live = join(root, 'data', 'live.lock');
    mkdirSync(live, { recursive: true });
    writeFileSync(join(live, 'owner.json'), JSON.stringify({
      pid: liveChild.pid, token: 'live', started_at: new Date().toISOString(),
    }), 'utf-8');
    backdate(live, OWNERLESS_GRACE_MS * 50);
    assert.equal(lockRecoveryVerdict(live, 1), RECOVER_LIVE, 'a live owner is never stale, however old');

    // Our own pid with a token no handle holds (a release whose rm failed): judged by age, or a long running
    // process would keep it live until restart.
    const leftover = join(root, 'data', 'leftover.lock');
    mkdirSync(leftover, { recursive: true });
    writeFileSync(join(leftover, 'owner.json'), JSON.stringify({
      pid: process.pid, token: 'no-handle', started_at: new Date().toISOString(),
    }), 'utf-8');
    assert.equal(lockRecoveryVerdict(leftover, 1), RECOVER_LIVE, 'our own leftover is respected while young');
    backdate(leftover, OWNERLESS_GRACE_MS * 50);
    assert.equal(lockRecoveryVerdict(leftover, 1), RECOVER_STALE, 'our own leftover ages out once old');

    const held = join(root, 'data', 'held.lock');
    const handle = tryAcquireDirLockSync(held, { staleMs: 1 });
    try {
      backdate(held, OWNERLESS_GRACE_MS * 50);
      assert.equal(lockRecoveryVerdict(held, 1), RECOVER_LIVE, 'a lock this process holds is never stale');
    } finally {
      handle.release();
    }

    const fresh = join(root, 'data', 'fresh.lock');
    mkdirSync(fresh, { recursive: true });
    assert.equal(lockRecoveryVerdict(fresh, 1), RECOVER_LIVE, 'ownerless but inside the grace floor');

    const aged = join(root, 'data', 'aged.lock');
    mkdirSync(aged, { recursive: true });
    backdate(aged, OWNERLESS_GRACE_MS * 5);
    assert.equal(lockRecoveryVerdict(aged, 1), RECOVER_STALE, 'ownerless past the floor still ages out');

    // Unreadable is neither ownerless nor VANISHED: both would let the caller delete it.
    const opaque = join(root, 'data', 'opaque.lock');
    mkdirSync(opaque, { recursive: true });
    mkdirSync(join(opaque, 'owner.json'));
    backdate(opaque, OWNERLESS_GRACE_MS * 5);
    assert.equal(lockRecoveryVerdict(opaque, 1), RECOVER_LIVE, 'a stamp we could not read protects the lock');
  } finally {
    liveChild.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test('lockCanRecover: a lock whose owner.json exists but cannot be read is never reclaimed (Windows contention)', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    // owner.json as a directory makes the read fail with something other than ENOENT, like the EPERM or
    // EBUSY a Windows holder's stamp returns under load.
    mkdirSync(lockDir, { recursive: true });
    mkdirSync(join(lockDir, 'owner.json'));
    // Old enough for the age rule, so only refusing to judge protects this lock.
    backdate(lockDir, OWNERLESS_GRACE_MS * 5);

    await assert.rejects(
      () => acquirePipelineLock(p, { timeoutMs: 200, retryMs: 20, staleMs: 1 }),
      (err) => err instanceof LockTimeoutError,
    );
    assert.ok(existsSync(lockDir), 'an unreadable owner stamp let a contender delete a live lock');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('LockTimeoutError carries the live holder it was blocked by (diagnostic survives)', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const held = await acquirePipelineLock(p, { timeoutMs: 150, retryMs: 20 });
    try {
      // The owner details are built in a try/catch, so a broken one fails nothing else. Pin the fields.
      const err = await acquirePipelineLock(p, { timeoutMs: 150, retryMs: 20 }).then(
        (lock) => { lock.release(); return null; },
        (e) => e,
      );
      assert.ok(err instanceof LockTimeoutError, `expected a timeout, got ${err}`);
      assert.equal(err.owner?.pid, process.pid, `the blocking holder's pid was not reported: ${JSON.stringify(err.owner)}`);
      assert.equal(err.owner?.alive, true, `a live holder was reported as not alive: ${JSON.stringify(err.owner)}`);
      assert.ok(Number.isFinite(err.owner?.heldMs), `hold duration missing: ${JSON.stringify(err.owner)}`);
      assert.match(err.message, /owner=/, 'the owner record never reached the message');
    } finally {
      held.release();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A broken ceiling never returns, so the acquire is raced against a clock instead of awaited.
async function settleOrGiveUp(promise, ms) {
  return Promise.race([
    promise.then((lock) => { lock.release(); return 'ACQUIRED'; }, (err) => err),
    sleep(ms).then(() => 'NEVER_SETTLED'),
  ]);
}



test('acquirePipelineLock: a lock that keeps changing hands does not time out a waiting caller', async () => {
  const root = fixtureRoot();
  const p = join(root, 'data', 'pipeline.md');
  const churn = await churnLockInWorker(`${p}.lock`, 40);
  const freeItLater = sleep(EXTENSION_WINDOW_MS * 2.6).then(() => churn.stop());
  try {
    const startedAt = Date.now();
    // The timeout is for a wedged holder, not for losing the retries. maxWaitMs is given so that
    // CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS in the shell cannot fail this; 10 windows is the module's default.
    const lock = await acquirePipelineLock(p, {
      timeoutMs: EXTENSION_WINDOW_MS,
      retryMs: 15,
      maxWaitMs: EXTENSION_WINDOW_MS * 10,
    });
    const elapsed = Date.now() - startedAt;
    lock.release();
    const handoffs = await freeItLater;

    assert.ok(elapsed > EXTENSION_WINDOW_MS * 2, `acquired after only ${elapsed}ms — the lock was not actually contended`);
    assert.ok(handoffs > 5, `only ${handoffs} handoffs — the deadline was never crossed mid-contention`);
  } finally {
    await freeItLater;
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: extended waiting is still bounded by maxWaitMs, so endless churn cannot hang a caller', async () => {
  const root = fixtureRoot();
  const churn = await churnLockInWorker(`${root}/data/pipeline.md.lock`, 30);
  try {
    const p = join(root, 'data', 'pipeline.md');
    // Progress buys patience, not for ever.
    const maxWaitMs = EXTENSION_WINDOW_MS * 2.4;
    const startedAt = Date.now();
    await assert.rejects(
      () => acquirePipelineLock(p, { timeoutMs: EXTENSION_WINDOW_MS, retryMs: 10, maxWaitMs }),
      (err) => err instanceof LockTimeoutError,
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed >= maxWaitMs, `gave up after ${elapsed}ms, before the caller's maxWaitMs`);
    assert.ok(elapsed < EXTENSION_WINDOW_MS * 8, `waited ${elapsed}ms — maxWaitMs did not bound the extension`);
  } finally {
    await churn.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: an explicit maxWaitMs below timeoutMs is honored, not raised to it', async () => {
  const root = fixtureRoot();
  const churn = churnLock(`${root}/data/pipeline.md.lock`, 25);
  try {
    const p = join(root, 'data', 'pipeline.md');
    // A ceiling below timeoutMs still has to hold.
    const startedAt = Date.now();
    const outcome = await settleOrGiveUp(
      acquirePipelineLock(p, { timeoutMs: 5000, retryMs: 20, maxWaitMs: 200 }),
      3000,
    );
    const elapsed = Date.now() - startedAt;
    assert.ok(outcome instanceof LockTimeoutError, `expected the ceiling to end it, got: ${outcome}`);
    assert.ok(elapsed < 2000, `waited ${elapsed}ms — the 200ms ceiling was raised to timeoutMs`);
    // The message must name the limit that was applied.
    assert.match(outcome.message, /held > 200ms/, `the message names a bound that was not the one that expired: ${outcome.message}`);
  } finally {
    churn.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a lock freed after maxWaitMs is refused, not acquired', async () => {
  const root = fixtureRoot();
  const churn = churnLock(`${root}/data/pipeline.md.lock`, 25);
  try {
    const p = join(root, 'data', 'pipeline.md');
    // The lock frees shortly after the ceiling, while the caller sleeps: it must still refuse.
    const attempt = acquirePipelineLock(p, { timeoutMs: 5000, retryMs: 120, maxWaitMs: 150 });
    setTimeout(() => churn.stop(), 200);
    const outcome = await settleOrGiveUp(attempt, 3000);
    assert.ok(
      outcome instanceof LockTimeoutError,
      `the ceiling had already expired; acquiring anyway returns a lock past the documented limit (got: ${outcome})`,
    );
  } finally {
    churn.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a maxWaitMs of 0 means no waiting, not the default ceiling', async () => {
  const root = fixtureRoot();
  const churn = churnLock(`${root}/data/pipeline.md.lock`, 20);
  const previous = process.env.CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS;
  try {
    const p = join(root, 'data', 'pipeline.md');
    // 0 means "never wait", so it must not go through `value || default`. Set by the env var, against a
    // churning lock so that only the ceiling can end it.
    process.env.CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS = '0';
    const startedAt = Date.now();
    const outcome = await settleOrGiveUp(acquirePipelineLock(p, { timeoutMs: 400, retryMs: 20 }), 3000);
    const elapsed = Date.now() - startedAt;
    assert.ok(outcome instanceof LockTimeoutError, `expected an immediate ceiling, got: ${outcome}`);
    assert.ok(elapsed < 300, `waited ${elapsed}ms for a zero ceiling — the 0 was read as "unset"`);
  } finally {
    if (previous === undefined) delete process.env.CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS;
    else process.env.CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS = previous;
    churn.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a negative or -Infinity ceiling takes the default rather than becoming zero', async () => {
  const root = fixtureRoot();
  let held;
  try {
    const p = join(root, 'data', 'pipeline.md');
    // A negative ceiling is a typo and takes the default, unlike 0. The blocker is one holder that never
    // changes hands: churnLock runs on this event loop, and a stall would make it look wedged too early.
    held = await acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20 });
    for (const bad of [-5, -Infinity]) {
      const startedAt = Date.now();
      const outcome = await settleOrGiveUp(
        acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20, maxWaitMs: bad }), 3000,
      );
      const elapsed = Date.now() - startedAt;
      assert.ok(outcome instanceof LockTimeoutError, `maxWaitMs=${bad}: expected a timeout, got: ${outcome}`);
      assert.ok(elapsed >= 300, `maxWaitMs=${bad} gave up after ${elapsed}ms — clamped to zero instead of defaulting`);
    }
  } finally {
    held?.release();
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a non-numeric maxWaitMs falls back to the default instead of removing the ceiling', async () => {
  const root = fixtureRoot();
  const churn = churnLock(`${root}/data/pipeline.md.lock`, 25);
  try {
    const p = join(root, 'data', 'pipeline.md');
    // NaN compares false with everything, which would silently remove the only bound on waiting.
    const outcome = await settleOrGiveUp(
      acquirePipelineLock(p, { timeoutMs: 100, retryMs: 10, maxWaitMs: Number('not a number') }),
      4000,
    );
    assert.ok(
      outcome instanceof LockTimeoutError,
      `a NaN ceiling left the caller waiting (got: ${outcome}) — it must fall back to the default`,
    );
  } finally {
    churn.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('release(): a holder whose lock was reclaimed by another process must not delete the new owner\'s lock', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    const lockDir = `${p}.lock`;

    const first = await acquirePipelineLock(p, { timeoutMs: 300, retryMs: 20 });
    rmSync(lockDir, { recursive: true, force: true });
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
      pid: process.pid,
      token: 'a-different-owners-token',
      started_at: new Date().toISOString(),
    }), 'utf-8');

    first.release(); // must be a no-op: first no longer owns this lock

    assert.ok(existsSync(lockDir), 'release() deleted a lock owned by a different holder');
    const owner = JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf-8'));
    assert.equal(owner.token, 'a-different-owners-token');
    rmSync(lockDir, { recursive: true, force: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The wait ceiling belongs to createLockWaitPolicy, not to each caller: copies of it can drift unnoticed.

test('createLockWaitPolicy: the wait ceiling is the policy\'s own, so a caller need not supply one', () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    // retryMs and the per holder deadline are far past the ceiling, so backoffMs() reports what is left of it.
    const policy = createLockWaitPolicy(lockDir, {
      timeoutMs: 200, retryMs: 1_000_000, deadline: Date.now() + 60_000,
    });

    const remaining = policy.backoffMs();
    assert.ok(
      Number.isFinite(remaining),
      `backoffMs() returned ${remaining}: with no ceiling the clamp is Math.min(x, NaN) === NaN, `
      + 'and setTimeout(NaN) fires immediately — the retry loop spins hot instead of waiting',
    );
    // A literal on purpose: reading the constant back could not notice it moving.
    // constant back out of the module cannot notice that constant moving.
    assert.ok(
      Math.abs(remaining - 2_000) <= 100,
      `default ceiling is ~${remaining}ms away, expected ~2000ms (10 x timeoutMs)`,
    );
    assert.equal(policy.ceilingReached(), false, 'the ceiling cannot already be reached at t=0');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('createLockWaitPolicy: the policy-supplied ceiling actually expires, so waiting stays bounded', async () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    const policy = createLockWaitPolicy(lockDir, {
      timeoutMs: 5, retryMs: 1, deadline: Date.now() + 5,
    });

    await sleep(120); // well past 10 x 5ms, so this is not a race against the clock

    assert.equal(
      policy.ceilingReached(), true,
      'ceilingReached() never fires without a ceiling (Date.now() > undefined is always false), '
      + 'so a caller waits unboundedly on a lock that never frees',
    );
    assert.equal(policy.backoffMs(), 0, 'past the ceiling there is nothing left to sleep');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('createLockWaitPolicy: a hardDeadline that is not a number is refused, not silently turned into NaN', () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    const timing = { timeoutMs: 100, retryMs: 10, deadline: Date.now() + 100 };

    for (const bad of ['in a bit', NaN, {}]) {
      assert.throws(
        () => createLockWaitPolicy(lockDir, { ...timing, hardDeadline: bad }),
        /hardDeadline/,
        `hardDeadline: ${String(bad)} must be refused — as a ceiling it silently becomes NaN, `
        + 'and a NaN backoff is a hot spin rather than an error anyone can see',
      );
    }

    // null takes the default, as a missing key does.
    const viaNull = createLockWaitPolicy(lockDir, { ...timing, hardDeadline: null });
    assert.ok(Number.isFinite(viaNull.backoffMs()), 'a null ceiling means "use the default", not NaN');

    // Infinity means no ceiling: acquirePipelineLock passes it for maxWaitMs: Infinity.
    const unbounded = createLockWaitPolicy(lockDir, { ...timing, hardDeadline: Infinity });
    assert.ok(unbounded.backoffMs() > 0, 'an unbounded ceiling still yields a real jittered retry');
    assert.equal(unbounded.ceilingReached(), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Comments are stripped first: the call sites name the parameter to say why it is not passed.
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');

/**
 * Every tracked `.mjs` under `root` that names hardDeadline in code, as repo-relative POSIX paths.
 * `exclude` holds allowed absolute paths. Tracked, not the working tree: other suites create and remove
 * files under the root while this scans.
 */
function hardDeadlineOffenders(root, exclude = []) {
  const sources = trackedFiles(root, (rel) => rel.endsWith('.mjs'))
    .filter((f) => !exclude.includes(f));
  const offenders = sources
    .filter((f) => withoutComments(readFileSync(f, 'utf-8')).includes('hardDeadline'))
    .map((f) => f.slice(root.length + 1).replace(/\\/g, '/'));
  return { scanned: sources.length, offenders };
}

test('no lock module re-derives the wait ceiling — the policy holds the only copy', () => {
  const policyModule = join(REPO_ROOT, 'engine', 'lib', 'dir-lock.mjs');
  const { scanned, offenders } = hardDeadlineOffenders(REPO_ROOT, [SELF, policyModule]);

  // An empty or tiny scan means the walk failed, not that the repository is clean.
  assert.ok(
    scanned > 100,
    `only ${scanned} .mjs files scanned — this guard could not inspect the tree`,
  );

  assert.deepEqual(
    offenders, [],
    'these modules name hardDeadline themselves, which means they are bounding the wait '
    + 'instead of letting createLockWaitPolicy do it — one rule, in two places. '
    + 'A ceiling belongs to the policy; a copy of it stays correct only until someone edits one side',
  );
});

test('the wait-ceiling guard grades tracked files only, not a plugin in plugins.local/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-ceiling-tracked-'));
  try {
    const git = (...args) => execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    git('init', '-q');
    const rederives = 'export const policy = { hardDeadline: Date.now() + 1000 };\n';
    writeFileSync(join(dir, '.gitignore'), 'plugins.local/\n');
    mkdirSync(join(dir, 'plugins.local', 'probe'), { recursive: true });
    writeFileSync(join(dir, 'plugins.local', 'probe', 'index.mjs'), rederives);
    writeFileSync(join(dir, 'shipped.mjs'), rederives);
    writeFileSync(join(dir, 'vanished.mjs'), 'export {};\n');
    git('add', '-A');
    // Indexed but gone from disk, like a file another suite removed mid-scan.
    rmSync(join(dir, 'vanished.mjs'));

    // The tracked copy is reported, so the empty result above comes from the enumeration.
    // look like an offender.
    assert.deepEqual(hardDeadlineOffenders(dir), { scanned: 1, offenders: ['shipped.mjs'] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// backoffMs() also clamps to the per holder window, which is only checked at the top of the loop.

test('createLockWaitPolicy: the backoff never sleeps past the per-holder deadline', () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    const now = Date.now();
    // Only the per holder window can give the right answer here.
    const policy = createLockWaitPolicy(lockDir, {
      timeoutMs: 100, retryMs: 5_000, deadline: now + 100, hardDeadline: now + 30_000,
    });

    const slept = policy.backoffMs();
    assert.ok(
      slept <= 150,
      `backoffMs() returned ${Math.round(slept)}ms against a 100ms per-holder window: the caller `
      + 'wakes long after the deadline its timeout is measured against, so timeoutMs is enforced '
      + 'at whatever moment the sleep ends',
    );

    // Late in the window the clamp has to keep tightening with the time left.
    const lateNow = Date.now();
    const late = createLockWaitPolicy(lockDir, {
      timeoutMs: 1_000, retryMs: 5_000, deadline: lateNow + 40, hardDeadline: lateNow + 60_000,
    });

    // backoffMs() reads the clock no earlier than `beforeCall`, so it can never exceed windowLeft.
    // The 5ms covers Date.now() granularity.
    const lateDeadline = lateNow + 40;
    const beforeCall = Date.now();
    const lateSleep = late.backoffMs();
    const windowLeft = Math.max(0, lateDeadline - beforeCall);
    assert.ok(
      lateSleep <= windowLeft + 5,
      `backoffMs() returned ${Math.round(lateSleep)}ms with ${windowLeft}ms left of a 1000ms `
      + 'per-holder window: the clamp stopped tracking the time left, so the caller overshoots '
      + 'its own deadline on every retry but the first',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acquirePipelineLock: a caller gives up near its timeoutMs even when retryMs is larger', async () => {
  const root = fixtureRoot();
  try {
    const p = join(root, 'data', 'pipeline.md');
    // maxWaitMs is high so that the ceiling cannot hide the overshoot.
    const timing = { timeoutMs: 150, retryMs: 5_000, maxWaitMs: 30_000 };
    const held = await acquirePipelineLock(p, timing);
    try {
      // The delays asked of the timer are recorded, not timed: a stopwatch would measure the runner too.
      const requestedDelays = [];
      const realSetTimeout = globalThis.setTimeout;
      globalThis.setTimeout = (callback, delay, ...args) => {
        requestedDelays.push(delay);
        return realSetTimeout(callback, delay, ...args);
      };
      try {
        await assert.rejects(() => acquirePipelineLock(p, timing), (err) => err instanceof LockTimeoutError);
      } finally {
        globalThis.setTimeout = realSetTimeout;
      }

      // One sleep longer than timeoutMs is the bug.
      const sleeps = requestedDelays.filter((ms) => typeof ms === 'number' && ms > 0);
      assert.ok(
        sleeps.length > 0,
        'no retry delay was recorded, so this assertion proves nothing about the clamp',
      );
      assert.deepEqual(
        sleeps.filter((ms) => ms > timing.timeoutMs).map((ms) => Math.round(ms)), [],
        `retry delays ${JSON.stringify(sleeps.map((ms) => Math.round(ms)))} against a `
        + `${timing.timeoutMs}ms per-holder window: a backoff carries the caller past its own `
        + 'deadline, and the loop only decides after the sleep returns',
      );
    } finally {
      held.release();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


// holderStillWedged() moves perHolderDeadline on every handoff. Clamping to the `deadline` parameter instead
// would give 0 from the first handoff on, and every waiter would spin and race at once.

test('createLockWaitPolicy: a re-armed per-holder window still sleeps a full jittered retry', () => {
  const root = fixtureRoot();
  try {
    const lockDir = join(root, 'data', 'pipeline.md.lock');
    mkdirSync(lockDir, { recursive: true });
    // One handoff as churnLock() writes it: a new token is enough.
    const handOff = (n) => writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({
      pid: process.pid, token: `handoff-${n}`, started_at: new Date().toISOString(),
    }), 'utf-8');
    handOff(0);

    const now = Date.now();
    // The window opens spent, so the handoff decides, and only the jitter sets each sleep.
    const policy = createLockWaitPolicy(lockDir, {
      timeoutMs: 60_000, retryMs: 80, deadline: now - 1, hardDeadline: now + 600_000,
    });
    policy.noteWaiting();

    const sleeps = [];
    for (let round = 1; round <= 5; round += 1) {
      handOff(round);
      assert.equal(
        policy.holderStillWedged(), false,
        `round ${round}: the lock changed hands, so this is progress and the window re-arms`,
      );
      sleeps.push(policy.backoffMs());
    }

    // 40ms is the jitter floor, retryMs * 0.5.
    assert.ok(
      sleeps.every((ms) => ms >= 40),
      `backoff sequence [${sleeps.map((ms) => Math.round(ms)).join(', ')}] across five handoffs. `
      + 'A re-armed window still owes the caller a real jittered retry. A sleep of 0 is the '
      + 'busy-wait a clamp against the frozen deadline would produce.',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ── The ownerless grace floor can be set from the environment ──
// A slow computer has to widen it. The import is cache-busted because the static import above already read
// the value. A negative would make a new directory reclaimable, Infinity nothing reclaimable ever.
for (const [label, value] of [
  ['a negative', '-5'],
  ['a zero', '0'],
  ['a non-numeric', 'soon'],
  ['an empty', ''],
  ['an infinite', 'Infinity'],
]) {
  test(`${label} CALLBACK_OWNERLESS_GRACE_MS is refused, not used as the floor`, async () => {
    const root = mkdtempSync(join(tmpdir(), `grace-bad-${label.replace(/\s/g, '-')}-`));
    const prior = process.env.CALLBACK_OWNERLESS_GRACE_MS;
    process.env.CALLBACK_OWNERLESS_GRACE_MS = value;
    try {
      const lock = await import(`../engine/lib/dir-lock.mjs?grace-bad-${label.replace(/\s/g, '-')}`);
      assert.equal(
        lock.OWNERLESS_GRACE_MS, 1_000,
        `${label} is not a floor, so the 1000ms default must stand`,
      );
      const dir = join(root, 'x.lock');
      mkdirSync(dir, { recursive: true });
      backdate(dir, 10); // ownerless and 10ms old: inside any real floor
      assert.equal(
        lock.lockRecoveryVerdict(dir, 0), lock.RECOVER_LIVE,
        `staleMs 0 with a ${label} floor must still refuse to condemn a 10ms-old lock`,
      );
    } finally {
      if (prior === undefined) delete process.env.CALLBACK_OWNERLESS_GRACE_MS;
      else process.env.CALLBACK_OWNERLESS_GRACE_MS = prior;
      rmSync(root, { recursive: true, force: true });
    }
  });
}

// Control: a build that always used 1000 would pass every case above.
test('a valid CALLBACK_OWNERLESS_GRACE_MS is still honored (control)', async () => {
  const prior = process.env.CALLBACK_OWNERLESS_GRACE_MS;
  process.env.CALLBACK_OWNERLESS_GRACE_MS = '2500';
  try {
    const lock = await import('../engine/lib/dir-lock.mjs?grace-good');
    assert.equal(lock.OWNERLESS_GRACE_MS, 2_500, 'a finite positive override must reach the floor');
  } finally {
    if (prior === undefined) delete process.env.CALLBACK_OWNERLESS_GRACE_MS;
    else process.env.CALLBACK_OWNERLESS_GRACE_MS = prior;
  }
});

test('the ownerless grace floor honors CALLBACK_OWNERLESS_GRACE_MS', async () => {
  const root = mkdtempSync(join(tmpdir(), 'grace-env-'));
  const prior = process.env.CALLBACK_OWNERLESS_GRACE_MS;
  process.env.CALLBACK_OWNERLESS_GRACE_MS = '30000';
  try {
    const lock = await import('../engine/lib/dir-lock.mjs?grace-env');
    const dir = join(root, 'x.lock');
    mkdirSync(dir, { recursive: true });
    backdate(dir, 5_000); // ownerless and 5s old: past the 1s default floor

    assert.equal(
      lock.OWNERLESS_GRACE_MS, 30_000,
      'the floor is a bare constant, so a caller cannot widen the one window whose budget process startup spends',
    );
    // Both: the export could be right while the comparison still used 1000.
    assert.equal(
      lock.lockRecoveryVerdict(dir, 10), lock.RECOVER_LIVE,
      'a 5s-old ownerless lock is inside a 30s configured floor and must not be reclaimable',
    );
  } finally {
    if (prior === undefined) delete process.env.CALLBACK_OWNERLESS_GRACE_MS;
    else process.env.CALLBACK_OWNERLESS_GRACE_MS = prior;
    rmSync(root, { recursive: true, force: true });
  }
});
