import assert from "node:assert/strict";
import { test } from "node:test";
import { workedThere, youKnow } from "../../src/lib/you/known-words.mjs";

test("says who they know by name, and how many more", () => {
  assert.equal(youKnow(["Noor Ashby"]), "You know Noor Ashby there");
  assert.equal(youKnow(["Noor Ashby", "Omar Finch"]), "You know Noor Ashby and Omar Finch there");
  assert.equal(youKnow(["Noor Ashby", "Omar Finch", "Mina Else"]), "You know Noor Ashby and 2 more there");
});

test("says when they worked there, and no year that their CV does not say", () => {
  assert.deepEqual([{ from: 2019, to: 2022 }, { from: 2021, to: 2021 }, { from: null, to: null }].map(workedThere), ["You worked there from 2019 to 2022", "You worked there in 2021", "You worked there before"]);
});
