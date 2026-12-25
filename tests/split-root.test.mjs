// tests/split-root.test.mjs — entry points that read both layers, run with the
// data root outside the checkout.
//
// CALLBACK_ROOT / CALLBACK_DATA_DIR / a .callback-data marker move the
// user layer out of the checkout. An entry point then has two roots to keep
// apart: system-layer files (modes/_shared.md, modes/oferta.md, the .mjs
// scripts) ship with the code, user-layer files (cv.md, config/profile.yml,
// modes/_profile.md, reports/, batch/tracker-additions/) follow the data root.
// Two entry points got that wrong, in opposite directions:
//
//   openrouter-runner.mjs   read the system modes from the DATA root, found
//                           none, and evaluated on a prompt with no shared
//                           rules and no evaluation mode.
//   batch/batch-runner.sh   built every path from the CHECKOUT, so workers were
//                           scored against the checkout's template profile and
//                           their reports and tracker lines were looked for in
//                           directories reserve-report-num.mjs and
//                           merge-tracker.mjs never read.
//
// Every data root here holds user-layer files ONLY. The existing
// openrouter-runner data-root test planted modes/apply.md inside its data root,
// which is the one thing a real data root never has and exactly what hid the
// first bug.
//
// Both entry points are driven through their real CLI, with the network and the
// worker replaced: a preloaded fetch stub stands in for OpenRouter, a `claude`
// stub on PATH stands in for the batch worker.
//
// The web cases below cover four web modules that look up a system file
// (a core script, templates/states.yml or a mode) and that no other suite runs
// with the data root outside the checkout. Each runs in a child
// (tests/helpers/split-root-web-probe.mjs) with cwd <checkout>/web and
// CALLBACK_CODE_ROOT unset, as `next start` runs.
//
// Run:  node --test tests/split-root.test.mjs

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
 * A data root with user-layer files only: reports 001-003, a tracker whose
 * highest row is 3, and a profile/_profile/_custom/cv each carrying a marker no
 * shipped file contains.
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

// Every override that outranks the resolved root is blanked, so a developer's
// own exports cannot point these runs at their real data.
function splitEnv(extra = {}) {
  return {
    ...process.env,
    CALLBACK_ROOT: '',
    CALLBACK_DATA_DIR: '',
    CALLBACK_TRACKER: '',
    CALLBACK_REPORTS_DIR: '',
    CALLBACK_ADDITIONS: '',
    CALLBACK_BATCH_STATE: '',
    CALLBACK_PROFILE: '',
    ...extra,
  };
}

// ── openrouter-runner.mjs ───────────────────────────────────────────────────


// Preloaded with --import. Records the request the runner would have sent to
// OpenRouter and answers it; any other request fails, so the test cannot reach
// the network.

/** Run the real runner CLI under a data root and return the system prompt it sent. */

// ── batch/batch-runner.sh ───────────────────────────────────────────────────

// Runs a real root-level script from this checkout, so the fixture exercises the
// allocator and the merge the runner is supposed to agree with.

// The worker. Like a real one it resolves the prompt's repo-relative paths
// against its working directory unless the system prompt names a data root.


// ── web/src: system-file lookups no other suite runs under a split root ─────

const WEB_PROBE = join(ROOT, 'tests', 'helpers', 'split-root-web-probe.mjs');
/** Run one probe case under a data root and return what it reported. */
function webProbe(name, dataRoot, base, extraEnv = {}) {
  const out = join(base, `probe-${name}.json`);
  const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-strip-types', WEB_PROBE, name], {
    cwd: join(ROOT, 'web'), encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
    env: splitEnv({
      CALLBACK_ROOT: dataRoot,
      // Unset, so each module finds the checkout as `next start` does: the
      // parent of its cwd.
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

/** Run a web case in its own scratch base and data root. */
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
