// tests/user-agent.test.mjs — Callback goes by one honest name, and no file pretends to be a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listenOnSafePort } from './helpers/listen-safe-port.mjs';
import { ROOT, withLocalServerAs } from './helpers.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { LIVENESS_CONTEXT_OPTIONS } from '../engine/liveness-browser.mjs';
import { fetchJson } from '../engine/providers/_http.mjs';

// A name that says it is a browser, or a setting that copies one: its handshake, its own headers, its missing robot flag.
const PRETENDS = /\b(?:Headless)?(?:Chrome|Chromium|CriOS|Safari|Firefox|FxiOS|Edg|AppleWebKit|Gecko)\/\d|Mozilla\/5\.0(?! \(compatible; callback\/)|\b(?:ciphers|sigalgs|ecdhCurve|ALPNProtocols|honorCipherOrder)\s*:|sec-ch-ua|navigator\.webdriver|AutomationControlled|playwright-stealth|puppeteer-extra|curl-impersonate/i;

test('the check sees a browser name and a copied handshake, and lets the honest name through', () => {
  for (const line of [
    "'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36'",
    "'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'",
    "tls.connect({ host, ciphers: LIST })",
    "headers: { 'sec-ch-ua': brands }",
    "args: ['--disable-blink-features=AutomationControlled']",
  ]) assert.match(line, PRETENDS);
  assert.doesNotMatch(DEFAULT_USER_AGENT, PRETENDS);
});

test('no file outside the tests names a browser in a User-Agent or copies its handshake', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0').filter((file) => /\.(?:[cm]?[jt]sx?|py|sh|go)$/.test(file) && !/(?:^|\/)tests?\/|\.test\./.test(file));
  assert.ok(files.length > 300, `only ${files.length} files found`);
  const found = files.flatMap((file) => {
    let text;
    try { text = readFileSync(join(ROOT, file), 'utf8'); } catch { return []; } // deleted, not yet committed
    return text.split('\n').flatMap((line, i) => (PRETENDS.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []));
  });
  assert.deepEqual(found, []);
});

// Written out, not read from package.json: sites write rules against this name, so it does not change with a release.
test('the name says who is asking and where to read about it, and it is what goes out', async () => {
  assert.equal(DEFAULT_USER_AGENT, 'Mozilla/5.0 (compatible; callback/1.0; +https://github.com/getcallback/callback)');
  assert.equal(LIVENESS_CONTEXT_OPTIONS.userAgent, DEFAULT_USER_AGENT);
  let sent;
  const server = createServer((req, res) => {
    sent = req.headers['user-agent'];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  await listenOnSafePort(server);
  // The provider guard refuses this computer's own address, so a public-looking one is pointed at the local server.
  const base = 'http://ua.example.test';
  try { await withLocalServerAs(base, `http://127.0.0.1:${server.address().port}`, () => fetchJson(`${base}/`, { timeoutMs: 2_000 })); }
  finally { await new Promise((done) => server.close(done)); }
  assert.equal(sent, DEFAULT_USER_AGENT);
});
