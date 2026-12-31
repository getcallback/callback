// POST /api/status sends the displayed status on as --expect-status, so a row that another session renumbered is refused.
// The real handler runs against this checkout's set-status.mjs and a temp data root.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const codeRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const dataRoot = mkdtempSync(join(tmpdir(), "co-status-expect-"));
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

function seed(status, report = "") {
  mkdirSync(join(dataRoot, "data"), { recursive: true });
  writeFileSync(tracker, [
    "# Applications Tracker", "",
    "| # | Date | Company | Role | Score | Status | PDF | Report | Notes |",
    "|---|---|---|---|---|---|---|---|---|",
    `| 7 | 2026-02-01 | Fixture Alpha | Engineer | 4.4/5 | ${status} | ❌ | ${report} | |`, "",
  ].join("\n"));
  rmSync(join(dataRoot, "data", "status-log.tsv"), { force: true });
}

const rowStatus = () => readFileSync(tracker, "utf8").split("\n").find((l) => l.startsWith("| 7 |")).split("|")[6].trim();

async function post(body) {
  const { POST } = await import("@/app/api/status/route.ts");
  const res = await POST(new Request("http://127.0.0.1/api/status", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

test("a status the caller never displayed is a 409 and leaves the row alone", async () => {
  seed("Applied");
  const { status, body } = await post({ n: "7", status: "Interview", expectStatus: "Evaluated" });
  assert.equal(status, 409, JSON.stringify(body));
  assert.equal(body.code, "status-changed");
  assert.equal(body.error, "This changed after you opened the page. It now says “Applied”.");
  assert.equal(rowStatus(), "Applied");
});

test("the displayed status still saves, and the retry after a reload works", async () => {
  seed("Applied");
  const { status, body } = await post({ n: "7", status: "Interview", expectStatus: "Applied" });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  assert.equal(rowStatus(), "Interview");
});

test("an unusable expectStatus is a 400, never a silently dropped guard", async () => {
  seed("Applied");
  for (const expectStatus of [42, "", "   ", "--force", null, {}]) {
    const { status } = await post({ n: "7", status: "Interview", expectStatus });
    assert.equal(status, 400, `expectStatus ${JSON.stringify(expectStatus)}`);
  }
  assert.equal(rowStatus(), "Applied");
});

test("callers that send no expectation keep working", async () => {
  seed("Applied");
  const { status } = await post({ n: "7", status: "Interview" });
  assert.equal(status, 200);
  assert.equal(rowStatus(), "Interview");
});

test("quick discard refuses a reused row number even when the displayed status still matches", async () => {
  const oldReport = "[011](../reports/011-stale.md)";
  const newReport = "[Current report](../reports/041-fixture.md)";
  seed("Evaluated", newReport);
  const before = readFileSync(tracker, "utf8");
  const action = { n: "7", status: "Discarded", expectStatus: "Evaluated" };

  const refused = await post({ ...action, expectReport: oldReport });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "row-changed");
  assert.equal(readFileSync(tracker, "utf8"), before);

  const saved = await post({ ...action, expectReport: newReport });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(rowStatus(), "Discarded");
});

test("the locked writer rejects a tracker row replaced after the route verified it", async () => {
  const report = "[011](../reports/011-stale.md)";
  seed("Evaluated", report);
  const replacement = join(dataRoot, "replace-row.mjs");
  writeFileSync(replacement, `import { readFileSync, writeFileSync } from "node:fs";
const tracker = process.env.CALLBACK_TRACKER;
writeFileSync(tracker, readFileSync(tracker, "utf8").replace("Fixture Alpha", "Fixture Replacement"));
`);
  // It runs in the child, after the handler calculated the hash, and leaves the report link and the status alone.
  const previous = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${previous ?? ""} --import ${pathToFileURL(replacement).href}`.trim();
  try {
    const result = await post({ n: "7", status: "Discarded", expectStatus: "Evaluated", expectReport: report });
    assert.equal(result.status, 409, JSON.stringify(result.body));
    assert.equal(result.body.code, "row-changed");
    assert.match(readFileSync(tracker, "utf8"), /Fixture Replacement/);
    assert.equal(rowStatus(), "Evaluated");
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previous;
  }
});

test("malformed expected Report links are rejected rather than ignored", async () => {
  seed("Evaluated");
  for (const expectReport of [42, null, "", "[41]", "prose [41](report.md)", "[41](one.md) [42](two.md)"]) {
    const result = await post({ n: "7", status: "Discarded", expectStatus: "Evaluated", expectReport });
    assert.equal(result.status, 400, JSON.stringify(expectReport));
  }
  assert.equal(rowStatus(), "Evaluated");
});

// A known limit: set-status.mjs lets a mismatch pass when the row already holds the requested status. Closing it needs --expect-row.
test("a stale selection asking for the status the row already holds is still accepted", async () => {
  seed("Rejected");
  const { status } = await post({ n: "7", status: "Rejected", expectStatus: "Evaluated" });
  assert.equal(status, 200);
  assert.equal(rowStatus(), "Rejected");
});
