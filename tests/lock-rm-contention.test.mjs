// tests/lock-rm-contention.test.mjs: on Windows, removing a folder another process is touching fails
// with EPERM, EBUSY or ENOTEMPTY, which must count as contention. Also: the lock protocol lives only
// in engine/lib/dir-lock.mjs and its web copy.

import { readFileSync, mkdirSync, existsSync, rmSync, mkdtempSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail, ROOT } from './helpers.mjs';
import { isMkdirContention, isRmContention, rmLockArtifactSync } from '../engine/lib/dir-lock.mjs';
import { trackedFiles } from './helpers/mjs-files.mjs';

console.log('\n🔒 lock artifacts: rm contention is contention, not death');

const ok = (cond, msg) => (cond ? pass(msg) : fail(msg));

const DEFINITION = 'engine/lib/dir-lock.mjs';
const PROTOCOL_FILES = [DEFINITION];

// Without the tests: their fixtures write owner.json by hand.
const shippedCoreModules = () => trackedFiles(ROOT, (rel) => rel.endsWith('.mjs')
  && !rel.startsWith('tests/') && !rel.startsWith('web/tests/'))
  .map((abs) => abs.slice(ROOT.length + 1).replace(/\\/g, '/'));

// A comment that explains the protocol is not a copy of it.
const withoutComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '');
const mkErr = (code) => Object.assign(new Error(code), { code });

// 1. The codes seen on Windows runners.
{
  for (const code of ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY']) {
    ok(isRmContention(mkErr(code)), `rm ${code} is contention`);
  }
  for (const code of ['EROFS', 'ENOSPC', 'ENOENT']) {
    ok(!isRmContention(mkErr(code)), `rm ${code} is NOT contention (real breakage must still throw)`);
  }
  for (const code of ['EEXIST', 'EPERM', 'EACCES']) {
    ok(isMkdirContention(mkErr(code)), `mkdir ${code} is contention`);
  }
  ok(!isMkdirContention(mkErr('EROFS')), 'mkdir EROFS is NOT contention');
  ok(!isRmContention(undefined) && !isRmContention(null), 'no error object is not contention');
}

{
  const dir = mkdtempSync(join(tmpdir(), 'lockrm-'));
  const artifact = join(dir, 'x.lock');
  mkdirSync(artifact);
  ok(rmLockArtifactSync(artifact) === true, 'removing an existing artifact returns true');
  ok(!existsSync(artifact), 'and the artifact is gone');
  ok(rmLockArtifactSync(artifact) === true, 'removing a missing artifact is a quiet success (force semantics)');
  rmSync(dir, { recursive: true, force: true });
}

// 3. No second lock loop. The files are taken from git, so a new one cannot be missed.
{
  const shipped = shippedCoreModules();
  // A scan that finds almost nothing means the walk failed.
  ok(shipped.length > 100, `scanned ${shipped.length} shipped .mjs files (the guard can see the tree)`);

  // Two shapes of a lock: mkdir with an owner.json, or an exclusive create of a `.lock` file.
  const lockBodies = shipped.filter((rel) => {
    const src = withoutComments(readFileSync(join(ROOT, rel), 'utf-8'));
    const dirLock = /\bmkdir(?:Sync)?\(/.test(src) && src.includes('owner.json');
    const fileLock = /\b(?:openSync|writeFileSync|open)\([^;]*\.lock[`'"][^;]*['"]wx\+?['"]/.test(src);
    return dirLock || fileLock;
  });
  ok(lockBodies.includes(DEFINITION), `${DEFINITION} is found by the scan (it is the definition)`);
  for (const rel of lockBodies.filter((f) => !PROTOCOL_FILES.includes(f))) {
    fail(`${rel} carries a lock body of its own — use acquireDirLock or tryAcquireDirLockSync from ${DEFINITION}`);
  }
  if (lockBodies.every((f) => PROTOCOL_FILES.includes(f))) {
    pass(`no shipped module outside ${PROTOCOL_FILES.join(' and ')} carries a lock body`);
  }

  // The scan must see the second shape.
  ok(
    /\b(?:openSync|writeFileSync|open)\([^;]*\.lock[`'"][^;]*['"]wx\+?['"]/.test("try { fd = openSync(`${file}.lock`, 'wx', 0o600); }"),
    'the file-lock rule recognizes an O_EXCL .lock file',
  );

  // Only this protocol uses a recover guard.
  const guardImplementors = shipped.filter((rel) => readFileSync(join(ROOT, rel), 'utf-8').includes('recoverGuardDir'));
  ok(
    guardImplementors.length === PROTOCOL_FILES.length && PROTOCOL_FILES.every((f) => guardImplementors.includes(f)),
    `only ${PROTOCOL_FILES.join(' and ')} implement the recover guard (found: ${guardImplementors.join(', ') || 'none'})`,
  );
}

// Only ENOENT means "gone". Any other stat failure must not count as recoverable, or a new live lock
// gets deleted. "Vanished" and "stale" differ: only stale allows a delete.
{
  const src = readFileSync(join(ROOT, DEFINITION), 'utf-8');
  ok(
    /return errnoCode\(err\) === 'ENOENT' \? RECOVER_VANISHED : RECOVER_LIVE;/.test(src),
    `${DEFINITION}: the stat catch answers VANISHED only on ENOENT, never on "could not look"`,
  );
  ok(
    !/return errnoCode\(err\) === 'ENOENT';/.test(src),
    `${DEFINITION}: the judgment is a verdict, not a boolean that conflates vanished with stale`,
  );
  ok(
    !/catch\s*\{\s*\n\s*return true;/.test(src),
    `${DEFINITION}: no bare catch{return true} remains in a recovery judgment`,
  );
}

// 4. While acquiring, only the helper removes the lock folder or the guard.
{
  const src = readFileSync(join(ROOT, DEFINITION), 'utf-8');
  const guardCalls = [...src.matchAll(/rmSync\(\s*recoverGuardDir\b/g)].length;
  ok(guardCalls === 0, `${DEFINITION}: no bare rmSync(recoverGuardDir) remains (found ${guardCalls})`);
  const lockCalls = [...src.matchAll(/rmSync\(\s*lockDir\b/g)].length;
  ok(lockCalls === 0, `${DEFINITION}: no bare rmSync(lockDir) remains (found ${lockCalls})`);
}
