import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { acquireDirLock } from "../../../engine/lib/dir-lock.mjs";
import { saveKit } from "../../../agent/kits.mjs";
import { addTest, sentTest } from "../../../agent/test-task.mjs";
import { change, finish, freshTurn, loadSession, nextQuestion, removeSession, saveAnswer, startPractice, startReal } from "../../../agent/interview.mjs";

const root = mkdtempSync(join(tmpdir(), "co-interviews-"));
Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: fileURLToPath(new URL("../../..", import.meta.url)) });
test.after(() => rmSync(root, { recursive: true, force: true }));
const question = (words) => freshTurn({ question: words, tests: "t", follow_up: false });

test("what a second window sends is never saved as the answer to the next question", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  const send = async (body) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "answer", ...body }) }), { params: Promise.resolve({ id }) }); return [res.status, (await res.json()).error]; };
  await change(id, () => ({ turns: [question("What did you build?")] }), root);
  await saveAnswer(id, { text: "From the first window." }, root);
  await change(id, ({ turns }) => ({ turns: [{ ...turns[0], feedback: { score: 3 } }], next: { question: "What broke first?" } }), root);
  const [status, error] = await send({ at: 0, text: "From the second window." });
  assert.deepEqual([status, /another window\. What you wrote is still in the box/.test(error)], [409, true]);
  await nextQuestion(id, root);
  assert.equal((await send({ at: 0, text: "From the second window." }))[0], 409);
  assert.equal(loadSession(id, root).turns[1].answer, null);
  assert.deepEqual(await send({ at: 1, text: " " }), [400, "Say or type an answer first."], "the question that is open takes an answer");
  await finish(id, root);
  assert.match((await send({ at: 1, text: "From the second window." }))[1], /finished in another window\. What you wrote/);
});

test("in a folder that cannot be written an answer is refused with the reason, and trying their code goes on", { skip: process.platform === "win32" || process.getuid() === 0 }, async (t) => {
  const [{ proxy }, { POST }, { NextRequest }] = await Promise.all([import("@/proxy.ts"), import("@/app/api/interviews/[id]/route.ts"), import("next/server.js")]);
  const { id } = startPractice({ round: "coding" }, root);
  await change(id, () => ({ turns: [question("Double it.")] }), root);
  const send = async (body) => {
    const asked = new NextRequest(`http://127.0.0.1:3100/api/interviews/${id}`, { method: "POST", headers: { host: "127.0.0.1:3100" }, body: JSON.stringify(body) });
    const guard = proxy(asked);
    const res = guard.headers.has("x-middleware-next") ? await POST(asked, { params: Promise.resolve({ id }) }) : guard;
    return [res.status, (await res.json()).error];
  };
  chmodSync(join(root, "data"), 0o500);
  t.after(() => chmodSync(join(root, "data"), 0o700));
  const [status, why] = await send({ do: "answer", at: 0, text: "Two times n." });
  assert.deepEqual([status, /does not let me write in .*, so I did not save that/.test(why)], [507, true]);
  assert.equal(loadSession(id, root).turns[0].answer, null);
  assert.deepEqual(await send({ do: "run", code: { language: "Python", text: "print(2)" } }), [400, "I cannot run this one in Python."], "nothing of a try is saved, so it is only this problem that has no tests");
});

test("a window that is behind goes to the question that is open, or to how they did", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  const press = async (what) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: what }) }), { params: Promise.resolve({ id }) }); return (await res.json()).session; };
  await change(id, () => ({ turns: [{ ...question("What did you build?"), answer: "A search.", feedback: { score: 3 } }, question("What broke first?")] }), root);
  for (const what of ["next", "again"]) assert.deepEqual((await press(what)).turns.map((turn) => turn.question), ["What did you build?", "What broke first?"]);
  await finish(id, root);
  assert.ok((await press("next")).ended);
});

test("a practice that is over and that nobody has read is not called weak", async () => {
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  const { id } = startPractice({ round: "depth" }, root);
  await change(id, () => ({ straight: true, turns: [{ ...question("Why?"), answer: "Because." }] }), root);
  await finish(id, root);
  const row = async () => { const { ended, done } = (await readInterviews()).past.find((entry) => entry.id === id); return [ended === new Date().toLocaleDateString("en-CA"), done]; };
  assert.deepEqual(await row(), [true, false]);
  await change(id, ({ turns }) => ({ turns: [{ ...turns[0], feedback: { score: 3 } }] }), root);
  assert.deepEqual(await row(), [true, true]);
});

