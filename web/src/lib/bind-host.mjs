// @ts-check
// bind-host.mjs: what interface the dashboard listens on, and the argv that says so.
//
// The socket is the outermost access control. Without -H, `next dev` and `next start` bind every interface, and the
// request guard cannot make up for that: a caller on the network can spell `Host: localhost`. See origin-guard.mjs.
// Both read CALLBACK_WEB_ALLOWED_HOSTS through parseAllowedHosts, so they cannot disagree about it.
//
// Known limits: a caller's own -H moves the bind and not the allow-list, and 0.0.0.0 is IPv4 only, so an allowed IPv6
// host has nothing listening for it.
//
// Not in origin-guard.mjs, because that one runs on the edge runtime, without node imports.

import { isIP } from "node:net";
import { parseAllowedHosts, isLoopbackHost } from "./origin-guard.mjs";

export const LOOPBACK_BIND = "127.0.0.1";
export const ALL_INTERFACES_BIND = "0.0.0.0";

/** The `next` subcommands this launcher fronts. */
export const NEXT_COMMANDS = Object.freeze(["dev", "start"]);

// Values of someone who takes the variable for a switch. Each is a valid hostname, so `off` would open the socket to
// the whole network.
const SWITCH_LIKE = Object.freeze(
  new Set(["on", "off", "true", "false", "yes", "no", "0", "1", "none", "all", "enable", "enabled", "disable", "disabled"]),
);

// Host normalization cuts at the first colon, so `http://192.168.1.50` arrives here as the host `http`.
const URL_SCHEMES = Object.freeze(new Set(["http", "https"]));

const HOSTNAME_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/**
 * An IPv4 or IPv6 literal, without its brackets. Node's own parser, because what this admits becomes a bind target. It
 * also rejects `010.0.0.1`, which some resolvers read as octal.
 *
 * @param {string} host
 * @returns {boolean}
 */
function isIPLiteral(host) {
  return isIP(host) !== 0;
}

/**
 * Is this address "every interface"? `0.0.0.0` and every spelling of the IPv6 wildcard (`::`, `0::0`) can be bound, but
 * no client is ever addressed by one.
 *
 * @param {string} host
 * @returns {boolean}
 */
export function isWildcardAddress(host) {
  return host === ALL_INTERFACES_BIND || (host.includes(":") && /^[0:]+$/.test(host));
}

/**
 * An IPv6 link-local address (fe80::/10) with no zone index: listen() fails on it. With a zone (`fe80::1%en0`) it is
 * refused as a hostname, because of the `%`.
 *
 * @param {string} host
 * @returns {boolean}
 */
function isUnscopedLinkLocalV6(host) {
  return /^fe[89ab][0-9a-f]:/.test(host);
}

/**
 * Multicast (224.0.0.0/4, ff00::/8) or limited broadcast: no address of one listener.
 * Known limit: 192.168.1.255 passes, because only the machine's interface prefix tells that it is a broadcast address.
 *
 * @param {string} host  as parseAllowedHosts returns it, in lower case
 * @returns {boolean}
 */
function isNonUnicastAddress(host) {
  const version = isIP(host);
  if (version === 4) {
    const firstOctet = Number(host.slice(0, host.indexOf(".")));
    return (firstOctet >= 224 && firstOctet <= 239) || host === "255.255.255.255";
  }
  if (version !== 6) return false;
  // The whole first byte is 0xff. The text "ff" also starts fff::1, which is not multicast.
  const firstGroup = Number.parseInt(host.slice(0, host.indexOf(":")) || "0", 16);
  return (firstGroup >> 8) === 0xff;
}

/**
 * Is this a host someone could plausibly have meant?
 *
 * @param {string} host  a single entry, already lowercased and port-stripped
 * @returns {boolean}
 */
function isPlausibleHost(host) {
  if (isIPLiteral(host)) return true;
  if (host.length > 253) return false;
  const labels = host.replace(/\.$/, "").split("."); // a trailing root dot is a valid FQDN
  if (!labels.every((label) => label.length <= 63 && HOSTNAME_LABEL.test(label))) return false;
  // Not an IP literal, so a last label of only digits is a broken address like `10.0.0.999` (RFC 1123 §2.1).
  return !/^\d+$/.test(labels[labels.length - 1]);
}

/**
 * The opted-in hosts, or a refusal that names what could not be read as a host. Every value refused here would
 * otherwise have opened the socket to the whole network.
 *
 * @param {string|undefined} envValue  CALLBACK_WEB_ALLOWED_HOSTS
 * @returns {{ok: true, hosts: string[]} | {ok: false, error: string}}
 */
