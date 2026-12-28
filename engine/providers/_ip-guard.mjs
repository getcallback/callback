// Refuse a connection to an address that is not public. A host name can have an A record for 127.0.0.1 or for
// 169.254.169.254 (the metadata of a cloud machine), and would be dialled like any other.
//
// The check runs at lookup time, because the address checked must be the one dialled: a name can answer first public and
// then private (DNS rebinding). _dns-cache.mjs patches dns.lookup for the whole process, and localhost must keep working
// everywhere else, so only the requests that _http.mjs marks with the AsyncLocalStorage below are checked.
// A literal IP address never reaches dns.lookup: _http.mjs checks it itself.
//
// With a trusted proxy only the proxy's own lookup is exempt. The proxy resolves the target, so its operator must enforce
// the same rule there.

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Set while a provider request runs.
 *
 * @type {AsyncLocalStorage<{ url: string }>}
 */
export const providerFetchContext = new AsyncLocalStorage();

export function inProviderFetch() {
  return providerFetchContext.getStore() !== undefined;
}

const normalizeHost = (host) => String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');

/** Only the trusted proxy's own socket may resolve to a private address. */
export function isTrustedProxyLookup(hostname) {
  const context = providerFetchContext.getStore();
  if (!context?.proxyHost) return false;
  const host = normalizeHost(hostname);
  const proxyHost = normalizeHost(context.proxyHost);
  const targetHost = normalizeHost(context.targetHost);
  return Boolean(host && proxyHost && host === proxyHost && host !== targetHost);
}

/**
 * The IPv4 ranges that a provider must never dial.
 *
 * @type {[number, number][]} [network, prefixLength]
 */
const V4_BLOCKED = [
  [0x00000000, 8],   // 0.0.0.0/8      "this network"
  [0x0A000000, 8],   // 10.0.0.0/8     RFC1918
  [0x64400000, 10],  // 100.64.0.0/10  CGNAT
  [0x7F000000, 8],   // 127.0.0.0/8    loopback
  [0xA9FE0000, 16],  // 169.254.0.0/16 link-local + cloud metadata
  [0xAC100000, 12],  // 172.16.0.0/12  RFC1918
  [0xC0000000, 24],  // 192.0.0.0/24   IETF protocol assignments
  [0xC0A80000, 16],  // 192.168.0.0/16 RFC1918
  [0xC6120000, 15],  // 198.18.0.0/15  benchmarking
  [0xE0000000, 4],   // 224.0.0.0/4    multicast
  [0xF0000000, 4],   // 240.0.0.0/4    reserved (includes 255.255.255.255)
];

