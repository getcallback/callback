// A site can put a megabyte of spaces in a title. The scan must not stand still on that one job, and the next one is found.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT } from './helpers.mjs';

test('a title as long as a book does not hold up a scan', () => {
  const dir = mkdtempSync(join(tmpdir(), 'scan-long-title-'));
  try {
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n');
    writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive: [Software]\ntracked_companies:\n  - name: Test Board\n    careers_url: https://example.invalid/jobs\n    parser: { command: node, script: tests/fixtures/long-title-board.mjs }\n');
    const env = { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: '', CALLBACK_PORTALS: '', CALLBACK_PIPELINE: '', CALLBACK_SCAN_HISTORY: '' };
    const { stderr } = spawnSync(process.execPath, [join(ROOT, 'engine/scan.mjs'), '--json'], { cwd: dir, env, encoding: 'utf8' });
    const found = readFileSync(join(dir, 'data', 'pipeline.md'), 'utf8');
    // With 80,000 spaces and no cut, the first job alone took 38 seconds.
    assert.match(found, /jobs\/1 \| Test Board \| Software \|/, `it is cut before it is compared: ${found}${stderr}`);
    assert.match(found, /jobs\/2 \| Test Board \| Software Engineer \|/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