export function validateAllowedHosts(envValue) {
  const hosts = [...parseAllowedHosts(envValue)];
  for (const host of hosts) {
    if (SWITCH_LIKE.has(host)) {
      return {
        ok: false,
        error:
          `CALLBACK_WEB_ALLOWED_HOSTS="${host}" is not a switch — it is the list of hosts allowed to\n` +
          "reach the dashboard, and any name in it opens the socket beyond this machine.\n" +
          "Unset the variable to stay on loopback, or name the hosts that should reach it.",
      };
    }
    if (isWildcardAddress(host)) {
      return {
        ok: false,
        error:
          `CALLBACK_WEB_ALLOWED_HOSTS="${host}" names every interface, which is a bind target and\n` +
          "not a host any client is addressed by. Accepting it opens the socket while the request\n" +
          "guard still matches Host literally, so honest clients on your network get 403 and only a\n" +
          `client that spells "Host: ${host}" is let in.\n` +
          'Name the hosts that should reach it, e.g. CALLBACK_WEB_ALLOWED_HOSTS="192.168.1.50".',
      };
    }
    if (isUnscopedLinkLocalV6(host)) {
      return {
        ok: false,
        error:
          `CALLBACK_WEB_ALLOWED_HOSTS contains the link-local address "${host}", which is ambiguous\n` +
          "across interfaces and cannot be bound without a zone index. Use a routable address or a\n" +
          "hostname instead.",
      };
    }
    if (isNonUnicastAddress(host)) {
      return {
        ok: false,
        error:
          `CALLBACK_WEB_ALLOWED_HOSTS contains "${host}", which is not a unicast address and\n` +
          "cannot identify one interface for a TCP listener. Use a unicast address or a hostname\n" +
          "instead.",
      };
    }
    if (URL_SCHEMES.has(host)) {
      return {
        ok: false,
        error:
          "CALLBACK_WEB_ALLOWED_HOSTS takes hosts, not URLs — a scheme is cut off at the colon,\n" +
          "leaving the name of the scheme itself as the allowed host.\n" +
          'Write the host alone, e.g. CALLBACK_WEB_ALLOWED_HOSTS="192.168.1.50".',
      };
    }
    if (!isPlausibleHost(host)) {
      return {
        ok: false,
        error:
          `CALLBACK_WEB_ALLOWED_HOSTS contains "${host}", which is not a hostname or IP address.\n` +
          "Separate entries with commas or spaces, e.g. CALLBACK_WEB_ALLOWED_HOSTS=\"192.168.1.50, nas.local\".",
      };
    }
  }
  return { ok: true, hosts };
}

/**
 * Which interface to listen on, narrowest first:
 *
 *   - Loopback, when only loopback hosts are named: the Host filter admits those anyway, so widening grants nothing.
 *   - That address alone, when one IP literal is named: 0.0.0.0 would also publish the dashboard on a VPN or a phone
 *     hotspot. Loopback then stops answering; naming a loopback host beside it asks for both.
 *   - 0.0.0.0, otherwise: a hostname needs a resolver, and two addresses cannot share one socket.
 *
 * @param {string|undefined} envValue  CALLBACK_WEB_ALLOWED_HOSTS, accepted by validateAllowedHosts
 * @returns {string}
 */
export function resolveBindHost(envValue) {
  const named = [...parseAllowedHosts(envValue)];
  const reachable = named.filter((host) => !isLoopbackHost(host));
  if (reachable.length === 0) return LOOPBACK_BIND;
  const loopbackAlsoNamed = reachable.length !== named.length;
  if (!loopbackAlsoNamed && reachable.length === 1 && isIPLiteral(reachable[0])) return reachable[0];
  return ALL_INTERFACES_BIND;
}

/**
 * Is this bind reachable from outside the machine?
 *
 * @param {string} bindHost
 * @returns {boolean}
 */
export function isWidenedBind(bindHost) {
  return !isLoopbackHost(bindHost);
}

/**
 * Did the caller supply next's hostname flag? Only whether, not the value: next parses it with commander, and one
 * spelling missed here would say loopback while every interface is open. A false positive is safe (the launcher
 * forwards argv and warns), so the short form is matched on its prefix.
 *
 * @param {string[]} extra
 * @returns {boolean}
 */
export function hasHostFlag(extra) {
  return extra.some((token) => {
    const flag = String(token);
    return flag.startsWith("-H") || flag === "--hostname" || flag.startsWith("--hostname=");
  });
}

/**
 * The argv for a `next` run, plus what it will expose. The bind is added only when the caller gave no hostname flag. A
 * flag of their own hands the decision to next, and then nothing here may claim the run is loopback.
 *
 * @param {object} input
 * @param {string|undefined} input.command   argv[2], a NEXT_COMMANDS entry
 * @param {string[]} [input.extra]           remaining argv, forwarded verbatim
 * @param {string|undefined} input.envValue  CALLBACK_WEB_ALLOWED_HOSTS
 * @returns {{ok: true, argv: string[], bindHost: string, hostFlagSupplied: boolean,
 *            widened: boolean, allowedHosts: string[], grantsNoNewHost: boolean,
 *            loopbackUnreachable: boolean}
 *          | {ok: false, error: string}}
 */
export function planNextRun({ command, extra = [], envValue }) {
  if (command === undefined || !NEXT_COMMANDS.includes(command)) {
    return {
      ok: false,
      error:
        `Usage: node server.mjs <${NEXT_COMMANDS.join("|")}> [next options]\n` +
        "Run it through npm: `npm run dev` / `npm start` (extra flags after --).",
    };
  }

  const validation = validateAllowedHosts(envValue);
  if (!validation.ok) return validation;

  const { hosts: allowedHosts } = validation;
  const bindHost = resolveBindHost(envValue);
  const hostFlagSupplied = hasHostFlag(extra);
  const widened = isWidenedBind(bindHost);

  return {
    ok: true,
    argv: hostFlagSupplied ? [command, ...extra] : [command, "-H", bindHost, ...extra],
    bindHost,
    hostFlagSupplied,
    // Only true for next when hostFlagSupplied is false, so read the two together.
    widened,
    allowedHosts,
    // The filter names nobody but loopback. With a caller's own -H, the open socket then refuses honest clients on the
    // network and admits any that spells `Host: localhost`. Asked of the hosts, because the list can hold `localhost`.
    grantsNoNewHost: !allowedHosts.some((host) => !isLoopbackHost(host)),
    // One named address carries the whole socket, so http://localhost:PORT stops answering, which looks like a server
    // that failed to start. A wildcard in any spelling still answers there.
    loopbackUnreachable: !hostFlagSupplied && widened && !isWildcardAddress(bindHost),
  };
}
