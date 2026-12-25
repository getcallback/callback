// tests/liveness-api-board-cache.test.mjs — Ashby's posting API is the whole
// board, so checking N postings on one board used to download that board N
// times in a row. checkLivenessViaApi takes a per-run `boardCache`, and
// check-liveness.mjs passes one.
//
// Run: node --test tests/liveness-api-board-cache.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkLivenessViaApi } from '../engine/liveness-api.mjs';

const LIVE = '11111111-1111-4111-8111-111111111111';
const GONE = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const BOARD = { jobs: [{ id: LIVE, isListed: true }] };

async function withFetch(respond, run) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (url) => { calls.push(String(url)); return respond(String(url), calls.length); };
  try { await run(); } finally { globalThis.fetch = previous; }
  return calls;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('with a boardCache, postings on one Ashby board share one fetch', async () => {
  const boardCache = new Map();
  const results = [];
  const calls = await withFetch(() => json(BOARD), async () => {
    results.push(await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${LIVE}`, { boardCache }));
    results.push(await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${GONE}`, { boardCache }));
    results.push(await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${LIVE}/application`, { boardCache }));
  });
  assert.equal(calls.length, 1, `expected one board fetch, got ${JSON.stringify(calls)}`);
  assert.deepEqual(results.map((r) => r?.code), ['ashby_api_ok', 'ashby_api_unlisted', 'ashby_api_ok']);
});

test('different boards are fetched separately', async () => {
  const boardCache = new Map();
  const calls = await withFetch(() => json(BOARD), async () => {
    await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${LIVE}`, { boardCache });
    await checkLivenessViaApi(`https://jobs.ashbyhq.com/globex/${OTHER}`, { boardCache });
  });
  assert.equal(calls.length, 2);
});

test('without a boardCache every posting still fetches its board', async () => {
  const calls = await withFetch(() => json(BOARD), async () => {
    await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${LIVE}`);
    await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${GONE}`);
  });
  assert.equal(calls.length, 2);
});

test('a failed, unparseable or board-less 200 is not cached', async () => {
  const boardCache = new Map();
  const results = [];
  const calls = await withFetch(
    (_url, n) => (n === 1 ? new Response('down', { status: 503 })
      : n === 2 ? new Response('{not json', { status: 200 })
      : n === 3 ? json({ error: 'not a board' })
      : json(BOARD)),
    async () => {
      for (let i = 0; i < 4; i++) results.push(await checkLivenessViaApi(`https://jobs.ashbyhq.com/acme/${LIVE}`, { boardCache }));
    },
  );
  assert.equal(calls.length, 4, 'each failure must leave the next posting free to retry');
  assert.deepEqual(results.map((r) => r?.code ?? null), [null, null, null, 'ashby_api_ok']);
  assert.equal(boardCache.size, 1, 'only the classifiable board is cached');
});

