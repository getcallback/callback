// A board's watchdog must cancel the board, not only stop waiting on it: a timed out board must send no more
// requests or retries.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { boardScope } from '../engine/scan-ats-full.mjs';
import {
  withAbortScope,
  currentAbortSignal,
} from '../engine/providers/_connection-scope.mjs';
import { fetchJsonWithRetry, fetchJson, abortableSleep } from '../engine/providers/_http.mjs';

test('the board abort signal rides in the scope; none leaks outside it', async () => {
  assert.equal(currentAbortSignal(), null, 'no signal outside a board');

  const controller = new AbortController();
  let insideAbort = null;
  await withAbortScope(controller.signal, async () => {
    insideAbort = currentAbortSignal();
  });

  assert.equal(insideAbort, controller.signal, 'withAbortScope carries the signal');
  assert.equal(currentAbortSignal(), null, 'the scope does not leak the signal');
});

test('boardScope aborts the board signal when the watchdog fires', async () => {
  let aborted = false;
  const started = Date.now();
  await boardScope('fake/board', 40, async () => {
    const signal = currentAbortSignal();
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    aborted = signal.aborted;
  }).catch(() => {}); // withTimeout rejects with the timeout error
  assert.ok(aborted, 'the watchdog aborts the board signal');
  assert.ok(Date.now() - started < 2000, 'the board settles promptly after the watchdog');
});

test('boardScope does not count a host-pacing wait against the board budget', async () => {
  const { configureHostPacing, resetHostPacing } = await import('../engine/providers/_host-pacing.mjs');
  const { currentPaceMeter, paceMeterWaitedMs } = await import('../engine/providers/_connection-scope.mjs');
  configureHostPacing({ workday: { requests_per_minute: 1000 } });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{"total":0,"jobPostings":[]}', { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const url = 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/site/jobs';
    const queued = Promise.all([fetchJson(url), fetchJson(url), fetchJson(url)]);
    try {
      const started = Date.now();
      let meter = null;
      const result = await boardScope('workday/acme', 50, async () => {
        meter = currentPaceMeter();
        return fetchJson(url);
      });
      assert.deepEqual(result, { total: 0, jobPostings: [] }, 'the board finishes instead of timing out');
      assert.ok(Date.now() - started >= 150, 'the board really waited past its 50 ms budget');
      assert.ok(paceMeterWaitedMs(meter) >= 140, `the wait was recorded (${paceMeterWaitedMs(meter)} ms)`);
    } finally {
      await queued.catch(() => {});
    }
  } finally {
    globalThis.fetch = realFetch;
    resetHostPacing();
  }
});

test('a retry storm stops the moment the board is aborted', async () => {
  const controller = new AbortController();
  let calls = 0;
  const ctx = {
    fetchJson: async () => {
      calls += 1;
      controller.abort(); // the watchdog fires during the first request
      throw new Error('fetch failed'); // network error, no status → retryable
    },
    sleep: async () => {},
  };

  await assert.rejects(() =>
    withAbortScope(controller.signal, () =>
      fetchJsonWithRetry(ctx, 'https://example.test/a', {}, { retries: 4 }),
    ),
  );
  assert.equal(calls, 1, 'no retries once the board is aborted (would be 5 before this was fixed)');
});

test('the shared HTTP layer folds the board signal into the request it sends', async () => {
  // fetch() must get the board's abort signal as well as the request's own timeout.
  // transport so no network is touched and capture the signal it is handed.
  const realFetch = globalThis.fetch;
  let seenSignal = null;
  globalThis.fetch = async (_url, options) => {
    seenSignal = options.signal;
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const controller = new AbortController();
    controller.abort(); // the board's watchdog has already fired
    await withAbortScope(controller.signal, async () => {
      await fetchJson('https://example.test/a').catch(() => {});
    });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(seenSignal, 'the request carried an AbortSignal');
  assert.equal(seenSignal.aborted, true, 'the board abort reached the request signal');
});

test('abortableSleep resolves on abort and propagates a rejecting clock', async () => {
  const c1 = new AbortController();
  const p1 = abortableSleep(10_000, undefined, c1.signal);
  c1.abort();
  const deadline = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('abortableSleep did not resolve on abort')), 500),
  );
  await Promise.race([p1, deadline]);

  const c2 = new AbortController();
  const boom = new Error('clock failed');
  await assert.rejects(
    () => abortableSleep(5, { sleep: async () => { throw boom; } }, c2.signal),
    /clock failed/,
  );
});

test('a timed-out board issues no further network requests', async () => {
  let network = 0; // requests that actually reach the "network"
  const ctx = {
    fetchJson: async () => {
      if (currentAbortSignal()?.aborted) {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      }
      network += 1;
      await new Promise((r) => setTimeout(r, 20)); // a slow page, like a Workday slice
      throw new Error('fetch failed'); // retryable, so the board keeps trying the next slice
    },
    sleep: async () => {},
  };

  let networkAtWatchdog = -1;
  await boardScope('workday/fake', 70, async () => {
    for (let slice = 0; slice < 50; slice += 1) {
      try {
        await fetchJsonWithRetry(ctx, `https://example.test/${slice}`, {}, { retries: 4 });
      } catch {
        // a real Workday loop logs the slice and moves to the next one
      }
    }
  }).catch(() => {
    networkAtWatchdog = network;
  });

  await new Promise((r) => setTimeout(r, 200));
  assert.ok(networkAtWatchdog >= 1, 'the board reached the network before the watchdog');
  assert.equal(network, networkAtWatchdog, 'no network request after the watchdog fired');
});
