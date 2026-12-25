import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const checkout = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// engines allows Node 22.13+, but importing core-cli.ts needs type
// stripping, which is on by default only from 22.18 (23.6 on 23.x). On an older
// Node this skips rather than fails, as web/tests/lib's .ts importers do.
const canImportTs = Boolean(process.features?.typescript);
if (!fs.existsSync(path.join(checkout, 'web', 'src'))) {
  test('web core profile boundary', { skip: 'web/ not installed' }, () => {});
} else if (!canImportTs) {
  test('web core profile boundary', { skip: 'this Node cannot import core-cli.ts (no type stripping)' }, () => {});
} else {
  await import('../web/tests/helpers/web-ts-alias-loader.mjs');
  const { runCoreCli } = await import('../web/src/lib/core-cli.ts');
  const profilePaths = await import('../web/src/lib/core/profile-path.mjs');

  async function fixture(override, fn) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-core-profile-'));
    const name = `.profile-env-${path.basename(root)}`;
    const codeDir = path.join(checkout, name);
    const relative = path.join(name, 'candidate.yml');
    const keys = ['CALLBACK_ROOT', 'CALLBACK_DATA_DIR', 'CALLBACK_CODE_ROOT', 'CALLBACK_PROFILE'];
    const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    assert.equal(fs.existsSync(codeDir), false);
    try {
      for (const dir of [codeDir, path.join(root, name), path.join(root, 'config')]) fs.mkdirSync(dir, { recursive: true });
      const chosen = 'follow_ups:\n  enabled: false\nfollowup_cadence:\n  applied_first_days: 19\n';
      fs.writeFileSync(path.join(root, relative), chosen);
      fs.writeFileSync(path.join(root, 'config/profile.yml'), chosen);
      fs.writeFileSync(path.join(checkout, relative), 'follow_ups:\n  enabled: true\nfollowup_cadence:\n  applied_first_days: 3\n');
      process.env.CALLBACK_ROOT = root;
      delete process.env.CALLBACK_DATA_DIR;
      process.env.CALLBACK_CODE_ROOT = checkout;
      const value = override === 'absolute' ? path.join(root, relative) : override === 'relative' ? `  ${relative}  ` : override;
      if (value === undefined) delete process.env.CALLBACK_PROFILE;
      else process.env.CALLBACK_PROFILE = value;
      await fn(root, relative);
    } finally {
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      fs.rmSync(codeDir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  test('core CLI mutations/readers get the same relative profile as the web', async () => {
    await fixture('relative', async () => {
      const result = await runCoreCli('followup-cadence', ['--json']);
      assert.equal(result.code, 0, result.stderr);
      const body = JSON.parse(result.stdout);
      assert.equal(body.cadenceConfig.applied_first, 19);
      assert.equal(body.followupsEnabled, false);
    });
  });

  test('profile environment preserves caller overrides without mutating the inherited environment', () => {
    const env = { CALLBACK_PROFILE: '  profiles/person.yml ', CALLBACK_PORTALS: '/specific/portals.yml', CUSTOM_VALUE: 'kept' };
    const before = { ...env };
    assert.equal(typeof profilePaths.coreProfileEnv, 'function');
    const child = profilePaths.coreProfileEnv(path.resolve('/data'), env);
    assert.equal(child.CALLBACK_PROFILE, path.resolve('/data/profiles/person.yml'));
    assert.equal(child.CALLBACK_PORTALS, env.CALLBACK_PORTALS);
    assert.equal(child.CUSTOM_VALUE, 'kept');
    assert.deepEqual(env, before);
    assert.equal(profilePaths.getProfilePath(path.resolve('/data'), { explicitRoot: true, env }), path.resolve('/data/config/profile.yml'));
  });
}
