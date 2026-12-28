/** How a hidden browser opens a page from outside: the name it gives, and the addresses it must never reach. */

import { DEFAULT_USER_AGENT } from './user-agent.mjs';
import { isIP } from 'node:net';
import { isSinkholeAddress, isBlockedAddress } from './providers/_ip-guard.mjs';
import { isRefusal } from './lib/refusal.mjs';
import { isPrivateUseName } from './lib/egress-proxy.mjs';

export const LIVENESS_CONTEXT_OPTIONS = {
  userAgent: DEFAULT_USER_AGENT,
  locale: 'en-US',
};

/** Whether the site turned the hidden browser away: a refusal, or a bot check. The page is left at once, so no check gets the time to pass. */
export const turnedAway = (response) => isRefusal({ status: response?.status(), cfMitigated: response?.headers?.()['cf-mitigated'] });

// A wrong entry in portals.yml or a hijacked feed must not lead the browser into the private network, so only http(s) goes
// out, and never to a local or private host. isBlockedAddress judges addresses, isPrivateUseName judges names
// (localhost, .local, .internal, .home.arpa).

// The URL parser keeps the brackets of an IPv6 host and the dot at the end of `localhost.`, and both would pass a plain comparison.
function normalizeHost(rawHostname) {
  if (!rawHostname) return '';
  let h = String(rawHostname).toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

function isPrivateHost(host) {
  return isIP(host) ? isBlockedAddress(host) : isPrivateUseName(host);
}

// null when the address may be opened, else a fixed `code` and a `reason` in words.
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

const dnsCache = new Map();
// A failed lookup counts for 30 seconds, as in engine/providers/_dns-cache.mjs, so a short outage does not last for the whole run.
const DNS_NEGATIVE_TTL_MS = 30_000;

// Three ways, each may fail: a host that answers only one of them still gives addresses.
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
 * Replace the lookup of addresses, for tests: the functions of `dns/promises` cannot be patched from outside.
 * The cache is emptied, so an answer of one lookup never serves another.
 *
 * @param {((hostname: string) => Promise<string[]>)|null} resolver - null for the real one.
 * @returns {() => void} Puts the one before back.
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
      // Marked, because a host that does not exist is a dead script of another site, not an attack.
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

// The second guard: a public name can lead to a private address, so every address it resolves to is checked too.
export async function validateUrlSecurity(urlString) {
  const url = new URL(urlString.endsWith('.') ? urlString.slice(0, -1) : urlString);
  const hostname = url.hostname;
  const host = normalizeHost(hostname);
  const addresses = await resolveDnsCached(host);
  // All of them, because an answer of a DNS filter has only private addresses.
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
