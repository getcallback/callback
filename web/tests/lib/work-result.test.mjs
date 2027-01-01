import assert from "node:assert/strict";
import { test } from "node:test";
import { brokeOff, firstsWords, isAt, isLook, isMaking, nameOf, newsIn, resultOf, stoppedFor, waitsToLook, worthSaying } from "../../src/lib/work-result.mjs";

const now = Date.parse("2026-12-24T12:00Z");
const done = (kind, over = {}) => ({ id: `${kind}--x`, kind, subject: "7", label: "Lumen Labs: work", status: "done", endedAt: "2026-12-24T10:00:00Z", ...over });

test("what I finished for them is news until they open it, and what I did by myself never is", () => {
  const added = done("add", { result: { job: "abc" } });
  const plan = done("test", { endedAt: "2026-12-24T11:00:00Z" });
  const news = newsIn([added, plan, done("message"), done("cv", { subject: "0123456789ab", input: { auto: true } }), done("research", { status: "running" }), done("evaluate", { endedAt: "2026-12-01T10:00:00Z", result: { report: "3" } })], now);
  assert.deepEqual(news.map(({ say, href }) => [say, href]), [["The plan for the test from Lumen Labs is ready.", "/applications/7"], ["I read the job you added.", "/jobs?job=abc"]]);
  const weighed = (result) => newsIn([done("evaluate", { result: { report: "3", ...result } })], now)[0].say;
  assert.deepEqual([weighed({ score: 4.2, was: 3.8 }), weighed({ score: 4, was: 4 }), weighed({ score: 4.2, was: null })], ["I weighed the job at Lumen Labs again, and it went from 3.8 to 4.2.", "I weighed the job at Lumen Labs again, and it stays at 4.0.", "I studied the job at Lumen Labs."]);
  assert.equal(newsIn([{ ...added, result: { job: "abc", name: "ML Engineer at Lumen Labs" } }], now)[0].say, "I read the job you added: ML Engineer at Lumen Labs.");
  assert.match(newsIn([done("cv", { subject: "0123456789ab", result: { kept: true } })], now)[0].say, /did not read better, so the one you had stays/);
  const [none, some] = [[], [{}]].map((lines) => newsIn([done("lines", { result: { lines } })], now)[0]);
  assert.deepEqual([/no new line/.test(none.say), some.href], [true, "/you/talk"]);
  const alert = (result) => { const [{ say, href }] = newsIn([done("alert", { subject: "0123456789ab", result })], now); return [say, href]; };
  assert.deepEqual(alert({ jobs: 9, added: 2 }), ["I read your job alert. It names 9 jobs, and 2 are new on your list.", "/jobs/alerts"]);
  assert.match(alert({ jobs: 0, added: 0 })[0], /found no jobs in it/);
  const saved = (result) => newsIn([done("mail", { subject: "folder", label: "Read the emails you saved", result })], now).map(({ say, href }) => [say, href]);
  assert.deepEqual([saved({ read: 3, asks: 0 }), saved({}), saved({ read: 3, asks: 2 })], [[], [], [["2 emails you saved wait for you to say where they belong.", "/settings#emails"]]], "what I read in their folder is news only when it needs them");
  const mine = (result) => newsIn([done("prepare", { label: "Lumen Labs: application", input: { auto: true }, result: { report: "3", ...result } })], now).map(({ say, why, href }) => [say, why, href]);
  assert.deepEqual([mine({}), mine({ stopped: true }), mine({ stopped: true, why: "They want ten years." })], [[], [], [["I looked closer at Lumen Labs, and it is no clear yes any more.", "They want ten years.", "/applications/3"]]], "an application I stopped by myself is news when Today had called the job a good one");
  assert.deepEqual(newsIn([added, { ...plan, seen: true }], now).map(({ key }) => key), ["add--x"]);
});

test("a note to a friend opens on You and is no news, because Today has a step for it", () => {
  const note = done("ask", { subject: "Noor Ashby", label: "A note to Noor Ashby", result: { friend: "Noor Ashby" } });
  assert.deepEqual([resultOf(note)[0], newsIn([note], now)], ["/you#people", []]);
  assert.equal(resultOf(done("ask", { result: { company: "Kite" } }))[0], "/companies?company=Kite");
});

