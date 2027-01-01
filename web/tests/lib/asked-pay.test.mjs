import test from "node:test";
import assert from "node:assert/strict";
import { aboutGoal, leavesPayToMe, lowestPicks, namesPay, noFigure, noPay, payGuess, payIn, under } from "../../src/lib/you/asked-pay.mjs";

test("three figures at and under the pay they ask for are offered as the lowest", () => {
  assert.deepEqual(lowestPicks(payIn("₹40 lakh fixed", "India")).map(({ name }) => name), ["₹40 lakh fixed, no less", "₹36 lakh fixed", "₹32 lakh fixed"]);
  assert.deepEqual(lowestPicks(payIn("a good salary", "India")), [], "without a figure there is nothing to offer");
  const lowest = (pay, had) => lowestPicks(payIn(pay, "India"), had).map(({ value }) => value);
  assert.deepEqual(lowest("12.5 LPA"), ["₹12.5 lakh", "₹11 lakh", "₹10 lakh"], "the pay itself as they gave it, and nothing above it");
  assert.deepEqual(lowest("6 LPA"), ["₹6 lakh", "₹5.4 lakh", "₹4.8 lakh"]);
  assert.deepEqual(lowest("47 LPA"), ["₹47 lakh", "₹42 lakh", "₹37 lakh"], "a figure under it is rounded down, and never up");
  assert.deepEqual([lowest("50 LPA", "₹36 lakh fixed").at(-1), lowest("30 LPA", "₹36 lakh fixed").length, lowest("", "₹36 lakh fixed")], ["₹36 lakh fixed", 3, ["₹36 lakh fixed"]], "the one they gave stays until it is above the pay");
});

test("Skip is for the lowest once there is a pay above it, and for the pay before that", () => {
  assert.deepEqual([namesPay(["₹40 lakh fixed"], ""), namesPay([], "50 lakh"), namesPay([], ""), namesPay([], "whatever")], [true, true, false, false]);
});

test("a pay far from my guesses is remarked on, and one near them is not", () => {
  const said = (goal, country = "India") => aboutGoal(goal, [3_000_000, 4_000_000], country);
  assert.match(said("20 LPA"), /^For your years and place I guessed ₹30 lakh fixed or more, so you may be asking for too little\.$/);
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
  // Why they look is told to everyone who writes for them, and "The pay" is one of the reasons they can tap.
  for (const said of ["They pay me 24", "CTC 24 after five years", "24 ctc", "salary: 24", "in hand 1.8", "I am underpaid at 24", "stuck at 24 since 2022", "a 30% hike on 24", "currently 24 fixed", "min 22", "I could live with 22", "22 is enough for me", "I would take 22 for the right team", "Aktuell 65 brutto", "mindestens 60"]) assert.equal(noPay(said, "India"), "", said);
  for (const said of ["My salary has not moved in 3 years", "I have been underpaid since 2021", "They pay late, and 4 people left", "I would take 2 days at home", "Pay day is a joke there", "At most 30 min by train", "I currently lead a team of 12", "Somewhere that pays for 2 conferences a year", "I would do 2 rounds, not 6", "A startup of 10 to 50 that pays fairly", "stuck at level 5 for 3 years"]) assert.equal(noPay(said, "India"), said);
  for (const said of ["24 is what I have now", "Now 24, want 40", "I got only 24", "took a cut to 24", "one forty", "140 base", "ctc-24", "double my 24", "I make 140ish", "They pay me six figures", "I need 22 to pay rent"]) assert.equal(noPay(said, "India"), "", said);
  // What a number counts is not always said. These are told apart by the words around them, and "from 24 to 40" by none, so that one stays.
  for (const said of ["I took the team from 24 to 40", "We are 24 now and still one office", "I am 34 now and want calmer work", "I got only 2 of the 5 projects I asked for", "A budget cut to 40 people", "Cut build time from 40 to 12", "I saved them six figures a year", "I pick up my child at one forty", "The one thirty teams rely on", "140 base stations across 3 cities", "12 base models behind one API", "Node 22 is what I use now", "I need 30 days to leave"]) assert.equal(noPay(said, "India"), said);
  for (const said of ["A product company of 100 to 1,000 people", "No admin panels since 2019", "I built 3 services in 2021", "From 1 July 2027", "At least 40 people", "Three to five days at home", "I sent 40 applications", "10 percent less pay"]) assert.equal(noPay(said, "India"), said);
});

test("a pay without a figure is asked for on the spot, and a question of theirs is not", () => {
  assert.deepEqual(["something fair", "45 LPA", "eighty thousand", "What is normal?", "what do others get", ""].map(noFigure), [true, false, false, false, false, false]);
  assert.deepEqual(["I do not know, whatever is normal for a fresher", "as per company norms", "Not sure yet", "don't know", "Market standard", "negotiable"].filter((said) => !leavesPayToMe(said)), [], "who does not know gets a figure from me, and no error");
  assert.deepEqual(["something fair", "a lot", "18 lakh, or whatever is normal", "I know my worth", ""].filter(leavesPayToMe), []);
});
