// A lock mkdir refused with EPERM or EACCES (Windows, while another process creates or
// removes it) is contention: retry, then report a LockTimeoutError. A folder that is closed
// to us is an error at once.

import fs, { mkdtempSync, chmodSync, rmSync } from 'fs';
import { syncBuiltinESMExports } from 'module';
import { tmpdir } from 'os';
import { join } from 'path';
import { pass, fail } from './helpers.mjs';
import { acquirePipelineLock, LockTimeoutError } from '../engine/pipeline-lock.mjs';

console.log('\n🔒 pipeline-lock: a non-EEXIST mkdir refusal is contention, not fatal');

const mkdir = fs.mkdirSync;
const base = mkdtempSync(join(tmpdir(), 'co-lock-eperm-'));
const take = () => acquirePipelineLock(join(base, 'pipeline.md'), { timeoutMs: 300, retryMs: 20 }).then(() => null, (err) => err);

fs.mkdirSync = (dir, ...rest) => { if (!String(dir).includes('.lock')) return mkdir(dir, ...rest); throw Object.assign(new Error(`EPERM: operation not permitted, mkdir '${dir}'`), { code: 'EPERM', path: dir }); };
syncBuiltinESMExports();
const thrown = await take();
fs.mkdirSync = mkdir;
syncBuiltinESMExports();
if (thrown instanceof LockTimeoutError) {
  pass('a refused mkdir is retried and reported as a lock timeout, not rethrown raw');
} else {
  fail(`expected LockTimeoutError after retrying, got ${thrown?.name}: ${thrown?.code ?? ''} ${thrown?.message ?? ''}`);
}
if (thrown?.lastMkdirError === 'EPERM') {
  pass(`the timeout names the refusal it kept hitting (${thrown.lastMkdirError})`);
} else {
  fail(`timeout did not carry the mkdir errno: lastMkdirError=${JSON.stringify(thrown?.lastMkdirError)}`);
}

// root ignores permission bits, and Windows chmod does not close a folder.
const cannotRefuse = (typeof process.getuid === 'function' && process.getuid() === 0)
  ? 'running as root, permission bits do not apply'
  : (process.platform === 'win32' ? 'win32: a POSIX mode cannot deny mkdir, so the refusal never happens' : null);

if (cannotRefuse) {
  console.log(`  ⏭  skipped: ${cannotRefuse}`);
} else {
  chmodSync(base, 0o500);
  const from = Date.now();
  const closed = await take();
  chmodSync(base, 0o700);
  if (closed?.code === 'EACCES' && Date.now() - from < 250) pass('a folder that is closed to us is an error at once, and not a lock to wait for');
  else fail(`a closed folder gave ${closed?.name}: ${closed?.message} after ${Date.now() - from} ms`);
}
rmSync(base, { recursive: true, force: true });
