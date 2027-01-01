// "Not for me" and back, for a job that is on the list under more than one link. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { jobId } from "../../../agent/job-reads.mjs";
import { writeWhole } from "../../../agent/kits.mjs";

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
  writeFileSync(path.join(root, "data", "job-reads.jsonl"), [[older, "2026-12-01"], [newer, "2026-12-09"]].map(([url, posted]) => JSON.stringify({ id: jobId(url), url, company: "Fernhill Pay", title: "Backend Engineer, Ledger", place: "Pune", posted, at: `${posted}T05:00:00.000Z`, state: "read", score: 4.5, read: { company: "Fernhill Pay", title: "Backend Engineer, Ledger", missing: [], office_days: 3 } })).join("\n"));
  const { GET, PUT } = await import("../../src/app/api/jobs/[id]/route.ts");
  const say = async (passed) => (await PUT(new Request("http://127.0.0.1/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ passed }) }), { params: Promise.resolve({ id: jobId(newer) }) })).status;
  const ticks = () => readFileSync(file, "utf8").match(/^- \[.\]/gm).join("");
  assert.equal(await say(false), 200);
  assert.equal(ticks(), "- [ ]- [ ]- [x]", "both links are back, and no other job is");
  assert.equal(await say(true), 200);
  assert.equal(ticks(), "- [x]- [x]- [x]");
  const { whyNot } = await (await GET(new Request("http://127.0.0.1/"), { params: Promise.resolve({ id: jobId(newer) }) })).json();
  assert.deepEqual(whyNot, ["3 days in the office", "The pay is not stated", "Not this company"], "what their reason may be comes with the job, so nothing moves after the press");
});

test("a job they keep for later is ticked off nowhere, and Today is silent about it, also when it is the only good one", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-later-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  const [first, second] = ["https://jobs.example.com/fernhill/7001", "https://jobs.example.com/tidewell/1"];
  const pipeline = `## Pending\n\n- [ ] ${first} | Fernhill | Backend Engineer | Pune\n- [ ] ${second} | Tidewell | Data Engineer | Pune\n`;
  writeWhole(path.join(root, "data", "pipeline.md"), pipeline);
  const now = new Date().toISOString();
  writeWhole(path.join(root, "data", "job-reads.jsonl"), [[first, "Fernhill", 4.8], [second, "Tidewell", 4.4]].map(([url, company, score]) => JSON.stringify({ id: jobId(url), url, company, title: "Backend Engineer", place: "Pune", posted: now.slice(0, 10), at: now, state: "read", score, read: { company, title: "Backend Engineer", city: "Pune", workplace: "office", missing: [], dealbreakers: [], top_reason: "It fits.", top_worry: "The pay.", fit: { work: 5, skills: 5, level: 5, place: 5, company: 4 } } })).join("\n") + "\n");
  const { PUT } = await import("../../src/app/api/jobs/[id]/route.ts");
  const { GET } = await import("../../src/app/api/jobs/route.ts");
  const { readToday, readWaits } = await import("../../src/lib/agent/server.ts");
  const fresh = async () => (await readWaits()).waits["/jobs"];
  const keep = async (url, later) => (await PUT(new Request("http://127.0.0.1/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ later }) }), { params: Promise.resolve({ id: jobId(url) }) })).status;
  const views = async () => (await (await GET()).json()).rows.map(({ view }) => view);
  const today = async () => { const { next, list } = await readToday(); return [next.href, ...list.map(({ href }) => href)].map((href) => (href.includes(jobId(first)) ? "Fernhill" : href.includes(jobId(second)) ? "Tidewell" : href)); };
  assert.deepEqual([await views(), await today(), await fresh()], [["best", "best"], ["Fernhill", "Tidewell"], 2]);
  assert.equal(await keep(first, true), 200);
  assert.deepEqual([await views(), await today(), await fresh()], [["later", "best"], ["Tidewell"], 1]);
  assert.equal(readFileSync(path.join(root, "data", "pipeline.md"), "utf8"), pipeline, "it is neither a yes nor a no");
  await keep(second, true);
  assert.deepEqual(await today(), ["/jobs?view=later"], "they said later, so it is not put in front of them again, and where the good ones wait is said");
  assert.equal(await fresh(), 0, "Jobs has none of them as new either");
  // The one that closes soon is back, and it is the only good job they have not put aside.
  const [day, reads] = [(n) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("en-CA"), path.join(root, "data", "job-reads.jsonl")];
  writeWhole(path.join(root, "data", "later.json"), JSON.stringify({ [jobId(first)]: day(-3), [jobId(second)]: day(-3) }));
  writeWhole(reads, readFileSync(reads, "utf8").split("\n").map((line) => (line.includes(first) ? line.replace('"city"', `"closes_on":"${day(2)}","city"`) : line)).join("\n"));
  assert.deepEqual([await today(), await fresh()], [["Fernhill"], 1]);
  await keep(first, false);
  assert.deepEqual(await views(), ["best", "later"]);
});

test("a no to the very first job brings the next best one, and taking it back brings the first one back", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-first-no-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  const now = new Date().toISOString();
  // The second one is on no page of the employer, and they keep the third for later.
  const jobs = [["https://careers.fernhill.com/jobs/1", "Fernhill", 4.8], ["https://jobs.example.com/quayside/1", "Quayside", 4.7], ["https://careers.tidewell.com/jobs/1", "Tidewell", 4.6], ["https://careers.mosslight.com/jobs/1", "Mosslight", 4.4], ["https://careers.umbra.com/jobs/1", "Umbra", 3.1]];
  const id = Object.fromEntries(jobs.map(([url, company]) => [company, jobId(url)]));
  writeWhole(path.join(root, "data", "pipeline.md"), `## Pending\n\n${jobs.map(([url, company]) => `- [ ] ${url} | ${company} | Backend Engineer | Pune`).join("\n")}\n`);
  writeWhole(path.join(root, "data", "job-reads.jsonl"), `${jobs.map(([url, company, score]) => JSON.stringify({ id: jobId(url), url, company, title: "Backend Engineer", place: "Pune", posted: now.slice(0, 10), at: now, state: "read", score, read: { company, title: "Backend Engineer", employer_named: true, city: "Pune", workplace: "office", missing: [], dealbreakers: [], top_reason: "It fits.", top_worry: "The pay.", fit: { work: 5, skills: 5, level: 5, place: 5, company: 4 } } })).join("\n")}\n`);
  writeWhole(path.join(root, "data", "later.json"), JSON.stringify({ [id.Tidewell]: now.slice(0, 10) }));
  writeWhole(path.join(root, "data", "first-meeting.json"), JSON.stringify({ at: now, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 4, jobs: [], pay: [3_000_000, 4_000_000], questions: [] }, agreed: now, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: now, first: { id: id.Fernhill, ready: true } }));
  const { PUT } = await import("../../src/app/api/jobs/[id]/route.ts");
  const { GET } = await import("../../src/app/api/start/route.ts");
  const say = (company, passed) => PUT(new Request("http://127.0.0.1/", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ passed }) }), { params: Promise.resolve({ id: id[company] }) });
  const first = async () => { const { first: job, nothing } = await (await GET()).json(); return job ? [job.company, job.next, job.ready, job.unfinished] : nothing; };
  assert.deepEqual(await first(), ["Fernhill", false, true, false]);
  await say("Fernhill", true);
  assert.deepEqual(await first(), ["Mosslight", true, false, true], "a good one I trust and they have not put aside, and nothing is written for it yet");
  await say("Mosslight", true);
  assert.deepEqual((await first()).slice(1), [true, false, false], "what is left is only the closest there is");
  await say("Fernhill", false);
  assert.deepEqual(await first(), ["Fernhill", false, true, false]);
  const sent = async () => (await (await GET()).json()).first.sent;
  assert.equal(await sent(), false);
  const tracker = path.join(root, "data", "applications.md");
  writeWhole(tracker, `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 1 | ${now.slice(0, 10)} | Fernhill | Backend Engineer | 4.8/5 | Applied | | | |\n`);
  assert.equal(await sent(), true, "once it has gone out, its page is over and Today says what comes next");
  rmSync(tracker);
  for (const [, company] of jobs) await say(company, true);
  assert.equal(await first(), true, "with no job left the page says that, and not that I am still getting one ready");
});
