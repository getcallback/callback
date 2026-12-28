// postinstall must not use Playwright's --with-deps: outside Debian and Ubuntu it runs an apt-get that is not
// there, and `npm install` fails.

import { execSync, spawnSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { delimiter, join } from 'path';
import { pass, fail, ROOT, rmSync } from './helpers.mjs';

console.log('\n📦 package.json postinstall — no --with-deps');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
const postinstall = pkg.scripts?.postinstall ?? '';

if (postinstall) {
  pass('package.json declares a postinstall script');
} else {
  fail('package.json has no postinstall script — update this test if that was removed on purpose');
}

if (!postinstall.includes('--with-deps')) {
  pass('postinstall does not pass --with-deps (installs the Chromium binary only, no host package-manager assumption)');
} else {
  fail(`postinstall still passes --with-deps, which fails on any non-Debian/Ubuntu Linux distro: ${postinstall}`);
}

if (postinstall.includes('playwright install chromium')) {
  pass('postinstall still installs the chromium browser Playwright needs');
} else {
  fail(`postinstall no longer installs chromium: ${postinstall}`);
}

// An explicit `playwright install` ignores PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD. On NixOS the store is read only
// and the install hangs, so the script must skip it. `npx` is stubbed.
console.log('\n📦 package.json postinstall — honors PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD');

const stubDir = mkdtempSync(join(tmpdir(), 'co-postinstall-'));
const marker = join(stubDir, 'npx-ran');
try {
  writeFileSync(join(stubDir, 'npx'), `#!/bin/sh\necho ran > "${marker}"\n`);
  chmodSync(join(stubDir, 'npx'), 0o755);
  writeFileSync(join(stubDir, 'npx.cmd'), `@echo ran> "${marker}"\r\n`);

  const runsInstall = (value) => {
    rmSync(marker, { force: true });
    const env = { ...process.env, PATH: `${stubDir}${delimiter}${process.env.PATH}` };
    delete env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD;
    if (value !== undefined) env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = value;
    execSync(postinstall, { cwd: ROOT, env, stdio: 'ignore' });
    return existsSync(marker);
  };

  for (const value of [undefined, '', '0', 'false', 'FALSE']) {
    if (runsInstall(value)) {
      pass(`installs chromium when PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=${JSON.stringify(value ?? '(unset)')}`);
    } else {
      fail(`skipped the chromium install when PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=${JSON.stringify(value ?? '(unset)')}`);
    }
  }
  for (const value of ['1', 'true']) {
    if (!runsInstall(value)) {
      pass(`skips the install when PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=${JSON.stringify(value)}`);
    } else {
      fail(`ran \`playwright install\` although PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=${JSON.stringify(value)}`);
    }
  }
} catch (e) {
  fail(`postinstall script failed to run: ${e.message}`);
} finally {
  rmSync(stubDir, { recursive: true, force: true });
}

// A failed Chromium download (offline, proxy) must not fail `npm install`.
console.log('\n📦 package.json postinstall — a failed Chromium download does not fail npm install');

const failDir = mkdtempSync(join(tmpdir(), 'co-postinstall-fail-'));
const attempts = join(failDir, 'npx-attempts');
try {
  writeFileSync(join(failDir, 'npx'), `#!/bin/sh\necho ran >> "${attempts}"\nexit 1\n`);
  chmodSync(join(failDir, 'npx'), 0o755);
  writeFileSync(join(failDir, 'npx.cmd'), `@echo ran>> "${attempts}"\r\n@exit /b 1\r\n`);

  const env = { ...process.env, PATH: `${failDir}${delimiter}${process.env.PATH}` };
  delete env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD;
  // `2>&1` on the command would redirect only its last `||` step, so both streams are read.
  const run = spawnSync(postinstall, { cwd: ROOT, env, encoding: 'utf-8', shell: true });
  const output = (run.stdout ?? '') + (run.stderr ?? '');
  if (run.status === 0) {
    pass('postinstall exits 0 when both Chromium install attempts fail');
  } else {
    fail(`postinstall exited ${run.status} when the Chromium install failed, which fails npm install: ${postinstall}`);
  }
  const ran = existsSync(attempts) ? readFileSync(attempts, 'utf-8').trim().split(/\r?\n/).length : 0;
  if (ran === 2) {
    pass('postinstall retries the Chromium install once before giving up');
  } else {
    fail(`expected 2 Chromium install attempts, saw ${ran}`);
  }
  if (output.includes('npx playwright install chromium')) {
    pass('postinstall tells the user how to install Chromium later');
  } else {
    fail(`postinstall gave no hint after the failed install; output was: ${JSON.stringify(output)}`);
  }
} finally {
  rmSync(failDir, { recursive: true, force: true });
}
