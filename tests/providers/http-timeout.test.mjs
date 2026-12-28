// The abort timeout must cover the body read too, or a stalled body hangs a scan silently.
import { spawnSync } from 'node:child_process';
import { listenOnSafePort } from '../helpers/listen-safe-port.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT, withLocalServerAs } from '../helpers.mjs';

console.log('\nProvider — _http timeout');

const { fetchJson, fetchText } = await import(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href);

// Outer bound, so a regression fails fast instead of hanging the suite.
function hardTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: hard test timeout after ${ms}ms — regression suspected`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));  // else the loser keeps the loop alive to `ms`
}

const MAX_ABORT_MS = 1_500;

const sockets = new Set();
const server = createServer((req, res) => {
  if (req.url === '/stall') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"jobs": [');   // headers + partial body, then silence forever
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end('{"ok":true}');
});
server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
await listenOnSafePort(server);
// The guard refuses loopback, so a public-looking origin is pointed at the local server.
const base = 'http://stalls.example.test';
const viaLocal = (fn) => withLocalServerAs(base, `http://127.0.0.1:${server.address().port}`, fn);
// A refusal by the guard also rejects: make sure what is timed is the abort.
const isAbort = (err) => { const e = err?.cause ?? err; return e?.name === 'AbortError' || e?.name === 'TimeoutError' || /abort|timed? ?out/i.test(String(err?.message ?? '')); };

{
  const t0 = Date.now();
  try {
    await hardTimeout(viaLocal(() => fetchJson(`${base}/stall`, { timeoutMs: 300 })), 8_000, 'fetchJson /stall');
    fail('fetchJson resolved on a stalled body');
  } catch (err) {
    const elapsed = Date.now() - t0;
    if (!isAbort(err)) fail(`fetchJson /stall failed for another reason than the abort: ${err?.message}`);
    else if (elapsed < MAX_ABORT_MS) pass(`fetchJson aborted stalled body read in ${elapsed}ms`);
    else fail(`fetchJson took ${elapsed}ms to abort a stalled body (timeout not covering body read)`);
  }
}

{
  const t0 = Date.now();
  try {
    await hardTimeout(viaLocal(() => fetchText(`${base}/stall`, { timeoutMs: 300 })), 8_000, 'fetchText /stall');
    fail('fetchText resolved on a stalled body');
  } catch (err) {
    const elapsed = Date.now() - t0;
    if (!isAbort(err)) fail(`fetchText /stall failed for another reason than the abort: ${err?.message}`);
    else if (elapsed < MAX_ABORT_MS) pass(`fetchText aborted stalled body read in ${elapsed}ms`);
    else fail(`fetchText took ${elapsed}ms to abort a stalled body`);
  }
}

{
  const ok = await viaLocal(() => fetchJson(`${base}/ok`, { timeoutMs: 2_000 }));
  if (ok && ok.ok === true) pass('fetchJson still parses a completed body');
  else fail(`fetchJson happy path broken: ${JSON.stringify(ok)}`);
}

// A board that sends its whole catalogue at once can outlast the 10s default.
{
  const { resolveDefaultTimeoutMs } = await import(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href);
  const eq = (label, actual, expected) => {
    if (actual === expected) pass(label);
    else fail(`${label} — got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  };

  // setTimeout rewrites a delay below 1ms or above 2^31-1 to 1ms, which would abort every
  // request.
  for (const [raw, label] of [
    [undefined, 'unset'], [null, 'null'], ['', 'empty string'], ['   ', 'whitespace'],
    ['abc', 'non-numeric'], ['0', 'zero'], ['-5', 'negative'],
    ['Infinity', 'Infinity'], ['NaN', 'NaN'],
    ['0.5', 'sub-millisecond'], ['2147483648', 'timer overflow'],
  ]) {
    eq(`CALLBACK_HTTP_TIMEOUT_MS ${label} → 10s default`, resolveDefaultTimeoutMs(raw), 10_000);
  }

  eq('1ms — the smallest delay setTimeout does not rewrite', resolveDefaultTimeoutMs('1'), 1);
  eq('2147483647ms — the largest delay setTimeout does not rewrite', resolveDefaultTimeoutMs('2147483647'), 2_147_483_647);

  eq('a valid numeric string overrides the default', resolveDefaultTimeoutMs('30000'), 30_000);
  eq('a valid number overrides the default', resolveDefaultTimeoutMs(45_000), 45_000);
  eq('an explicit fallback is honored when the value is unusable', resolveDefaultTimeoutMs('nope', 7_000), 7_000);
}

// The module is already loaded, so this also checks that the value is read per request.
{
  const prev = process.env.CALLBACK_HTTP_TIMEOUT_MS;
  process.env.CALLBACK_HTTP_TIMEOUT_MS = '300';
  try {
    const t0 = Date.now();
    try {
      await hardTimeout(viaLocal(() => fetchJson(`${base}/stall`)), 4_000, 'fetchJson /stall with env budget');
      fail('fetchJson resolved on a stalled body under CALLBACK_HTTP_TIMEOUT_MS');
    } catch (err) {
      const elapsed = Date.now() - t0;
      if (!isAbort(err)) fail(`CALLBACK_HTTP_TIMEOUT_MS=300 did not set the request budget: ${err?.message}`);
      else if (elapsed < MAX_ABORT_MS) pass(`CALLBACK_HTTP_TIMEOUT_MS=300 aborted a request with no timeoutMs in ${elapsed}ms`);
      else fail(`CALLBACK_HTTP_TIMEOUT_MS=300 took ${elapsed}ms to abort (env budget not applied)`);
    }
  } finally {
    if (prev === undefined) delete process.env.CALLBACK_HTTP_TIMEOUT_MS;
    else process.env.CALLBACK_HTTP_TIMEOUT_MS = prev;
  }
}

// scan.mjs loads .env after importing _http.mjs, so a child runs the real order.
{
  const dataRoot = mkdtempSync(join(tmpdir(), 'co-http-timeout-env-'));
  try {
    writeFileSync(join(dataRoot, '.env'), 'CALLBACK_HTTP_TIMEOUT_MS=300\n');
    const script = `
      await import(${JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href)});
      const { fetchJson } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'engine/providers/_http.mjs')).href)});
      let fetchCalled = false;
      globalThis.fetch = (_url, { signal }) => {
        fetchCalled = true;
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        });
      };
      const t0 = Date.now();
      let error;
      try {
        await fetchJson('https://stalls.example.test/');
      } catch (err) {
        error = err;
      }
      const elapsed = Date.now() - t0;
      if (!fetchCalled) throw new Error('the request never reached fetch: ' + error?.message);
      if (error?.name !== 'AbortError') throw new Error('expected an abort, got: ' + (error?.message ?? 'no error'));
      console.log(elapsed);
    `;
    const env = { ...process.env, CALLBACK_ROOT: dataRoot };
    delete env.CALLBACK_HTTP_TIMEOUT_MS;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', env, timeout: 30_000 });
    const elapsed = Number(child.stdout.trim().split('\n').pop());
    if (child.status === 0 && elapsed < 5_000) pass(`CALLBACK_HTTP_TIMEOUT_MS from .env aborted a request in ${elapsed}ms`);
    else fail(`CALLBACK_HTTP_TIMEOUT_MS from .env not applied: status ${child.status}, elapsed ${elapsed}ms, ${child.stderr}`);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
}

for (const s of sockets) s.destroy();
server.close();
