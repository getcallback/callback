import assert from "node:assert/strict";
import { test } from "node:test";
import { fillPress } from "../../src/lib/apply/fill-press.mjs";

const form = { shown: true, closed: false, next: false, notes: ["multi-step"], later: null };

test("the form comes first until its next page is open", () => {
  assert.deepEqual(fillPress(form), { label: "I pressed Next there", first: false });
  assert.deepEqual(fillPress({ ...form, later: { code: "nothing" } }), { label: "I pressed Next there", first: false });
  assert.deepEqual(fillPress({ ...form, next: true }), { label: "Fill in this page", first: true });
});

test("a page that asks them to sign in is theirs, although it is a new one", () => {
  assert.deepEqual(fillPress({ ...form, next: true, later: { code: "sign-in" } }), { label: "I signed in", first: false });
});

test("nothing is offered for the last page, a closed window or a site I never fill in", () => {
  assert.equal(fillPress({ ...form, notes: [], later: {} }), null);
  assert.equal(fillPress({ ...form, closed: true }), null);
  assert.equal(fillPress({ ...form, next: true, later: { code: "refused" } }), null);
});
