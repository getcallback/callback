// A lock mkdir refused with EPERM or EACCES (Windows, while another process creates or
// removes it) is contention: retry, then report a LockTimeoutError.

import { mkdtempSync, mkdirSync, chmodSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail } from './helpers.mjs';
import { acquirePipelineLock, LockTimeoutError } from '../engine/pipeline-lock.mjs';

console.log('\n🔒 pipeline-lock: a non-EEXIST mkdir refusal is contention, not fatal');

// root ignores permission bits, and Windows chmod does not stop mkdir. The fault is
// Windows-only, but EACCES takes the same branch as its EPERM.
const cannotRefuse = (typeof process.getuid === 'function' && process.getuid() === 0)
  ? 'running as root, permission bits do not apply'
  : (process.platform === 'win32' ? 'win32: a POSIX mode cannot deny mkdir, so the refusal never happens' : null);

if (cannotRefuse) {
  console.log(`  ⏭  skipped: ${cannotRefuse}`);
} else {
  const base = mkdtempSync(join(tmpdir(), 'co-lock-eperm-'));
  const sealed = join(base, 'sealed');
  mkdirSync(sealed);
  const pipelinePath = join(sealed, 'pipeline.md');
  chmodSync(sealed, 0o500); // r-x: mkdir inside is refused with EACCES

  try {
    let thrown = null;
    try {
      await acquirePipelineLock(pipelinePath, { timeoutMs: 300, retryMs: 20 });
    } catch (err) {
      thrown = err;
    }

    if (thrown instanceof LockTimeoutError) {
      pass('a refused mkdir is retried and reported as a lock timeout, not rethrown raw');
    } else {
      fail(`expected LockTimeoutError after retrying, got ${thrown?.name}: ${thrown?.code ?? ''} ${thrown?.message ?? ''}`);
    }

    // A real permissions problem no longer fails fast, so the timeout must name the reason.
    if (thrown?.lastMkdirError === 'EACCES' || thrown?.lastMkdirError === 'EPERM') {
      pass(`the timeout names the refusal it kept hitting (${thrown.lastMkdirError})`);
    } else {
      fail(`timeout did not carry the mkdir errno: lastMkdirError=${JSON.stringify(thrown?.lastMkdirError)}`);
    }
  } finally {
    chmodSync(sealed, 0o700);
    rmSync(base, { recursive: true, force: true });
  }
}
