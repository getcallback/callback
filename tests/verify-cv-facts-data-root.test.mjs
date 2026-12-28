// tests/verify-cv-facts-data-root.test.mjs: the fact gate reads cv.md and its config from the user's
// data root, not the cwd or the code folder. With no sources it calls true claims invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const CV = '# CV\n\n- Led a team of 12 engineers.\n- Cut deploy time by 40 minutes.\n';
const GENERATED = '# Generated CV\n\n- Led a team of 12 engineers.\n';

function fixture({ withConfig = false } = {}) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'callback-factgate-'));
  const decoyCwd = mkdtempSync(join(tmpdir(), 'callback-factdecoy-'));
  writeFileSync(join(dataRoot, 'cv.md'), CV);
  writeFileSync(join(dataRoot, 'generated.md'), GENERATED);
  if (withConfig) {
    mkdirSync(join(dataRoot, 'config'), { recursive: true });
    // Key names from config/cv-facts.example.json: an invented shape would be ignored silently.
    writeFileSync(join(dataRoot, 'config', 'cv-facts.json'),
      JSON.stringify({ forbidden_phrases: ['ninja rockstar'], warn_phrases: [] }, null, 2));
  }
  return { dataRoot, decoyCwd };
}

const cleanup = (f) => {
  for (const d of [f.dataRoot, f.decoyCwd]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};

function run(f, args = []) {
  const r = spawnSync(process.execPath, [join(ROOT, 'engine/verify-cv-facts.mjs'), join(f.dataRoot, 'generated.md'), ...args], {
    cwd: f.decoyCwd, encoding: 'utf-8', timeout: 60_000,
    env: { ...process.env, CALLBACK_ROOT: f.dataRoot, CALLBACK_DATA_DIR: '' },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

test('a claim copied verbatim from the user cv.md is not reported as fabricated', () => {
  const f = fixture();
  try {
    const r = run(f);
    assert.doesNotMatch(
      r.all,
      /absent from sources/i,
      `the gate read no sources and invented a fabrication finding:\n${r.all.slice(0, 500)}`,
    );
    assert.match(r.all, /passed/i, `the check did not pass:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('the phrase config is found in the data root, so those checks actually run', () => {
  const f = fixture({ withConfig: true });
  try {
    const r = run(f);
    assert.doesNotMatch(
      r.all,
      /fact-gate config not found/i,
      `the config was looked for outside the data root:\n${r.all.slice(0, 400)}`,
    );
  } finally { cleanup(f); }
});

test('and a forbidden phrase from that config is caught', () => {
  // The config must be applied, not only found.
  const f = fixture({ withConfig: true });
  try {
    writeFileSync(join(f.dataRoot, 'generated.md'), '# Generated CV\n\n- Led a team of 12 engineers.\n- A ninja rockstar developer.\n');
    const r = run(f);
    assert.match(r.all, /ninja rockstar/i, `the forbidden phrase was not caught:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('a genuinely fabricated claim is still caught', () => {
  // A number that is in no source must still fail.
  const f = fixture();
  try {
    writeFileSync(join(f.dataRoot, 'generated.md'), '# Generated CV\n\n- Led a team of 900 engineers.\n');
    const r = run(f);
    assert.match(r.all, /900 engineers/, `an invented figure passed the gate:\n${r.all.slice(0, 400)}`);
  } finally { cleanup(f); }
});

test('--source still overrides the default', () => {
  const f = fixture();
  const other = mkdtempSync(join(tmpdir(), 'callback-factalt-'));
  try {
    writeFileSync(join(other, 'alt.md'), '# Alt\n\n- Led a team of 12 engineers.\n');
    const r = run(f, ['--source', join(other, 'alt.md')]);
    assert.doesNotMatch(r.all, /absent from sources/i, `an explicit --source was ignored:\n${r.all.slice(0, 400)}`);
  } finally {
    cleanup(f);
    rmSync(other, { recursive: true, force: true, maxRetries: 10 });
  }
});

test('library calls resolve a relative source path against the data root, the CLI against its cwd', async () => {
  const f = fixture();
  const { verifyFacts } = await import('../engine/verify-cv-facts.mjs');
  const prevRoot = process.env.CALLBACK_ROOT;
  const prevCwd = process.cwd();
  const missingConfigPath = join(f.dataRoot, 'config', 'cv-facts.json');
  try {
    process.env.CALLBACK_ROOT = f.dataRoot;
    process.chdir(f.decoyCwd);
    const lib = verifyFacts(GENERATED, { sourcePaths: ['cv.md'], configPath: missingConfigPath });
    assert.equal(lib.verdict, 'pass', `a relative source was looked up in the working directory:\n${JSON.stringify(lib).slice(0, 400)}`);

    writeFileSync(join(f.decoyCwd, 'cv.md'), CV);
    const r = spawnSync(process.execPath, [join(ROOT, 'engine/verify-cv-facts.mjs'), join(f.dataRoot, 'generated.md'), '--source', 'cv.md', '--config', missingConfigPath], {
      cwd: f.decoyCwd, encoding: 'utf-8', timeout: 60_000,
      env: { ...process.env, CALLBACK_ROOT: f.dataRoot, CALLBACK_DATA_DIR: '' },
    });
    assert.match(`${r.stdout}${r.stderr}`, /passed/i, 'the CLI no longer reads --source relative to its working directory');
  } finally {
    process.chdir(prevCwd);
    if (prevRoot === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = prevRoot;
    cleanup(f);
  }
});
