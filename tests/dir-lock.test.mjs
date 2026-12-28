// The faults of engine/lib/dir-lock.mjs, checked through its wrappers. Each is a window of microseconds, so it
// is injected: fs.writeFileSync is patched and syncBuiltinESMExports() carries the patch into the lock module.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, mkdirSync, realpathSync, rmSync, existsSync, readFileSync, utimesSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireDirLock, tryAcquireDirLockSync, lockRecoveryVerdict, releaseOrWarn, DirLockTimeoutError, RECOVER_LIVE, RECOVER_STALE,
} from '../engine/lib/dir-lock.mjs';
import { acquirePipelineLock, LockTimeoutError } from '../engine/pipeline-lock.mjs';
import { acquireTrackerLock } from '../engine/tracker-utils.mjs';
import { withFollowupsLock } from '../engine/followup-seed.mjs';

const FAST = { timeoutMs: 300, retryMs: 10, staleMs: 60_000 };

/** Replace fs.writeFileSync for the owner.json under `lockDir`, once; `onOwnerWrite` decides what it does. */
function interceptOwnerWrite(lockDir, onOwnerWrite) {
  const realWrite = fs.writeFileSync;
  let fired = false;
  fs.writeFileSync = (path, data, options) => {
    if (!fired && String(path) === join(lockDir, 'owner.json')) {
      fired = true;
      return onOwnerWrite(realWrite, path, data, options);
    }
    return realWrite(path, data, options);
  };
  syncBuiltinESMExports();
  return {
    get fired() { return fired; },
    restore() {
      fs.writeFileSync = realWrite;
      syncBuiltinESMExports();
    },
  };
}

const errno = (code, path) => Object.assign(new Error(`${code}: injected, open '${path}'`), { code, path });

// A peer must be another live process: our own pid with no handle behind it goes to the age rule.
let peerProcess;
function livePeerPid() {
  if (!peerProcess) {
    peerProcess = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], { stdio: 'ignore' });
    peerProcess.unref();
  }
  return peerProcess.pid;
}
after(() => peerProcess?.kill());

function plantPeerLock(realWrite, lockDir, token = 'peer') {
  mkdirSync(lockDir);
  realWrite(join(lockDir, 'owner.json'), JSON.stringify({ pid: livePeerPid(), token, started_at: new Date().toISOString() }));
}

const ownerToken = (lockDir) => JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf-8')).token;

