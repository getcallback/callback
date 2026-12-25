// tests/reserve-report-num-security-guards.test.mjs — regression tests for
// reserve-report-num.mjs: a sentinel that is a symlink is never followed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { releaseReportNumbers } from '../engine/reserve-report-num.mjs';

function trySymlink(target, linkPath) {
  try {
    symlinkSync(target, linkPath);
    return true;
  } catch (err) {
    if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EACCES')) {
      return false;
    }
    throw err;
  }
}

test('releaseReportNumbers does not follow or delete a symlinked sentinel', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rrn-symlink-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reportsDir = join(dir, 'reports');
  mkdirSync(reportsDir, { recursive: true });

  const outside = join(dir, 'outside-secret.json');
  writeFileSync(outside, JSON.stringify({ pid: 999999, token: 'owned-token' }));

  const linkSentinel = join(reportsDir, '007-RESERVED.md');
  if (!trySymlink(outside, linkSentinel)) {
    t.skip('symlink creation requires elevated privilege on Windows');
    return;
  }

  const relCount = await releaseReportNumbers([7], {
    rootDir: dir,
    reportsDir,
    trackerPath: join(dir, 'applications.md'),
    reservationToken: 'owned-token',
  });
  assert.equal(relCount, 0);
  assert.equal(existsSync(linkSentinel), true);
  assert.equal(readFileSync(outside, 'utf8'), JSON.stringify({ pid: 999999, token: 'owned-token' }));
});
