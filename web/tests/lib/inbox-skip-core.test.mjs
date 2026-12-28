// setInboxSkip writes pipeline.md under the lock it loads from the checkout, so
// the app and the engine never write that file at the same time.
//
// inbox-skip.test.mjs covers the rule and the round trip.
//
// Run (from web/, as `npm test` does):  node --test tests/lib/inbox-skip-core.test.mjs

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const web = await import(pathToFileURL(path.join(HERE, "..", "..", "src", "lib", "core", "inbox-skip.mjs")).href);

const BETA = "https://jobs.lever.co/beta/2";
const PENDING = `## Pending\n\n- [ ] ${BETA} | Beta | Platform Engineer | NYC\n`;
const SKIPPED = `## Pending\n\n- [x] ${BETA} | Beta | Platform Engineer | NYC\n`;

const temps = [];
function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  temps.push(dir);
  return dir;
}
after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

test("setInboxSkip writes under the lock it loads from the checkout", async () => {
  // A stand-in lock module records each call, then runs the write.
  const checkout = tempDir("inbox-skip-checkout-");
  fs.mkdirSync(path.join(checkout, "engine"));
  const calls = path.join(checkout, "calls.json");
  fs.writeFileSync(path.join(checkout, "engine/pipeline-lock.mjs"), [
    'import fs from "node:fs";',
    "export async function withPipelineLock(file, run, options) {",
    `  fs.writeFileSync(${JSON.stringify(calls)}, JSON.stringify({ file, options }));`,
    "  return run();",
    "}",
  ].join("\n"));
  const file = path.join(tempDir("inbox-skip-data-"), "pipeline.md");
  fs.writeFileSync(file, PENDING);

  const result = await web.setInboxSkip(file, `  ${BETA}  `, true, { lockModule: path.join(checkout, "engine/pipeline-lock.mjs") });

  assert.equal(result.ok, true);
  assert.equal(result.changed, 1);
  assert.equal(fs.readFileSync(file, "utf8"), SKIPPED);
  assert.deepEqual(JSON.parse(fs.readFileSync(calls, "utf8")), { file, options: { timeoutMs: 5_000, retryMs: 50 } });
});

test("a lock timeout from the checkout's lock is reported as busy, and nothing is written", async () => {
  const checkout = tempDir("inbox-skip-busy-");
  fs.mkdirSync(path.join(checkout, "engine"));
  fs.writeFileSync(path.join(checkout, "engine/pipeline-lock.mjs"), [
    "export async function withPipelineLock() {",
    '  throw Object.assign(new Error("held"), { name: "LockTimeoutError" });',
    "}",
  ].join("\n"));
  const file = path.join(tempDir("inbox-skip-data-"), "pipeline.md");
  fs.writeFileSync(file, PENDING);

  const result = await web.setInboxSkip(file, BETA, true, { lockModule: path.join(checkout, "engine/pipeline-lock.mjs") });

  assert.deepEqual(result, { ok: false, error: "busy" });
  assert.equal(fs.readFileSync(file, "utf8"), PENDING);
});
