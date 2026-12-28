// tests/h1b-api-guards.test.mjs — offline security regression tests
// for engine/lib/h1b/api.mjs: timeout/maxRedirects clamping, unread 3xx stream
// cancellation, and credentialed redirect rejection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithTimeout } from '../engine/lib/h1b/api.mjs';

test('fetchWithTimeout cancels unread redirect bodies, clamps invalid timeoutMs/maxRedirects, and blocks credentialed redirects', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  let cancelled = false;
  globalThis.fetch = async () => {
    const stream = new ReadableStream({
      cancel() { cancelled = true; },
    });
    return new Response(stream, {
      status: 302,
      headers: { location: 'https://user:secret@downloads.example/other' },
    });
  };

  await assert.rejects(
    fetchWithTimeout('https://downloads.example/employers', {
      allowedOrigins: ['https://downloads.example'],
      timeoutMs: 2_147_483_648,
      maxRedirects: Number.NaN,
    }),
    (err) => err.code === 'REDIRECT_OFF_HOST',
  );
  assert.equal(cancelled, true);

  let hops = 0;
  globalThis.fetch = async () => {
    hops += 1;
    return new Response('', {
      status: 302,
      headers: { location: `https://downloads.example/hop-${hops}` },
    });
  };
  await assert.rejects(
    fetchWithTimeout('https://downloads.example/start', {
      allowedOrigins: ['https://downloads.example'],
      maxRedirects: Number.NaN,
    }),
    (err) => err.code === 'REDIRECT_LOOP',
  );
  assert.equal(hops, 4);
});

test('an out-of-range timeoutMs does not abort the download after 1 ms', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  let seenAbort = null;
  globalThis.fetch = async (_url, init) => {
    await new Promise((r) => setTimeout(r, 25));
    seenAbort = init.signal.aborted;
    return new Response('', { status: 200 });
  };
  await fetchWithTimeout('https://downloads.example/list', { allowedOrigins: ['https://downloads.example'], timeoutMs: 2_147_483_648 });
  assert.equal(seenAbort, false);
});
