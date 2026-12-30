// "Not for me" and back, for a job on a site that keeps software out. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { writeWhole } from "../../../agent/kits.mjs";
import { linksNow, linksPage } from "../../../agent/links.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a job on a site I may not read leaves the list when it is not for them, and comes back", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-links-route-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  const today = new Date().toISOString().slice(0, 10);
  const job = (id, title) => ({ id, url: `https://fernhill.bamboohr.com/careers/${id}`, title, company: "Fernhill", place: "Pune, India", posted: today, seen: today });
  writeWhole(path.join(root, "data", "links.json"), JSON.stringify({ jobs: [job("a1", "Backend Engineer"), job("b2", "Data Engineer")] }));
  const { PUT } = await import("../../src/app/api/jobs/links/route.ts");
  const say = async (id, passed) => (await PUT(new Request("http://127.0.0.1/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, passed }) }))).status;
  const titles = () => linksNow(root).map(({ title }) => title);
  assert.deepEqual([await say("a1", true), titles(), linksPage(root).passed.map(({ title }) => title)], [200, ["Data Engineer"], ["Backend Engineer"]]);
  assert.deepEqual([await say("a1", false), titles()], [200, ["Backend Engineer", "Data Engineer"]]);
  assert.equal(await say("gone", true), 404);
});
