// A source that sets `throttleMs` in liveness-api.mjs is asked that far apart, whoever asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { throttleProviderRequest } from '../engine/liveness-api.mjs';

test('requests to one source queue behind each other', async (t) => {
  // A fixed clock keeps the waits exact however slow the runner is.
  let clock = 1_000;
  t.mock.method(Date, 'now', () => clock);
  assert.equal(await throttleProviderRequest('made-up-source', 60), 0, 'the first does not wait');
  clock += 10;
  const started = performance.now();
  assert.equal(await throttleProviderRequest('made-up-source', 60), 50, 'the second waits out the rest');
  assert.ok(performance.now() - started >= 45);
  clock += 1_000;
  assert.equal(await throttleProviderRequest('made-up-source', 60), 0, 'after the reserved time there is no wait');
  assert.equal(await throttleProviderRequest('another-made-up-source', 0), 0, 'without an interval there is no wait');
});
