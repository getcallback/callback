// Every browser that opens a stranger's page goes through this proxy, so that no page can reach the person's own network.
// Playwright's route() sees only the first address of a redirect, so a public page could lead on to http://169.254.169.254/.
// The proxy sees every connection. It looks the name up, refuses it when any answer is not public, and dials exactly the
// addresses it checked, so that a name cannot answer one thing to the check and another to the browser.
//
// When the person has a proxy of their own, the connection goes through it. A private address is still refused, and a name
// that cannot be looked up here is left to that proxy (as CALLBACK_TRUST_PROXY_EGRESS in engine/providers/_http.mjs).

import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { isBlockedAddress, isSinkholeAddress } from '../providers/_ip-guard.mjs';

const DNS_TTL_MS = 30_000;          // same TTL as engine/providers/_dns-cache.mjs
const CONNECT_TIMEOUT_MS = 15_000;
const MAX_REFUSALS_KEPT = 100;

// Headers for one hop only (RFC 9110 §7.6.1), and those that Chromium sends to a proxy and no site should see.
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authorization',
  'proxy-authenticate', 'te', 'trailer', 'transfer-encoding', 'upgrade',
]);

export function normalizeHost(rawHost) {
  let h = String(rawHost ?? '').trim().toLowerCase();
  h = h.replace(/\.+$/, '');
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  return h;
}

// These names never mean a public site (RFC 6761, 6762 and 8375, and .internal by ICANN), so they are refused without a lookup.
const PRIVATE_USE_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa'];

