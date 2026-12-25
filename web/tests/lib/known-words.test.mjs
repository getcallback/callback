import assert from "node:assert/strict";
import { test } from "node:test";
import { youKnow } from "../../src/lib/you/known-words.mjs";

test("says who they know by name, and how many more", () => {
  assert.equal(youKnow(["Noor Ashby"]), "You know Noor Ashby there");
  assert.equal(youKnow(["Noor Ashby", "Omar Finch"]), "You know Noor Ashby and Omar Finch there");
  assert.equal(youKnow(["Noor Ashby", "Omar Finch", "Mina Else"]), "You know Noor Ashby and 2 more there");
});
