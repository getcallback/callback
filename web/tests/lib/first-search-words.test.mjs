import assert from "node:assert/strict";
import { test } from "node:test";
import { behind, count, doing, here, holdOpen, isAhead, kept, notADay, place, progress, stepAt } from "../../src/components/start/looking.ts";

test("the line about the first search never says I am looking once it has stopped", () => {
  const look = { stage: "search", found: 0, missed: false, chosen: 0, read: 0, good: 0, best: [], boards: null, now: null, quiet: 0, preparing: [], stopped: null };
  assert.match(progress(look), /^I have started looking/);
  assert.match(progress({ ...look, stopped: { limit: false, message: "x" } }), /stopped early/);
  assert.equal(progress({ ...look, stopped: { limit: true, message: "Used up." } }), "Used up.");
});

test("when I stop, that my work is saved is said once", () => {
  assert.equal(kept("What I found so far", { limit: false, message: "It stopped before the end. What I finished is saved, so try again." }), null);
  assert.equal(kept("What I found so far", { limit: false, message: "Claude stopped before it finished. Try again." }), "What I found so far is saved, and I continue from there.");
  assert.equal(kept("What I have so far", { limit: false, final: true, message: "The post is gone." }), "What I have so far is saved.");
});

test("while they answer, the first search is one calm line, and the waiting screen says what I am on", () => {
  const look = { stage: "search", found: 604, chosen: 16, read: 0, good: 0, best: [], boards: { done: 12, all: 41, seen: 5210, mb: 46 }, now: null, quiet: 0, preparing: [], stopped: null };
  const now = { company: "Lumen Labs", title: "Speech Scientist" };
  assert.equal(progress(look), "I have started looking. I am going through employers’ own job boards.");
  assert.equal(progress({ ...look, stage: "read", read: 9, good: 2, now }), "I have started looking. I have read 9 posts so far, and 2 look worth your time.");
  assert.equal(progress({ ...look, stage: "read", now }), "I have started looking. I found 604 jobs that fit by title and place, and I am reading the best of them.", "a zero is no progress");
  assert.equal(progress({ ...look, stage: "found", found: 0 }), "I have started looking. I found no job yet that fits by title and place. I look further when you are done here.");
  assert.match(doing(look), /checked 12 of 41 job boards, with 5,210 jobs of every kind.*46 MB of it is here/);
  assert.match(doing({ ...look, boards: { ...look.boards, seen: 0 } }), /checked 12 of 41 job boards\. The biggest/, "no jobs yet is nothing to tell");
  assert.match(doing({ ...look, boards: { ...look.boards, done: 41 } }), /41 of 41 .* Now I am picking out the ones that fit/);
  assert.equal(doing({ ...look, stage: "read", now }), "I am reading Speech Scientist at Lumen Labs now.");
  assert.equal(doing({ ...look, stage: "research", read: 16, good: 2, now }), "I am reading what the web says about Lumen Labs.");
  assert.deepEqual([0, 19, 45, 60, 80].map((quiet) => doing({ ...look, stage: "choose", quiet })), ["", "", "This one takes longer: 40 seconds so far.", "This one takes longer: 1 minute so far.", "This one takes longer: 1 minute and 20 seconds so far."]);
});

const ask = (...ids) => ids.map((id) => ({ id: id.replace(/[?!]/, ""), known: id.endsWith("?"), answered: id.endsWith("!"), follows: id.includes("+") }));
const row = (id, page, more = {}) => ({ id, page: { id: page }, ...more });

test("which page this is goes up by one with each answer, whatever falls away or comes up", () => {
  const next = [row("next:size", "next"), row("next:matters", "next")];
  const at = (open, waiting, ...ids) => place([...ask(...ids), ...next], open, waiting);
  assert.deepEqual([at("introduction", 2, "work", "where", "pay", "never"), at("work", 2, "work", "where", "pay", "never"), at("where", 2, "work!", "where", "pay", "never"), at("next", 2, "work!", "where!", "pay!", "never!")], ["1 of 9", "2 of 9", "3 of 9", "6 of 9"], "rows of one page are one page");
  assert.deepEqual([at("where+", 2, "work!", "where!", "where+", "pay", "never"), at("pay", 2, "work!", "where!", "where+!", "pay", "never")], ["4 of 10", "5 of 10"], "a second question is a page too");
  assert.equal(at("never", 2, "work!", "where?", "pay?", "never"), "3 of 7", "what I know already makes it shorter, and skips no number");
  assert.equal(at("where", 2, "work!", "where!", "pay!", "never"), "3 of 9", "one they went back to stands where it stood");
  assert.deepEqual([place([row("lead:ai", "leads"), ...ask("work!", "where!", "pay")], "leads", 0), behind([row("lead:ai", "leads"), ...ask("work!", "where!", "pay")], "leads")], ["4 of 6", ["work", "where"]], "what I read elsewhere came late, and Back leads to the page before it");
  const lowest = (pay) => [...ask("work!", pay), { id: "lowest", within: "pay", known: false, answered: false }];
  assert.deepEqual([place(lowest("pay"), "pay", 0), place(lowest("pay?"), "lowest", 0)], ["3 of 4", "3 of 4"], "the lowest pay has a page of its own only when I know the pay");
  const done = [...ask("work!", "where!", "pay!", "never!"), row("next:size", "next", { answered: true })];
  assert.deepEqual([place(done, "plan", 2), place([...done, ...ask("you:drains")], "you:drains", 0), place([...done, ...ask("you:drains!")], "plan", 0)], ["", "7 of 8", "8 of 8"], "the last page has no number while another one can still come");
});

