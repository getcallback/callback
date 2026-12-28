// A blocked address has no HTTP status, but it is no transient fault and is not retried.
// Run: node --test tests/providers/retry-policy.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const spec = (rel) => pathToFileURL(join(ROOT, rel)).href;

const { isRetryableError } = await import(spec('engine/providers/_http.mjs'));
const { blockedAddressError } = await import(spec('engine/providers/_ip-guard.mjs'));

test('a blocked address is not retried', () => {
  const err = blockedAddressError('metadata.example', '169.254.169.254');
  assert.equal(err.code, 'ECALLBACK_BLOCKED_ADDRESS');
  assert.equal(isRetryableError(err), false, 'a deterministic verdict must not be retried');
});

test('a blocked address the connector wrapped is not retried either', () => {
  // fetch wraps the verdict of the resolver in `cause`.
  const wrapped = Object.assign(new TypeError('fetch failed'), {
    cause: blockedAddressError('metadata.example', '169.254.169.254'),
  });
  assert.equal(wrapped.code, undefined, 'the wrapper carries no code of its own');
  assert.equal(isRetryableError(wrapped), false, 'the wrapped verdict must not be retried');
});

test('a genuine network error still is retried', () => {
  assert.equal(isRetryableError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), true);
  assert.equal(isRetryableError(new Error('fetch failed')), true);
});

test('a status the server sent still outranks the code check', () => {
  assert.equal(isRetryableError(Object.assign(new Error('rate limited'), { status: 429 })), false);
  assert.equal(isRetryableError(Object.assign(new Error('bad gateway'), { status: 502 })), true);
});