function scratch(t, prefix) {
  // realpathSync as the wrappers do: on macOS /var is a symlink, and another spelling is another lock.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ENOENT means our directory was taken, so the path may now hold a newer caller's live lock.
test('an ENOENT owner write is a lost race: the newer lock at the path is left alone', async (t) => {
  const dir = scratch(t, 'dir-lock-enoent-');
  const filePath = join(dir, 'pipeline.md');
  const lockDir = `${filePath}.lock`;
  const fault = interceptOwnerWrite(lockDir, (realWrite, path) => {
    rmSync(lockDir, { recursive: true, force: true });
    plantPeerLock(realWrite, lockDir);
    throw errno('ENOENT', path);
  });
  t.after(() => fault.restore());

  await assert.rejects(
    acquirePipelineLock(filePath, FAST),
    (err) => err instanceof LockTimeoutError,
    'the caller must go back to waiting on the peer, not throw the raw ENOENT',
  );
  assert.ok(fault.fired, 'the injected owner-write failure was reached');
  assert.equal(ownerToken(lockDir), 'peer', "the peer's live lock must survive our failed acquisition");
});

// A failed owner write must not be taken for mkdir contention.
test('an EPERM owner write fails at once and leaves no ownerless lock behind', async (t) => {
  const dir = scratch(t, 'dir-lock-eperm-');
  const followups = join(dir, 'follow-ups.md');
  const lockDir = join(dir, 'callback-followups-test.lock');
  const fault = interceptOwnerWrite(lockDir, (_realWrite, path) => { throw errno('EPERM', path); });
  t.after(() => fault.restore());

  const started = Date.now();
  let entered = false;
  await assert.rejects(
    withFollowupsLock(followups, () => { entered = true; }, { lockDir, timeoutMs: 5_000, retryMs: 10, staleMs: 60_000 }),
    (err) => err.code === 'EPERM',
    'the stamp failure is the caller\'s own error, not contention to wait out',
  );
  assert.ok(Date.now() - started < 2_000, `it must not wait out the lock budget on its own directory (took ${Date.now() - started}ms)`);
  assert.equal(entered, false, 'the critical section never ran');
  assert.equal(existsSync(lockDir), false, 'the directory it created is removed, so nobody waits on an ownerless lock');
});

// Only reading the stamp back notices a lock taken again right after our write.
test('a stamp replaced right after it is written is not taken as ours', async (t) => {
  const dir = scratch(t, 'dir-lock-readback-');
  const lockDir = join(dir, 'callback-merge-tracker-test.lock');
  const fault = interceptOwnerWrite(lockDir, (realWrite, path, data, options) => {
    realWrite(path, data, options); // our stamp lands...
    rmSync(lockDir, { recursive: true, force: true });
    plantPeerLock(realWrite, lockDir); // ...and is replaced before we look again
  });
  t.after(() => fault.restore());

  await assert.rejects(
    acquireTrackerLock(lockDir, { ...FAST, tracker: join(dir, 'applications.md') }),
    (err) => err.code === 'LOCK_TIMEOUT',
    'the tracker writer must keep waiting rather than enter alongside the peer',
  );
  assert.ok(fault.fired, 'the injected replacement was reached');
  assert.equal(ownerToken(lockDir), 'peer', 'the peer still holds the lock');
});

test('every wrapper stamps pid, token and started_at plus its own diagnostic field', async (t) => {
  const dir = scratch(t, 'dir-lock-stamp-');
  const cases = [
    ['pipeline', () => acquirePipelineLock(join(dir, 'pipeline.md'), FAST), join(dir, 'pipeline.md.lock'), 'pipeline'],
    ['tracker', () => acquireTrackerLock(join(dir, 'tracker.lock'), { ...FAST, tracker: 'x' }), join(dir, 'tracker.lock'), 'tracker'],
  ];
  for (const [label, acquire, lockDir, field] of cases) {
    const lock = await acquire();
    try {
      const owner = JSON.parse(readFileSync(join(lockDir, 'owner.json'), 'utf-8'));
      assert.equal(owner.pid, process.pid, `${label}: pid`);
      assert.equal(typeof owner.token, 'string', `${label}: token`);
      assert.ok(!Number.isNaN(Date.parse(owner.started_at)), `${label}: started_at`);
      assert.ok(field in owner, `${label}: ${field}`);
    } finally {
      lock.release();
    }
    assert.equal(existsSync(lockDir), false, `${label}: release removes the lock`);
  }

  const followupsLock = join(dir, 'callback-followups-stamp.lock');
  let stamp;
  await withFollowupsLock(join(dir, 'follow-ups.md'), () => {
    stamp = JSON.parse(readFileSync(join(followupsLock, 'owner.json'), 'utf-8'));
  }, { lockDir: followupsLock, ...FAST });
  assert.ok(!Number.isNaN(Date.parse(stamp.started_at)), 'follow-ups: started_at');
  assert.ok('followups' in stamp, 'follow-ups: followups');
});

test('a timeout without a caller factory names the lock and its holder', async (t) => {
  const dir = scratch(t, 'dir-lock-timeout-');
  const lockDir = join(dir, 'x.lock');
  plantPeerLock(fs.writeFileSync, lockDir);
  let info;
  await assert.rejects(acquireDirLock(lockDir, { ...FAST, timeoutError: (i) => { info = i; return new Error('t'); } }));
  assert.equal(info.owner.pid, livePeerPid());
  assert.equal(info.owner.alive, true);
  assert.match(info.diagnosis, /owner=/);
  await assert.rejects(acquireDirLock(lockDir, FAST), (err) => err instanceof DirLockTimeoutError
    && err.code === 'LOCK_TIMEOUT' && err.lockDir === lockDir);
});

/** Fail the read of owner.json with EPERM, `times` times: the sharing violation Windows answers under load. */
function failOwnerReads(lockDir, times) {
  const realRead = fs.readFileSync;
  let failed = 0;
  fs.readFileSync = (path, options) => {
    if (String(path) === join(lockDir, 'owner.json') && failed < times) {
      failed++;
      throw errno('EPERM', path);
    }
    return realRead(path, options);
  };
  syncBuiltinESMExports();
  return {
    get failed() { return failed; },
    restore() {
      fs.readFileSync = realRead;
      syncBuiltinESMExports();
    },
  };
}

// A failed read is not a missing stamp.
test('a stamp that is unreadable for a moment is re-read, not taken as lost', async (t) => {
  const dir = scratch(t, 'dir-lock-readback-eperm-');
  const lockDir = join(dir, 'callback-merge-tracker-eperm.lock');
  const reads = failOwnerReads(lockDir, 2);
  t.after(() => reads.restore());

  const lock = await acquireTrackerLock(lockDir, { ...FAST, tracker: join(dir, 'applications.md') });
  assert.equal(reads.failed, 2, 'the read-back met the injected failures');
  assert.equal(lock.attempts, 1, 'acquired on the first attempt, not after competing with itself');
  reads.restore();
  lock.release();
  assert.equal(existsSync(lockDir), false, 'and the lock it holds releases normally');
});

test('a stamp that stays unreadable falls back to the directory we created', async (t) => {
  const dir = scratch(t, 'dir-lock-readback-stuck-');
  const lockDir = join(dir, 'callback-merge-tracker-stuck.lock');
  const reads = failOwnerReads(lockDir, Infinity);
  t.after(() => reads.restore());

  const lock = await acquireTrackerLock(lockDir, { ...FAST, tracker: join(dir, 'applications.md') });
  assert.ok(reads.failed > 1, 'the read-back retried before falling back');
  assert.equal(lock.attempts, 1, 'the same directory, untouched, is still ours');
  reads.restore();
  assert.equal(ownerToken(lockDir), lock.token, 'and it really does carry our stamp');
  lock.release();
});

// The stamp write is exclusive: a plain overwrite would put our token in a new holder's lock.
test('a directory replaced before our stamp write keeps its holder\'s stamp', async (t) => {
  const dir = scratch(t, 'dir-lock-replaced-');
  const lockDir = join(dir, 'callback-merge-tracker-replaced.lock');
  const fault = interceptOwnerWrite(lockDir, (realWrite, path, data, options) => {
    rmSync(lockDir, { recursive: true, force: true });
    plantPeerLock(realWrite, lockDir); // the new holder has stamped already
    return realWrite(path, data, options); // ...and only then does our write land
  });
  t.after(() => fault.restore());

  await assert.rejects(
    acquireTrackerLock(lockDir, { ...FAST, tracker: join(dir, 'applications.md') }),
    (err) => err.code === 'LOCK_TIMEOUT',
    'the caller must wait on the new holder, not take its lock over',
  );
  assert.ok(fault.fired, 'the injected replacement was reached');
  assert.equal(ownerToken(lockDir), 'peer', "the new holder's stamp was not overwritten");
});

test('tryAcquireDirLockSync answers busy for a live holder and reclaims a crashed one', (t) => {
  const dir = scratch(t, 'dir-lock-sync-');
  const lockDir = join(dir, 'x.lock');
  plantPeerLock(fs.writeFileSync, lockDir);
  assert.equal(tryAcquireDirLockSync(lockDir, { staleMs: 60_000 }), null);
  assert.equal(ownerToken(lockDir), 'peer', 'a live holder keeps its lock');

  rmSync(lockDir, { recursive: true, force: true });
  mkdirSync(lockDir);
  const exited = spawnSync(process.execPath, ['-e', '']);
  fs.writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: exited.pid, token: 'crashed', started_at: new Date().toISOString() }));
  const lock = tryAcquireDirLockSync(lockDir, { staleMs: 60_000 });
  assert.ok(lock, 'a crashed holder does not block a non-waiting caller');
  assert.equal(lock.staleRecovered, true);
  assert.equal(ownerToken(lockDir), lock.token);
  lock.release();
  assert.equal(existsSync(lockDir), false);
});

