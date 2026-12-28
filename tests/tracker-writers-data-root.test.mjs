// The two tracker writers, set-status.mjs and mark-pdf-ready.mjs, find the tracker under the user's data root,
// not the code root. The data root and the cwd differ here, or the two answers would agree.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const TRACKER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 1 | 2026-01-05 | Acme | Backend Engineer | 4.2/5 | Applied | ❌ | [1](../reports/001-acme.md) | n |',
  '',
].join('\n');

function fixture() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-trwriter-'));
  const decoyCwd = mkdtempSync(join(tmpdir(), 'callback-trdecoy-'));
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  writeFileSync(join(dataRoot, 'data', 'applications.md'), TRACKER);
  return { dataRoot, decoyCwd };
}

const cleanup = (f) => {
  for (const d of [f.dataRoot, f.decoyCwd]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};

function run(script, args, f) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: f.decoyCwd, encoding: 'utf-8', timeout: 60_000,
    // CALLBACK_TRACKER outranks the data root: inherited from a developer's shell, these writers would change
    // their real tracker.
    env: {
      ...process.env,
      CALLBACK_ROOT: f.dataRoot,
      CALLBACK_DATA_DIR: '',
      CALLBACK_TRACKER: '',
    },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const trackerText = (f) => readFileSync(join(f.dataRoot, 'data', 'applications.md'), 'utf-8');

test('set-status writes to the configured tracker, not the checkout', () => {
  const f = fixture();
  try {
    const r = run('engine/set-status.mjs', ['1', 'Interview', '--json'], f);
    assert.doesNotMatch(r.all, /No tracker found/i, `it looked in the checkout:\n${r.all.slice(0, 400)}`);
    assert.match(trackerText(f), /Interview/, `the configured tracker was not updated:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('and the status-log lands beside that tracker', () => {
  // A writer that logs elsewhere would split the record.
  const f = fixture();
  try {
    run('engine/set-status.mjs', ['1', 'Interview'], f);
    assert.ok(
      existsSync(join(f.dataRoot, 'data', 'status-log.tsv')),
      `no ledger beside the tracker; data/ holds: ${readdirSync(join(f.dataRoot, 'data')).join(', ')}`,
    );
  } finally { cleanup(f); }
});

test('nothing is written into the directory it was launched from', () => {
  const f = fixture();
  try {
    run('engine/set-status.mjs', ['1', 'Interview'], f);
    assert.deepEqual(readdirSync(f.decoyCwd), [], 'set-status wrote into the cwd');
  } finally { cleanup(f); }
});

test('outcome.mjs finds the configured tracker too', () => {
  const f = fixture();
  try {
    const r = run('engine/outcome.mjs', ['1', 'rejected'], f);
    assert.doesNotMatch(r.all, /Tracker not found|No tracker found/i, `it looked in the checkout:\n${r.all.slice(0, 400)}`);
    assert.match(trackerText(f), /Rejected/, `the outcome did not reach the configured tracker:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('templates/states.yml still resolves from the CODE root', () => {
  // states.yml ships with the code and is not in the data root.
  const f = fixture();
  try {
    const r = run('engine/set-status.mjs', ['1', 'NotACanonicalState', '--json'], f);
    assert.doesNotMatch(r.all, /states\.yml/i, `states.yml was reported missing:\n${r.all.slice(0, 400)}`);
    assert.match(r.all, /invalid|unknown|not a canonical|canonical/i, `the state was not validated:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('no tracker writer resolves the tracker from its own directory', () => {
  // Only the writers: a wrong path there loses data.
  const offenders = [];
  for (const file of readdirSync(join(ROOT, 'engine')).filter((f) => f.endsWith('.mjs'))) {
    const src = readFileSync(join(ROOT, 'engine', file), 'utf-8');
    // Every call and any identifier, `__dirname` included.
    for (const [, arg] of src.matchAll(/resolveTrackerPath\(\s*([A-Za-z_]\w*|process\.cwd\(\))\s*\)/g)) {
      if (arg === 'process.cwd()') {
        offenders.push(`${file}: resolveTrackerPath(process.cwd())`);
        continue;
      }
      const def = src.match(new RegExp(`^const ${arg}\\s*=\\s*(.+)$`, 'm'));
      if (def && /dirname\(\s*fileURLToPath/.test(def[1])) {
        offenders.push(`${file}: resolveTrackerPath(${arg}) where ${arg} = ${def[1].trim().slice(0, 50)}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `tracker resolved from the code root:\n${offenders.join('\n')}`);
});
