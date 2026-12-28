import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// Two changes that are each right can leave a name without its import once both are in. Nothing says so until somebody runs that line.
test('every name that the agent, the engine and setup use is there', () => {
  const files = [...['agent', 'engine', 'engine/lib', 'web/scripts'].flatMap((dir) => readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith('.mjs')).map((name) => `${dir}/${name}`)), 'setup.mjs', 'desktop/build.mjs', 'desktop/open.mjs', 'web/server.mjs'];
  const { stdout, error } = spawnSync(process.execPath, ['web/node_modules/typescript/bin/tsc', '--allowJs', '--checkJs', '--noEmit', '--skipLibCheck', '--target', 'esnext', '--module', 'nodenext', '--moduleResolution', 'nodenext', '--lib', 'esnext,dom,dom.iterable', '--types', 'node', '--typeRoots', 'web/node_modules/@types', ...files], { cwd: ROOT, encoding: 'utf8', maxBuffer: 5e7 });
  assert.equal(error, undefined);
  assert.match(stdout, /error TS\d+/, 'it did look: these files have no types, so it always has something to say');
  assert.deepEqual(stdout.split('\n').filter((line) => /error TS(?:2304|2305|2307|2552|2724|18004):/.test(line)), []);
});
