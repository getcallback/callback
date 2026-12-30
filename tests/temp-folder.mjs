// All that the tests and the scripts they start write into the temporary folder of this computer goes into one folder,
// and that one is removed at the end, also when a test fails. `helpers.mjs` loads this file. For tests that do not use
// the helpers: node --import ./tests/temp-folder.mjs --test <files>, which makes one for each file.
import fs, { mkdtempSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Windows holds a file for a moment after its last use, and refuses to remove its folder. So every removal in a test tries again there.
if (process.platform === 'win32') {
  const real = fs.rmSync;
  fs.rmSync = (path, options) => real(path, options?.recursive ? { maxRetries: 10, ...options } : options);
  syncBuiltinESMExports();
}

// With an address of its own for Claude, no test asks the internet whether Claude can be reached.
process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:9';

// A process that this one starts is already in the folder, and leaves it to the one that made it.
if (process.env.CALLBACK_TEST_TEMP !== tmpdir()) {
  const dir = mkdtempSync(join(tmpdir(), 'cb-test-'));
  // Node and the browser read TMPDIR on a Mac and on Linux, and TEMP or TMP on Windows.
  for (const name of ['CALLBACK_TEST_TEMP', 'TMPDIR', 'TEMP', 'TMP']) process.env[name] = dir;
  // A sign-in folder of their own, with nobody in it: a test that starts the real Claude by mistake is told to sign in, and nothing is sent or billed.
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'no-claude');
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
  // After every 'exit' listener, not as one of them: the code under test clears its own folders there.
  const { emit } = process;
  process.emit = (name, ...args) => {
    try {
      return emit.call(process, name, ...args);
    } finally {
      if (name === 'exit') remove(dir);
    }
  };
}

function remove(dir) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (err) {
    console.error(`The temporary folder of the tests is still there: ${dir} (${err.code})`);
  }
}
