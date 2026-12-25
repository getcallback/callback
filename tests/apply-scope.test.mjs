// tests/apply-scope.test.mjs — the browser that fills in a form is always a new
// one that Callback starts itself, with the sandbox on. It never attaches to the
// browser the person already has open.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('freshLaunchOptions starts a new browser and refuses an attached one', async () => {
  const { freshLaunchOptions, ApplyScopeError, HEADED_APPLY_LAUNCH, BUNDLED_HEADED_LAUNCH } = await import('../engine/apply-scope.mjs');
  const { chromiumSandboxStatus } = await import('../engine/lib/browser-launch.mjs');
  const fresh = freshLaunchOptions({ headless: false });
  assert.deepEqual(fresh, { chromiumSandbox: chromiumSandboxStatus().enabled, headless: false });
  assert.equal(JSON.stringify(fresh).includes('remote-debugging'), false);
  assert.equal(Object.hasOwn(fresh, 'userDataDir'), false);

  const refused = [
    { debuggingPort: 9222 },
    { wsEndpoint: 'ws://127.0.0.1:9222/devtools/browser' },
    { args: ['--remote-debugging-port=9222'] },
    { args: ['--remote-debugging-pipe'] },
    { userDataDir: join(tmpdir(), 'chrome-profile') },
    { executablePath: join(tmpdir(), 'DevToolsActivePort') },
  ];
  for (const options of refused) {
    assert.throws(() => freshLaunchOptions(options), ApplyScopeError);
  }

  // A form is a third-party page: no launch goes without the sandbox, and no
  // caller can ask for one, since the key is refused like any attach option.
  // The headed launch names the chrome channel, whose setuid helper can start
  // the sandbox on Linux where the bundled Chromium cannot.
  assert.equal(HEADED_APPLY_LAUNCH.chromiumSandbox, chromiumSandboxStatus({ channel: 'chrome' }).enabled);
  assert.equal(BUNDLED_HEADED_LAUNCH.chromiumSandbox, chromiumSandboxStatus().enabled);
  assert.throws(() => freshLaunchOptions({ chromiumSandbox: false }), ApplyScopeError);

  assert.equal(HEADED_APPLY_LAUNCH.channel, 'chrome');
  assert.equal(HEADED_APPLY_LAUNCH.headless, false);
  assert.equal(JSON.stringify(HEADED_APPLY_LAUNCH).includes('remote-debugging'), false);
  assert.equal(Object.hasOwn(HEADED_APPLY_LAUNCH, 'userDataDir'), false);
});
