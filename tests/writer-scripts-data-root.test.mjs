// tests/writer-scripts-data-root.test.mjs: set-status.mjs and generate-pdf.mjs write in the user's data root,
// not beside the scripts. The data root and the cwd differ, so neither can pass by accident.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync, copyFileSync } from 'node:fs';
import { linkNodeModules } from './helpers.mjs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function fixture() {
  // realpath: on macOS /tmp is a link, and generate-pdf.mjs compares real paths.
  const dataRoot = realpathSync(mkdtempSync(join(tmpdir(), 'callback-writerroot-')));
  const decoyCwd = realpathSync(mkdtempSync(join(tmpdir(), 'callback-writercwd-')));
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  mkdirSync(join(dataRoot, 'output'), { recursive: true });
  writeFileSync(join(dataRoot, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|---|---|---|---|---|---|---|---|',
    '| 1 | 2026-01-05 | Acme | Backend Engineer | 4.2/5 | Applied | ❌ | — | seed |',
    '',
  ].join('\n'));
  writeFileSync(join(dataRoot, 'output', 'cv.html'),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>CV</title></head><body>'
    + '<h1>Jane Doe</h1><div>jane@example.com | +1 415 555 0100</div>'
    + '<h2>Experience</h2><p>Process engineering across deposition, etch and yield analysis '
    + 'in high volume semiconductor manufacturing over more than a decade of practice.</p>'
    + '<h2>Education</h2><p>BS Chemical Engineering, 2014.</p>'
    + '<h2>Skills</h2><p>Python, MATLAB, SPC.</p></body></html>');
  return { dataRoot, decoyCwd };
}

