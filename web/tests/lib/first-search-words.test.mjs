import assert from "node:assert/strict";
import { test } from "node:test";
import { count, doing, here, kept, progress, stepAt } from "../../src/components/start/looking.ts";

test("the line about the first search never says I am looking once it has stopped", () => {
  const look = { stage: "search", found: 0, missed: false, chosen: 0, read: 0, good: 0, best: [], boards: null, now: null, quiet: 0, preparing: [], stopped: null };
  assert.match(progress(look), /^I have started looking/);
  assert.match(progress({ ...look, stopped: { limit: false, message: "x" } }), /stopped early/);
  assert.equal(progress({ ...look, stopped: { limit: true, message: "Used up." } }), "Used up.");
});

test("when I stop, that my work is saved is said once", () => {
  assert.equal(kept("What I found so far", { limit: false, message: "It stopped before the end. What I finished is saved, so try again." }), null);
  assert.equal(kept("What I found so far", { limit: false, message: "Claude stopped before it finished. Try again." }), "What I found so far is saved, and I go on from there.");
  assert.equal(kept("What I have so far", { limit: false, final: true, message: "The post is gone." }), "What I have so far is saved.");
});

test("while they answer, the first search is one calm line, and the waiting screen says what I am on", () => {
  const look = { stage: "search", found: 604, chosen: 16, read: 0, good: 0, best: [], boards: { done: 12, all: 41, seen: 5210, mb: 46 }, now: null, quiet: 0, preparing: [], stopped: null };
  const now = { company: "Lumen Labs", title: "Speech Scientist" };
  assert.equal(progress(look), "I have started looking. I am going through employers’ own job boards.");
  assert.equal(progress({ ...look, stage: "read", read: 9, good: 2, now }), "I have started looking. I have read 9 posts so far, and 2 look worth your time.");
  assert.equal(progress({ ...look, stage: "read", now }), "I have started looking. I found 604 openings that fit by title and place, and I am reading the best of them.", "a zero is no progress");
  assert.equal(progress({ ...look, stage: "found", found: 0 }), "I have started looking. I found no opening yet that fits by title and place. I look further when you are done here.");
  assert.match(doing(look), /checked 12 of 41 job boards, with 5,210 jobs of every kind.*46 MB of it is here/);
  assert.match(doing({ ...look, boards: { ...look.boards, done: 41 } }), /41 of 41 .* Now I am picking out the ones that fit/);
  assert.equal(doing({ ...look, stage: "read", now }), "I am reading Speech Scientist at Lumen Labs now.");
  assert.equal(doing({ ...look, stage: "research", read: 16, good: 2, now }), "I am reading what the web says about Lumen Labs.");
  assert.deepEqual([0, 19, 45, 60, 80].map((quiet) => doing({ ...look, stage: "choose", quiet })), ["", "", "This one takes longer: 40 seconds so far.", "This one takes longer: 1 minute so far.", "This one takes longer: 1 minute and 20 seconds so far."]);
});

test("the count of the first questions goes up by one, and holds only what I really ask", () => {
  const ask = (...ids) => ids.map((id) => ({ id: id.replace("?", ""), known: id.endsWith("?"), follows: id.endsWith("+") }));
  const counts = (questions) => questions.filter((q) => !q.known).map((q) => count(questions, q.id));
  assert.equal(count(ask("work", "where", "own1", "pay", "lowest", "never"), "where"), "2 of 5");
  assert.deepEqual(counts(ask("work", "where", "permit:India?", "own1", "pay", "never")).slice(2), ["3 of 5", "4 of 5", "5 of 5"], "nobody is asked whether they may work at home");
  assert.deepEqual(["pay", "never"].map((id) => [ask("work", "where", "own1", "pay", "lowest", "never"), ask("work", "where", "own1", "pay", "never")].map((questions) => count(questions, id))), [["4 of 5", "4 of 5"], ["5 of 5", "5 of 5"]], "the lowest is only asked with a pay to ask for, and the total does not change when they skip that");
  assert.deepEqual(counts(ask("work", "where", "where+", "permit:Germany", "own1", "pay?", "never")), ["1 of 4", "2 of 4", null, null, "3 of 4", "4 of 4"]);
});

test("the step before is still there to go back to, and one that is gone leads to where the meeting is", () => {
  const talk = { moment: "talk", questions: [{ id: "work", answered: true }, { id: "where", answered: false }, { id: "pay", answered: false }] };
  const plan = { moment: "plan", questions: talk.questions.map((q) => ({ ...q, answered: true })) };
  assert.deepEqual([{ moment: "cv" }, { ...talk, moment: "reading" }, talk, plan].map(here), ["file", "reading", "where", "plan"]);
  for (const step of ["work", "pay", "introduction", "file", "tell"]) assert.equal(stepAt(talk, step), step);
  assert.deepEqual([stepAt(talk, "plan"), stepAt(talk, "pay+"), stepAt(talk, "reading")], ["where", "where", "where"]);
  assert.deepEqual([stepAt(plan, "pay"), stepAt(plan, "plan")], ["pay", "plan"], "from the last page Back goes to the last question");
  assert.equal(stepAt({ moment: "cv" }, "paste"), "paste");
  assert.equal(stepAt({ ...talk, moment: "introduction" }, "work"), "introduction", "a new CV has to be agreed to first");
  assert.equal(stepAt({ ...plan, moment: "job" }, "file"), "job", "with the first job the meeting is over");
});
