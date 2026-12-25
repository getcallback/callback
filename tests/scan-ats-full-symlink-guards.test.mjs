// Regression guards for scan-ats-full.mjs loadCompanyList(): symlink refusal,
// atomic cache writes, and path traversal rejection.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCompanyList } from '../engine/scan-ats-full.mjs';

test('loadCompanyList rejects traversal source names and persists cache atomically without leaving temp files', async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'co-scan-cache-'));
  try {
    for (const badName of ['', '.', '..', '../evil', 'sub/name', 'sub\\name']) {
      await assert.rejects(
        () => loadCompanyList(badName, 'https://example.com/list.json', {
          cacheDir,
          fetchJsonFn: async () => ['acme'],
        }),
        /invalid company cache source name/,
      );
    }

    const res = await loadCompanyList('greenhouse', 'https://example.com/gh.json', {
      cacheDir,
      fetchJsonFn: async () => ['stripe', 'linear'],
    });
    assert.deepEqual(res, { list: ['stripe', 'linear'], status: 'ok' });
    assert.deepEqual(readdirSync(cacheDir), ['greenhouse.json']);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('loadCompanyList refuses writing through a symlinked cache target while keeping fresh results', async (t) => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'co-scan-cache-sym-'));
  try {
    const victim = join(cacheDir, 'victim.txt');
    writeFileSync(victim, 'untouched');
    const symCache = join(cacheDir, 'ashby.json');
    try {
      symlinkSync(victim, symCache);
    } catch (err) {
      if (err?.code === 'EPERM' || err?.code === 'ENOTSUP') {
        t.skip(`symlinks unavailable in this environment (${err.code})`);
        return;
      }
      throw err;
    }

    const resSym = await loadCompanyList('ashby', 'https://example.com/ashby.json', {
      cacheDir,
      fetchJsonFn: async () => ['acme'],
    });
    assert.deepEqual(resSym, { list: ['acme'], status: 'ok' });
    assert.equal(readFileSync(victim, 'utf8'), 'untouched');
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});
