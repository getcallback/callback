// The lock for data/pipeline.md. Two scans at the same time would each read the file, change it and write it back, and the
// second would erase the jobs of the first. The protocol is in engine/lib/dir-lock.mjs; here are the path and the times.

import { acquireDirLock, releaseOrWarn } from './lib/dir-lock.mjs';
import { canonicalLockPath } from './lib/lock-path.mjs';

const DEFAULT_STALE_MS = 30_000;
const DEFAULT_RETRY_MS = 80;
const DEFAULT_TIMEOUT_MS = 8_000;

export class LockTimeoutError extends Error {
  constructor(lockDir, timeoutMs) {
    super(`pipeline lock timeout: ${lockDir} held > ${timeoutMs}ms`);
    this.name = 'LockTimeoutError';
    this.lockDir = lockDir;
  }
}

/**
 * The lock next to the real file, so two spellings of one path share it (engine/lib/lock-path.mjs).
 *
 * @param {string} pipelinePath
 * @returns {string}
 */
export function lockDirFor(pipelinePath) {
  return `${canonicalLockPath(pipelinePath)}.lock`;
}

/**
 * Wait for the lock on `pipelinePath`. Throws LockTimeoutError when it stays busy.
 *
 * @param {string} pipelinePath - File the lock guards.
 * @param {object} [options]
 * @param {number} [options.timeoutMs=8000] - The longest wait for one holder. It starts again when the lock changes hands.
 * @param {number} [options.retryMs=80] - Time between two tries.
 * @param {number} [options.staleMs=30000] - Age at which a lock without a readable owner counts as left behind.
 * @param {number} [options.maxWaitMs] - The longest wait in all. Default: 10 times timeoutMs.
 */
export async function acquirePipelineLock(pipelinePath, options = {}) {
  // The environment can set the times, so a test need not pass them through every function.
  const timeoutMs = options.timeoutMs ?? (Number(process.env.CALLBACK_PIPELINE_LOCK_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS);
  const retryMs = options.retryMs ?? (Number(process.env.CALLBACK_PIPELINE_LOCK_RETRY_MS) || DEFAULT_RETRY_MS);
  const staleMs = options.staleMs ?? (Number(process.env.CALLBACK_PIPELINE_LOCK_STALE_MS) || DEFAULT_STALE_MS);
  // NaN compares false with everything, so a bad value would remove the only limit on waiting: it takes the default.
  // No `|| default` here, because 0 means "do not wait". Infinity is a choice and stays.
  const envMaxWait = process.env.CALLBACK_PIPELINE_LOCK_MAX_WAIT_MS;
  const requestedMaxWait = options.maxWaitMs
    ?? (envMaxWait === undefined || envMaxWait.trim() === '' ? undefined : envMaxWait);
  const parsedMaxWait = requestedMaxWait === undefined ? undefined : Number(requestedMaxWait);
  const maxWaitMs = parsedMaxWait === Infinity || (Number.isFinite(parsedMaxWait) && parsedMaxWait >= 0)
    ? parsedMaxWait
    : undefined;

  const lock = await acquireDirLock(lockDirFor(pipelinePath), {
    timeoutMs,
    retryMs,
    staleMs,
    maxWaitMs,
    owner: { pipeline: pipelinePath },
    createParent: true,
    timeoutError: ({ lockDir, expiredMs, owner, lastMkdirError, diagnosis }) => {
      const err = new LockTimeoutError(lockDir, expiredMs);
      err.owner = owner;
      err.message += diagnosis;
      if (lastMkdirError) err.lastMkdirError = lastMkdirError;
      return err;
    },
  });
  return { lockDir: lock.lockDir, release: lock.release };
}

export async function withPipelineLock(pipelinePath, fn, options = {}) {
  const lock = await acquirePipelineLock(pipelinePath, options);
  try {
    return await fn();
  } finally {
    releaseOrWarn(lock);
  }
}
