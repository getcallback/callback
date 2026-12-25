// tests/session-activity.test.mjs — advisory in-progress claims for concurrent
// sessions, mirroring reserve-report-num.mjs's own test conventions.
//
// This module never blocks or throws on collision (see session-activity.mjs's
// header) — it only answers honestly so a caller can warn instead of silently
// duplicating another session's work.
//
// Run:  node --test tests/session-activity.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  claimActivity, releaseActivity, describeActiveOwner,
} from '../engine/session-activity.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

// Every test gets its own scratch dir passed as `activityDir`, so nothing here
// ever touches the real repo's .callback-locks/.
function sentinelPathFor(activityDir, key) {
  const hash = createHash('sha1').update(String(key)).digest('hex');
  return join(activityDir, `${hash}.json`);
}

function exitedProcessPid() {
  const child = spawnSync(process.execPath, ['-e', '']);
  assert.equal(child.status, 0, describeSpawn(child));
  assert.ok(Number.isSafeInteger(child.pid) && child.pid > 0);
  return child.pid;
}

test('claimActivity succeeds when nothing is claimed, returning a token', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const result = claimActivity('report:042', { activityDir });
    assert.equal(result.claimed, true);
    assert.equal(typeof result.token, 'string');
    assert.ok(result.token.length > 0);
    assert.equal(result.owner.key, 'report:042');
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a second claim on the same live key is refused, advisory not a throw', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const first = claimActivity('report:042', { activityDir, label: 'first session' });
    assert.equal(first.claimed, true);

    const second = claimActivity('report:042', { activityDir, label: 'second session' });
    assert.equal(second.claimed, false);
    assert.equal(second.token, null);
    assert.equal(second.owner.token, first.token);
    assert.equal(second.owner.label, 'first session');
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('releaseActivity with the correct token frees the key for reclaiming', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const claim = claimActivity('report:042', { activityDir });
    assert.equal(claim.claimed, true);

    const released = releaseActivity('report:042', { activityDir, token: claim.token });
    assert.equal(released, true);

    const reclaim = claimActivity('report:042', { activityDir });
    assert.equal(reclaim.claimed, true);
    assert.notEqual(reclaim.token, claim.token);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('releaseActivity with a wrong or missing token does not release someone else\'s claim', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const claim = claimActivity('report:042', { activityDir });
    assert.equal(claim.claimed, true);

    const wrongToken = releaseActivity('report:042', { activityDir, token: 'not-the-real-token' });
    assert.equal(wrongToken, false);

    // Still active: the wrong-token release must not have touched it.
    assert.equal(claimActivity('report:042', { activityDir }).claimed, false);

    // No token and no force is a programmer error, not a silent no-op.
    assert.throws(() => releaseActivity('report:042', { activityDir }));

    // Still active after the throw too.
    assert.equal(claimActivity('report:042', { activityDir }).claimed, false);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a stale claim (dead pid) can be reclaimed', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    // A PID vanishingly unlikely to be alive on any real machine. isStale()
    // only skips the age check when the recorded pid IS alive, so a dead pid
    // alone still needs an expired TTL. Age the file explicitly so filesystem
    // timestamp precision cannot leave a freshly-written sentinel unexpired.
    const deadPid = 999_999_999;
    const path = sentinelPathFor(activityDir, 'report:042');
    writeFileSync(path, JSON.stringify({
      key: 'report:042',
      token: 'stale-token',
      pid: deadPid,
      label: null,
      claimed_at: new Date().toISOString(),
    }));

    const staleTime = new Date(Date.now() - 60_000);
    utimesSync(path, staleTime, staleTime);

    const reclaim = claimActivity('report:042', { activityDir, ttlMs: 1_000 });
    assert.equal(reclaim.claimed, true);
    assert.notEqual(reclaim.token, 'stale-token');
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a fresh claim that is not bound to a process survives its creator PID exiting until TTL expiry', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const deadPid = exitedProcessPid();
    const path = sentinelPathFor(activityDir, 'report:cli');
    writeFileSync(path, JSON.stringify({
      key: 'report:cli',
      token: 'cli-token',
      pid: deadPid,
      process_bound: false,
      label: null,
      claimed_at: new Date().toISOString(),
    }));

    const second = claimActivity('report:cli', { activityDir, ttlMs: 60_000 });
    assert.equal(second.claimed, false);
    assert.equal(second.owner.token, 'cli-token');
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a process-bound claim expires immediately when its PID is confirmed dead', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const deadPid = exitedProcessPid();
    const path = sentinelPathFor(activityDir, 'report:process');
    writeFileSync(path, JSON.stringify({
      key: 'report:process',
      token: 'process-token',
      pid: deadPid,
      process_bound: true,
      label: null,
      claimed_at: new Date().toISOString(),
    }));

    assert.equal(claimActivity('report:process', { activityDir, ttlMs: 60_000 }).claimed, true);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('claimActivity persists whether a claim is process-bound', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const ordinary = claimActivity('report:ordinary', { activityDir });
    const bound = claimActivity('report:bound', { activityDir, processBound: true });
    assert.equal(ordinary.owner.process_bound, false);
    assert.equal(bound.owner.process_bound, true);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a claim past its TTL (no live pid recorded) can be reclaimed', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const path = sentinelPathFor(activityDir, 'report:042');
    // No pid at all — isStale() falls straight to the age check. Set an old
    // mtime rather than relying on a fresh file and a negative TTL.
    writeFileSync(path, JSON.stringify({
      key: 'report:042',
      token: 'stale-token',
      pid: null,
      label: null,
      claimed_at: new Date().toISOString(),
    }));

    const staleTime = new Date(Date.now() - 60_000);
    utimesSync(path, staleTime, staleTime);

    const reclaim = claimActivity('report:042', { activityDir, ttlMs: 1_000 });
    assert.equal(reclaim.claimed, true);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a live PID does not keep an advisory claim active past its TTL', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const path = sentinelPathFor(activityDir, 'report:reused-pid');
    writeFileSync(path, JSON.stringify({
      key: 'report:reused-pid',
      token: 'old-token',
      pid: process.pid, // A live process stands in for an unrelated PID reuse.
      process_bound: false,
      label: null,
      claimed_at: new Date(Date.now() - 60_000).toISOString(),
    }));
    const staleTime = new Date(Date.now() - 60_000);
    utimesSync(path, staleTime, staleTime);

    const reclaim = claimActivity('report:reused-pid', { activityDir, ttlMs: 1_000 });
    assert.equal(reclaim.claimed, true);
    assert.notEqual(reclaim.token, 'old-token');
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('a live PID keeps an advisory claim active within its TTL', () => {
  const activityDir = mkdtempSync(join(tmpdir(), 'session-activity-'));
  try {
    const claim = claimActivity('report:live-within-ttl', { activityDir, ttlMs: 60_000 });
    assert.equal(claim.claimed, true);
    assert.equal(claimActivity('report:live-within-ttl', { activityDir, ttlMs: 60_000 }).claimed, false);
  } finally {
    rmSync(activityDir, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('describeActiveOwner renders a human-readable advisory line, or null for no owner', () => {
  assert.equal(describeActiveOwner(null), null);
  const msg = describeActiveOwner({ key: 'report:042', label: 'triage', claimed_at: new Date().toISOString() });
  assert.match(msg, /report:042/);
  assert.match(msg, /triage/);
});
