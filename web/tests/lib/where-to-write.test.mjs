// The sentence of a post that says whom to write to. Run from web/: node --test tests/lib/where-to-write.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { whereToWrite, whoReads } from "../../src/lib/apply/where-to-write.mjs";

test("a post that says whom to write to is quoted, and an address for something else is not", () => {
  const says = "Send your CV and a short letter to Mina Vale, who leads the booking team, at jobs@kitebird.example.";
  assert.equal(whereToWrite(`Kitebird Labs, Toronto\n\nHow to apply\n${says} In the letter, tell us about one bug.`), says);
  assert.equal(whereToWrite("Bewerbung an Mina Vale: karriere@kitebird.example"), "Bewerbung an Mina Vale: karriere@kitebird.example");
  assert.equal(whereToWrite("Contact: Mina Vale\nmina.vale@kitebird.example"), "Contact: Mina Vale mina.vale@kitebird.example");
  for (const other of ["To ask for an accommodation when you apply, email help@kitebird.example.", "We never ask for money. Report fraud: write to safety@kitebird.example.", "Apply on our website.", "", null]) assert.equal(whereToWrite(other), null, String(other));
});

test("the person who reads the applications is taken from a sentence that says so, and nobody is guessed", () => {
  for (const [name, says] of [
    ["Mina Vale", "Send your CV and a short letter to Mina Vale, who leads the booking team, at jobs@kitebird.example."],
    ["Mina O’Hara", "Please email your résumé to Mina O’Hara."],
    ["Tomas Lindgren", "How to apply\nTomas Lindgren, our head of engineering, will read your application."],
    ["Tomas Lindgren", "Our CTO Tomas Lindgren reads every letter himself."],
    ["Ana de Souza", "Applications go to Ana de Souza."],
  ]) assert.equal(whoReads(says, "Kitebird Labs"), name, says);
  for (const nobody of [
    "Mina Vale and Tomas Lindgren will read your application.", "Send your CV to Mina Vale and Tomas Lindgren.", "Send your CV to Kitebird Labs.", "Send your CV to Kitebird Labs Toronto.", "The Kitebird team will read your application.",
    "Human Resources reads every application.", "Send your CV to Ms Lena Vogt.", "We will read your application.", "You report to Mina Vale.", "Send questions to Mina Vale.", "To ask for an adjustment, send it to Mina Vale.", "", null,
  ]) assert.equal(whoReads(nobody, "Kitebird Labs"), null, String(nobody));
});
