// A provider must not connect to a host that resolves to a non public address. Offline: `localhost` is a real
// name for loopback. Do not stub dns.lookup: a stub that answers never reaches the patched lookup.

import { test } from 'node:test';
import { listenOnSafePort } from '../helpers/listen-safe-port.mjs';
import assert from 'node:assert/strict';
import http from 'node:http';
import dnsModule from 'node:dns';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const spec = (rel) => pathToFileURL(join(ROOT, rel)).href;

const { isBlockedAddress, blockedAddressError, providerFetchContext } = await import(spec('engine/providers/_ip-guard.mjs'));
const { fetchText } = await import(spec('engine/providers/_http.mjs'));
const { RESOLVER_FAILURE_CODES } = await import(spec('engine/providers/_dns-cache.mjs'));

async function localServer(body = 'SECRET-LOCAL-DATA') {
  const srv = http.createServer((_q, s) => s.end(body));
  await listenOnSafePort(srv);
  return { port: srv.address().port, close: () => srv.close() };
}

const codeOf = (err) => (err?.cause ?? err)?.code;

test('blocks loopback, private, link-local and reserved ranges', () => {
  for (const address of [
    '127.0.0.1', '127.1.2.3', '0.0.0.0',
    '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254',      // cloud instance metadata — the usual SSRF target
    '100.64.0.1',           // CGNAT
    '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12::3', 'fe80::1', 'fe80::1%eth0', 'ff02::1',
    // One unspecified address, written several ways.
    '::0:0',
    '::0.0.0.0',
    '0:0:0:0:0:0:0.0.0.0',
    '0:0:0:0:0:0:0:0',
    '::ffff:127.0.0.1',     // IPv4-mapped loopback
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',        // the same two in hex, as the URL parser prints them
    '::ffff:a9fe:a9fe',
    '::7f00:1',             // IPv4-compatible loopback in hex
    // The same written out in full.
    '0:0:0:0:0:ffff:7f00:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0:0:0:0:0:ffff:a9fe:a9fe',
    '0:0:0:0:0:0:7f00:1',
    '0:0:0:0:0:0:127.0.0.1',
    // Transition prefixes reach loopback or the metadata endpoint through a translator.
    '64:ff9b::7f00:1',      // NAT64 well-known prefix -> 127.0.0.1
    '64:ff9b::a9fe:a9fe',   // NAT64 well-known prefix -> 169.254.169.254
    '64:ff9b:1::a9fe:a9fe', // NAT64 local-use prefix
    '2002:7f00:1::',        // 6to4 -> 127.0.0.1
    '2002:a9fe:a9fe::',     // 6to4 -> 169.254.169.254
    // A dotted tail must not be judged without its prefix.
    '2002:7f00:1::1.2.3.4', // 6to4 with a dotted tail -> 127.0.0.1
    '2002:a9fe:a9fe::10.0.0.1',
    '64:ff9b::10.0.0.1',    // NAT64 with a dotted tail
    '64:ff9b::c0a8:101',    // NAT64 -> 192.168.1.1
    '64:ff9b:0:0:1::808:808', // inside 64:ff9b::/16 but outside the /96: not unwrapped
    '::ffff:0:169.254.169.254',
    '::ffff:0:a9fe:a9fe',   // IPv4-translated -> 169.254.169.254
    '::ffff:0:7f00:1',      // IPv4-translated -> 127.0.0.1
  ]) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
});

test('a transition prefix carrying a PUBLIC IPv4 is still allowed', () => {
  // The IPv4 inside is judged: a tunnel to a public host must work.
  for (const address of [
    '2002:808:808::',    // 6to4 -> 8.8.8.8
    '2002:101:101::',    // 6to4 -> 1.1.1.1
    '2002:808:808::8.8.8.8', // the same, with the dotted tail
    // DNS64 answers with this prefix for an IPv4 only board on an IPv6 only network.
    '64:ff9b::de0:5f2d',     // -> 13.224.95.45 (a CDN edge)
    '64:ff9b::808:808',      // -> 8.8.8.8
    '64:ff9b::8.8.8.8',      // the same, with the dotted tail
    '0064:ff9b:0:0:0:0:808:808', // the same, written out
  ]) {
    assert.equal(isBlockedAddress(address), false, `${address} should be allowed`);
  }
});

test('allows ordinary public addresses, including the range boundaries', () => {
  for (const address of [
    '8.8.8.8', '1.1.1.1', '13.107.42.14',
    '172.15.255.255', '172.32.0.1',   // either side of 172.16.0.0/12
    '100.63.255.255',                  // just below 100.64.0.0/10
    '192.169.0.1',                     // just above 192.168.0.0/16
    '2606:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8',
    '::ffff:808:808',                  // 8.8.8.8, IPv4-mapped in hex
  ]) {
    assert.equal(isBlockedAddress(address), false, `${address} should be allowed`);
  }
});

