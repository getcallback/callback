// What a job says about itself once it is opened. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { jobId } from "../../../agent/job-reads.mjs";
import { writeWhole } from "../../../agent/kits.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a job says why it is here once, where its score comes from, and that it is worth it once they have the one thing it lacked", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-job-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  process.env.CALLBACK_ROOT = root;
  const put = (name, text) => writeWhole(path.join(root, name), text);
  const url = "https://careers.fernhill.com/jobs/1";
  put("config/profile.yml", "candidate:\n  years_of_experience: 4\n");
  put("cv.md", "# CV -- Noor Vale\n\n## Work Experience\n\n### Marrow Works -- Pune\n\n**Engineer**\nMar 2022 - Now\n\n- Built the search in Python\n");
  put("data/job-reads.jsonl", JSON.stringify({ id: jobId(url), url, company: "Fernhill", title: "Engineer", place: "Pune", posted: new Date().toISOString().slice(0, 10), at: new Date().toISOString(), state: "read", score: 3.8, trust: { verdict: "verified", reasons: [] }, read: { company: "Fernhill", title: "Engineer", summary: "You would build search.", workplace: "remote", city: null, min_years: 4, pay: null, pay_below_floor: false, must_have: ["Python"], missing: ["Kubernetes"], dealbreakers: [], ask_first: [], fit: { work: 3.5, skills: 3, level: 4.5, place: 4.5, company: null }, top_reason: "You built search before.", top_worry: "Half of the work is reports." } }) + "\n");
  put("data/shortlist.json", JSON.stringify({ jobs: [{ id: jobId(url), score: 3.8, why_here: "You would own search alone, but half of the work is reports." }] }));
  const { GET } = await import("../../src/app/api/jobs/[id]/route.ts");
  const open = async () => (await GET(new Request("http://127.0.0.1/"), { params: Promise.resolve({ id: jobId(url) }) })).json();
  const job = await open();
  assert.deepEqual(job.says, { why: "You would own search alone.", fits: "You built search before.", worry: "Half of the work is reports." }, "what speaks against it is said once");
  assert.deepEqual(job.how.parts.map(({ name, word }) => `${name}: ${word}`), ["The work: fair", "Your skills: fair", "The level: strong", "The place: strong", "The company: not known yet"]);
  assert.match(job.how.parts[1].says, /I did not find this: Kubernetes\./);
  assert.deepEqual([job.job.would_lift.what, job.lifted], ["Kubernetes", false]);
  assert.deepEqual([job.job.new_there, job.job.size], [[], null], "I have not read about this employer yet");
  put("data/companies.json", JSON.stringify([{ name: "Fernhill", fit: 3, stage: "Series A, about 90 people" }]));
  assert.equal((await open()).job.size, "About 90 people", "what the page of the company says, as long as research says nothing");
  const [lately, old] = [30, 200].map((days) => new Date(Date.now() - days * 86_400_000).toLocaleDateString("en-CA"));
  put("data/research/fernhill.json", JSON.stringify({ company: "Fernhill", at: new Date().toISOString(), stage: [{ fact: "They hired 40 people in May." }, { fact: "Series B. It has about 1,200 people in three cities, and two owners." }], new_there: [{ fact: "They opened an office.", when: old, kind: "growth" }, { fact: "Tessa Orme leads data now.", when: lately, kind: "leader" }] }));
  const known = (await open()).job;
  assert.deepEqual([known.new_there.map(({ fact }) => fact), known.size], [["Tessa Orme leads data now."], "About 1,200 people in three cities"], "only what is still new, and how many people work there");
  put("cv.md", "# CV -- Noor Vale\n\n## Work Experience\n\n### Marrow Works -- Pune\n\n**Engineer**\nMar 2022 - Now\n\n- Built the search in Python, and ran it on Kubernetes\n");
  const now = await open();
  assert.deepEqual([now.lifted, now.job.read.missing], [true, []]);
  assert.doesNotMatch(now.how.parts[1].says ?? "", /Kubernetes/, "what they have is not said to be missing");
});
