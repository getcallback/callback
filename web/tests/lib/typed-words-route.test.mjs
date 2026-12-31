// Their own words: saved before they are checked, and never cut.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { loadKit, saveKit } from "../../../agent/kits.mjs";
import { standIn } from "../../../tests/agent/stand-in.mjs";
import { matchFields } from "../../src/lib/apply/match-answers.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in
// The worker that a route starts would still write in a folder that a test has removed.
process.env.NODE_OPTIONS = "--import=data:text/javascript,process.argv.some((a)=>a.endsWith('work.mjs'))&&process.exit()";

test("when the check fails, the words are saved and the earlier doubts that still stand stay", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-typed-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { PATCH } = await import("../../src/app/api/applications/[n]/route.ts");
  const patch = async (body) => (await PATCH(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ n: "1" }) })).status;
  const [stays, goes] = [{ claim: "I'd led 70 people at Fernway", line: "Led a team" }, "95%"];
  saveKit("1", { letter: "Hello", letter_doubts: [stays, goes], answers: [{ question: "Why us?", answer: "x", options: [], needs_you: false, doubts: [goes] }] }, root);

  // The check writes its files in the temporary folder. Without one it cannot run.
  const names = ["TMPDIR", "TEMP", "TMP"];
  const before = names.map((name) => process.env[name]);
  const logged = t.mock.method(console, "error", () => {}).mock;
  for (const name of names) process.env[name] = path.join(root, "gone");
  try {
    assert.deepEqual([await patch({ letter: "Hello. I\u2019d led 70 people at Fernway." }), await patch({ question: "Why us?", answer: "I cut costs by 95% there." })], [200, 200]);
  } finally {
    names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
  }
  const { letter, letter_doubts: doubts, answers: [answer] } = loadKit("1", root);
  assert.deepEqual([letter, doubts, answer.answer, answer.doubts], ["Hello. I\u2019d led 70 people at Fernway.", [stays], "I cut costs by 95% there.", [goes]]);
  assert.equal(logged.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(logged.calls.map(({ arguments: said }) => said)), /Fernway|95/);
});

test("the least they would take is saved as they typed it, with one calm line that goes when they change it", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-least-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  writeFileSync(path.join(root, "config", "profile.yml"), 'compensation:\n  target_range: "€50,000"\n  currency: EUR\n  minimum: "€42,000"\n');
  const question = "What pay do you expect?";
  saveKit("1", { answers: [{ question, answer: "", options: [], needs_you: true }] }, root);
  const { PATCH } = await import("../../src/app/api/applications/[n]/route.ts");
  const typed = async (answer) => { await PATCH(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify({ question, answer }) }), { params: Promise.resolve({ n: "1" }) }); return loadKit("1", root).answers[0]; };
  const { answer, caution } = await typed("42.000 euros");
  assert.deepEqual([answer, caution], ["42.000 euros", "This is the least you would take. They will read it."]);
  const [again] = matchFields({ fields: [{ id: "1", type: "text", label: question }], kit: loadKit("1", root), profile: {} });
  assert.deepEqual([again.value, again.caution], [answer, caution], "the form says it too");
  assert.equal((await typed("50.000 euros")).caution, undefined);
});

