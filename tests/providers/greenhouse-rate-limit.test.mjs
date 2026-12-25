// tests/providers/greenhouse-rate-limit.test.mjs — a 429, or the 403 Greenhouse
// also answers under load, ends the read of that board.
//
// Run:  node --test tests/providers/greenhouse-rate-limit.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const { default: greenhouse } = await import(pathToFileURL(join(ROOT, 'engine/providers/greenhouse.mjs')).href);

const ENTRY = { name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acme' };
const httpError = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });

function ctxReturning(steps) {
  const remaining = [...steps];
  const calls = [];
  const sleeps = [];
  return {
    calls,
    sleeps,
    ctx: {
      fetchJson: async (url) => {
        calls.push(url);
        if (remaining.length === 0) throw new Error('unexpected extra fetch');
        const next = remaining.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      sleep: async (ms) => { sleeps.push(ms); },
    },
  };
}

for (const status of [429, 403]) {
  test(`a ${status} is a refusal: one request, marked for the sweep summary`, async () => {
    for (const read of [greenhouse.fetchListing, greenhouse.fetch]) {
      const { ctx, calls } = ctxReturning([httpError(status, { retryAfter: '1' })]);
      await assert.rejects(() => read.call(greenhouse, ENTRY, ctx), (err) => err.status === status && err.rateLimited === true);
      assert.equal(calls.length, 1);
    }
  });
}

test('the plain list of an oversized board is not asked for again after a 429', async () => {
  const tooLarge = Object.assign(new Error('HTTP body exceeded maxBytes'), { code: 'response_too_large' });
  const { ctx, calls } = ctxReturning([tooLarge, httpError(429)]);
  await assert.rejects(() => greenhouse.fetch(ENTRY, ctx), (err) => err.status === 429);
  assert.equal(calls.length, 2);
});
