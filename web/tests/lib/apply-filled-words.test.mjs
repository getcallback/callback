import assert from "node:assert/strict";
import { test } from "node:test";
import { filledWords } from "../../src/lib/apply/filled-words.mjs";

const form = { shown: true, notes: [], cv: { state: "attached" }, questions: [] };

test("the page says that the rest is filled in only when something is", () => {
  assert.equal(filledWords({ ...form, shown: false, cv: { state: "refused" } }, 0, 3).heading, "Nothing went into the form");
  assert.match(filledWords({ ...form, shown: false }, 2, 1).text, /^The rest is filled in\./);
});

test("a form that waits for something of theirs says so beside Submit", () => {
  assert.match(filledWords(form, 4, 1).text, /^Do what is below in the form too\. .*Submit/);
  assert.doesNotMatch(filledWords(form, 4, 0).text, /below/);
});
