// The list of work on Activity. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("work that is gone already counts as cleared, and work that has started stays", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-work-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.CALLBACK_ROOT = root;
  const folder = path.join(root, "data", "work");
  mkdirSync(folder, { recursive: true });
  const at = new Date().toISOString();
  const put = (id, more) => writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({ id, kind: "research", subject: id, label: id, addedAt: at, startedAt: at, ...more }));
  put("failed", { status: "failed", error: "It stopped.", endedAt: at });
  put("runs", { status: "running", pid: process.pid });
  const { DELETE } = await import("../../src/app/api/work/route.ts");
  const clear = async (id) => (await DELETE(new Request(`http://127.0.0.1/api/work?id=${id}`, { method: "DELETE" }))).status;
  assert.deepEqual([await clear("failed"), await clear("failed"), await clear("runs")], [200, 200, 409]);
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith(".json")), ["runs.json"]);
});