test("a second try at a question is one more try, not one more answer", async () => {
  const { id } = startPractice({ round: "manager" }, root);
  const answered = { ...question("Why this job?"), answer: "Because." };
  await change(id, () => ({ turns: [answered, { ...answered, again: true }, question("What broke first?")] }), root);
  // A page reads the list once, so this is a page of its own.
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  assert.equal((await readInterviews()).past.find((entry) => entry.id === id).answers, 1);
});

test("a practice deleted in another window while this one saves is said to be deleted", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  // The save waits for this lock, and the practice goes meanwhile.
  const lock = await acquireDirLock(join(root, "data", "interviews", `${id}.json.lock`), { timeoutMs: 1_000, retryMs: 20, staleMs: 30_000 });
  const saving = POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "pace", straight: true }) }), { params: Promise.resolve({ id }) });
  await wait(200);
  removeSession(id, root);
  lock.release();
  const res = await saving;
  assert.deepEqual([res.status, (await res.json()).error], [404, "This one was deleted."]);
});

test("a test that is sent in, or past its day, is not coming up", async () => {
  mkdirSync(join(root, "data"), { recursive: true });
  const row = (n) => `| ${n} | 2026-02-02 | Fixture ${n} | Engineer | 4.2/5 | Assessment | ✅ | [00${n}](../reports/00${n}-x.md) | |`;
  writeFileSync(join(root, "data", "applications.md"), ["| # | Date | Company | Role | Score | Status | PDF | Report | Notes |", "|---|---|---|---|---|---|---|---|---|", row(1), row(2), row(3), ""].join("\n"));
  const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
  for (const [n, days] of [["1", 3], ["2", 3], ["3", -9]]) {
    saveKit(n, { company: `Fixture ${n}`, title: "Engineer" }, root);
    await addTest(n, { what: "Build a small search box.", hand_in: null, on: null, at: null, starts: inDays(days) }, root);
  }
  await sentTest("2", root);
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  assert.deepEqual((await readInterviews()).jobs.map(({ n, booked }) => [n, booked]).sort(), [["1", true], ["2", false], ["3", false]]);
});

test("the page of an interview has the talk, what to say about pay and what to ask, and never what they earn or the least they would take", async () => {
  const { GET } = await import("@/app/api/interviews/route.ts");
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "profile.yml"), "compensation:\n  target_range: \"$150,000 to $170,000\"\n  minimum: \"$137,000\"\n  current: \"$121,000\"\n");
  // Long over, so no practice is planned for it.
  const talk = { on: "2026-02-03", at: "15:00", starts: "2026-02-03T09:30:00.000Z", there: null, minutes: 45, link: "https://meet.example.com/a", round_name: "Hiring manager", with: ["Tomas Reyes"], notes: [] };
  saveKit("2", { interview_on: talk.on, interview: talk }, root);
  const ask = async () => (await GET(new Request("http://127.0.0.1/api/interviews?job=2"))).json();
  const { meeting, pay, asks, plan } = await ask();
  assert.deepEqual([meeting.link, meeting.with, meeting.minutes, plan], ["https://meet.example.com/a", ["Tomas Reyes"], 45, null]);
  assert.ok(pay.say && pay.now && asks.length);
  assert.doesNotMatch(JSON.stringify({ pay, asks, meeting }), /137|121/);
  saveKit("2", { interview: { ...talk, off: true } }, root);
  assert.equal((await ask()).meeting, null, "they called it off");
});

test("an interview of today is coming up until they tell me how it went", async () => {
  const today = new Date().toLocaleDateString("en-CA");
  writeFileSync(join(root, "data", "applications.md"), ["| # | Date | Company | Role | Score | Status | PDF | Report | Notes |", "|---|---|---|---|---|---|---|---|---|", "| 9 | 2026-02-02 | Fixture 9 | Engineer | 4.2/5 | Interview | ✅ | [009](../reports/009-x.md) | |", ""].join("\n"));
  saveKit("9", { company: "Fixture 9", title: "Engineer", interview_on: today, interview: { round: "coding", on: today, at: "10:00", starts: `${today}T10:00:00.000Z` } }, root);
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  const row = async () => (await readInterviews()).jobs.map(({ booked, date, met }) => [booked, date, met]);
  assert.deepEqual(await row(), [[true, today, today]]);
  startReal({ n: "9", round: "coding", date: today, told: "They asked how I would test it." }, root);
  assert.deepEqual(await row(), [[false, null, today]]);
});
