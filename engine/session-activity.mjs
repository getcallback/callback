// Tells one session that another may already work on the same job, so that the person is warned before the work is done twice.
// It only warns and never blocks: what must not go wrong has a real lock (acquireTrackerLock, reserve-report-num.mjs).

import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs';
import { createHash, randomUUID } from 'crypto';
import { join, resolve } from 'path';
import { getCallbackRoot } from './path-resolver.mjs';

const ROOT = getCallbackRoot();
const DEFAULT_TTL_MS = 30 * 60 * 1000;

function activityDirFor(options = {}) {
  const dir = resolve(options.activityDir
    || process.env.CALLBACK_ACTIVITY_DIR
    || join(options.rootDir || ROOT, '.callback-locks', 'active'));
  mkdirSync(dir, { recursive: true });
  return dir;
}

// A key can be a whole address, which is no file name.
function keyFingerprint(key) {
  return createHash('sha1').update(String(key)).digest('hex');
}

function sentinelPath(activityDir, key) {
  return join(activityDir, `${keyFingerprint(key)}.json`);
}

function readSentinel(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
}

function processIsAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err?.code === 'ESRCH') return false;
    return err?.code === 'EPERM' ? true : null;
  }
}

function isStale(entry, path, ttlMs) {
  if (!entry) return true;
  // The age counts even while the process number is alive: another process can have the number by now.
  try {
    if (Date.now() - statSync(path).mtimeMs > ttlMs) return true;
  } catch {
    return true;
  }
  if (entry.pid) {
    const alive = processIsAlive(entry.pid);
    if (entry.process_bound === true && alive === false) return true;
  }
  return false;
}

/**
 * Marks `key` as being worked on, or gives the claim that is already there.
 *
 * @returns {{claimed: boolean, owner: object|null, token: string|null}}
 */
export function claimActivity(key, options = {}) {
  const activityDir = activityDirFor(options);
  const path = sentinelPath(activityDir, key);
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;

  const existing = readSentinel(path);
  if (existing && !isStale(existing, path, ttlMs)) {
    return { claimed: false, owner: existing, token: null };
  }
  if (existing) {
    try { unlinkSync(path); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
  }

  const token = randomUUID();
  const entry = {
    key: String(key),
    token,
    pid: process.pid,
    process_bound: options.processBound === true,
    label: options.label || null,
    claimed_at: new Date().toISOString(),
  };
  try {
    writeFileSync(path, JSON.stringify(entry), { flag: 'wx' });
    return { claimed: true, owner: entry, token };
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    // Another session claimed it at the same moment.
    return { claimed: false, owner: readSentinel(path), token: null };
  }
}

/** Needs the token of the claim, or `force: true`. */
export function releaseActivity(key, options = {}) {
  const activityDir = activityDirFor(options);
  const path = sentinelPath(activityDir, key);
  const force = options.force === true;
  if (!force && !options.token) throw new Error('Claim ownership token is required for release');
  try {
    const entry = readSentinel(path);
    if (!force && entry?.token !== options.token) return false;
    unlinkSync(path);
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT') return false;
    throw err;
  }
}

export function describeActiveOwner(owner) {
  if (!owner) return null;
  const started = owner.claimed_at ? new Date(owner.claimed_at) : null;
  const ageMin = started ? Math.max(0, Math.round((Date.now() - started.getTime()) / 60_000)) : null;
  const when = ageMin == null ? 'a little while ago' : ageMin < 1 ? 'just now' : `${ageMin} min ago`;
  const label = owner.label ? ` (${owner.label})` : '';
  return `another session appears to already be active on "${owner.key}"${label}, started ${when} — continuing anyway`;
}
