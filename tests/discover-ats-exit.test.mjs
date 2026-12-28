// discover-ats.mjs must not call process.exit() after its probes: Node 24 on Windows aborts there
// (nodejs/node#56645). The preload turns any call into exit 99.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function runDiscover(preloadBody = '') {
  const dir = mkdtempSync(join(tmpdir(), 'discover-ats-exit-'));
  try {
    const preload = join(dir, 'preload.mjs');
    writeFileSync(preload, `import { writeSync } from 'node:fs';
const exit = process.exit;
process.exit = (code) => { writeSync(2, 'process.exit called with ' + code + '\\n'); exit(99); };
let requests = 0;
globalThis.fetch = async () => { requests++; return new Response('', { status: 404 }); };
process.on('exit', () => { if (requests === 0) writeSync(2, 'no board request was made\\n'); });
${preloadBody}`);
    const env = { ...process.env, CALLBACK_ROOT: dir, CALLBACK_DATA_DIR: dir };
    delete env.CALLBACK_PORTALS;
    delete env.CALLBACK_BLACKLIST;
    // Trusted proxy egress would go through undici, past the stub.
    delete env.CALLBACK_TRUST_PROXY_EGRESS;
    return spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, join(ROOT, 'engine/discover-ats.mjs'),
      'Fictional Employer', '--vendors', 'gh'], { cwd: ROOT, encoding: 'utf8', timeout: 20000, env });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a run that probed a board exits 0 with its report, without calling process.exit', () => {
  const result = runDiscover();
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(JSON.parse(result.stdout).metadata.unresolved, 1);
  assert.equal(result.stderr, '');
});

test('an error after the probes exits 1 with its message, without calling process.exit', () => {
  // A throwing console.log rejects main() after the request.
  const result = runDiscover(`console.log = () => { throw new Error('stdout closed'); };`);
  assert.equal(result.status, 1, describeSpawn(result));
  assert.equal(result.stdout, '');
  const [message, ...frames] = result.stderr.trimEnd().split('\n');
  assert.match(message, /^discover-ats: (Error: )?stdout closed$/);
  assert.ok(frames.every((line) => line.startsWith('    at ')), describeSpawn(result));
});
