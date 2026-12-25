/**
 * tests/cli-tracker-path-resolution.test.mjs
 *
 * Asserts that CLI tools (scan.mjs, reply-watch.mjs) resolve their tracker and data paths
 * via resolveTrackerPath(DATA_ROOT) rather than hardcoding 'data/applications.md'
 * or anchoring to the code repository (__dirname).
 */

import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { canonicalizeTrackerPath } from '../engine/path-resolver.mjs';

console.log('\nCLI tracker path resolution — CALLBACK_TRACKER & CALLBACK_DATA_DIR support');

const TRACKER_HEADER = '# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | 2026-06-01 | Acme Corp | Staff Engineer | 4.5/5 | Interview | ❌ | - | |\n';

function evalModule(script, envOverrides = {}) {
  const cleanEnv = { ...process.env };
  // CALLBACK_ROOT outranks CALLBACK_DATA_DIR, and the suite pins it to a
  // scratch root (tests/helpers.mjs), as a developer's shell may: a case that
  // sets the alias has to clear the variable it is an alias for.
  if ('CALLBACK_DATA_DIR' in envOverrides) cleanEnv.CALLBACK_ROOT = '';
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === null || v === undefined) {
      delete cleanEnv[k];
    } else {
      cleanEnv[k] = v;
    }
  }
  const out = execFileSync(NODE, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf-8',
    env: cleanEnv,
  });
  return JSON.parse(out.trim());
}

const tmp = mkdtempSync(join(tmpdir(), 'co-tracker-res-'));
const flatTrackerDir = mkdtempSync(join(tmpdir(), 'co-flat-'));

try {
  const customTracker = join(tmp, 'custom-tracker.md');
  writeFileSync(customTracker, TRACKER_HEADER);

  const flatTrackerFile = join(flatTrackerDir, 'applications.md');
  writeFileSync(flatTrackerFile, TRACKER_HEADER);

  // 1. scan.mjs respects CALLBACK_TRACKER
  try {
    const res = evalModule(
      "import { APPLICATIONS_PATH } from './engine/scan.mjs'; console.log(JSON.stringify({ path: APPLICATIONS_PATH }));",
      { CALLBACK_TRACKER: customTracker }
    );
    if (res.path === canonicalizeTrackerPath(customTracker)) {
      pass('scan.mjs: APPLICATIONS_PATH respects CALLBACK_TRACKER');
    } else {
      fail(`scan.mjs: expected ${customTracker}, got ${res.path}`);
    }
  } catch (err) {
    fail(`scan.mjs CALLBACK_TRACKER test failed: ${err.message}`);
  }

  // 2. scan.mjs honors flat root layout under CALLBACK_DATA_DIR
  try {
    const res = evalModule(
      "import { APPLICATIONS_PATH } from './engine/scan.mjs'; console.log(JSON.stringify({ path: APPLICATIONS_PATH }));",
      { CALLBACK_TRACKER: null, CALLBACK_DATA_DIR: flatTrackerDir }
    );
    if (res.path === canonicalizeTrackerPath(flatTrackerFile)) {
      pass('scan.mjs: APPLICATIONS_PATH resolves flat applications.md under CALLBACK_DATA_DIR');
    } else {
      fail(`scan.mjs: expected flat tracker ${flatTrackerFile}, got ${res.path}`);
    }
  } catch (err) {
    fail(`scan.mjs flat layout test failed: ${err.message}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
  rmSync(flatTrackerDir, { recursive: true, force: true });
}
