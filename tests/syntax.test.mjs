// Every script can be read by Node, also one that no test loads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trackedFiles } from '../engine/lib/mjs-files.mjs';

// One process reads them all. Starting Node once for each file takes most of a minute.
const READ_ALL = `import vm from 'node:vm';
import { readFileSync } from 'node:fs';
for (const file of readFileSync(0, 'utf8').split('\\n')) {
  try { new vm.SourceTextModule(readFileSync(file, 'utf8')); } catch (err) { console.log(file + ': ' + err.message); }
}`;
function broken(files) {
  const r = spawnSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', '--input-type=module', '-e', READ_ALL], { input: files.join('\n'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

test('every script in git parses', () => {
  const files = trackedFiles(join(import.meta.dirname, '..'), (rel) => rel.endsWith('.mjs') && !rel.endsWith('.test.mjs'));
  assert.ok(files.length > 100);
  assert.equal(broken(files), '');
});

test('a script with a mistake is named', () => {
  const dir = mkdtempSync(join(tmpdir(), 'syntax-'));
  try {
    writeFileSync(join(dir, 'half.mjs'), 'export const a = ;\n');
    assert.match(broken([join(dir, 'half.mjs')]), /half\.mjs: Unexpected token/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
