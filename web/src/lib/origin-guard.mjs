// @ts-check
// The request guard of the local dashboard, behind src/proxy.ts. Its /api routes start programs and read and write the
// person's files, so a route that answers anyone lets a stranger run code here. Two ways in:
//
//   F1, through the browser: any page the person visits can POST to http://localhost:3000/api/... A page can also point
//       its own domain at 127.0.0.1 (DNS rebinding) and read the dashboard as same-origin, so the page routes are gated
//       too. A loopback bind does not stop that. The Host filter does: the request still carries the attacker's domain.
//   F2, over the network: a server bound to every interface answers anyone. Nothing here can stop that, because a direct
//       client can spell `Host: localhost`. Only the bind can: see bind-host.mjs.
//
// Origin layer: trust Sec-Fetch-Site, else compare Origin with Host. An origin named in CALLBACK_ALLOWED_ORIGINS passes
// anyway, because a page cannot forge Origin and a browser extension is always "cross-site".
// Host filter: loopback always, plus the hosts named in CALLBACK_WEB_ALLOWED_HOSTS.
//
// No node or next imports: this runs on the edge runtime.

/**
 * Canonicalize a bare IPv6 literal to RFC 5952 compressed lowercase form.
 * @param {string} raw
 * @returns {string}
 */
function canonicalizeHostLiteral(raw) {
  if (!raw || !raw.includes(":")) return raw;
  try {
    const parsed = new URL(`http://[${raw}]`).hostname;
    // Only a bare literal comes back in brackets. "::1]@nas.local/" is read as credentials and gives "nas.local", a
    // host this guard would then trust, so anything else is returned as written and fails the host check.
    if (!parsed.startsWith("[") || !parsed.endsWith("]")) return raw;
    return parsed.slice(1, -1);
  } catch {
    return raw;
  }
}

/**
 * Lowercase a Host, drop the port, unwrap and canonicalize an IPv6 literal.
 *
 * @param {string | null | undefined} hostHeader
 * @returns {string}
 */
export function normalizeHost(hostHeader) {
  if (!hostHeader) return "";
  const host = String(hostHeader).trim().toLowerCase();
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    if (end === -1) return canonicalizeHostLiteral(host.slice(1));
    // Only a port may follow the bracket: "[::1]@nas.local" must not read as loopback.
    const rest = host.slice(end + 1);
    if (rest && !/^:\d*$/.test(rest)) return host;
    return canonicalizeHostLiteral(host.slice(1, end));
  }
  // A single colon is host:port; two or more is a bare IPv6 literal (no port).
  const colon = host.indexOf(":");
  if (colon === -1) return host;
  if (host.indexOf(":", colon + 1) !== -1) return canonicalizeHostLiteral(host);
  return host.slice(0, colon);
}

/**
 * True for localhost, the whole 127.0.0.0/8 range, and the IPv6 loopback.
 *
 * @param {string | null | undefined} host
 * @returns {boolean}
 */
export function isLoopbackHost(host) {
  const h = normalizeHost(host);
  if (h === "localhost" || h === "::1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/**
 * An origin in the one spelling the allowlist compares on: lower case, no trailing slash, no default port (the browser
 * sends `http://localhost` for http://localhost:80). What the URL parser refuses stays as the plain string.
 *
 * @param {string | null | undefined} origin
 * @returns {string}
 */
export function normalizeOrigin(origin) {
  if (!origin) return "";
  const plain = String(origin).trim().replace(/\/+$/, "").toLowerCase();
  if (!plain) return "";
  let url;
  try {
    url = new URL(plain);
  } catch {
    return plain;
  }
  // url.host drops the default port. Scheme and host are all an origin is, so a stray path or query stays out.
  return url.host ? `${url.protocol}//${url.host}` : plain;
}

/**
 * Parse the origin allowlist ("chrome-extension://abc, http://localhost:3000") into a Set.
 *
 * @param {string | undefined} envValue
 * @returns {Set<string>}
 */
export function parseAllowedOrigins(envValue) {
  const out = new Set();
  if (!envValue) return out;
  for (const token of String(envValue).split(/[\s,]+/)) {
    const o = normalizeOrigin(token);
    if (o) out.add(o);
  }
  return out;
}

/**
 * Parse the opt-in env value ("host1, host2:port host3") into a Set of hosts.
 *
 * @param {string | undefined} envValue
 * @returns {Set<string>}
 */
export function parseAllowedHosts(envValue) {
  const out = new Set();
  if (!envValue) return out;
  for (const token of String(envValue).split(/[\s,]+/)) {
    const h = normalizeHost(token);
    if (h) out.add(h);
  }
  return out;
}

/** @param {string} reason */
function block(reason) {
  return { ok: false, status: 403, reason };
}

/**
 * Decide whether a request may proceed.
 * @param {object} req
 * @param {string|null} req.secFetchSite  Sec-Fetch-Site header, if any
 * @param {string|null} req.origin        Origin header, if any
 * @param {string|null} req.host          Host header
 * @param {Set<string>} req.allowedHosts  extra non-loopback hosts opted in
 * @param {Set<string>} [req.allowedOrigins] extra origins allowed to call the API
 * @returns {{ok: true} | {ok: false, status: number, reason: string}}
 */
export function checkRequest({ secFetchSite, origin, host, allowedHosts, allowedOrigins }) {
  // Host filter. A direct client picks its own Host, so this does not stop F2.
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost) return block("missing Host header");
  const hostAllowed = isLoopbackHost(normalizedHost) || (allowedHosts && allowedHosts.has(normalizedHost));
  if (!hostAllowed) {
    return block(
      "this host is not allowed; the dashboard serves loopback only unless CALLBACK_WEB_ALLOWED_HOSTS opts it in",
    );
  }

  // A named origin passes before Fetch Metadata, which always calls an extension "cross-site". "null" is an opaque
  // origin (sandboxed iframe, data: URL), never a real client.
  if (origin != null && origin !== "null" && allowedOrigins && allowedOrigins.size > 0) {
    if (allowedOrigins.has(normalizeOrigin(origin))) return { ok: true };
  }

  // "none" is a direct navigation or a bookmark, which a page cannot forge.
  if (secFetchSite) {
    if (secFetchSite === "same-origin" || secFetchSite === "none") return { ok: true };
    return block(`cross-origin request refused (Sec-Fetch-Site: ${secFetchSite})`);
  }

  // No Fetch Metadata: an old browser, or no browser. Without an Origin (curl) it cannot be a page of another site.
  if (origin == null) return { ok: true };
  let originHost;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return block("invalid Origin header"); // includes the opaque "null" origin
  }
  if (originHost !== String(host).trim().toLowerCase()) {
    return block("cross-origin request refused (Origin does not match Host)");
  }
  return { ok: true };
}
