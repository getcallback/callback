// A follow-up date gives up after the caller's own wait when another program holds the file.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { replaceNextPin } from '../engine/followup-seed.mjs';
import { pass, fail } from './helpers.mjs';

function localISO(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function daysAhead(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return localISO(date);
}

const FUTURE = daysAhead(60);

function check(label, fn) {
  try {
    fn();
    pass(label);
  } catch (err) {
    fail(`${label}: ${err.message}`);
  }
}

{
  const followups = join(tmpdir(), `callback-debrief-pin-${process.pid}.md`);
  const lock = join(tmpdir(), `callback-followups-debrief-${process.pid}.lock`);
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({
    pid: process.pid,
    token: 'held',
    startedAt: new Date().toISOString(),
  }));
  const started = Date.now();
  let code = null;
  try {
    await replaceNextPin(7, {
      date: FUTURE,
      followupsPath: followups,
      lockDir: lock,
      lockTimeoutMs: 200,
    });
  } catch (err) {
    code = err?.code ?? null;
  }
  check('replaceNextPin uses the caller lock timeout', () => {
    assert.equal(code, 'LOCK_TIMEOUT');
    assert.ok(Date.now() - started < 5000);
  });
  rmSync(lock, { recursive: true, force: true });
  rmSync(followups, { force: true });
}
