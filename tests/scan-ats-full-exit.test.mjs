// scan-ats-full.mjs ends through process.exitCode, not process.exit(), which can abort Node on Windows
// after a request (nodejs/node#56645). The preload turns any process.exit() into exit 99.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describeSpawn } from './helpers/describe-spawn.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// One board from a fresh cache, answered empty, is the only request.
// `passExit` lets process.exit() through with its own code.
function runScan(args, { preloadBody = '', passExit = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'scan-ats-full-exit-'));
  try {
    writeFileSync(join(dir, 'portals.yml'), 'title_filter:\n  positive:\n    - engineer\n');
    const cache = join(dir, 'data', 'cache', 'ats-companies');
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, 'greenhouse.json'), JSON.stringify(['fictional-employer']));
    const preload = join(dir, 'preload.mjs');
    writeFileSync(preload, `import { writeSync } from 'node:fs';
const exit = process.exit;
process.exit = (code) => { writeSync(2, 'process.exit called with ' + code + '\\n'); exit(${passExit ? 'code' : '99'}); };
let requests = 0;
globalThis.fetch = async () => {
  requests++;
  return new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
};
process.on('exit', () => { if (requests === 0) writeSync(2, 'no board request was made\\n'); });
${preloadBody}`);
    // Empty overrides fall back to CALLBACK_ROOT: none of the developer's files are read.
    const env = {
      ...process.env,
      CALLBACK_ROOT: dir,
      CALLBACK_DATA_DIR: '',
      CALLBACK_PROFILE: '',
      CALLBACK_PORTALS: '',
      CALLBACK_PIPELINE: '',
      CALLBACK_SCAN_HISTORY: '',
      CALLBACK_TRACKER: '',
      CALLBACK_DNS_LOOKUPS_PER_MIN: '0', CALLBACK_HOST_PACING: '0',
    };
    // Proxy egress would go past the stub.
    delete env.CALLBACK_TRUST_PROXY_EGRESS;
    return spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, join(ROOT, 'engine/scan-ats-full.mjs'),
      '--ats', 'greenhouse', '--dry-run', ...args], { cwd: ROOT, encoding: 'utf8', timeout: 30000, env });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('a sweep never asks for the texts of the posts, also on a board with a wanted job', () => {
  const result = runScan(['--json'], { preloadBody: `const asked = [];
globalThis.fetch = async (url) => {
  requests++;
  asked.push(String(url));
  return Response.json({ jobs: [{ id: 1, title: 'Software Engineer', absolute_url: 'https://job-boards.greenhouse.io/fictional-employer/jobs/1', location: { name: 'Oslo' }, first_published: new Date().toISOString() }] });
};
process.on('exit', () => writeSync(2, asked.map((url) => 'asked ' + url + '\\n').join('')));` });
  assert.equal(result.status, 0, describeSpawn(result));
  assert.deepEqual(JSON.parse(result.stdout).offers.map(({ title }) => title), ['Software Engineer']);
  assert.deepEqual([...new Set(result.stderr.match(/(?<=^asked ).*\/jobs.*$/gm))], ['https://boards-api.greenhouse.io/v1/boards/fictional-employer/jobs']);
});

test('a sweep asks for the city of a job with a wanted title only', () => {
  const result = runScan(['--json'], { preloadBody: `const posts = ['Software Engineer', 'Nurse'].map((title, i) => ({ id: i + 1, title, absolute_url: 'https://job-boards.greenhouse.io/fictional-employer/jobs/' + (i + 1), location: { name: 'Hybrid' }, first_published: new Date().toISOString() }));
globalThis.fetch = async (url) => {
  requests++;
  const one = String(url).match(/jobs\\/(\\d)$/);
  if (one) writeSync(2, 'asked for ' + posts[one[1] - 1].title + '\\n');
  return Response.json(one ? { ...posts[one[1] - 1], offices: [{ name: 'Oslo', location: 'Oslo, Norway' }] } : { jobs: posts });
};` });
  assert.equal(result.status, 0, describeSpawn(result));
  assert.deepEqual(result.stderr.match(/(?<=^asked for ).*$/gm), ['Software Engineer']);
});

test('a sweep exits 0 after its requests, without calling process.exit', () => {
  const result = runScan([]);
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.stdout, /Companies scanned: {2}1\n/);
  assert.match(result.stdout, /\nNothing new\.\n$/);
  assert.equal(result.stderr, '');
});

test('--json exits 0 with the whole result on stdout, without calling process.exit', () => {
  const result = runScan(['--json']);
  assert.equal(result.status, 0, describeSpawn(result));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.companiesScanned, 1);
  assert.deepEqual(summary.offers, []);
  assert.doesNotMatch(result.stderr, /process\.exit called|no board request was made/);
});

test('an error after the sweep exits 1 with its message, without calling process.exit', () => {
  // The first summary line throws, so main() rejects after the request.
  const result = runScan([], { preloadBody: `const log = console.log;
console.log = (...a) => { if (String(a[0]).startsWith('Companies scanned:')) throw new Error('stdout closed'); return log(...a); };` });
  assert.equal(result.status, 1, describeSpawn(result));
  assert.equal(result.stderr, 'Fatal: stdout closed\n');
});

test('a sweep whose event loop stays open still exits 0 once the backstop fires', () => {
  // An interval holds the loop open: without the backstop the run would not end.
  const result = runScan([], { preloadBody: 'setInterval(() => {}, 1000);', passExit: true });
  assert.equal(result.status, 0, describeSpawn(result));
  assert.match(result.stdout, /\nNothing new\.\n$/);
  assert.equal(result.stderr, 'process.exit called with 0\n');
});

// Holds the loop open until `sigterm()`. process.emit, because a real SIGTERM ends a Windows process
// without running the listeners.
const HOLD_UNTIL_SIGTERM = `const hold = setInterval(() => {}, 1000);
process.on('SIGTERM', () => clearInterval(hold));
const sigterm = () => setImmediate(() => process.emit('SIGTERM'));
`;

test('--json: a SIGTERM after the complete result adds no partial one and keeps exit 0', () => {
  // Sent right after the whole result is written, while the loop drains.
  const result = runScan(['--json'], { preloadBody: `${HOLD_UNTIL_SIGTERM}
const write = process.stdout.write.bind(process.stdout);
let sent = false;
process.stdout.write = (chunk, ...rest) => {
  if (!sent && String(chunk).startsWith('{')) { sent = true; sigterm(); }
  return write(chunk, ...rest);
};` });
  assert.equal(result.status, 0, describeSpawn(result));
  assert.equal(result.stdout.split('\n').filter(Boolean).length, 1, describeSpawn(result));
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.companiesScanned, 1);
  assert.equal(summary.stoppedEarly, undefined);
  assert.doesNotMatch(result.stderr, /process\.exit called|no board request was made/);
});

test('--json: a SIGTERM after an error prints no partial result and keeps exit 1', () => {
  // The summary throws on stderr, and the SIGTERM comes right after the catch handler.
  const result = runScan(['--json'], { preloadBody: `${HOLD_UNTIL_SIGTERM}
const error = console.error;
console.error = (...a) => {
  if (String(a[0]).startsWith('Companies scanned:')) throw new Error('stderr closed');
  error(...a);
  if (a[0] === 'Fatal:') sigterm();
};` });
  assert.equal(result.status, 1, describeSpawn(result));
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /(^|\n)Fatal: stderr closed\n$/);
  assert.doesNotMatch(result.stderr, /process\.exit called|no board request was made/);
});
