import assert from "node:assert/strict";
import { test } from "node:test";
import { count, doing, here, kept, notADay, place, progress, stepAt } from "../../src/components/start/looking.ts";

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

const ask = (...ids) => ids.map((id) => ({ id: id.replace("?", ""), known: id.endsWith("?"), follows: id.endsWith("+") }));

test("the count of the first meeting goes up by one, and after its last number there is nothing more to answer", () => {
  const places = (questions) => ["introduction", ...questions.filter((q) => !q.known).map((q) => q.id), "plan"].map((step) => place(questions, step));
  assert.deepEqual(places(ask("work", "where", "pay", "lowest", "start")), ["1 of 7", "2 of 7", "3 of 7", "4 of 7", "5 of 7", "6 of 7", "7 of 7"], "how I introduce them and the page to check are steps too");
  assert.deepEqual(places(ask("work", "where", "permit:India?", "pay?", "start")), ["1 of 5", "2 of 5", "3 of 5", "4 of 5", "5 of 5"], "nobody is asked what I know");
  assert.deepEqual([place(ask("work", "where"), "where"), place(ask("work", "where", "where+", "permit:Germany"), "where+")], ["3 of 4", "4 of 6"], "what comes with an answer is counted once it is there");
  assert.equal(place(ask("work", "pay?"), "pay"), "3 of 4", "one they went back to counts while it is open");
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
  assert.equal(stepAt(talk, "plan"), "plan", "what they fill in on the last page can lead to one more question, and that waits until they are done there");
  assert.deepEqual([stepAt(plan, "pay"), stepAt(plan, "plan")], ["pay", "plan"], "from the last page Back goes to the last question");
  assert.equal(stepAt({ moment: "cv" }, "paste"), "paste");
  assert.equal(stepAt({ ...talk, moment: "introduction" }, "work"), "introduction", "a new CV has to be agreed to first");
  assert.equal(stepAt({ ...plan, moment: "job" }, "file"), "job", "with the first job the meeting is over");
});
