// PATCH /api/applications/[n]/test with a day: the company gave them longer for a test. The handler runs for real, on made-up data.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const root = mkdtempSync(path.join(tmpdir(), "cb-test-day-"));
Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.."), CALLBACK_DATA_DIR: "" });
after(() => rmSync(root, { recursive: true, force: true }));

test("another last day for a test is kept with its plan, and a half day or no test is refused", async () => {
  const kit = path.join(root, "data", "applications", "007.json");
  mkdirSync(path.dirname(kit), { recursive: true });
  writeFileSync(kit, JSON.stringify({ n: "007", at: "2027-01-04T09:00:00Z", company: "Saltmarsh", test: { what: "A small search box", hand_in: "link", on: "2027-01-06", at: "18:00", subject: "A small search box", plan: { win: "It works" }, sent: null } }));
  const { PATCH } = await import("../../src/app/api/applications/[n]/test/route.ts");
  const ask = (body, n = "7") => PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ n }) });
  const kept = () => JSON.parse(readFileSync(kit, "utf8")).test;
  assert.equal((await ask({ date: "2027-01" })).status, 400);
  assert.equal(kept().on, "2027-01-06");
  assert.equal((await ask({ date: "2027-01-09", time: null })).status, 200);
  assert.deepEqual([kept().on, kept().at, kept().plan.win], ["2027-01-09", null, "It works"]);
  assert.equal((await ask({ date: "2027-01-10", time: "12:30" })).status, 200);
  assert.deepEqual([kept().on, kept().at], ["2027-01-10", "12:30"]);
  assert.match(readFileSync(path.join(root, "data", "assessments.tsv"), "utf8"), /2027-01-10T/);
  assert.equal((await ask({ date: "2027-01-10" }, "8")).status, 409);
});
