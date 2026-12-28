// tests/providers/http-cache-guards.test.mjs — offline regression tests
// for engine/providers/_http-cache.mjs symlink/shape hardening.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedText, withHttpCache, httpCacheStats } from '../../engine/providers/_http-cache.mjs';

test('withHttpCache refuses symlinks on prune/read/write and rejects negative storedAt entries', async (t) => {
  const cacheDir = mkdtempSync(join(tmpdir(), 'co-http-cache-sec-'));
  const outsideDir = mkdtempSync(join(tmpdir(), 'co-http-cache-out-'));
  t.after(() => {
    rmSync(cacheDir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  });

  if (process.platform !== 'win32') {
    const victim = join(outsideDir, 'keep.txt');
    writeFileSync(victim, 'important-data');
    const fakeKey = createHash('sha256').update('stale-key').digest('hex');
    symlinkSync(victim, join(cacheDir, fakeKey));

    // Symlink in cacheDir must never be deleted by prune() and target stays intact.
    await withHttpCache({ dir: cacheDir, ttlMs: 1000, now: () => Date.now() + 365 * 86400_000 }, async () => {});
    assert.ok(lstatSync(join(cacheDir, fakeKey)).isSymbolicLink(), 'prune must leave cache symlink intact');
    assert.equal(readFileSync(victim, 'utf8'), 'important-data');

    // Symlink at a real computed cache key is refused on both read and write.
    const url = 'https://boards-api.greenhouse.io/v1/boards/demo/jobs';
    const realKey = createHash('sha256').update(`GET\n${url}\n\n\n`).digest('hex');
    const outsideEntry = join(outsideDir, 'entry.json');
    writeFileSync(outsideEntry, JSON.stringify({ storedAt: Date.now(), body: 'from-outside', etag: null }));
    symlinkSync(outsideEntry, join(cacheDir, realKey));

    await withHttpCache({ dir: cacheDir, ttlMs: 60_000 }, async () => {
      const { cachedText } = await import('../../engine/providers/_http-cache.mjs');
      let fetched = 0;
      const res = await cachedText(url, {}, async () => {
        fetched += 1;
        return { body: 'fresh-origin', etag: null };
      });
      assert.equal(res, 'fresh-origin');
      assert.equal(fetched, 1);
      assert.equal(httpCacheStats().misses, 1);
      // Outside symlink target remains untouched by cache write.
      assert.match(readFileSync(outsideEntry, 'utf8'), /from-outside/);
    });
  }

  // Negative storedAt cache entries are treated as invalid/corrupt and re-fetched.
  const url2 = 'https://boards-api.greenhouse.io/v1/boards/neg/jobs';
  const key2 = createHash('sha256').update(`GET\n${url2}\n\n\n`).digest('hex');
  const cache2 = mkdtempSync(join(tmpdir(), 'co-http-cache-neg-'));
  t.after(() => rmSync(cache2, { recursive: true, force: true }));
  writeFileSync(join(cache2, key2), JSON.stringify({ storedAt: -10, body: 'bad-neg', etag: null }));

  await withHttpCache({ dir: cache2, ttlMs: 60_000, now: () => 500 }, async () => {
    const { cachedText } = await import('../../engine/providers/_http-cache.mjs');
    let fetched = 0;
    const res = await cachedText(url2, {}, async () => {
      fetched += 1;
      return { body: 'valid-body', etag: null };
    });
    assert.equal(res, 'valid-body');
    assert.equal(fetched, 1);
  });
});

test('a saved answer is packed, and one from before that is still read', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'co-http-cache-packed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keyOf = (url) => createHash('sha256').update(`GET\n${url}\n\n\n`).digest('hex');
  const [old, fresh] = ['https://boards-api.greenhouse.io/v1/boards/old/jobs', 'https://boards-api.greenhouse.io/v1/boards/fresh/jobs'];
  writeFileSync(join(dir, keyOf(old)), JSON.stringify({ storedAt: 400, body: 'from before', etag: null }));
  const read = (url) => withHttpCache({ dir, ttlMs: 60_000, now: () => 500 }, () => cachedText(url, {}, async () => ({ body: 'José '.repeat(2000), etag: null })));
  assert.equal(await read(old), 'from before');
  assert.equal(await read(fresh), await read(fresh));
  assert.equal(await read(fresh), 'José '.repeat(2000));
  assert.ok(readFileSync(join(dir, keyOf(fresh))).length < 1000);
});