test('a lock from before the computer started does not count, even when its number is in use again', (t) => {
  const lockDir = join(scratch(t, 'dir-lock-restart-'), 'x.lock');
  mkdirSync(lockDir);
  fs.writeFileSync(join(lockDir, 'owner.json'), JSON.stringify({ pid: process.ppid, token: 'lost' }));
  const made = (hoursAgo) => { const at = new Date(Date.now() - hoursAgo * 3_600_000); utimesSync(lockDir, at, at); };
  const uptime = t.mock.method(os, 'uptime', () => 3_600);
  made(0.9);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_LIVE, 'made since the start, so its owner still runs');
  made(1 + 2 / 3_600);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_LIVE, 'too close to the start to tell');
  made(2);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_STALE);
  made(1 + 30 / 3_600);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_STALE, 'left half a minute before a quick restart');
  uptime.mock.mockImplementation(() => { throw new Error('not allowed here'); });
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_LIVE, 'nobody can say when it started');
  uptime.mock.mockImplementation(() => 3_600);
  const lock = tryAcquireDirLockSync(lockDir, { staleMs: 60_000 });
  assert.equal(lock?.staleRecovered, true);
  made(2);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_LIVE, 'one that I hold myself is never old');
  lock.release();
});

test('a number that went to another program after a crash does not hold a lock, and the program that made a lock does', async (t) => {
  const lockDir = join(scratch(t, 'dir-lock-number-'), 'x.lock');
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `const { tryAcquireDirLockSync } = await import(${JSON.stringify(new URL('../engine/lib/dir-lock.mjs', import.meta.url).href)});
    tryAcquireDirLockSync(${JSON.stringify(lockDir)}, { staleMs: 60_000 }); console.log('held'); setInterval(() => {}, 1 << 30);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => holder.kill());
  await new Promise((resolve) => holder.stdout.once('data', resolve));
  const stampFile = join(lockDir, 'owner.json');
  const stamp = JSON.parse(readFileSync(stampFile, 'utf-8'));
  assert.equal(stamp.pid, holder.pid);
  assert.ok(Number.isFinite(stamp.began[process.platform]), 'it says when its program began');
  const verdict = (began) => {
    fs.writeFileSync(stampFile, JSON.stringify({ ...stamp, began }));
    utimesSync(lockDir, new Date(Date.now() - 10_000), new Date(Date.now() - 10_000));
    return lockRecoveryVerdict(lockDir, 1);
  };
  const earlier = (ms) => ({ [process.platform]: stamp.began[process.platform] - ms });
  assert.equal(verdict(stamp.began), RECOVER_LIVE, 'its own program still runs, however long it takes');
  assert.equal(verdict(earlier(2_000)), RECOVER_LIVE, 'too close to tell');
  assert.equal(verdict(undefined), RECOVER_LIVE, 'an older version did not say when it began');
  assert.equal(verdict({ another: 0 }), RECOVER_LIVE, 'another system counts in its own way');
  assert.equal(verdict(earlier(60_000)), RECOVER_STALE, 'who has the number now began a minute later');
  const lock = tryAcquireDirLockSync(lockDir, { staleMs: 60_000 });
  assert.equal(lock?.staleRecovered, true);
  lock.release();
});

// A plain file at the lock path is a leftover of an older O_EXCL lock. It has no owner, so the age rule decides.
test('a leftover lock file at the lock path is judged by age, not pinned live for ever', async (t) => {
  const dir = scratch(t, 'dir-lock-file-');
  const lockDir = join(dir, 'x.lock');
  fs.writeFileSync(lockDir, '');
  assert.equal(lockRecoveryVerdict(lockDir, 60_000), RECOVER_LIVE, 'a fresh file may be a save in flight');
  assert.equal(tryAcquireDirLockSync(lockDir, { staleMs: 60_000 }), null);
  const dayAgo = new Date(Date.now() - 86_400_000);
  utimesSync(lockDir, dayAgo, dayAgo);
  assert.equal(lockRecoveryVerdict(lockDir, 60_000), RECOVER_STALE);
  const lock = await acquireDirLock(lockDir, FAST);
  assert.equal(lock.staleRecovered, true);
  assert.ok(fs.statSync(lockDir).isDirectory());
  lock.release();
  assert.equal(existsSync(lockDir), false);
});

for (const [label, times] of [['for a moment', 2], ['for good', Infinity]]) {
  test(`tryAcquireDirLockSync: a stamp unreadable ${label} is still ours`, (t) => {
    const dir = scratch(t, 'dir-lock-sync-readback-');
    const lockDir = join(dir, 'x.lock');
    const reads = failOwnerReads(lockDir, times);
    t.after(() => reads.restore());
    const lock = tryAcquireDirLockSync(lockDir, { staleMs: 60_000 });
    assert.ok(lock, 'acquired, not reported busy against its own lock');
    assert.equal(lock.attempts, 1);
    assert.ok(reads.failed >= 2, 'the read-back met the injected failures');
    reads.restore();
    assert.equal(ownerToken(lockDir), lock.token);
    lock.release();
    assert.equal(existsSync(lockDir), false);
  });
}

test('tryAcquireDirLockSync: a directory replaced before our stamp write keeps its holder\'s stamp', (t) => {
  const dir = scratch(t, 'dir-lock-sync-replaced-');
  const lockDir = join(dir, 'x.lock');
  const fault = interceptOwnerWrite(lockDir, (realWrite, path, data, options) => {
    rmSync(lockDir, { recursive: true, force: true });
    plantPeerLock(realWrite, lockDir); // the new holder has stamped already
    return realWrite(path, data, options); // ...and only then does our write land
  });
  t.after(() => fault.restore());

  assert.equal(tryAcquireDirLockSync(lockDir, { staleMs: 60_000 }), null, 'busy, not a second holder');
  assert.ok(fault.fired, 'the injected replacement was reached');
  assert.equal(ownerToken(lockDir), 'peer', "the new holder's stamp was not overwritten");
});

// A handle that releaseOrWarn gives up on is never retried, so its token must stop counting as live.
test('a release releaseOrWarn gives up on does not pin the leftover lock live', (t) => {
  const dir = scratch(t, 'dir-lock-abandoned-');
  const lockDir = join(dir, 'x.lock');
  const lock = tryAcquireDirLockSync(lockDir, {
    staleMs: 1,
    removeLock: () => { throw errno('EIO', lockDir); },
  });
  assert.ok(lock);
  assert.throws(() => lock.release(), /EIO/, 'a non-contention removal failure throws');
  const dayAgo = new Date(Date.now() - 86_400_000);
  utimesSync(lockDir, dayAgo, dayAgo);
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_LIVE, 'still held: the handle may yet be retried');

  const realError = console.error;
  console.error = () => {};
  try {
    releaseOrWarn(lock);
  } finally {
    console.error = realError;
  }
  assert.equal(lockRecoveryVerdict(lockDir, 1), RECOVER_STALE, 'abandoned: the old leftover ages out');
});
