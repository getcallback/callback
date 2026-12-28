// A follow-up seeded on a move to Applied goes where CALLBACK_FOLLOWUPS says.
import { pass, fail, rmSync, ROOT, NODE } from './helpers.mjs';
import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

function applyRowOne(withOverride, folder = 'data') {
  const dir = mkdtempSync(join(tmpdir(), 'followups-override-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    mkdirSync(join(dir, 'elsewhere'), { recursive: true });
    const tracker = join(dir, folder, 'applications.md');
    writeFileSync(tracker, [
      '# Applications Tracker', '',
      '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
      '|---|---|---|---|---|---|---|---|---|',
      '| 1 | 2026-10-01 | Acme | Platform Engineer | 4.2/5 | Evaluated | ❌ | — | |',
      '',
    ].join('\n'));
    const override = join(dir, 'elsewhere', 'follow-ups.md');
    const { CALLBACK_FOLLOWUPS: _unset, ...env } = process.env;
    const r = spawnSync(NODE, [join(ROOT, 'engine/set-status.mjs'), '1', 'Applied'], {
      cwd: dir, encoding: 'utf-8', timeout: 30000,
      env: { ...env, CALLBACK_ROOT: dir, CALLBACK_TRACKER: tracker, CALLBACK_DATA_DIR: '', ...(withOverride ? { CALLBACK_FOLLOWUPS: override } : {}) },
    });
    assert.strictEqual(r.status, 0, `set-status exited ${r.status}: ${r.stdout}${r.stderr}`);
    const read = (p) => (existsSync(p) ? readFileSync(p, 'utf-8') : null);
    return { besideTracker: read(join(dir, 'data', 'follow-ups.md')), override: read(override), inMain: read(join(dir, 'follow-ups.md')) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\nstatus hooks — the Applied follow-up pin honours CALLBACK_FOLLOWUPS');

ok('with CALLBACK_FOLLOWUPS set, the pin lands in that file', () => {
  const { besideTracker, override } = applyRowOne(true);
  assert.match(override ?? '', /next #1 \d{4}-\d{2}-\d{2}/, `override file: ${JSON.stringify(override)}`);
  assert.strictEqual(besideTracker, null, 'nothing may be written beside the tracker');
});

ok('premise: without it, the pin lands beside the tracker as before', () => {
  const { besideTracker } = applyRowOne(false);
  assert.match(besideTracker ?? '', /next #1 \d{4}-\d{2}-\d{2}/, `beside tracker: ${JSON.stringify(besideTracker)}`);
});

ok('an old tracker in the main folder has its follow-ups in data, where all others read them', () => {
  const { besideTracker, inMain } = applyRowOne(false, '.');
  assert.match(besideTracker ?? '', /next #1 \d{4}-\d{2}-\d{2}/);
  assert.strictEqual(inMain, null);
});
