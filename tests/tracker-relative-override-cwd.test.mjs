// A relative CALLBACK_TRACKER resolves against the repository root, from any cwd, in the CLI and the web
// (which runs with cwd web/). See "Tracker Path & Writes" in docs/DATA_CONTRACT.md.
import { pass, fail, ROOT, NODE } from './helpers.mjs';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { isAbsolute, join } from 'path';
import { tmpdir } from 'os';
import { pathToFileURL } from 'url';
import { canonicalizeTrackerPath } from '../engine/path-resolver.mjs';

console.log('\nRelative CALLBACK_TRACKER resolves against the checkout from any cwd');

const RELATIVE = 'data/applications.md';
// Canonical on both sides: a symlinked folder names one file two ways.
const want = canonicalizeTrackerPath(join(ROOT, RELATIVE));
const elsewhere = mkdtempSync(join(tmpdir(), 'callback-tracker-cwd-'));
const dataRoot = mkdtempSync(join(tmpdir(), 'callback-tracker-data-'));

function resolveFrom(cwd, modulePath, extraEnv = {}) {
  const url = pathToFileURL(join(ROOT, modulePath)).href;
  return execFileSync(NODE, ['-e',
    `import(${JSON.stringify(url)}).then(m => console.log(m.rawTrackerPath ? m.rawTrackerPath(${JSON.stringify(dataRoot)}) : m.resolveTrackerPath(${JSON.stringify(dataRoot)})))`,
  ], {
    cwd,
    encoding: 'utf-8',
    timeout: 30000,
    env: { ...process.env, CALLBACK_TRACKER: RELATIVE, CALLBACK_CODE_ROOT: '', ...extraEnv },
  }).trim();
}

try {
  const cases = [
    ...[elsewhere, ROOT, join(ROOT, 'web'), join(ROOT, 'engine', 'lib')].map((cwd) => ({
      label: `CLI (path-resolver.mjs) from ${cwd === elsewhere ? 'outside the checkout' : `<checkout>${cwd.slice(ROOT.length)}`}`,
      got: resolveFrom(cwd, 'engine/path-resolver.mjs'),
    })),
    { label: 'web UI (cwd pinned to web/ by server.mjs)', got: resolveFrom(join(ROOT, 'web'), 'web/src/lib/core/tracker-files.mjs') },
    {
      label: 'web UI outside the checkout with CALLBACK_CODE_ROOT',
      got: resolveFrom(elsewhere, 'web/src/lib/core/tracker-files.mjs', { CALLBACK_CODE_ROOT: ROOT }),
    },
  ];
  for (const { label, got } of cases) {
    isAbsolute(got) && canonicalizeTrackerPath(got) === want
      ? pass(`${label}: ${RELATIVE} → <checkout>/${RELATIVE}`)
      : fail(`${label}: ${RELATIVE} resolved to ${got}, expected ${want}`);
  }
} finally {
  rmSync(elsewhere, { recursive: true, force: true });
  rmSync(dataRoot, { recursive: true, force: true });
}
