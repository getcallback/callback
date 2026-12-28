#!/usr/bin/env node
// Starts the app on the interface that src/lib/bind-host.mjs chooses. The bind is the access control: see origin-guard.mjs.
// It imports nothing outside web/, which the packaging of the core leaves out.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import os from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { planNextRun } from "./src/lib/bind-host.mjs";
import { markOf } from "./src/lib/whose.mjs";

const requireHere = createRequire(import.meta.url);

// A company network or a virus scanner often signs every connection itself, and only the computer knows its certificate. The app and all it starts read this.
process.env.NODE_USE_SYSTEM_CA ??= "1";
process.umask(0o077); // everything the app writes is about one person, so only their own account may read it

// Not Next's 3000, which a developer's own projects use. The Mac window opens this port.
process.env.PORT ||= "3100";
const [command, ...extra] = process.argv.slice(2);

const plan = planNextRun({
  command,
  extra,
  envValue: process.env.CALLBACK_WEB_ALLOWED_HOSTS,
});
if (!plan.ok) {
  console.error(plan.error);
  process.exit(1);
}

// Said before next is resolved: with a broken install the person should still learn it, and the engine's tests have no web/node_modules.
if (plan.hostFlagSupplied) {
  // next reads the flag itself, so this process does not know the answer: "may be" is all it can honestly say.
  console.error(
    "Callback: -H/--hostname supplied, so next chooses the bind — this run may be " +
      "reachable from your network.",
  );
  if (plan.grantsNoNewHost) {
    // An open port whose Host filter names nobody new refuses honest LAN clients and admits any that say `Host: localhost`.
    // A list of only loopback names counts as naming nobody.
    console.error(
      "Callback: CALLBACK_WEB_ALLOWED_HOSTS names no host beyond loopback, so if that " +
        "flag opens the socket the request guard will refuse honest clients on this interface " +
        "and admit spoofed loopback ones. Name the hosts that should reach it in that variable.",
    );
  }
} else if (plan.widened) {
  console.error(
    `Callback: binding ${plan.bindHost} — reachable from your network ` +
      `(allowed hosts: ${plan.allowedHosts.join(", ")}).`,
  );
  if (plan.loopbackUnreachable) {
    console.error(
      `Callback: one socket carries one address, so http://localhost:PORT will not answer — ` +
        `open it at ${plan.bindHost}. Name a loopback host alongside it to bind every interface instead.`,
    );
  }
} else {
  console.error(`Callback: binding ${plan.bindHost} — loopback only.`);
}

// next's declared entry: node_modules/.bin/next is a .cmd on Windows, which needs a shell, and a shell would read every argument again.
let nextEntry;
try {
  const manifest = requireHere.resolve("next/package.json");
  nextEntry = join(dirname(manifest), requireHere(manifest).bin.next);
} catch (err) {
  console.error(
    err.code === "MODULE_NOT_FOUND"
      ? "Cannot find next — run `npm ci` in web/ and retry."
      : `Cannot resolve next (${err.code ?? "error"}): ${err.message}`,
  );
  process.exit(1);
}

// cwd is fixed, because callback.ts takes the folder above it for the checkout.
// spawnSync: the terminal sends Ctrl-C to the whole foreground group, so next stops by itself.
// NEXT_TELEMETRY_DISABLED is set here too, because the parent process of `next dev` reports without loading next.config.mjs.
const webDir = dirname(fileURLToPath(import.meta.url));

const result = spawnSync(process.execPath, [nextEntry, ...plan.argv], {
  cwd: webDir,
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", CALLBACK_FOLDER_MARK: markOf(dirname(webDir)) }, // src/proxy.ts sends the mark
  stdio: "inherit",
});

if (result.error) {
  console.error(`Could not start next: ${result.error.message}`);
  process.exit(1);
}
// A signalled child reports null. 128+signal keeps a SIGTERM apart from a failed start.
process.exit(result.signal ? 128 + (os.constants.signals[result.signal] ?? 0) : result.status ?? 1);