test("what they typed is never cut: too much of it is refused with how much I can take", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-long-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const long = "word ".repeat(4_001), line = { section: "Experience", title: "Work", entry: long };
  const send = async (route, method, body) => {
    const res = await (await import(`../../src/app/api/${route}/route.ts`))[method](new Request("http://127.0.0.1/", { method, body: JSON.stringify(body) }));
    return [res.status, (await res.json()).error?.match(/I can take ([\d,]+) characters/)?.[1]];
  };
  writeFileSync(path.join(root, "data", "first-meeting.json"), JSON.stringify({ source: "x", cv: { markdown: "x" }, fixes: [] })); // a first meeting that is not over
  const rounds = `Coding, then system design. ${"They said more. ".repeat(400)}`.trim();
  assert.deepEqual(await send("interviews", "POST", { do: "correct", n: "1", told_rounds: rounds }), [200, undefined]);
  assert.equal(loadKit("1", root).told_rounds, rounds, "a long one is kept whole");
  for (const [route, method, body, most = "20,000"] of [
    ["interviews", "POST", { do: "correct", n: "1", told_rounds: long }],
    ["interviews", "POST", { do: "plan", n: "1", notes: long }],
    ["interviews", "POST", { do: "real", told: long.repeat(7) }, "120,000"],
    ["questions", "PUT", { n: "1", need: "Kafka", words: long }],
    ["you/add", "PUT", { entries: [line] }],
    ["you/note", "POST", { key: "rules", value: ["No night shifts", "no ".repeat(200)] }, "500"],
    ["you/work", "PATCH", { part: "Work Experience", title: "x", was: "x", text: long.repeat(4) }, "60,000"],
    ["start", "POST", { do: "fix", words: long }],
    ["start", "POST", { do: "cv", text: long.repeat(4) }, "60,000"],
    ["start", "POST", { do: "door", kind: "job", post: long.repeat(4) }, "60,000"],
    ["corrections", "POST", { kind: "not_real", company: "Mock Metals", line: long }, "200"],
    ["work", "POST", { kind: "letter", subject: "x", input: { wish: long.repeat(4) } }, "60,000"],
    ["work", "POST", { kind: "ask", subject: "x", input: { said: long } }],
  ]) assert.deepEqual(await send(route, method, body), [400, most], `${route} ${JSON.stringify(body).slice(0, 60)}`);
});

test("the same correction from two windows is told once, until it is in their CV", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-twice-"));
  const runs = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
  let started;
  t.after(async () => {
    // Windows removes no folder that a program still runs in, and the second correction starts one here.
    for (let left = 600; left && runs(started); left--) await sleep(50);
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, "data"));
  const file = path.join(root, "data", "first-meeting.json"), words = "I left Kite in June";
  const working = Object.fromEntries(["copy", "introduce"].map((step) => [step, { pid: process.pid, at: new Date().toISOString() }]));
  const after = async (fix) => {
    writeFileSync(file, JSON.stringify({ source: "x", cv: { markdown: "# CV -- Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 4, jobs: [], employer: null, pay: [3_000_000], questions: [] }, fixes: [fix], answers: {}, details: {}, working, problems: {} }));
    const res = await (await import("../../src/app/api/start/route.ts")).POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "fix", words }) }));
    return [res.status, JSON.parse(readFileSync(file, "utf8")).fixes.length];
  };
  assert.deepEqual(await after({ words }), [200, 1]);
  standIn(t, "signed out"); // told again once it is in their CV, it is new, and no real Claude may read it here. Without PATH it is still found where it is installed
  assert.deepEqual(await after({ words, on: "2026-12-24" }), [200, 2]);
  started = JSON.parse(readFileSync(file, "utf8")).working.introduce?.pid; // it is gone from there once it gave up, which can be before I look
  assert.notEqual(started, process.pid);
});

test("an answer on the introduction is kept with what I asked, in my own words and not as the page shows them", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-asked-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, "data"));
  const file = path.join(root, "data", "first-meeting.json"), asked = 'Is "Kite" the name of the company?';
  writeFileSync(file, JSON.stringify({ source: "x", cv: { markdown: "# CV -- Ira Sample", check: [asked] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 4, jobs: [], employer: null, pay: [3_000_000], questions: [] }, plan: { questions: [], limits: [] }, fixes: [], answers: {}, details: {}, working: {}, problems: {} }));
  const [{ GET, POST }] = [await import("../../src/app/api/start/route.ts")];
  const shown = (await (await GET()).json()).intro.unsure[0];
  assert.notEqual(shown, asked);
  const send = (answers) => POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "fix", answers }) }));
  assert.equal((await send([{ words: "a ".repeat(15_000), asked: shown }])).status, 400);
  const view = await (await send([{ words: "That is right.", asked: shown }])).json();
  const { fixes, working } = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual([view.intro.unsure, fixes[0].asked, Object.keys(working)], [[], [asked], []]);
});

