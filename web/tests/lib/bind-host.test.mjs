// The bind decision: whether the network can reach the app.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAllowedHosts, isLoopbackHost } from "../../src/lib/origin-guard.mjs";
import {
  LOOPBACK_BIND,
  ALL_INTERFACES_BIND,
  NEXT_COMMANDS,
  validateAllowedHosts,
  resolveBindHost,
  isWidenedBind,
  isWildcardAddress,
  hasHostFlag,
  planNextRun,
} from "../../src/lib/bind-host.mjs";

test("a value that reads as a switch is refused, not treated as a host", () => {
  // Each word is a valid hostname, so without its own check it would open every interface for a person who turns exposure off.
  for (const envValue of ["off", "false", "no", "0", "none", "disabled"]) {
    const result = validateAllowedHosts(envValue);
    assert.equal(result.ok, false, `${JSON.stringify(envValue)} must be refused`);
    assert.match(result.error, /not a switch/, "the message must explain what the variable is");
  }
});

test("a token that is not a hostname or an address is refused", () => {
  // `10.0.0.999` and `010.0.0.1` would pass as hostnames of digits only. Some resolvers read a leading zero as octal, some as decimal.
  for (const envValue of ["what?!", "-nas", "host_name", "10.0.0.999", "010.0.0.1", "192.168.1"]) {
    const result = validateAllowedHosts(envValue);
    assert.equal(result.ok, false, `${JSON.stringify(envValue)} must be refused`);
  }
});

test("an every-interface address is refused as an allowed host", () => {
  // The socket would open on every interface while the guard compares Host literally, so only `Host: 0.0.0.0` would be let in.
  for (const envValue of ["0.0.0.0", "::", "0::0", "0:0:0:0:0:0:0:0"]) {
    const result = validateAllowedHosts(envValue);
    assert.equal(result.ok, false, `${JSON.stringify(envValue)} must be refused`);
    assert.match(result.error, /every interface/);
  }
});

test("an incomplete IPv6 address is refused, not treated as a bind target", () => {
  // They pass a check that counts colons, and listen() then refuses to start the server.
  for (const envValue of ["2001:db8:1", "1:2:3", "2001:db8::5::1", "12345::1", "2001:db8:zz::1"]) {
    assert.equal(validateAllowedHosts(envValue).ok, false, `${envValue} is not a valid address`);
  }
  assert.equal(validateAllowedHosts("2001:db8::5").ok, true);
  assert.equal(validateAllowedHosts("192.168.1.50").ok, true);
});

test("a value that is only part of an IPv6 literal is refused", () => {
  // A URL parser reads the hostname after the "@", which would open every interface.
  assert.equal(validateAllowedHosts("::1]@nas.local/").ok, false);
  assert.equal(validateAllowedHosts("::1]@nas.local").ok, false);
});

test("an unscoped link-local address is refused", () => {
  // A link-local address is ambiguous without a zone index, so listen() would fail on it.
  for (const envValue of ["fe80::1", "febf::dead:beef"]) {
    assert.equal(validateAllowedHosts(envValue).ok, false, `${envValue} must be refused`);
  }
  // With a zone index it is refused too: `%` is not a host character.
  assert.equal(validateAllowedHosts("fe80::1%en0").ok, false);
});

test("multicast and limited-broadcast addresses are refused before planning a bind", () => {
  // Valid addresses that no TCP listener can have: next would fail in listen() with no clear message.
  for (const envValue of ["224.0.0.1", "239.255.255.250", "255.255.255.255", "ff02::1", "ff0e::dead:beef"]) {
    const validation = validateAllowedHosts(envValue);
    const plan = planNextRun({ command: "dev", envValue });
    assert.equal(validation.ok, false, `${envValue} must be refused`);
    assert.match(validation.error, /not a unicast address/);
    assert.deepEqual(plan, validation, `${envValue} must fail before argv is built`);
  }
});

test("an IPv6 address whose text starts with ff but whose first byte is not 0xff is not multicast", () => {
  for (const host of ["fff::1", "0fff::1", "2001:db8::1"]) {
    assert.equal(validateAllowedHosts(host).ok, true, `${host} is unicast`);
  }
  for (const host of ["ff02::1", "ff00::1", "ffff::1"]) {
    assert.equal(validateAllowedHosts(host).ok, false, `${host} is multicast`);
  }
});

test("every spelling of every-interface is recognised as a wildcard", () => {
  // `::` serves loopback just as 0.0.0.0 does, so a comparison with one literal would wrongly say that localhost stops answering.
  for (const host of [ALL_INTERFACES_BIND, "::", "0::0", "0:0:0:0:0:0:0:0"]) {
    assert.equal(isWildcardAddress(host), true, `${host} is every interface`);
  }
  for (const host of ["192.168.1.50", "2001:db8::5", LOOPBACK_BIND, "::1", "10.0.0.4"]) {
    assert.equal(isWildcardAddress(host), false, `${host} is one interface`);
  }
});

