// Guards entry points that read both system files (code root) and user files (data root),
// with the data root outside the checkout. Data roots here hold user files only: a mode
// planted there would hide a lookup in the wrong root.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rmSync, ROOT } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const TRACKER_HEADER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
];

/**
 * User files only; profile, _profile, _custom and cv each carry a marker no shipped file has.
 */
function makeDataRoot(base, name = 'data-root') {
  const dir = join(base, name);
  for (const sub of ['reports', 'data', 'config', 'modes']) mkdirSync(join(dir, sub), { recursive: true });
  for (const n of ['001', '002', '003']) {
    writeFileSync(join(dir, 'reports', `${n}-acme-2026-01-01.md`), `# Evaluation ${n}\n\n**Score:** 4.5/5\n`);
  }
  writeFileSync(join(dir, 'data', 'applications.md'), [
    ...TRACKER_HEADER,
    '| 3 | 2026-01-01 | Acme | Eng | 4.5/5 | Applied | ✅ | [3](../reports/003-acme-2026-01-01.md) | — |',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'config', 'profile.yml'), 'candidate:\n  full_name: Data Root Candidate\nspend_tier: economy\n');
  writeFileSync(join(dir, 'modes', '_profile.md'), '# DATA-ROOT-PROFILE-MARKER\n');
  writeFileSync(join(dir, 'modes', '_custom.md'), '# DATA-ROOT-CUSTOM-MARKER\n');
  writeFileSync(join(dir, 'cv.md'), '# DATA-ROOT-CV-MARKER\n');
  return dir;
}

// Blanked, so a developer's exports cannot point these runs at real data.
function splitEnv(extra = {}) {
  return {
    ...process.env,
    CALLBACK_ROOT: '',
    CALLBACK_DATA_DIR: '',
    CALLBACK_TRACKER: '',
    CALLBACK_REPORTS_DIR: '',
    CALLBACK_ADDITIONS: '',
    CALLBACK_PROFILE: '',
    ...extra,
  };
}


// Preloaded with --import: answers the OpenRouter request, fails any other.

// Real root-level scripts, so the runner is checked against the real allocator and merge.

// Resolves repo-relative paths against its cwd, like a real worker.


const WEB_PROBE = join(ROOT, 'tests', 'helpers', 'split-root-web-probe.mjs');
function webProbe(name, dataRoot, base, extraEnv = {}) {
  const out = join(base, `probe-${name}.json`);
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', WEB_PROBE, name], {
    cwd: join(ROOT, 'web'), encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
    env: splitEnv({
      CALLBACK_ROOT: dataRoot,
      // Unset, as under `next start`: the checkout is the parent of the cwd.
      CALLBACK_CODE_ROOT: '',
      CALLBACK_FOLLOWUPS_LOCK: '',
      SPLIT_ROOT_OUT: out,
      ...extraEnv,
    }),
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  assert.equal(r.status, 0, describeSpawn(r, `web probe ${name} exited ${r.status}`));
  return JSON.parse(readFileSync(out, 'utf8'));
}

function withWebDataRoot(fn) {
  const base = mkdtempSync(join(tmpdir(), 'split-root-web-'));
  try {
    return fn(makeDataRoot(base), base);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

test('web lib/core/followups-lock.ts: holds the core follow-ups lock (followup-seed.mjs)', () => {
  withWebDataRoot((dataRoot, base) => {
    const lockDir = join(realpathSync(tmpdir()), `callback-followups-split-root-${process.pid}`);
    const result = webProbe('followups-lock', dataRoot, base, { CALLBACK_FOLLOWUPS_LOCK: lockDir });
    assert.equal(result.heldDuringWrite, true,
      'the write ran without the core follow-ups lock: followup-seed.mjs was looked for under the data root');
    assert.equal(existsSync(lockDir), false, 'the follow-ups lock was not released');
  });
});
