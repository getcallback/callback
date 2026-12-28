import assert from "node:assert/strict";
import { test } from "node:test";
import { foundFor } from "../../src/lib/calls.mjs";

const all = [{ company: "Oakline Health", title: "AI Engineer" }, { company: "Saltmarsh", title: "Data Engineer" }, { company: "The Oak Works", title: "Backend Engineer" }, { company: "Crédit Vert", title: "Oakum Lead" }];
const found = (/** @type {string} */ typed) => foundFor(all, typed).map(({ company }) => company);

test("two letters find the company while the phone rings, the nearest kind of match first", () => {
  assert.deepEqual(found("oa"), ["Oakline Health"], "one that starts with them hides one that only has them inside");
  assert.deepEqual(found("works"), ["The Oak Works"]);
  assert.deepEqual(found("oakl ine"), ["Oakline Health"], "a space in the wrong place");
  assert.deepEqual(found("credit"), ["Crédit Vert"]);
  assert.deepEqual(found("data"), ["Saltmarsh"], "or the job, when no company is called that");
  assert.deepEqual([found("o"), found(" "), found("zz")], [[], [], []]);
});