test("a wildcard bind is never reported as costing loopback", () => {
  const plan = planNextRun({ command: "dev", envValue: "nas.local, 10.0.0.4" });
  assert.equal(plan.bindHost, ALL_INTERFACES_BIND);
  assert.equal(plan.widened, true);
  assert.equal(plan.loopbackUnreachable, false, "a wildcard bind still answers on loopback");
});

test("a URL written where a host belongs is refused", () => {
  // Cut at the first colon this is the bare name `http`, a valid host that would open the socket.
  const result = validateAllowedHosts("http://192.168.1.50");
  assert.equal(result.ok, false);
  assert.match(result.error, /not URLs/);
});

test("real hosts and addresses are accepted", () => {
  for (const envValue of ["192.168.1.50", "nas.local", "dev-box", "2001:db8::5", "nas.local.", "a.b, 10.0.0.4"]) {
    assert.equal(validateAllowedHosts(envValue).ok, true, `${JSON.stringify(envValue)} must be accepted`);
  }
});

test("an absent or blank value is accepted and names nobody", () => {
  for (const envValue of [undefined, "", " ", ",", " , , ", ":3000", "[]"]) {
    const result = validateAllowedHosts(envValue);
    assert.equal(result.ok, true, `${JSON.stringify(envValue)} must not be an error`);
    assert.deepEqual(result.hosts, []);
  }
});

test("an absent or blank opt-in keeps the socket on loopback", () => {
  for (const envValue of [undefined, "", " ", ",", " , , ", ":3000", "[]"]) {
    const bind = resolveBindHost(envValue);
    assert.equal(bind, LOOPBACK_BIND, `${JSON.stringify(envValue)} must not widen the bind`);
  }
});

test("naming only loopback hosts is not an opt-in to anything", () => {
  for (const envValue of ["localhost", "127.0.0.1", "::1", "localhost, 127.0.0.1"]) {
    const bind = resolveBindHost(envValue);
    // The Host filter admits loopback whatever this says, so a wider bind would expose every interface and grant nothing.
    assert.equal(bind, LOOPBACK_BIND, `${JSON.stringify(envValue)} grants nothing, so must not widen`);
  }
});

test("naming one address binds that address, not every interface", () => {
  // 0.0.0.0 would also expose a VPN tunnel or a phone hotspot.
  assert.equal(resolveBindHost("192.168.1.50"), "192.168.1.50");
  assert.equal(resolveBindHost("192.168.1.50:3000"), "192.168.1.50", "a port is not part of the address");
  assert.equal(resolveBindHost("2001:db8::5"), "2001:db8::5", "an IPv6 literal binds too — 0.0.0.0 could not serve it");
});

test("naming a loopback host alongside an address opts back into every interface", () => {
  // One socket cannot carry two addresses.
  assert.equal(resolveBindHost("192.168.1.50, localhost"), ALL_INTERFACES_BIND);
  assert.equal(resolveBindHost("127.0.0.1 10.0.0.4"), ALL_INTERFACES_BIND);
});

test("anything the launcher cannot bind to one address falls back to every interface", () => {
  // A hostname needs a resolver, which this module does not have, and two addresses cannot share a socket.
  assert.equal(resolveBindHost("nas.local"), ALL_INTERFACES_BIND);
  assert.equal(resolveBindHost("10.0.0.4, 10.0.0.5"), ALL_INTERFACES_BIND);
  assert.equal(resolveBindHost("nas.local, 10.0.0.4"), ALL_INTERFACES_BIND);
});

test("the bind widens exactly when the opt-in names a non-loopback host", () => {
  for (const envValue of [
    undefined, "", " ", ",", ":3000", "[]",
    "localhost", "127.0.0.1", "::1", "localhost, ::1",
    "nas.local", "10.0.0.4", "localhost, 10.0.0.4", "a.local b.local",
  ]) {
    const grantsSomethingNew = [...parseAllowedHosts(envValue)].some((h) => !isLoopbackHost(h));
    assert.equal(
      isWidenedBind(resolveBindHost(envValue)),
      grantsSomethingNew,
      `${JSON.stringify(envValue)}: the bind must widen iff the filter gains a non-loopback host`,
    );
  }
});

test("a bind is widened only when it is not a loopback address", () => {
  assert.equal(isWidenedBind(ALL_INTERFACES_BIND), true);
  assert.equal(isWidenedBind(LOOPBACK_BIND), false);
  assert.equal(isWidenedBind("::1"), false, "IPv6 loopback must not read as widened");
  assert.equal(isWidenedBind("127.0.0.2"), false, "the whole 127/8 range is loopback");
  assert.equal(isWidenedBind("192.168.1.50"), true);
});

