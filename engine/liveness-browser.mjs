/**
 * liveness-browser.mjs — how a hidden browser opens a page from outside: the
 * name it gives, and the addresses it must never be sent to.
 */

import { DEFAULT_USER_AGENT } from './user-agent.mjs';
import { isIP } from 'node:net';
import { isSinkholeAddress, isBlockedAddress } from './providers/_ip-guard.mjs';
import { isRefusal } from './lib/refusal.mjs';
import { isLinkedInHost } from './lib/linkedin-url.mjs';
import { isPrivateUseName } from './lib/egress-proxy.mjs';

// The hidden browser gives the same name as every other request.
export const LIVENESS_CONTEXT_OPTIONS = {
  userAgent: DEFAULT_USER_AGENT,
  locale: 'en-US',
};

/** Whether the site turned the hidden browser away: a refusal, or a bot check. The page is left at once, so no check gets the time to pass. */
export const turnedAway = (response) => isRefusal({ status: response?.status(), cfMitigated: response?.headers?.()['cf-mitigated'] });

// Defensive guards: URLs come from ATS feeds (mostly trusted) but a misconfigured
// portals.yml entry or a hijacked feed should not be able to point Playwright at
// internal infrastructure. Only allow http(s) and reject loopback/private/link-local.
//
// The hostname coming out of `new URL(...)` needs normalization before the
// check, because the WHATWG URL parser surfaces several encodings that bypass a
// naive match against `parsed.hostname`:
//   1. IPv6 hosts are serialized with brackets — `new URL('http://[::1]/').hostname`
//      is `'[::1]'`, so a regex like `/^::1$/` never fires unless brackets are stripped.
//   2. FQDN trailing dot is preserved — `localhost.` reaches the network as
//      localhost, but `/^localhost$/` does not match it.
//   3. IPv4-mapped IPv6 (`::ffff:127.0.0.1` or the hex form `::ffff:7f00:1`)
//      routes to the embedded IPv4 in Chromium, so the embedded address must
//      also be matched against the IPv4 block list.
// Every IP literal, and every address a name resolves to, is judged by
// isBlockedAddress in engine/providers/_ip-guard.mjs: the list the provider layer
// uses, so the two cannot drift apart. This file used to keep its own regex
// list, which missed 100.64.0.0/10 (CGNAT: Alibaba Cloud's metadata service at
// 100.100.100.200, Tailscale addresses), 198.18.0.0/15, multicast and reserved space. isBlockedAddress
// also unwraps both spellings of IPv4-mapped IPv6 (`::ffff:127.0.0.1` and
// `::ffff:7f00:1`), which Chromium routes to the embedded IPv4.
//
// Names are judged by isPrivateUseName (engine/lib/egress-proxy.mjs), the rule the
// browser's egress filter applies: localhost and *.localhost, which Chromium
// resolves to loopback itself, and the private-use suffixes .local, .internal
// and .home.arpa.

