// Every route that starts a CLI with a prompt in its argv must spill an oversized one to a file. Windows allows 32,767
// UTF-16 units for a command line and Linux 128 KiB for one argument, and past that the spawn fails with ENAMETOOLONG or
// E2BIG.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const WEB = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const API = join(WEB, "src", "app", "api");

const routeFiles = () => listTree(API, { match: /route\.ts$/ });

const rel = (file) => file.slice(WEB.length + 1).replace(/\\/g, "/");

test('a route that spawns a CLI also spills an oversized prompt', () => {
  const offenders = [];
  for (const file of routeFiles()) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("spawnHeadlessCli")) continue;
    if (!text.includes("spillOversizedPrompt")) offenders.push(rel(file));
  }
  assert.deepEqual(offenders, [],
    `these CLI routes pass their prompt straight into argv: ${offenders.join(", ")}`);
});

test('a route that spills gives the spawn the spilled argv, not the raw one', () => {
  // The spawn has to use what the spill returned, or it fails as before.
  for (const file of routeFiles()) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("spillOversizedPrompt")) continue;
    const name = rel(file);
    assert.match(text, /spill\.args/, `${name} spills a prompt but spawns something else`);
    assert.match(text, /spill\?\.cleanup\?\.\(\)/, `${name} never cleans up the spilled prompt`);
  }
});