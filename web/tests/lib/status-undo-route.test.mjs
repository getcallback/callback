// POST /api/status {n, undo: true} takes back the row's last logged change
// through set-status.mjs --undo. Driven for real: the handler runs under the @/
// loader against this checkout's set-status.mjs and a temp data root.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const codeRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const dataRoot = mkdtempSync(join(tmpdir(), "co-status-undo-"));
const tracker = join(dataRoot, "data", "applications.md");
const ENV_KEYS = ["CALLBACK_CODE_ROOT", "CALLBACK_ROOT", "CALLBACK_DATA_DIR", "CALLBACK_TRACKER", "NODE_OPTIONS"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

before(() => {
  process.env.CALLBACK_CODE_ROOT = codeRoot;
  process.env.CALLBACK_ROOT = dataRoot;
  process.env.CALLBACK_DATA_DIR = "";
  process.env.CALLBACK_TRACKER = tracker;
  // A changed status begins what follows it. No worker runs that here: it would hold this folder open.
  process.env.NODE_OPTIONS = "--import=data:text/javascript,process.argv.some((a)=>a.endsWith('work.mjs'))&&process.exit()";
});

after(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  rmSync(dataRoot, { recursive: true, force: true });
});

function seed(status, ledger) {
  mkdirSync(join(dataRoot, "data"), { recursive: true });
  writeFileSync(tracker, [
    "# Applications Tracker", "",
    "| # | Date | Company | Role | Score | Status | PDF | Report | Notes |",
    "|---|---|---|---|---|---|---|---|---|",
    `| 7 | 2026-02-01 | Fixture Alpha | Engineer | 4.4/5 | ${status} | ❌ | | |`, "",
  ].join("\n"));
  rmSync(join(dataRoot, "data", "status-log.tsv"), { force: true });
  if (ledger) writeFileSync(join(dataRoot, "data", "status-log.tsv"), ledger);
}

const rowStatus = () => readFileSync(tracker, "utf8").split("\n").find((l) => l.startsWith("| 7 |")).split("|")[6].trim();

async function post(body) {
  const { POST } = await import("@/app/api/status/route.ts");
  const res = await POST(new Request("http://127.0.0.1/api/status", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

test("undo restores the status before the last logged change and echoes it", async () => {
  seed("Applied", "7\t2026-02-03\tEvaluated\tApplied\tweb\t\n");
  const { status, body } = await post({ n: "7", undo: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.equal(body.status, "Evaluated");
  assert.equal(rowStatus(), "Evaluated");
});

test("undo with nothing logged is a 404 and leaves the row alone", async () => {
  seed("Applied", null);
  const { status, body } = await post({ n: "7", undo: true });
  assert.equal(status, 404);
  assert.equal(body.code, "nothing-to-undo");
  assert.equal(rowStatus(), "Applied");
});

test("undo after a hand edit is a 409", async () => {
  seed("Interview", "7\t2026-02-03\tEvaluated\tApplied\tweb\t\n");
  const { status, body } = await post({ n: "7", undo: true });
  assert.equal(status, 409);
  assert.equal(body.code, "undo-stale");
});

test("a second no does not keep the reason of the first one, and Undo of an invitation does", async () => {
  seed("Rejected", null);
  writeFileSync(tracker, readFileSync(tracker, "utf8").replace("| ❌ | |", "| ❌ | [007](../reports/007-fixture.md) |"));
  const kit = join(dataRoot, "data", "applications", "007.json");
  mkdirSync(dirname(kit), { recursive: true });
  writeFileSync(kit, JSON.stringify({ n: "007", company: "Fixture Alpha", outcome: { reason: "A skill I lack", stage: "No call yet", said: null, at: "2026-02-04T10:00:00Z" } }));
  const reason = () => JSON.parse(readFileSync(kit, "utf8")).outcome?.reason;
  await post({ n: "7", status: "Interview" });
  await post({ n: "7", undo: true });
  assert.deepEqual([rowStatus(), reason()], ["Rejected", "A skill I lack"]);
  await post({ n: "7", status: "Interview" });
  await post({ n: "7", status: "Rejected" });
  assert.deepEqual([rowStatus(), reason()], ["Rejected", undefined]);
  writeFileSync(kit, JSON.stringify({ n: "007", company: "Fixture Alpha", outcome: { reason: "Pay", stage: "No call yet", said: null, at: "2026-02-06T10:00:00Z" } }));
  await post({ n: "7", undo: true });
  assert.deepEqual([rowStatus(), reason()], ["Interview", undefined], "a no that is taken back leaves no reason");
});

test("a status write still needs a status", async () => {
  seed("Evaluated", null);
  const { status } = await post({ n: "7" });
  assert.equal(status, 400);
});

test("a no that I read and that waited is theirs once they set Rejected by hand, and waits again after an undo", async () => {
  seed("Applied", null);
  writeFileSync(tracker, readFileSync(tracker, "utf8").replace("❌ | | |", "❌ | [007](../reports/007-fixture.md) | |"));
  const kit = join(dataRoot, "data", "applications", "007.json");
  mkdirSync(dirname(kit), { recursive: true });
  writeFileSync(kit, JSON.stringify({ n: "7", company: "Fixture Alpha", title: "Engineer", replies: [{ at: "2026-02-10T10:00:00Z", kind: "rejection", text: "We chose somebody else.", quote: "somebody else" }] }));
  const kept = () => Boolean(JSON.parse(readFileSync(kit, "utf8")).replies[0].kept);
  assert.equal((await post({ n: "7", status: "Rejected" })).status, 200);
  assert.equal(kept(), true);
  assert.equal((await post({ n: "7", undo: true })).status, 200);
  assert.equal(kept(), false);
});
