// tests/apply-scope-security-guards.test.mjs — regression tests for
// apply-scope.mjs sandbox-escape flag rejection and timeout bounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApplyScopeError, freshLaunchOptions } from '../engine/apply-scope.mjs';

test('freshLaunchOptions blocks sandbox-disabling, web-security, proxy, NUL/non-string args, and invalid timeouts', () => {
  for (const args of [
    ['--no-sandbox'],
    ['--disable-setuid-sandbox'],
    ['--disable-namespace-sandbox'],
    ['--disable-web-security'],
    ['--allow-file-access-from-files'],
    ['--allow-running-insecure-content'],
    ['--ignore-certificate-errors'],
    ['--proxy-server=http://127.0.0.1:8080'],
    ['--proxy-pac-url=http://127.0.0.1/pac'],
    ['--host-resolver-rules=MAP * 127.0.0.1'],
    ['--host-rules=MAP * 127.0.0.1'],
    ['--js-flags=--expose-gc'],
    ['  --no-sandbox  '],
    ['--foo\u0000bar'],
    [''],
    [123],
  ]) {
    assert.throws(() => freshLaunchOptions({ args }), ApplyScopeError, `expected reject for args=${JSON.stringify(args)}`);
  }

  for (const timeout of [-1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648, '5000']) {
    assert.throws(() => freshLaunchOptions({ timeout }), ApplyScopeError, `expected reject for timeout=${String(timeout)}`);
  }

  const safe = freshLaunchOptions({ headless: true, timeout: 15_000, args: ['--window-size=1280,940'] });
  assert.equal(safe.headless, true);
  assert.equal(safe.timeout, 15_000);
  assert.deepEqual(safe.args, ['--window-size=1280,940']);
});