function run(script, args, { dataRoot, decoyCwd }) {
  const r = spawnSync(process.execPath, [join(ROOT, script), ...args], {
    cwd: decoyCwd,
    encoding: 'utf-8',
    timeout: 120_000,
    env: { ...process.env, CALLBACK_ROOT: dataRoot, CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '' },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const cleanup = (f) => {
  for (const d of [f.dataRoot, f.decoyCwd]) {
    rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};

test('set-status finds the tracker under the configured data root', () => {
  const f = fixture();
  try {
    const r = run('engine/set-status.mjs', ['1', 'Interview', '--note', 'data-root check'], f);
    assert.doesNotMatch(r.all, /No tracker found/i,
      `it looked in the checkout, not the data root:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('set-status writes the new status into the data-root tracker', () => {
  const f = fixture();
  try {
    run('engine/set-status.mjs', ['1', 'Interview', '--note', 'data-root check'], f);
    const tracker = readFileSync(join(f.dataRoot, 'data', 'applications.md'), 'utf-8');
    assert.match(tracker, /\|\s*Interview\s*\|/,
      `the status never reached the data-root tracker:\n${tracker}`);
    assert.doesNotMatch(tracker, /\|\s*Applied\s*\|/, 'the old status is still there');
  } finally { cleanup(f); }
});

test('set-status does not create a tracker in the checkout or the cwd', () => {
  const f = fixture();
  try {
    run('engine/set-status.mjs', ['1', 'Interview'], f);
    assert.ok(!existsSync(join(f.decoyCwd, 'applications.md')), 'wrote a tracker into the cwd');
    assert.ok(!existsSync(join(f.decoyCwd, 'data', 'applications.md')), 'wrote data/ into the cwd');
  } finally { cleanup(f); }
});

test('generate-pdf does not treat the data root as outside its workspace', () => {
  const f = fixture();
  try {
    const r = run('engine/generate-pdf.mjs', [join(f.dataRoot, 'output', 'cv.html'), join(f.dataRoot, 'output', 'cv.pdf')], f);
    assert.doesNotMatch(r.all, /Refusing to write the PDF outside the tracker workspace/i,
      `the containment boundary came from the code directory, not the data root:\n${r.all.slice(0, 500)}`);
    assert.doesNotMatch(r.all, /escapes the tracker workspace/i,
      `a path inside the data root was reported as an escape:\n${r.all.slice(0, 500)}`);

    // generate-pdf.mjs prints this only after the path checks passed, so an early death cannot pass.
    assert.match(r.all, /\u{1F4C4} Input:/u,
      `validation never got far enough to report its input, so the assertions above prove `
      + `nothing:\n${r.all.slice(0, 500)}`);

    // Past that line a machine with no Chromium may fail.
    if (r.status !== 0) {
      assert.match(r.all, /browser|chromium|playwright|executable|Failed to launch/i,
        `generate-pdf failed after validation for an unexpected reason:\n${r.all.slice(0, 500)}`);
    }
  } finally { cleanup(f); }
});

// The .callback-data marker. It must sit beside the script, so the scripts run from a copied code root.

// The files each script imports, listed by hand so a missing one fails loudly.
const CLOSURE = {
  'engine/set-status.mjs': [
    'engine/set-status.mjs', 'engine/path-resolver.mjs', 'engine/tracker-utils.mjs', 'engine/pipeline-lock.mjs', 'engine/lib/dir-lock.mjs', 'engine/lib/rename-retry.mjs', 'engine/lib/lock-path.mjs',
    'engine/lib/yaml-document.mjs', 'engine/tracker-parse.mjs', 'engine/lib/local-today.mjs', 'engine/role-matcher.mjs', 'templates/states.yml',
    'engine/lib/status-hooks.mjs',
    'engine/funnel-velocity.mjs', 'engine/followup-cadence.mjs',
    'engine/check-jd-archive.mjs', 'engine/jd-capture.mjs', 'engine/lib/cli-flags.mjs', 'engine/lib/is-main-module.mjs',
    'engine/lib/jd-archive-section.mjs',
    // Read at run time, not imported.
    'engine/tracker-aliases.json',
  ],
  'engine/generate-pdf.mjs': [
    'web/src/lib/cv-page/one-row.mjs', 'engine/generate-pdf.mjs', 'engine/path-resolver.mjs', 'engine/tracker-utils.mjs', 'engine/pipeline-lock.mjs', 'engine/lib/dir-lock.mjs', 'engine/lib/rename-retry.mjs', 'engine/lib/lock-path.mjs',
    'engine/tracker-parse.mjs', 'engine/theme-style.mjs', 'engine/lib/page-format.mjs', 'engine/lib/cv-section-aliases.mjs', 'engine/lib/is-main-module.mjs', 'engine/lib/yaml-document.mjs', 'engine/lib/cv-markdown.mjs',
    'engine/lib/browser-launch.mjs',
    'engine/cv-sections-core.mjs', 'engine/cv-experience-order.mjs', 'engine/lib/local-today.mjs',
    'engine/tracker-aliases.json',
  ],
};

function markerFixture(script) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'callback-marker-')));
  const codeRoot = join(dir, 'code');
  const dataRoot = join(dir, 'data');
  for (const sub of ['engine/lib', 'templates', 'web/src/lib/cv-page']) mkdirSync(join(codeRoot, sub), { recursive: true });
  mkdirSync(join(dataRoot, 'data'), { recursive: true });
  mkdirSync(join(dataRoot, 'output'), { recursive: true });

  for (const file of CLOSURE[script]) copyFileSync(join(ROOT, file), join(codeRoot, file));
  // The scripts need node_modules. linkNodeModules() uses a junction on Windows and says why it failed.
  const depsReason = linkNodeModules(codeRoot, ROOT);

  writeFileSync(join(codeRoot, '.callback-data'), `${dataRoot}\n`);

  writeFileSync(join(dataRoot, 'data', 'applications.md'), [
    '# Applications Tracker',
    '',
    '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
    '|---|---|---|---|---|---|---|---|---|',
    '| 1 | 2026-01-05 | Acme | Backend Engineer | 4.2/5 | Applied | ❌ | — | seed |',
    '',
  ].join('\n'));
  writeFileSync(join(dataRoot, 'output', 'cv.html'),
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>CV</title></head><body>'
    + '<h1>Jane Doe</h1><div>jane@example.com | +1 415 555 0100</div>'
    + '<h2>Experience</h2><p>Process engineering across deposition, etch and yield analysis '
    + 'in high volume semiconductor manufacturing over more than a decade of practice.</p>'
    + '<h2>Education</h2><p>BS Chemical Engineering, 2014.</p>'
    + '<h2>Skills</h2><p>Python, MATLAB, SPC.</p></body></html>');
  return { dir, codeRoot, dataRoot, depsReason };
}

function runFromCodeRoot(f, script, args) {
  const r = spawnSync(process.execPath, [join(f.codeRoot, script), ...args], {
    cwd: f.dir,
    encoding: 'utf-8',
    timeout: 120_000,
    // Every override blank, so only the marker can work.
    env: { ...process.env, CALLBACK_ROOT: '', CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '' },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const markerCleanup = (f) => rmSync(f.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

test('set-status honours a .callback-data marker, not just CALLBACK_ROOT', (t) => {
  const f = markerFixture('engine/set-status.mjs');
  // Without node_modules the child dies at load.
  if (f.depsReason) { markerCleanup(f); return t.skip(f.depsReason); }
  try {
    const r = runFromCodeRoot(f, 'engine/set-status.mjs', ['1', 'Interview', '--note', 'marker check']);
    // Check success first: the checks below are all absences.
    assert.equal(r.status, 0, describeSpawn(r, `set-status exited ${r.status}:\n${r.all.slice(0, 600)}`));
    assert.doesNotMatch(r.all, /No tracker found/i,
      `the marker was ignored and it looked beside the script:\n${r.all.slice(0, 400)}`);
    const tracker = readFileSync(join(f.dataRoot, 'data', 'applications.md'), 'utf-8');
    assert.match(tracker, /\|\s*Interview\s*\|/, `the status never reached the marked tracker:\n${tracker}`);
  } finally { markerCleanup(f); }
});

test('generate-pdf honours a .callback-data marker for its workspace boundary', (t) => {
  const f = markerFixture('engine/generate-pdf.mjs');
  if (f.depsReason) { markerCleanup(f); return t.skip(f.depsReason); }
  try {
    const r = runFromCodeRoot(f, 'engine/generate-pdf.mjs',
      [join(f.dataRoot, 'output', 'cv.html'), join(f.dataRoot, 'output', 'cv.pdf')]);
    assert.doesNotMatch(r.all, /escapes the tracker workspace/i,
      `a path inside the marked data root was reported as an escape:\n${r.all.slice(0, 500)}`);
    assert.match(r.all, /\u{1F4C4} Input:/u,
      `validation never reported its input, so the assertion above proves nothing:\n${r.all.slice(0, 500)}`);
  } finally { markerCleanup(f); }
});

// The marker can change while every CALLBACK_* variable stays the same.
test('generate-pdf follows a .callback-data marker that changes mid-process', (t) => {
  const f = markerFixture('engine/generate-pdf.mjs');
  if (f.depsReason) { markerCleanup(f); return t.skip(f.depsReason); }
  const moved = join(f.dir, 'data-moved');
  mkdirSync(join(moved, 'output'), { recursive: true });
  try {
    const probe = `
      import { writeFileSync } from 'node:fs';
      import { join } from 'node:path';
      import { pathToFileURL } from 'node:url';
      const [codeRoot, first, moved] = process.argv.slice(1);
      const { isWorkspaceOutputPath } = await import(pathToFileURL(join(codeRoot, 'engine/generate-pdf.mjs')).href);
      const before = isWorkspaceOutputPath(join(first, 'output', 'cv.pdf'));
      writeFileSync(join(codeRoot, '.callback-data'), moved + '\\n');
      const after = isWorkspaceOutputPath(join(moved, 'output', 'cv.pdf'));
      const stale = isWorkspaceOutputPath(join(first, 'output', 'cv.pdf'));
      console.log('RESULT ' + JSON.stringify({ before, after, stale }));
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe, f.codeRoot, f.dataRoot, moved], {
      cwd: f.dir,
      encoding: 'utf-8',
      timeout: 120_000,
      env: { ...process.env, CALLBACK_ROOT: '', CALLBACK_DATA_DIR: '', CALLBACK_TRACKER: '' },
    });
    assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
    const all = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    const line = (r.stdout ?? '').split('\n').find((l) => l.startsWith('RESULT '));
    assert.ok(line, `the probe printed no result, so nothing was checked:\n${all.slice(0, 600)}`);
    assert.deepEqual(JSON.parse(line.slice('RESULT '.length)), { before: true, after: true, stale: false },
      'the workspace boundary did not follow the rewritten marker');
  } finally { markerCleanup(f); }
});