/** Dotted IPv4 to uint32, or null. */
function v4ToInt(address) {
  const parts = String(address).split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    // Plain decimal parts only: for some parsers `0177.0.0.1` is 127.0.0.1 in octal.
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/**
 * An IPv6 address as its eight 16-bit groups, or null when it is not one.
 *
 * @param {string} address - Lowercased address, no zone id, no brackets.
 * @returns {number[] | null}
 */
function expandV6(address) {
  if (!address.includes(':')) return null;
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const split = (part) => (part === '' ? [] : part.split(':'));
  const head = split(halves[0]);
  const tail = halves.length === 2 ? split(halves[1]) : [];
  if (![...head, ...tail].every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;
  const nums = [...head, ...tail].map((group) => Number.parseInt(group, 16));
  if (halves.length === 2) {
    // `::` stands for at least one zero group.
    if (nums.length > 7) return null;
    const headNums = head.map((g) => Number.parseInt(g, 16));
    const tailNums = tail.map((g) => Number.parseInt(g, 16));
    return [...headNums, ...new Array(8 - nums.length).fill(0), ...tailNums];
  }
  return nums.length === 8 ? nums : null;
}

/**
 * An IPv6 address that ends in a dotted IPv4, with that IPv4 as two hex groups. Any other comes back unchanged.
 *
 * @param {string} address - Lowercased address, no zone id, no brackets.
 * @returns {string | null} null when the IPv4 is not well-formed.
 */
function normalizeDottedTail(address) {
  const cut = address.lastIndexOf(':');
  if (cut === -1) return address;
  const tail = address.slice(cut + 1);
  if (!tail.includes('.')) return address;
  const quad = v4ToInt(tail);
  if (quad === null) return null;
  const high = ((quad >>> 16) & 0xffff).toString(16);
  const low = (quad & 0xffff).toString(16);
  return `${address.slice(0, cut + 1)}${high}:${low}`;
}

/**
 * Whether a provider must never connect to this address. An IPv6 address that carries an IPv4 one (IPv4-mapped, 6to4,
 * NAT64) is judged by the IPv4, because a translator on the way leads there.
 *
 * @param {string} address - As dns.lookup returns it.
 * @returns {boolean} True when the address is private/loopback/reserved.
 */
export function isBlockedAddress(address) {
  const raw = String(address ?? '').trim();
  if (!raw) return true; // nothing to validate is not the same as safe

  // Strip an RFC 4007 zone id (fe80::1%eth0) before parsing.
  const addr = raw.split('%')[0].toLowerCase();

  const asV4 = v4ToInt(addr);
  if (asV4 !== null) {
    return V4_BLOCKED.some(([net, bits]) => {
      const mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
      return (asV4 & mask) >>> 0 === net;
    });
  }

  if (!addr.includes(':')) return true; // neither v4 nor v6 — refuse to guess

  // `2002:7f00:1::1.2.3.4` becomes groups first, or a 6to4 address would be judged by its end and not by its prefix.
  const normalized = normalizeDottedTail(addr);
  if (normalized === null) return true; // a malformed IPv4 at the end

  const groups = expandV6(normalized);
  if (!groups) return true; // not a well-formed literal: refuse to guess
  {
    const v4At = (high, low) => `${groups[high] >> 8}.${groups[high] & 0xff}.${groups[low] >> 8}.${groups[low] & 0xff}`;
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d). From the groups, because both have many spellings.
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
      && groups[4] === 0 && groups[5] === 0xffff) {
      return isBlockedAddress(v4At(6, 7));
    }
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
      && groups[4] === 0 && groups[5] === 0 && (groups[6] !== 0 || groups[7] !== 0)) {
      return isBlockedAddress(v4At(6, 7));
    }
    // NAT64. On an IPv6-only network every IPv4-only host resolves to 64:ff9b::a.b.c.d (RFC 6052), so that is judged by the
    // IPv4 in its last 32 bits. In the rest of 64:ff9b::/16 (RFC 8215) the place of the IPv4 depends on the operator: refused.
    if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
      if (groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
        return isBlockedAddress(v4At(6, 7));
      }
      return true;
    }
    // 6to4 (2002::/16) has the IPv4 in groups 1 and 2.
    if (groups[0] === 0x2002) return isBlockedAddress(v4At(1, 2));
    // IPv4-translated (RFC 2765): 0:0:0:0:ffff:0:a.b.c.d.
    if (groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
      && groups[4] === 0xffff && groups[5] === 0) {
      return isBlockedAddress(v4At(6, 7));
    }
    // ISATAP (RFC 5214): *::0:5efe:a.b.c.d or *::200:5efe:a.b.c.d. A public IPv4 does not end the check, because the
    // prefix can still be private.
    if ((groups[4] === 0x0000 || groups[4] === 0x0200) && groups[5] === 0x5efe
      && isBlockedAddress(v4At(6, 7))) {
      return true;
    }
    // Teredo (RFC 4380, 2001:0::/32): the server's IPv4 in groups 2 and 3, the client's, with all bits inverted, in 6 and 7.
    if (groups[0] === 0x2001 && groups[1] === 0x0000) {
      const invV4At = (high, low) => v4At(high, low)
        .split('.')
        .map((n) => 255 - Number(n))
        .join('.');
      if (isBlockedAddress(v4At(2, 3)) || isBlockedAddress(invV4At(6, 7))) {
        return true;
      }
    }
  }

  // From the groups, because the text `fc::1` looks like fc00::/7 and is not.
  if (groups.every((group) => group === 0)) return true; // ::/128 unspecified
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true; // ::1/128 loopback
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true; // 100::/64 discard (RFC 6666)
  if (groups[0] === 0x2001 && groups[1] === 0x0002 && groups[2] === 0) return true; // 2001:2::/48 benchmarking (RFC 5180)
  if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((groups[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local (RFC 3879)
  if ((groups[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

// What a DNS filter (Pi-hole, AdGuard, a hosts file, a sandbox) answers for a name it blocks. No site is published there.
const SINKHOLE_ADDRESSES = new Set(['0.0.0.0', '::']);

/**
 * Whether this address is a DNS filter's answer for a blocked name. Some filters (NordVPN) answer from 192.0.0.0/24, which
 * no host ever has (RFC 6890). The address is refused either way: this only names the reason.
 *
 * @param {string} address
 * @returns {boolean}
 */
export function isSinkholeAddress(address) {
  const a = String(address ?? '').trim().split('%')[0].toLowerCase();
  if (SINKHOLE_ADDRESSES.has(a)) return true;
  if (v4ToInt(a) !== null) return a === '0.0.0.0' || /^192\.0\.0\.\d{1,3}$/.test(a);
  // The same answer inside an IPv6 address: IPv4-mapped, IPv4-translated or NAT64.
  const normalized = a.includes(':') ? normalizeDottedTail(a) : null;
  const groups = normalized === null ? null : expandV6(normalized);
  if (!groups) return false;
  if (groups.every((group) => group === 0)) return true;
  const zero = (...at) => at.every((i) => groups[i] === 0);
  const carries = (zero(0, 1, 2, 3, 4) && groups[5] === 0xffff)
    || (zero(0, 1, 2, 3, 5) && groups[4] === 0xffff)
    || (groups[0] === 0x0064 && groups[1] === 0xff9b && zero(2, 3, 4, 5));
  if (!carries) return false;
  const v4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
  return isSinkholeAddress(v4);
}

/**
 * The error for a blocked lookup. Its `code` is not in RESOLVER_FAILURE_CODES, because it is about one host name and says
 * nothing about the health of the resolver.
 *
 * @param {string} hostname - The name that resolved.
 * @param {string} address - The address it resolved to.
 * @param {string[]} [addresses] - Every address it resolved to, when known.
 * @returns {Error}
 */
export function blockedAddressError(hostname, address, addresses = [address]) {
  // Only the private addresses decide, because a filter can answer 0.0.0.0 next to a public IPv6 address.
  // A 0.0.0.0 that stands in the URL itself is no filter.
  const blocked = addresses.filter((a) => isBlockedAddress(a));
  const sinkholed = hostname !== address && blocked.length > 0
    && blocked.every((a) => isSinkholeAddress(a));
  const hint = sinkholed
    ? ' (likely a DNS filter or sandbox blocking this host)'
    : '';
  const err = new Error(
    `Refusing to connect to ${hostname}: resolves to non-public address ${address}${hint}`,
  );
  /** @type {any} */ (err).code = 'ECALLBACK_BLOCKED_ADDRESS';
  /** @type {any} */ (err).hostname = hostname;
  /** @type {any} */ (err).address = address;
  return err;
}