// Lowercase, strip IPv6 brackets, strip FQDN trailing dot. The `hostname`
// returned by `new URL(...)` is already percent-decoded and IDNA-normalized,
// but it preserves brackets around IPv6 hosts and trailing dots on FQDNs.
function normalizeHost(rawHostname) {
  if (!rawHostname) return '';
  let h = String(rawHostname).toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

// Is this (already normalized) host one the browser must never be sent to?
function isPrivateHost(host) {
  return isIP(host) ? isBlockedAddress(host) : isPrivateUseName(host);
}

// Returns null when the URL is safe to fetch, otherwise a structured guard
// result with a stable `code` plus a human `reason`, so the wording can change
// freely without breaking callers.
export function rejectPrivateOrInvalid(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { code: 'invalid_url', reason: 'invalid URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { code: 'unsupported_protocol', reason: `unsupported protocol ${parsed.protocol}` };
  }
  if (isPrivateHost(normalizeHost(parsed.hostname))) {
    return { code: 'blocked_host', reason: `blocked host ${parsed.hostname}` };
  }
  return null;
}

/** Like rejectPrivateOrInvalid, and it also refuses LinkedIn, whose terms keep software out. For every page read here, from the app or a terminal. */
export function rejectUnreadable(url) {
  return rejectPrivateOrInvalid(url)
    ?? (isLinkedInHost(new URL(url).hostname) ? { code: 'access_blocked', reason: 'LinkedIn does not let software read its pages' } : null);
}

const dnsCache = new Map();
// Hold failures for 30 s, the same TTL as engine/providers/_dns-cache.mjs, so an outage
// is not pinned for the whole process. Unlike that cache, this includes NXDOMAIN:
// resolveViaDns turns all lookup failures into an empty answer.
const DNS_NEGATIVE_TTL_MS = 30_000;

// Real DNS: resolve4 + resolve6 + lookup, each tolerant of its own failure, so a
// host that only answers on one of the three still yields an address list.
async function resolveViaDns(hostname) {
  const dns = await import('dns/promises');
  const [ipv4, ipv6, lookupList] = await Promise.all([
    dns.resolve4(hostname).catch(() => []),
    dns.resolve6(hostname).catch(() => []),
    dns.lookup(hostname, { all: true }).catch(() => [])
  ]);
  return Array.from(new Set([
    ...ipv4,
    ...ipv6,
    ...lookupList.map(item => item.address)
  ]));
}

let hostResolver = resolveViaDns;

/**
 * Swap the resolver the egress guard uses, returning a restore function.
 *
 * `dns/promises` is imported dynamically and the guard calls the ESM namespace
 * bindings, which are immutable — monkey-patching the module object has no
 * effect on them. Without this seam a test can only ever reach the
 * "host resolved to nothing" branch: the real resolver returns an empty list
 * for the synthetic hostname, the guard blocks on that, and the loopback
 * rejection the test exists to cover never runs. The memo cache is cleared on
 * every swap, in both directions, so a verdict computed under one resolver can
 * never be served to the next.
 *
 * @param {((hostname: string) => Promise<string[]>)|null} resolver - Resolver to
 *   install, or null to restore the real DNS one.
 * @returns {() => void} Restores the resolver in place before this call.
 */
export function setHostResolver(resolver) {
  const previous = hostResolver;
  hostResolver = resolver ?? resolveViaDns;
  dnsCache.clear();
  return () => {
    hostResolver = previous;
    dnsCache.clear();
  };
}

async function resolveDnsCached(hostname) {
  if (dnsCache.has(hostname)) {
    const cached = dnsCache.get(hostname);
    if (Array.isArray(cached)) return cached;
    if (Date.now() < cached.expiresAt) throw cached.error;
    dnsCache.delete(hostname);
  }
  try {
    const addresses = await hostResolver(hostname);
    if (addresses.length === 0) {
      // Tagged so a route guard can tell "this host does not exist" apart from
      // "this host resolves into private space". The first is a dead third-party
      // script, the second is an egress-guard hit. Only the second says anything
      // about the page being checked.
      const missing = new Error(`DNS resolution returned no addresses for ${hostname}`);
      missing.livenessCode = 'dns_no_addresses';
      throw missing;
    }
    dnsCache.set(hostname, addresses);
    return addresses;
  } catch (err) {
    if (!Array.isArray(dnsCache.get(hostname))) {
      dnsCache.set(hostname, { error: err, expiresAt: Date.now() + DNS_NEGATIVE_TTL_MS });
    }
    throw err;
  }
}

// Second layer of the egress guard: `rejectPrivateOrInvalid` only sees the
// literal host, so a public hostname that *resolves* to private space still
// gets through it. Resolve and re-check every address before the request is
// allowed out. Exported so other Playwright callers (archive-posting.mjs) wire
// up the same two-layer guard instead of growing a second implementation.
export async function validateUrlSecurity(urlString) {
  const url = new URL(urlString.endsWith('.') ? urlString.slice(0, -1) : urlString);
  const hostname = url.hostname;
  const host = normalizeHost(hostname);
  const addresses = await resolveDnsCached(host);
  // Every private address, not only the first: whether a DNS filter gave the
  // answer depends on all of them.
  const blocked = [];
  for (const ip of addresses) {
    const norm = normalizeHost(ip);
    if (isBlockedAddress(norm)) blocked.push({ ip, hit: norm });
  }
  if (blocked.length > 0) {
    const denied = new Error(`Access denied: Egress guard blocked private target IP ${blocked[0].ip}`);
    if (blocked.every(({ hit }) => isSinkholeAddress(hit))) denied.livenessCode = 'dns_sinkhole';
    throw denied;
  }
}
