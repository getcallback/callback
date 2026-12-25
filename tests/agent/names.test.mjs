import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CODE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TSC = path.join(CODE, 'web', 'node_modules', 'typescript', 'bin', 'tsc');

// A name that is used and never imported only fails when that line runs, which can be halfway through someone's application.
test('every name the agent uses is there', { skip: !existsSync(TSC) }, () => {
  const files = readdirSync(path.join(CODE, 'agent')).filter((name) => name.endsWith('.mjs')).map((name) => path.join('agent', name));
  const { stdout } = spawnSync(process.execPath, [TSC, '--noEmit', '--allowJs', '--checkJs', '--skipLibCheck', '--target', 'esnext', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--types', 'node', '--typeRoots', 'web/node_modules/@types', '--lib', 'esnext,dom,dom.iterable', ...files], { cwd: CODE, encoding: 'utf8', maxBuffer: 1e8 });
  assert.match(stdout, /error TS/, 'the check itself ran: this code is not typed, so it always has something to say');
  assert.deepEqual(stdout.split('\n').filter((line) => /error TS(?:2304|2552|18004)/.test(line)), []);
});
