// The sentence of a post that says whom to write to. Run from web/: node --test tests/lib/where-to-write.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { whereToWrite } from "../../src/lib/apply/where-to-write.mjs";

test("a post that says whom to write to is quoted, and an address for something else is not", () => {
  const says = "Send your CV and a short letter to Mina Vale, who leads the booking team, at jobs@kitebird.example.";
  assert.equal(whereToWrite(`Kitebird Labs, Toronto\n\nHow to apply\n${says} In the letter, tell us about one bug.`), says);
  assert.equal(whereToWrite("Bewerbung an Mina Vale: karriere@kitebird.example"), "Bewerbung an Mina Vale: karriere@kitebird.example");
  assert.equal(whereToWrite("Contact: Mina Vale\nmina.vale@kitebird.example"), "Contact: Mina Vale mina.vale@kitebird.example");
  for (const other of ["To ask for an accommodation when you apply, email help@kitebird.example.", "We never ask for money. Report fraud: write to safety@kitebird.example.", "Apply on our website.", "", null]) assert.equal(whereToWrite(other), null, String(other));
});
