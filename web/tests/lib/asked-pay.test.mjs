import test from "node:test";
import assert from "node:assert/strict";
import { aboutGoal, lowestPicks, noFigure, noPay, payGuess, payIn, under } from "../../src/lib/you/asked-pay.mjs";

test("three figures at and under the pay they ask for are offered as the lowest", () => {
  assert.deepEqual(lowestPicks(payIn("₹40 lakh fixed", "India")).map(({ name }) => name), ["₹40 lakh fixed, no less", "₹36 lakh fixed", "₹32 lakh fixed"]);
  assert.deepEqual(lowestPicks(payIn("a good salary", "India")), [], "without a figure there is nothing to offer");
  const lowest = (pay, had) => lowestPicks(payIn(pay, "India"), had).map(({ value }) => value);
  assert.deepEqual(lowest("12.5 LPA"), ["₹12.5 lakh", "₹11 lakh", "₹10 lakh"], "the pay itself as they gave it, and nothing above it");
  assert.deepEqual(lowest("6 LPA"), ["₹6 lakh", "₹5.4 lakh", "₹4.8 lakh"]);
  assert.deepEqual(lowest("47 LPA"), ["₹47 lakh", "₹42 lakh", "₹37 lakh"], "a figure under it is rounded down, and never up");
  assert.deepEqual([lowest("50 LPA", "₹36 lakh fixed").at(-1), lowest("30 LPA", "₹36 lakh fixed").length, lowest("", "₹36 lakh fixed")], ["₹36 lakh fixed", 3, ["₹36 lakh fixed"]], "the one they gave stays until it is above the pay");
});

test("a pay far from my guesses is remarked on, and one near them is not", () => {
  const said = (goal, country = "India") => aboutGoal(goal, [3_000_000, 4_000_000], country);
  assert.match(said("20 LPA"), /^For your years and place I guessed ₹30 lakh fixed or more.* Your number stays\.$/);
  assert.match(said("60 LPA"), /I guessed ₹30 lakh fixed to ₹40 lakh fixed, so many jobs may pay less/);
  assert.deepEqual([said("35 LPA"), said("$90,000"), said(""), aboutGoal("20 LPA", [], "India")], ["", "", "", ""]);
  assert.equal(payGuess(90_000, "Germany"), "€90,000");
});

test("only two figures in one money can be crossed", () => {
  assert.deepEqual([under("40 LPA", "45 LPA", "India"), under("45 LPA", "40 LPA", "India"), under("$90,000", "40 LPA", "India"), under("", "40 LPA", "India")], [true, false, false, false]);
});

test("a sentence that names a pay stays out of the notes that every reader sees", () => {
  assert.equal(noPay("I want to build. I would go down to 38 LPA. A team of 5 is fine.", "India"), "I want to build. A team of 5 is fine.");
  for (const said of ["I would go down to 32 for a fully remote job", "even for 30. I earn 2600000 now.", "90,000 instead of 110,000", "65.000 im Jahr", "thirty two lakh", "I am on 45 now", "I would go there for 30", "at least 40 for Berlin", "2000 a month is fine"]) assert.equal(noPay(said, "India"), "", said);
  for (const said of ["A product company of 100 to 1,000 people", "No admin panels since 2019", "I built 3 services in 2021", "From 1 July 2027", "At least 40 people", "Three to five days at home", "I sent 40 applications", "10 percent less pay"]) assert.equal(noPay(said, "India"), said);
});

test("a pay without a figure is asked for on the spot, and a question of theirs is not", () => {
  assert.deepEqual(["something fair", "45 LPA", "eighty thousand", "What is normal?", "what do others get", ""].map(noFigure), [true, false, false, false, false, false]);
});
