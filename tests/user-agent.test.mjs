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

const code = () => execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter((file) => /\.(?:[cm]?[jt]sx?|py|sh|go)$/.test(file) && !/(?:^|\/)tests?\/|\.test\./.test(file));

test('no file outside the tests names a browser in a User-Agent or copies its handshake', () => {
  const files = code();
  assert.ok(files.length > 300, `only ${files.length} files found`);
  const found = files.flatMap((file) => {
    let text;
    try { text = readFileSync(join(ROOT, file), 'utf8'); } catch { return []; } // deleted, not yet committed
    return text.split('\n').flatMap((line, i) => (PRETENDS.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []));
  });
  assert.deepEqual(found, []);
});

/** Each request a text makes, whole, without the comments: `fetch(…)`, or the stand-in for it that a test can give. */
function requestsIn(text) {
  const plain = text.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
  return [...plain.matchAll(/(?<![.\w]|async )(?:globalThis\.)?fetch(?:Fn|Impl)?\((?!\))/g)].map(({ index, 0: start }) => {
    let end = index + start.length;
    for (let open = 1; open && end < plain.length; end += 1) open += { '(': 1, ')': -1 }[plain[end]] ?? 0;
    return plain.slice(index, end);
  });
}
/** These pass on the headers that their caller gives, or that they made above the call. `update.mjs` asks only the app on this computer. */
const NAMED_ELSEWHERE = new Set(['agent/update.mjs', 'engine/lib/h1b/api.mjs', 'engine/lib/h1b/install.mjs', 'engine/providers/_http.mjs', 'engine/verify-portals.mjs']);
const OTHER_NAME = /['"]user-agent['"]\s*:(?!\s*(?:DEFAULT_USER_AGENT|userAgent)\b)/i;

test('every request of the agent and the engine carries the name', () => {
  assert.deepEqual(requestsIn("// fetch(a)\nawait fetchFn(url(1), { signal });\nprovider.fetch(entry, ctx);\nasync fetch(entry) {}"), ['fetchFn(url(1), { signal })']);
  assert.match("headers: { 'User-Agent': 'callback-other/1.0' }", OTHER_NAME);
  let seen = 0;
  const found = code().filter((file) => /^(?:agent|engine)\/.*\.mjs$/.test(file)).flatMap((file) => {
    let text;
    try { text = readFileSync(join(ROOT, file), 'utf8'); } catch { return []; } // deleted, not yet committed
    const requests = requestsIn(text);
    seen += requests.length;
    return [...(NAMED_ELSEWHERE.has(file) ? [] : requests.filter((request) => !/user-agent/i.test(request))), ...(OTHER_NAME.test(text) ? ['another name'] : [])].map((what) => `${file}: ${what}`);
  });
  assert.ok(seen > 12, `only ${seen} requests found`);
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