test("nothing that arrives takes away a box with words in it, and everything else is new at once", () => {
  const q = (id, ask, more = {}) => ({ id, ask, known: false, answered: false, options: [], ...more });
  const view = (...questions) => ({ moment: "talk", questions });
  const ids = (next) => next.questions.map(({ id, ask }) => `${id} ${ask}`);
  const before = view(q("work", "W"), q("where+", "Nice how?"), q("lowest", "L", { within: "pay" }), q("you:drains", "Old"));
  const after = view(q("work", "W", { answered: true }), q("lowest", "L", { within: "pay", known: true, answered: true }), q("you:drains", "New"));
  assert.deepEqual(ids(holdOpen(before, after, [])), ["work W", "lowest L", "you:drains New"]);
  const held = holdOpen(before, after, ["work", "where+", "lowest", "you:drains"]);
  assert.deepEqual([ids(held), held.questions[0].answered, held.questions[2].known], [["work W", "where+ Nice how?", "lowest L", "you:drains Old"], true, false]);
  assert.equal(holdOpen(before, { moment: "job", questions: [] }, ["work"]).questions.length, 0, "with the first job the talk is over");
});

test("the quick questions count themselves, without what asks more about one of them", () => {
  assert.deepEqual(["a", "b", "b+", "c"].map((id) => count(ask("a", "b", "b+", "c"), id)), ["1 of 3", "2 of 3", null, "3 of 3"]);
});

test("a pay is no day to start", () => {
  for (const said of ["48 lakh fixed", "48 LPA", "€95,000", "95k"]) assert.match(notADay(said), /reads like pay/, said);
  for (const said of ["June 2027", "in 3 weeks", "2 months", "after my exam on 15 June", "60", "15/6/2027", "now"]) assert.equal(notADay(said), "", said);
});

test("the step before is still there to go back to, and one that is gone leads to where the meeting is", () => {
  const talk = { moment: "talk", questions: [{ id: "work", answered: true }, { id: "where", answered: false }, { id: "pay", answered: false }] };
  const plan = { moment: "plan", questions: talk.questions.map((q) => ({ ...q, answered: true })) };
  assert.deepEqual([{ moment: "cv" }, { ...talk, moment: "reading" }, talk, plan].map(here), ["file", "reading", "where", "plan"]);
  for (const step of ["work", "pay", "introduction", "file", "tell"]) assert.equal(stepAt(talk, step), step);
  assert.deepEqual([stepAt(talk, "pay+"), stepAt(talk, "reading")], ["where", "where"]);
  const page = { moment: "talk", questions: [{ id: "next:level", page: { id: "next" }, answered: false }] };
  assert.deepEqual([here(page), stepAt(page, "next")], ["next", "next"], "small questions share a page");
  assert.equal(stepAt(talk, "plan"), "plan", "what they fill in on the last page can lead to one more question, and that waits until they are done there");
  assert.deepEqual([stepAt(plan, "pay"), stepAt(plan, "plan")], ["pay", "plan"], "from the last page Back goes to the last question");
  assert.equal(stepAt({ moment: "cv" }, "paste"), "paste");
  assert.deepEqual([stepAt({ moment: "cv" }, "interview"), stepAt({ ...talk, door: { kind: "job", n: null } }, "job")], ["interview", "job"], "what they come with is asked before the CV, and a job once more when I could not read it");
  const set = { ...talk, moment: "introduction", door: { kind: "interview", n: "1" } };
  assert.deepEqual([here(set), stepAt(set, "introduction"), here({ ...set, moment: "talk" }), stepAt(set, "interview")], ["door", "introduction", here(talk), "door"], "an interview goes first until they begin with the rest");
  assert.equal(here({ ...set, door: { kind: "interview", n: null, problem: null } }), "introduction", "one I cannot set up without a country waits");
  assert.equal(stepAt({ ...talk, moment: "introduction" }, "work"), "introduction", "a new CV has to be agreed to first");
  assert.equal(stepAt({ ...plan, moment: "job" }, "file"), "job", "with the first job the meeting is over");
});

test("an interview is ahead until its hour is over, and without an hour until its day is", () => {
  const now = new Date("2026-12-29T15:10:00");
  assert.deepEqual([["2026-12-29", "16:00"], ["2026-12-29", "15:00"], ["2026-12-29", null], ["2026-12-30", "09:00"]].map(([on, time]) => isAhead({ on, time }, now)), [true, true, true, true], "one that goes on now is not over");
  assert.deepEqual([["2026-12-29", "00:05"], ["2026-12-28", null], [null, null]].map(([on, time]) => isAhead({ on, time }, now)), [false, false, false]);
});
