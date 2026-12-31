// The list of work on Activity. Everyone here is made up.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { jobId } from "../../../agent/job-reads.mjs";
import { writeWhole } from "../../../agent/kits.mjs";
import { IN_FRONT } from "../../src/lib/in-front.ts";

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

test("only a page that is in front of them counts as seen, so an alert knows when to stay quiet", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-seen-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, "data", "work"), { recursive: true });
  const { GET } = await import("../../src/app/api/work/route.ts");
  const seen = async (headers) => { await GET(new Request("http://127.0.0.1/api/work", { headers })); return existsSync(path.join(root, "data", "work", "seen")); };
  assert.deepEqual([await seen({}), await seen({ [IN_FRONT]: "yes" })], [false, true]);
});

test("a job they want an application for waits on no list for later, and after a no to the first one it stays on the first page", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-go-for-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, "data", "work"), { recursive: true });
  const now = new Date().toISOString();
  const put = (file, text) => writeWhole(path.join(root, "data", file), text);
  const urls = Object.fromEntries(["Fernhill", "Tidewell", "Mosslight"].map((company) => [company, `https://careers.${company.toLowerCase()}.com/jobs/1`]));
  const id = Object.fromEntries(Object.entries(urls).map(([company, url]) => [company, jobId(url)]));
  const jobs = (passed, score = 4.4) => {
    put("pipeline.md", `## Pending\n\n${Object.entries(urls).map(([company, url]) => `- [${company === passed ? "x" : " "}] ${url} | ${company} | Backend Engineer | Pune`).join("\n")}\n`);
    put("job-reads.jsonl", `${Object.entries({ Fernhill: 4.8, Tidewell: score, Mosslight: 4.6 }).map(([company, score]) => JSON.stringify({ id: id[company], url: urls[company], company, title: "Backend Engineer", place: "Pune", posted: now.slice(0, 10), at: now, state: "read", score, read: { company, title: "Backend Engineer", employer_named: true, city: "Pune", workplace: "office", missing: [], dealbreakers: [], top_reason: "It fits.", top_worry: "The pay.", fit: { work: 5, skills: 5, level: 5, place: 5, company: 4 } } })).join("\n")}\n`);
  };
  put("first-meeting.json", JSON.stringify({ at: now, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 4, jobs: [], pay: [3_000_000, 4_000_000], questions: [] }, agreed: now, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: now, first: { id: id.Fernhill, ready: true } }));
  const { POST } = await import("../../src/app/api/work/route.ts");
  const { GET } = await import("../../src/app/api/start/route.ts");
  const first = async () => (await (await GET()).json()).first.company;
  // I am on it already, so this request is turned away and no work begins in this test.
  const ask = async (company) => {
    put("work/prepare.json", JSON.stringify({ id: "prepare", kind: "prepare", subject: id[company], label: company, addedAt: now, startedAt: now, status: "running", pid: process.pid }));
    return (await POST(new Request("http://127.0.0.1/api/work", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "prepare", subject: id[company], input: { wish: "Short" } }) }))).status;
  };
  jobs(null);
  put("later.json", JSON.stringify({ [id.Mosslight]: "2026-01-02", [id.Tidewell]: "2026-01-02" }));
  assert.equal(await ask("Mosslight"), 409);
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, "data", "later.json"), "utf8")), { [id.Tidewell]: "2026-01-02" });
  assert.equal(await first(), "Fernhill", "they never said no to that one");
  put("later.json", "{}");
  jobs("Fernhill");
  assert.equal(await first(), "Mosslight");
  await ask("Mosslight");
  jobs("Fernhill", 4.9); // the search goes on, and finds a better one
  assert.equal(await first(), "Mosslight");
});
