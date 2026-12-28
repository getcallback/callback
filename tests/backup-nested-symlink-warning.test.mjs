// A backup names the links it skipped, nested ones too.
// A junction needs no privilege on Windows, and lstat reports it as a link.
// Run: node --test tests/backup-nested-symlink-warning.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const { runBackup } = await import(pathToFileURL(join(ROOT, 'engine/backup.mjs')).href);

test('a link nested inside a copied directory is reported, not swallowed', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'co-backup-nested-'));
  const dest = mkdtempSync(join(tmpdir(), 'co-backup-dest-'));
  try {
    mkdirSync(join(dataRoot, 'data', 'nested'), { recursive: true });
    writeFileSync(join(dataRoot, 'data', 'real.md'), 'x');
    mkdirSync(join(dataRoot, 'elsewhere'), { recursive: true });
    symlinkSync(join(dataRoot, 'elsewhere'), join(dataRoot, 'data', 'nested', 'alias-dir'), 'junction');

    const result = await runBackup({ dataRoot, dest });

    assert.ok(Array.isArray(result.warnings), 'runBackup must report warnings');
    const named = result.warnings.filter((w) => /symlink/i.test(w) && /alias-dir/.test(w));
    assert.equal(named.length, 1,
      `expected one warning naming the skipped link, got: ${JSON.stringify(result.warnings)}`);

    assert.deepEqual(result.failed, [], `nothing should fail: ${JSON.stringify(result.failed)}`);
    assert.ok(result.copied >= 1, `the real file should be copied (copied: ${result.copied})`);
    assert.ok(existsSync(join(dest, 'data', 'real.md')), 'data/real.md should be in the destination');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });
  }
});

test('an ordinary nested directory produces no skip warning', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'co-backup-plain-'));
  const dest = mkdtempSync(join(tmpdir(), 'co-backup-dest2-'));
  try {
    mkdirSync(join(dataRoot, 'data', 'nested'), { recursive: true });
    writeFileSync(join(dataRoot, 'data', 'nested', 'real.md'), 'x');

    const result = await runBackup({ dataRoot, dest });
    const named = (result.warnings || []).filter((w) => /symlink/i.test(w) && /nested/.test(w));
    assert.deepEqual(named, [],
      `a real directory must not be reported as a skipped link: ${JSON.stringify(result.warnings)}`);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });
  }
});