test("the pay and the lowest go in one press, and what they say of a real job is kept with the meeting", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-pay-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10 }));
  process.env.CALLBACK_ROOT = root;
  mkdirSync(path.join(root, "data"));
  const file = path.join(root, "data", "first-meeting.json");
  writeFileSync(file, JSON.stringify({ source: "x", cv: { markdown: "# CV -- Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 4, jobs: [], employer: null, pay: [3_000_000] }, agreed: "x", fixes: [], answers: {}, details: {}, working: {}, problems: {}, posts: { j1: { id: "j1", ids: ["j1"], title: "AI Engineer", company: "Kite", words: "AI Engineer at Kite" } } }));
  const { POST } = await import("../../src/app/api/start/route.ts");
  const post = async (body) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body) })); return [res.status, JSON.parse(readFileSync(file, "utf8"))]; };
  const [status, { answers }] = await post({ do: "answer", id: "pay", picked: ["₹40 lakh fixed"], said: "", lowest: { picked: [], said: "34 LPA", from: null } });
  assert.deepEqual([status, answers.pay.picked, answers.lowest.said], [200, ["₹40 lakh fixed"], "34 LPA"]);
  const [crossed, after] = await post({ do: "answer", id: "pay", picked: ["₹40 lakh fixed"], said: "", lowest: { picked: [], said: "50 LPA" } });
  assert.deepEqual([crossed >= 400, after.answers.lowest.said], [true, "34 LPA"]);
  assert.ok((await post({ do: "answer", id: "pay", picked: [], said: "", lowest: { picked: [], said: "x".repeat(50_000) } }))[0] >= 400);
  // All rows of a page go together, each under the question as they saw it.
  const rows = (asked) => post({ do: "answer", rows: [{ id: "next:level", asked: "A step up, or the same level?", picked: ["A step up"], said: "", from: null }, { id: "next:companies", asked, picked: [], said: "Zerodha", from: null }] });
  const [refused, none] = await rows("Which company do you like?");
  assert.deepEqual([refused, none.answers["next:level"]], [409, undefined]);
  const [kept, page] = await rows("Is there a company you dream of?");
  assert.deepEqual([kept, page.answers["next:level"].picked, page.answers["next:companies"].said], [200, ["A step up"], "Zerodha"]);
  const [said, { posts }] = await post({ do: "post", id: "j1", want: false, why: "No startups" });
  assert.deepEqual([said, posts.j1.want, posts.j1.why], [200, false, "No startups"]);
});

test("what they promised is kept when they say that they sent the note it stands in, and Undo brings it back", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-promise-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const [what, at] = ["Send Ana the link to the map", new Date().toISOString()];
  saveKit("1", { promised: [{ what, by: null, on: "2026-03-02", done: null }], messages: [{ at, purpose: "thank_you", channel: "Email", subject: null, to: null, body: "Here is the map: https://map.example\n\nSam", keeps: [{ what, before: "Here is the map:", after: "Sam" }] }] }, root);
  const log = await import("../../src/app/api/followups/log/route.ts");
  const call = async (method, body) => (await log[method](new Request("http://127.0.0.1/", { method, body: JSON.stringify(body) }))).json();
  const done = () => Boolean(loadKit("1", root).promised[0].done);
  const { num } = await call("POST", { appNum: 1, company: "Kite", channel: "Email", n: "1", message: at });
  assert.equal(done(), true);
  assert.equal((await call("DELETE", { num, n: "1" })).ok, true);
  assert.equal(done(), false);
});
