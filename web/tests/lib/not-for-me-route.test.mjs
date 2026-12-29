// "Not for me" and back, for a job that is on the list under more than one link. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { jobId } from "../../../agent/job-reads.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a job they said no to comes back, also when a second copy of it was found since", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-not-for-me-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  const file = path.join(root, "data", "pipeline.md");
  const [older, newer] = ["https://jobs.example.com/fernhill/7001", "https://boards.greenhouse.io/fernhillpay/jobs/7002001"];
  const row = (url, tick) => `- [${tick}] ${url} | Fernhill Pay | Backend Engineer, Ledger | Pune`;
  writeFileSync(file, `## Pending\n\n${row(newer, " ")}\n${row(older, "x")}\n- [x] https://jobs.example.com/other/1 | Tidewell | Data Engineer | Pune\n`);
  writeFileSync(path.join(root, "data", "job-reads.jsonl"), [[older, "2026-12-01"], [newer, "2026-12-09"]].map(([url, posted]) => JSON.stringify({ id: jobId(url), url, company: "Fernhill Pay", title: "Backend Engineer, Ledger", place: "Pune", posted, at: `${posted}T05:00:00.000Z`, state: "read", score: 4.5, read: { company: "Fernhill Pay", title: "Backend Engineer, Ledger" } })).join("\n"));
  const { PUT } = await import("../../src/app/api/jobs/[id]/route.ts");
  const say = async (passed) => (await PUT(new Request("http://127.0.0.1/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ passed }) }), { params: Promise.resolve({ id: jobId(newer) }) })).status;
  const ticks = () => readFileSync(file, "utf8").match(/^- \[.\]/gm).join("");
  assert.equal(await say(false), 200);
  assert.equal(ticks(), "- [ ]- [ ]- [x]", "both links are back, and no other job is");
  assert.equal(await say(true), 200);
  assert.equal(ticks(), "- [x]- [x]- [x]");
});
