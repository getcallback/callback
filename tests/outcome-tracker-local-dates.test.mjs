// outcome.mjs and tracker.mjs stamp the local day, not the UTC one. A status event's date is written once, so a
// wrong day stays. The clock is frozen: the two days differ for only part of each day.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const INSTANT = '2026-08-18T01:30:00Z';
const UTC_DAY = '2026-08-18';
const NY_DAY = '2026-08-17';

const TRACKER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|---|---|---|---|---|---|---|---|',
  '| 1 | 2026-01-05 | Acme | Backend Engineer | 4.2/5 | Applied | ✅ | [1](reports/001-acme-2026-01-05.md) | n |',
  '',
].join('\n');

// A --import preload freezes Date. A wrapper that imports the script would fail isMainModule(), and the script
// would exit 0 having done nothing.
function freezeFile(dir) {
  const file = join(dir, 'freeze-clock.mjs');
  writeFileSync(file, `
const RealDate = Date;
const FROZEN = new RealDate(${JSON.stringify(INSTANT)});
globalThis.Date = class extends RealDate {
  constructor(...a) { if (a.length === 0) { super(FROZEN.getTime()); } else { super(...a); } }
  static now() { return FROZEN.getTime(); }
};
`);
  return pathToFileURL(file).href;
}

function runFrozen(dir, scriptRel, args, dataRoot) {
  const r = spawnSync(process.execPath, ['--import', freezeFile(dir), join(ROOT, scriptRel), ...args], {
    cwd: dataRoot, encoding: 'utf-8', timeout: 60_000,
    env: {
      ...process.env,
      TZ: 'America/New_York',
      CALLBACK_ROOT: dataRoot,
      CALLBACK_DATA_DIR: '',
    },
  });
  assert.equal(r.error, undefined, `spawn failed: ${r.error?.message}`);
  return { ...r, all: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'callback-localdate-'));
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'reports'), { recursive: true });
  writeFileSync(join(dir, 'data', 'applications.md'), TRACKER);
  writeFileSync(join(dir, 'reports', '001-acme-2026-01-05.md'), '# Acme\n\n**Score:** 4.2/5\n');
  return dir;
}

test('the premise: at this instant the UTC day and the New York day differ', () => {
  assert.notEqual(UTC_DAY, NY_DAY);
});

test('outcome.mjs journals the local day', () => {
  const dir = sandbox();
  try {
    const r = runFrozen(dir, 'engine/outcome.mjs', ['1', 'rejected'], dir);
    const outcomesDir = join(dir, 'data', 'outcomes');
    assert.ok(existsSync(outcomesDir), `no outcome journal was written:\n${r.all.slice(0, 500)}`);
    const journals = readdirSync(outcomesDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .flatMap((e) => readdirSync(join(outcomesDir, e.name))
        .filter((f) => f.endsWith('.md'))
        .map((f) => join(outcomesDir, e.name, f)));
    assert.ok(journals.length > 0, `outcomes/ holds no journal:\n${r.all.slice(0, 500)}`);
    const text = journals.map((f) => readFileSync(f, 'utf-8')).join('\n');
    assert.ok(
      text.includes(NY_DAY),
      `the journal carries the UTC day, not the local one. Expected ${NY_DAY}, got:\n${text.slice(0, 400)}`,
    );
    assert.ok(
      !text.includes(UTC_DAY),
      `the UTC day ${UTC_DAY} still appears in the journal:\n${text.slice(0, 400)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

