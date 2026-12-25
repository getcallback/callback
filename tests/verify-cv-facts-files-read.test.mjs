// When the fact check refuses a figure, it names the files it looked in and no others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PLAN = 'On day one I will read the last 6 months of incident reviews.';
const CONFIG = '/nonexistent/cv-facts.json';

test('the fact-check CLI names only the files it read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'callback-cover-advice-'));
  try {
    const probe = join(dir, 'probe.html');
    writeFileSync(probe, `<p>${PLAN}</p>`);
    writeFileSync(join(dir, 'cv.md'), 'Avery Quinn builds ledger services.\n');
    const result = spawnSync(process.execPath, [join(ROOT, 'engine/verify-cv-facts.mjs'), probe, '--config', CONFIG], {
      cwd: dir,
      encoding: 'utf-8',
      timeout: 30_000,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '' },
    });
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    assert.equal(result.status, 1, describeSpawn(result, text));
    assert.match(text, /6 months/);
    assert.match(text, /cv\.md and article-digest\.md/);
    assert.doesNotMatch(text, /answers|this letter/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