test("I am looking for jobs while a look waits or runs, and not once it is done", () => {
  assert.deepEqual([["morning", "running"], ["first", "queued"], ["find", "done"], ["prepare", "running"]].map(([kind, status]) => isLook({ kind, status })), [true, true, false, false]);
  assert.deepEqual([["find", "waiting"], ["morning", "waiting"], ["find", "running"], ["prepare", "waiting"]].map(([kind, status]) => waitsToLook({ kind, status })), [true, true, false, false], "the first look is a find, and it waits for Claude too");
});

test("the day is not over while an application is being made, also while it waits for Claude", () => {
  assert.deepEqual([["prepare", "running"], ["prepare", "waiting"], ["letter", "queued"], ["prepare", "done"], ["find", "running"]].map(([kind, status]) => isMaking({ kind, status })), [true, true, true, false, false]);
});

test("they have opened it once they are on its page", () => {
  assert.equal(isAt("/jobs?job=abc", "/jobs", new URLSearchParams("job=abc&place=new")), true);
  assert.equal(isAt("/jobs?job=abc", "/jobs", new URLSearchParams("job=other")), false);
  assert.equal(isAt("/applications/7", "/applications", new URLSearchParams()), false);
  assert.equal(isAt("/settings#emails", "/settings", new URLSearchParams()), true, "a part of a page is on that page");
});

test("work has one name everywhere, and my own filing is said only when it fails", () => {
  assert.equal(nameOf({ kind: "prepare", label: "Lumen Labs: application" }), "Getting Lumen Labs ready");
  assert.equal(nameOf({ kind: "cv", label: "Lumen Labs: CV" }), "Lumen Labs: CV");
  assert.deepEqual([nameOf({ kind: "prepare", label: "?: application" }), nameOf({ kind: "people", label: "?: who to write to" }), newsIn([done("research", { label: "?" })], now)[0].say], ["Getting an application ready", "Company not named: who to write to", "I read about the company."], "a post does not always name the employer");
  const work = [{ kind: "outcome", status: "running" }, { kind: "outcome", status: "failed" }, { kind: "cv", status: "running" }];
  assert.deepEqual(worthSaying([...work, { kind: "links", status: "running" }]), work.slice(1));
  assert.deepEqual(brokeOff([...work, { kind: "cv", status: "failed", stopped: true }]), [work[1]], "what they stopped themselves is no news to them");
});

test("a job whose preparation stopped stands on Today once", () => {
  const broke = [{ kind: "research", label: "Orrery" }, { kind: "prepare", label: "Orrery: application" }];
  assert.equal(stoppedFor({ kind: "looked", company: "Orrery" }, broke), broke[1]);
  assert.equal(stoppedFor({ kind: "interview", company: "Orrery" }, broke), undefined, "an interview there is about another job");
});

test("before the first application is there, its page counts right and never says I am at it while I wait for Claude", () => {
  const [kite, sol] = ["Kite", "Sol"].map((company) => ({ company, status: "running" }));
  assert.deepEqual(firstsWords([kite]), { title: "I am getting your first application ready.", why: "Kite. It is here once its CV and letter are done." });
  assert.deepEqual(firstsWords([kite, { ...sol, status: "waiting", error: "x" }]), { title: "I am getting your first applications ready.", why: "Kite, Sol. Each one is here once its CV and letter are done." });
  assert.deepEqual(firstsWords([{ ...kite, status: "waiting", error: "Your Claude plan is used up until 6 pm." }]), { title: "Your first application waits for Claude.", why: "Your Claude plan is used up until 6 pm. I continue by myself when it is back." });
});

test("a look in their Gmail that broke off comes again by itself, and is said only when the connection is gone", () => {
  const look = { kind: "gmail", status: "failed" };
  assert.deepEqual([brokeOff([look]).length, brokeOff([{ ...look, final: true }]).length, brokeOff([{ kind: "read", status: "failed" }]).length], [0, 1, 1]);
});
