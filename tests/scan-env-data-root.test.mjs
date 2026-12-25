// tests/scan-env-data-root.test.mjs — scan.mjs reads .env beside the person's data, not beside the code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rmSync, ROOT } from './helpers.mjs';
import { describeSpawn } from './helpers/describe-spawn.mjs';


function sandbox(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return dir;
}


test('scan preloads .env from the data root instead of the caller cwd', () => {
  const dataRoot = sandbox('callback-scan-env-data-');
  const callerRoot = sandbox('callback-scan-env-cwd-');
  const key = 'CALLBACK_SPLIT_SCAN_ENV_TEST';
  try {
    writeFileSync(join(dataRoot, '.env'), `${key}=from-data-root\n`);
    writeFileSync(join(callerRoot, '.env'), `${key}=from-caller-cwd\n`);
    const env = { ...process.env, CALLBACK_ROOT: dataRoot };
    delete env[key];
    const scanUrl = pathToFileURL(join(ROOT, 'engine/scan.mjs')).href;
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(scanUrl)}); process.stdout.write(process.env[${JSON.stringify(key)}] || '');`],
      { cwd: callerRoot, env, encoding: 'utf-8', timeout: 30_000 },
    );

    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 0, describeSpawn(result, `stdout=\nstderr=`));
    assert.equal(result.stdout, 'from-data-root');
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(callerRoot, { recursive: true, force: true });
  }
});