test('unparseable input is blocked, not guessed', () => {
  // A permissive parse is a bypass.
  for (const address of ['', '   ', 'garbage', '1.2.3', '1.2.3.4.5', '01.2.3.4', '999.1.1.1', null, undefined]) {
    assert.equal(isBlockedAddress(address), true, `${JSON.stringify(address)} should be blocked`);
  }
});

test('a provider fetch to a name resolving to loopback is refused', async () => {
  const srv = await localServer();
  try {
    await assert.rejects(
      () => fetchText(`http://localhost:${srv.port}/`, { timeoutMs: 4000 }),
      (err) => codeOf(err) === 'ECALLBACK_BLOCKED_ADDRESS',
      'localhost resolved to loopback and was connected to anyway',
    );
  } finally { srv.close(); }
});

test('a provider fetch to a LITERAL private address is refused, in every spelling', async () => {
  // A numeric host never reaches dns.lookup.
  const srv = await localServer();
  try {
    for (const host of ['127.0.0.1', '[::ffff:127.0.0.1]', '[::1]', '2130706433', '0x7f000001', '0177.0.0.1', '127.1']) {
      await assert.rejects(
        () => fetchText(`http://${host}:${srv.port}/`, { timeoutMs: 4000 }),
        (err) => codeOf(err) === 'ECALLBACK_BLOCKED_ADDRESS',
        `http://${host}/ is loopback and was connected to anyway`,
      );
    }
  } finally { srv.close(); }
});

test('a literal metadata or RFC1918 address is refused before any connection', async () => {
  for (const host of ['169.254.169.254', '10.0.0.1', '192.168.1.1', '172.16.0.1', '[fe80::1]', '[fd00::1]']) {
    const started = Date.now();
    await assert.rejects(
      () => fetchText(`http://${host}/latest/meta-data/`, { timeoutMs: 4000 }),
      (err) => codeOf(err) === 'ECALLBACK_BLOCKED_ADDRESS',
      `http://${host}/ was dialled`,
    );
    assert.ok(Date.now() - started < 1000, `${host}: refused by the guard, not by a connect timeout`);
  }
});

test('a NON-provider fetch to a literal loopback address still works', async () => {
  const srv = await localServer();
  try {
    const res = await fetch(`http://127.0.0.1:${srv.port}/`);
    assert.equal(await res.text(), 'SECRET-LOCAL-DATA');
  } finally { srv.close(); }
});

test('a NON-provider fetch to loopback still works', async () => {
  // dns.lookup is patched for the whole process, so the check must stay scoped to provider fetches.
  const srv = await localServer();
  try {
    const res = await fetch(`http://localhost:${srv.port}/`);
    assert.equal(await res.text(), 'SECRET-LOCAL-DATA');
  } finally { srv.close(); }
});

test('a cached lookup is guarded too, not just a fresh one', async () => {
  // A name memoized outside a provider fetch must still be checked.
  const srv = await localServer();
  try {
    await new Promise((resolve, reject) =>
      dnsModule.lookup('localhost', (err, addr) => (err ? reject(err) : resolve(addr))));
    await assert.rejects(
      () => fetchText(`http://localhost:${srv.port}/`, { timeoutMs: 4000 }),
      (err) => codeOf(err) === 'ECALLBACK_BLOCKED_ADDRESS',
      'a pre-warmed cache entry bypassed the guard',
    );
  } finally { srv.close(); }
});

test('the block code is not a resolver-failure code', () => {
  // A blocked address is about one hostname, not resolver health: no negative cache, no outage.
  const err = blockedAddressError('evil.example', '127.0.0.1');
  assert.equal(err.code, 'ECALLBACK_BLOCKED_ADDRESS');
  assert.equal(RESOLVER_FAILURE_CODES.has(err.code), false);
  assert.match(err.message, /evil\.example/);
  assert.match(err.message, /127\.0\.0\.1/);
});

test('a name that resolves only to a sinkhole address gets the DNS-filter hint', () => {
  for (const address of ['0.0.0.0', '::']) {
    const err = blockedAddressError('jobs.example', address);
    assert.match(err.message, /likely a DNS filter or sandbox/, address);
    assert.equal(err.code, 'ECALLBACK_BLOCKED_ADDRESS');
  }
  assert.match(blockedAddressError('jobs.example', '0.0.0.0', ['0.0.0.0', '203.0.113.7']).message, /DNS filter/);
});

test('a real private address or a literal 0.0.0.0 gets no DNS-filter hint', () => {
  assert.doesNotMatch(blockedAddressError('evil.example', '127.0.0.1').message, /DNS filter/);
  assert.doesNotMatch(blockedAddressError('mixed.example', '0.0.0.0', ['0.0.0.0', '10.0.0.5']).message, /DNS filter/);
  assert.doesNotMatch(blockedAddressError('0.0.0.0', '0.0.0.0').message, /DNS filter/);
});

test('the context is entered only for provider requests', async () => {
  const { inProviderFetch } = await import(spec('engine/providers/_ip-guard.mjs'));
  assert.equal(inProviderFetch(), false);
  providerFetchContext.run({ url: 'x' }, () => assert.equal(inProviderFetch(), true));
  assert.equal(inProviderFetch(), false);
});
