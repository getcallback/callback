import assert from "node:assert/strict";
import { test } from "node:test";
import { count, doing, progress } from "../../src/components/start/looking.ts";

test("the line about the first search never says I am looking once it has stopped", () => {
  const look = { stage: "search", found: 0, chosen: 0, read: 0, good: 0, best: [], boards: null, now: null, quiet: 0, preparing: [], stopped: null };
  assert.match(progress(look), /^I have started looking/);
  assert.match(progress({ ...look, stopped: { limit: false, message: "x" } }), /stopped early/);
  assert.equal(progress({ ...look, stopped: { limit: true, message: "Used up." } }), "Used up.");
});

test("the line about the first search has something new to say as the search moves, and says so when nothing does", () => {
  const look = { stage: "search", found: 604, chosen: 16, read: 0, good: 0, best: [], boards: { done: 12, all: 41, seen: 5210, mb: 46 }, now: null, quiet: 0, preparing: [], stopped: null };
  const now = { company: "Lumen Labs", title: "Speech Scientist" };
  assert.match(progress(look), /checked 12 of 41 job boards, with 5,210 jobs of every kind.*46 MB of it is here/);
  assert.match(progress({ ...look, boards: { ...look.boards, done: 41 } }), /41 of 41 .* Now I am picking out the ones that fit/);
  assert.match(progress({ ...look, stage: "read", now }), /chose 16 to read\. I am reading Speech Scientist at Lumen Labs now/);
  assert.match(progress({ ...look, stage: "research", read: 16, good: 2, now }), /2 look worth your time\. I am reading what the web says about Lumen Labs/);
  assert.deepEqual([0, 19, 45, 60, 80].map((quiet) => doing({ ...look, stage: "choose", quiet })), ["", "", "This one takes longer: 40 seconds so far.", "This one takes longer: 1 minute so far.", "This one takes longer: 1 minute and 20 seconds so far."]);
});

test("the count of the first questions goes up by one, and holds only what I really ask", () => {
  const ask = (...ids) => ids.map((id) => ({ id: id.replace("?", ""), known: id.endsWith("?"), follows: id.endsWith("+") }));
  const counts = (questions) => questions.filter((q) => !q.known).map((q) => count(questions, q.id));
  assert.equal(count(ask("work", "where", "own1", "pay", "lowest", "never"), "where"), "2 of 6");
  assert.deepEqual(counts(ask("work", "where", "permit:India?", "own1", "pay", "lowest", "never")).slice(2), ["3 of 6", "4 of 6", "5 of 6", "6 of 6"], "nobody is asked whether they may work at home");
  assert.deepEqual(counts(ask("work", "where", "where+", "permit:Germany", "own1", "pay?", "never")), ["1 of 4", "2 of 4", null, null, "3 of 4", "4 of 4"]);
});