test("every spelling of next's hostname flag is detected", () => {
  // Missing the attached short form would announce loopback while next opens every interface.
  for (const extra of [
    ["-H", "0.0.0.0"], ["-H0.0.0.0"], ["--hostname", "0.0.0.0"], ["--hostname=0.0.0.0"],
    ["-H"], ["--hostname"], ["-H", ""], ["--hostname="],
    ["-p", "4000", "-H0.0.0.0"], ["-H", "0.0.0.0", "-H", "127.0.0.1"],
  ]) {
    assert.equal(hasHostFlag(extra), true, `${extra.join(" ")} supplies a hostname flag`);
  }
});

test("argv without a hostname flag is left alone", () => {
  for (const extra of [[], ["-p", "4000"], ["--turbopack"], ["--experimental-https"]]) {
    assert.equal(hasHostFlag(extra), false, `${extra.join(" ")} supplies no hostname flag`);
  }
});

test("an unknown or missing command is refused with usage", () => {
  for (const command of [undefined, "", "serve", "--help"]) {
    const plan = planNextRun({ command, envValue: undefined });
    assert.equal(plan.ok, false, `${JSON.stringify(command)} must not produce a runnable plan`);
    assert.ok(plan.error.includes("Usage: node server.mjs"), "the refusal must name the usage");
  }
});

test("an unreadable opt-in refuses the run rather than starting a widened server", () => {
  const plan = planNextRun({ command: "dev", envValue: "off" });
  assert.equal(plan.ok, false);
  assert.match(plan.error, /CALLBACK_WEB_ALLOWED_HOSTS/);
});

test("each supported command builds argv with the bind ahead of forwarded flags", () => {
  for (const command of NEXT_COMMANDS) {
    const plan = planNextRun({ command, extra: ["-p", "4000"], envValue: undefined });
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.argv, [command, "-H", LOOPBACK_BIND, "-p", "4000"]);
    assert.equal(plan.widened, false);
    assert.equal(plan.hostFlagSupplied, false);
  }
});

test("an opt-in that widens is reported along with the hosts that caused it", () => {
  const plan = planNextRun({ command: "start", envValue: "nas.local, 10.0.0.4" });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.argv, ["start", "-H", ALL_INTERFACES_BIND]);
  assert.equal(plan.widened, true);
  assert.equal(plan.hostFlagSupplied, false);
  assert.equal(plan.loopbackUnreachable, false, "0.0.0.0 still answers on loopback");
  assert.deepEqual(plan.allowedHosts.sort(), ["10.0.0.4", "nas.local"]);
});

test("a single-address bind is flagged as costing loopback", () => {
  const plan = planNextRun({ command: "dev", envValue: "192.168.1.50" });
  // The person has to be told that localhost stops answering: it looks like a server that did not start.
  assert.deepEqual(plan.argv, ["dev", "-H", "192.168.1.50"]);
  assert.equal(plan.widened, true);
  assert.equal(plan.loopbackUnreachable, true);
});

test("a caller's own hostname flag hands the bind decision to next", () => {
  // With a second -H beside it, the warning would depend on how commander resolves a duplicate.
  for (const extra of [
    ["-H", "0.0.0.0"], ["--hostname", "0.0.0.0"], ["--hostname=0.0.0.0"], ["-H0.0.0.0"],
    ["-H", ""], ["--hostname="], ["-H"], ["-H", "0.0.0.0", "-H", "127.0.0.1"],
  ]) {
    const plan = planNextRun({ command: "dev", extra, envValue: undefined });
    assert.equal(plan.ok, true, `${extra.join(" ")} must still produce a runnable plan`);
    assert.deepEqual(plan.argv, ["dev", ...extra], `${extra.join(" ")} must be forwarded untouched`);
    assert.equal(plan.hostFlagSupplied, true, `${extra.join(" ")} must be reported as caller-owned`);
    assert.deepEqual(plan.allowedHosts, [], "the filter still names nobody");
  }
});

test("a caller's flag does not silence the resolved bind, it replaces the claim", () => {
  const plan = planNextRun({ command: "dev", extra: ["-H", "127.0.0.1"], envValue: "nas.local" });
  assert.deepEqual(plan.argv, ["dev", "-H", "127.0.0.1"]);
  assert.equal(plan.hostFlagSupplied, true);
  assert.equal(plan.bindHost, ALL_INTERFACES_BIND, "the resolved bind is unchanged and unused");
  assert.equal(plan.loopbackUnreachable, false, "no claim is made about a bind next chooses");
});

test("an allow-list of only loopback hosts grants nothing new", () => {
  const plan = planNextRun({
    command: "dev",
    extra: ["-H", "0.0.0.0"],
    envValue: "localhost, 127.0.0.1, ::1",
  });
  // If that flag opens the port, the filter names nobody who could not reach it on loopback already.
  assert.equal(plan.hostFlagSupplied, true);
  assert.equal(plan.grantsNoNewHost, true, "a loopback-only list grants nothing");
});

test("an allow-list naming a reachable host does grant something", () => {
  const plan = planNextRun({ command: "dev", envValue: "nas.local" });
  assert.equal(plan.grantsNoNewHost, false);
});
