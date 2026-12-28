import assert from "node:assert/strict";
import { test } from "node:test";
import { foundFor, inPlay, knownAt } from "../../src/lib/calls.mjs";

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

test("a company named under the notes is known by its whole name, however it is typed", () => {
  assert.deepEqual(["oakline health", "CREDIT VERT", "Oakline", "", "?"].map((typed) => knownAt([...all, { company: "?", title: "Engineer" }], typed)?.company), ["Oakline Health", "Crédit Vert", undefined, undefined, undefined]);
});

test("before a letter is typed, only a company that has their application can be calling", () => {
  const entry = (/** @type {string} */ company, /** @type {string} */ stage, /** @type {string | null} */ scam = null) => ({ company, stage, scam });
  const all = [entry("Oakline", "offer"), entry("Umber", "interview"), entry("Tidewrack", "applied"), entry("Umber", "applied"), entry("?", "applied"), entry("Xylem", "applied", "Pay nothing."), entry("Verity", "ready"), entry("Wexford", "looked"), entry("Kestrel", "closed")];
  assert.deepEqual(inPlay(all), all.slice(0, 3));
});