/** @param {string} host - Normalized host (see normalizeHost). */
export function isPrivateUseName(host) {
  return host === 'localhost' || host === 'localhost.localdomain'
    || PRIVATE_USE_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

async function lookupAll(host) {
  const answers = await dns.promises.lookup(host, { all: true, verbatim: true });
  return answers.map((a) => a.address);
}

/**
 * Whether a connection may be opened.
 *
 * @param {string} hostname - Host as it appears in the URL or CONNECT line.
 * @param {{ resolve?: (host: string) => Promise<string[]>, allowUnresolved?: boolean }} [opts]
 *   `allowUnresolved`: the person's own proxy looks the name up.
 * @returns {Promise<{ ok: true, host: string, addresses: string[] } | { ok: false, host: string, reason: string, sinkhole?: boolean, unresolved?: boolean }>}
 */
export async function vetDestination(hostname, { resolve = lookupAll, allowUnresolved = false } = {}) {
  const host = normalizeHost(hostname);
  if (!host) return { ok: false, host, reason: 'no host' };
  if (net.isIP(host)) {
    return isBlockedAddress(host)
      ? { ok: false, host, reason: `${host} is not a public address` }
      : { ok: true, host, addresses: [host] };
  }
  if (isPrivateUseName(host)) return { ok: false, host, reason: `${host} is a local or private-use name` };
  let addresses;
  try {
    addresses = await resolve(host);
  } catch (err) {
    if (allowUnresolved) return { ok: true, host, addresses: [] };
    return { ok: false, host, reason: `${host} does not resolve (${err?.code || err?.message || err})`, unresolved: true };
  }
  if (!addresses?.length) {
    if (allowUnresolved) return { ok: true, host, addresses: [] };
    return { ok: false, host, reason: `${host} resolves to no address`, unresolved: true };
  }
  // One answer that is not public is enough: a name that answers both ways is how DNS rebinding looks, and 0.0.0.0 is the
  // person's own DNS filter saying no.
  const blocked = addresses.filter((a) => isBlockedAddress(a));
  if (blocked.length > 0) {
    return {
      ok: false,
      host,
      reason: `${host} resolves to non-public address ${blocked[0]}`,
      sinkhole: blocked.every((a) => isSinkholeAddress(a)),
    };
  }
  return { ok: true, host, addresses };
}

// One lookup for the many requests of a page. A refusal is not kept, so that it ends when the DNS record is mended.
function cachedVetter(resolve) {
  const cache = new Map();
  return async (host, allowUnresolved) => {
    const key = `${normalizeHost(host)}\0${allowUnresolved ? 1 : 0}`;
    const hit = cache.get(key);
    if (hit && Date.now() < hit.expiresAt) return hit.verdict;
    const verdict = await vetDestination(host, { resolve, allowUnresolved });
    if (verdict.ok) cache.set(key, { verdict, expiresAt: Date.now() + DNS_TTL_MS });
    else cache.delete(key);
    return verdict;
  };
}

// Gives net.connect the addresses already checked, so it never asks DNS again.
function pinnedLookup(addresses) {
  const entries = addresses.map((address) => ({ address, family: net.isIP(address) }));
  return (_hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : (options ?? {});
    if (opts.all) return cb(null, entries);
    return cb(null, entries[0].address, entries[0].family);
  };
}

function noProxyMatches(host, port, noProxy) {
  if (!noProxy) return false;
  for (const raw of noProxy.split(/[\s,]+/)) {
    let entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    let entryPort = null;
    const portMatch = /^(.*):(\d+)$/.exec(entry);
    if (portMatch && !net.isIP(entry)) { entry = portMatch[1]; entryPort = Number(portMatch[2]); }
    entry = normalizeHost(entry.replace(/^\*?\./, ''));
    if (entryPort !== null && entryPort !== port) continue;
    if (host === entry || host.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/**
 * The person's own proxy for this host, from the environment, or null. Only http and https proxies can carry the tunnel, so
 * socks5:// is not used.
 *
 * @param {'http:' | 'https:'} protocol - http: for a plain request, https: for a CONNECT tunnel.
 * @throws {Error} When a password would cross the network in clear text: the connection is refused, not sent without the proxy.
 */
export function upstreamProxyFor(protocol, host, port, env = process.env) {
  const pick = (...names) => names.map((n) => env[n]).find((v) => v != null && String(v).trim() !== '');
  const raw = protocol === 'https:'
    ? pick('https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY')
    : pick('http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY');
  if (!raw) return null;
  if (noProxyMatches(normalizeHost(host), port, pick('no_proxy', 'NO_PROXY'))) return null;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const proxyHost = normalizeHost(url.hostname);
  const loopback = proxyHost === 'localhost' || proxyHost === '::1'
    || (net.isIP(proxyHost) === 4 && proxyHost.startsWith('127.'));
  if ((url.username || url.password) && url.protocol !== 'https:' && !loopback) {
    throw new Error('Proxy URLs containing credentials must use HTTPS to protect proxy authentication.');
  }
  return url;
}

function proxyAuthHeader(upstream) {
  if (!upstream.username && !upstream.password) return null;
  // Decoding throws on a password with a % of its own ("pa%ss").
  const decode = (part) => { try { return decodeURIComponent(part); } catch { return part; } };
  const creds = `${decode(upstream.username)}:${decode(upstream.password)}`;
  return `Basic ${Buffer.from(creds).toString('base64')}`;
}

function authority(host, port) {
  return net.isIP(host) === 6 ? `[${host}]:${port}` : `${host}:${port}`;
}

function dialDirect(host, port, addresses) {
  return net.connect({ host, port, lookup: pinnedLookup(addresses), autoSelectFamily: true });
}

function dialThroughUpstream(upstream, host, port) {
  return new Promise((resolve, reject) => {
    const upHost = normalizeHost(upstream.hostname);
    const upPort = Number(upstream.port) || (upstream.protocol === 'https:' ? 443 : 80);
    const socket = upstream.protocol === 'https:'
      ? tls.connect({ host: upHost, port: upPort, servername: net.isIP(upHost) ? undefined : upHost })
      : net.connect({ host: upHost, port: upPort });
    const target = authority(host, port);
    const auth = proxyAuthHeader(upstream);
    let head = Buffer.alloc(0);
    const fail = (err) => { socket.destroy(); reject(err); };
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => fail(new Error(`upstream proxy timed out opening ${target}`)));
    socket.once('error', fail);
    socket.once(upstream.protocol === 'https:' ? 'secureConnect' : 'connect', () => {
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${auth ? `Proxy-Authorization: ${auth}\r\n` : ''}\r\n`);
    });
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end === -1) {
        if (head.length > 16_384) fail(new Error('upstream proxy sent an oversized CONNECT response'));
        return;
      }
      socket.off('data', onData);
      socket.off('error', fail);
      socket.setTimeout(0);
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head.subarray(0, end).toString('latin1'))?.[1];
      if (status !== '200') return fail(new Error(`upstream proxy refused ${target} (${status ?? 'no status'})`));
      const rest = head.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      resolve(socket);
    };
    socket.on('data', onData);
  });
}

function waitConnected(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('connect timed out')); }, CONNECT_TIMEOUT_MS);
    socket.once('connect', () => { clearTimeout(timer); socket.off('error', onError); resolve(socket); });
    const onError = (err) => { clearTimeout(timer); reject(err); };
    socket.once('error', onError);
  });
}

function splice(a, b) {
  const close = () => { a.destroy(); b.destroy(); };
  a.on('error', close);
  b.on('error', close);
  a.on('close', close);
  b.on('close', close);
  a.pipe(b);
  b.pipe(a);
}

function endToEndHeaders(headers) {
  const out = {};
  const listed = new Set(String(headers.connection ?? '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
  for (const [name, value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || listed.has(key)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * Starts the proxy on 127.0.0.1, on a free port.
 *
 * @param {{
 *   resolve?: (host: string) => Promise<string[]>,
 *   vet?: (host: string, allowUnresolved: boolean, port: number) => Promise<any>,
 *   env?: Record<string, string | undefined>,
 *   warn?: (message: string) => void,
 * }} [opts] - `resolve` and `vet` are for tests, so that a local server can stand for a public site.
 * @returns {Promise<{ server: string, port: number, refusals: Array<{ host: string, port: number, reason: string, at: number }>, close: () => Promise<void> }>}
 */
export async function startEgressProxy({ resolve = lookupAll, vet = cachedVetter(resolve), env = process.env, warn = (m) => console.warn(m) } = {}) {
  const refusals = [];
  const warned = new Set();

  const refuse = (host, port, verdict) => {
    refusals.push({ host, port, reason: verdict.reason, at: Date.now() });
    if (refusals.length > MAX_REFUSALS_KEPT) refusals.shift();
    // No line for each tracker that the person's DNS filter stops. A private address is told, once.
    if (verdict.sinkhole || verdict.unresolved || warned.has(host)) return;
    warned.add(host);
    warn(`[egress] refused a browser connection to ${authority(host, port)}: ${verdict.reason}`);
  };

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url);
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' }).end('Callback egress filter: absolute URL required\n');
      return;
    }
    if (url.protocol !== 'http:') {
      res.writeHead(400, { 'content-type': 'text/plain' }).end('Callback egress filter: only http:// is forwarded; https goes through CONNECT\n');
      return;
    }
    const host = normalizeHost(url.hostname);
    const port = Number(url.port) || 80;
    let upstream;
    try {
      upstream = upstreamProxyFor('http:', host, port, env);
    } catch (err) {
      refuse(host, port, { reason: err.message });
      req.socket.destroy();
      return;
    }
    const verdict = await vet(host, Boolean(upstream), port);
    if (!verdict.ok) {
      refuse(host, port, verdict);
      // No answer at all, or the page of a refusal could be read as the job post.
      req.socket.destroy();
      return;
    }
    const headers = endToEndHeaders(req.headers);
    const auth = upstream ? proxyAuthHeader(upstream) : null;
    const forward = upstream
      ? (upstream.protocol === 'https:' ? https : http).request({
        host: normalizeHost(upstream.hostname),
        port: Number(upstream.port) || (upstream.protocol === 'https:' ? 443 : 80),
        method: req.method,
        path: url.href,
        headers: auth ? { ...headers, 'proxy-authorization': auth } : headers,
        agent: false,
      })
      : http.request({
        host,
        port,
        method: req.method,
        path: `${url.pathname}${url.search}`,
        headers,
        lookup: verdict.addresses.length ? pinnedLookup(verdict.addresses) : undefined,
        setHost: false,
        agent: false,
      });
    forward.setTimeout(CONNECT_TIMEOUT_MS * 4, () => forward.destroy(new Error('origin timed out')));
    forward.on('response', (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, endToEndHeaders(upRes.headers));
      upRes.pipe(res);
      upRes.on('error', () => res.destroy());
    });
    forward.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }).end();
      else res.destroy();
    });
    req.pipe(forward);
  });

  server.on('connect', async (req, clientSocket, head) => {
    clientSocket.on('error', () => clientSocket.destroy());
    const match = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(req.url ?? '');
    const port = match ? Number(match[2]) : 0;
    if (!match || port < 1 || port > 65_535) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const host = normalizeHost(match[1]);
    let upstream;
    try {
      upstream = upstreamProxyFor('https:', host, port, env);
    } catch (err) {
      refuse(host, port, { reason: err.message });
      clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    const verdict = await vet(host, Boolean(upstream), port);
    if (!verdict.ok) {
      refuse(host, port, verdict);
      clientSocket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    let remote;
    try {
      remote = upstream
        ? await dialThroughUpstream(upstream, host, port)
        : await waitConnected(dialDirect(host, port, verdict.addresses));
    } catch {
      clientSocket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    if (clientSocket.destroyed) { remote.destroy(); return; }
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head?.length) remote.write(head);
    splice(clientSocket, remote);
  });

  // Chromium sends WebSockets through CONNECT, so it never asks for this.
  server.on('upgrade', (_req, socket) => socket.destroy());
  server.on('clientError', (_err, socket) => socket.destroy());

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => { server.off('error', rejectListen); resolveListen(); });
  });
  // The proxy must not keep the process alive when the browser is gone.
  server.unref();
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    server: `http://127.0.0.1:${port}`,
    port,
    refusals,
    close: () => new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections?.();
    }),
  };
}

let shared = null;

/** One proxy for the whole process. */
function sharedEgressProxy() {
  if (!shared) {
    shared = startEgressProxy().catch((err) => {
      shared = null;
      throw err;
    });
  }
  return shared;
}

/**
 * Launch options for Playwright with this proxy. A `proxy` that the caller already set stays. `<-loopback>` sends addresses of
 * this computer through the proxy too, also when PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK is set.
 *
 * @template {Record<string, any>} T
 * @param {T} [options]
 * @param {{ proxy?: Promise<{ server: string }> | { server: string } }} [seam] - For tests: the proxy to use.
 * @returns {Promise<T & { proxy: { server: string, bypass: string } }>}
 */
export async function egressLaunchOptions(options = /** @type {any} */ ({}), seam = {}) {
  if (options?.proxy) return /** @type {any} */ (options);
  const proxy = await (seam.proxy ?? sharedEgressProxy());
  return { ...options, proxy: { server: proxy.server, bypass: '<-loopback>' } };
}
