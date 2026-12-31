// PATCH /api/applications/[n] with a goodbye: they signed somewhere else and tell this company no, or they go to its interview after all. The handler runs for real, on made-up data.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { makeDemo } from "../../../agent/demo.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const root = mkdtempSync(path.join(tmpdir(), "cb-goodbye-"));
Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.."), CALLBACK_DATA_DIR: "" });
after(() => rmSync(root, { recursive: true, force: true }));

test("a goodbye is kept with its day, can be taken back, and changes nothing else of the application", async () => {
  await makeDemo(root, { pdfs: false });
  const kit = () => JSON.parse(readFileSync(path.join(root, "data", "applications", "002.json"), "utf8"));
  const { PATCH } = await import("../../src/app/api/applications/[n]/route.ts");
  const ask = (body, n = "2") => PATCH(new Request("http://localhost/x", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ n }) });
  const before = kit();
  assert.equal((await ask({ goodbye: true })).status, 200);
  assert.equal(kit().out_since, new Date().toLocaleDateString("en-CA"));
  assert.equal((await ask({ goodbye: false })).status, 200);
  assert.deepEqual({ ...kit(), at: null }, { ...before, at: null });
  assert.equal((await ask({ goodbye: true }, "999")).status, 404);
});
