// On Windows a rename onto a file that anyone has open (antivirus, indexer, a reader) fails with EPERM and
// loses the tracker write. writeFileAtomic retries it.

import { readFileSync, existsSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail, ROOT } from './helpers.mjs';
import { isRenameContention, renameSyncWithRetry, RENAME_RETRY_DELAYS_MS } from '../engine/lib/rename-retry.mjs';
import { writeFileAtomic } from '../engine/tracker-utils.mjs';

console.log('\n📝 atomic tracker writes: rename contention is contention, not death');

const ok = (cond, msg) => (cond ? pass(msg) : fail(msg));
const mkErr = (code) => Object.assign(new Error(code), { code });

// ── 1. Classifier table: codes seen on Windows ──
{
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    ok(isRenameContention(mkErr(code)) === true, `isRenameContention treats ${code} as contention`);
  }
  // Real failures: a retry would only delay the error.
  for (const code of ['ENOENT', 'EXDEV', 'EISDIR', 'ENOSPC']) {
    ok(isRenameContention(mkErr(code)) === false, `isRenameContention does NOT retry ${code}`);
  }
  ok(isRenameContention(undefined) === false, 'isRenameContention tolerates a missing error');
  ok(isRenameContention(new Error('no code')) === false, 'isRenameContention ignores an error with no code');
}

// ── 2. The rename is injected, so the retry loop also runs on Linux ──
{
  let attempts = 0;
  const flakyRename = () => {
    attempts++;
    if (attempts <= 3) throw mkErr('EPERM');
  };
  let threw = null;
  try {
    renameSyncWithRetry('from.tmp', 'to.md', flakyRename);
  } catch (err) {
    threw = err;
  }
  ok(threw === null, 'renameSyncWithRetry survives 3 EPERM answers and returns');
  ok(attempts === 4, `renameSyncWithRetry retried until success (${attempts} attempts)`);
}

{
  let attempts = 0;
  const deadRename = () => {
    attempts++;
    throw mkErr('EPERM');
  };
  let code = null;
  try {
    renameSyncWithRetry('from.tmp', 'to.md', deadRename);
  } catch (err) {
    code = err.code;
  }
  ok(code === 'EPERM', 'a permanently contended rename rethrows the original EPERM');
  ok(
    attempts === RENAME_RETRY_DELAYS_MS.length + 1,
    `retries are bounded at ${RENAME_RETRY_DELAYS_MS.length} (made ${attempts} attempts)`,
  );
}

{
  let attempts = 0;
  const wrongDevice = () => {
    attempts++;
    throw mkErr('EXDEV');
  };
  let code = null;
  try {
    renameSyncWithRetry('from.tmp', 'to.md', wrongDevice);
  } catch (err) {
    code = err.code;
  }
  ok(code === 'EXDEV' && attempts === 1, 'a non-contention errno fails on the first attempt');
}

{
  const dir = mkdtempSync(join(tmpdir(), 'callback-rename-'));
  try {
    const target = join(dir, 'applications.md');
    writeFileSync(target, 'original\n');

    writeFileAtomic(target, 'replaced\n');
    ok(readFileSync(target, 'utf-8') === 'replaced\n', 'writeFileAtomic replaces the destination');
    ok(
      readdirSync(dir).filter((f) => f.endsWith('.tmp')).length === 0,
      'writeFileAtomic leaves no .tmp behind on success',
    );

    let failed = false;
    try {
      writeFileAtomic(join(dir), 'nope\n');
    } catch {
      failed = true;
    }
    ok(failed, 'writeFileAtomic still throws when the destination cannot be replaced');
    ok(
      readdirSync(dir).filter((f) => f.endsWith('.tmp')).length === 0,
      'writeFileAtomic cleans up its .tmp on failure',
    );
    ok(existsSync(target), 'a failed write leaves the original file intact');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 4. Only renameSyncWithRetry may call renameSync ──
{
  // Its import and default parameter are not calls.
  for (const rel of ['engine/lib/rename-retry.mjs', 'engine/tracker-utils.mjs']) {
    const src = readFileSync(join(ROOT, rel), 'utf-8');
    const directCalls = [...src.matchAll(/(?<![\w.])renameSync\s*\(/g)].length;
    ok(directCalls === 0, `${rel}: no direct renameSync() call remains (found ${directCalls})`);
  }

  const helper = readFileSync(join(ROOT, 'engine/lib/rename-retry.mjs'), 'utf-8');
  const seamCalls = [...helper.matchAll(/^\s*rename\(tmpPath, path\);/gm)].length;
  ok(
    seamCalls === 1,
    `renameSyncWithRetry renames through the injectable seam exactly once (found ${seamCalls})`,
  );
}
