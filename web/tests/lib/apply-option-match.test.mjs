import { test } from "node:test";
import assert from "node:assert/strict";
import { pickComboboxOption, pickOption, sameAnswer, sameChoices, showsFile } from "../../src/lib/apply/option-match.mjs";

test("an exact option wins, ignoring case and surrounding space", () => {
  assert.equal(pickComboboxOption(["Female", " male "], "Male"), 1);
});

test("a short answer does not pick an option that only contains its letters", () => {
  assert.equal(pickComboboxOption(["Australia", "Belarus", "Cyprus"], "US"), -1);
  assert.equal(pickComboboxOption(["Female"], "Male"), -1);
});

test("a whole-word partial match is taken when it is the only one", () => {
  assert.equal(pickComboboxOption(["Canada", "United States (US)"], "US"), 1);
  assert.equal(pickComboboxOption(["São Paulo, Brasil", "Lisboa"], "são paulo"), 0);
});

test("an ambiguous partial match is left for the person", () => {
  assert.equal(pickComboboxOption(["Yes, I need sponsorship", "Yes, I do not need sponsorship"], "Yes"), -1);
});

test("a place is found when the option says more about it, and not when it is another one", () => {
  assert.equal(pickComboboxOption(["Lisbon, Ohio, United States", "Lisbon, Lisbon District, Portugal"], "Lisbon, Portugal"), 1);
  assert.equal(pickComboboxOption(["Lisbon, Ohio, United States"], "Lisbon, Portugal"), -1);
});

test("the place where they live is found under its other name, or as only its city or its country", () => {
  const pick = (options, value = "Bengaluru, India") => options[pickOption("Current location", options, value)];
  assert.equal(pick(["Bangalore Rural, Karnataka, India", "Bangalore, Karnataka, India"]), "Bangalore, Karnataka, India");
  assert.equal(pick(["India - Bangalore", "India - Pune"]), "India - Bangalore");
  assert.equal(pick(["Germany", "India", "British Indian Ocean Territory"]), "India");
  assert.equal(pick(["Bangalore, KA", "India"]), undefined, "it can be another place");
  assert.equal(pick(["Lisbon, Ohio, United States", "Lisbon, Maine, United States"], "Lisbon, Portugal"), undefined);
  assert.deepEqual([pick(["Deutschland", "Indien"], "Munich, Germany"), pick(["München", "Berlin"], "Munich, Germany")], ["Deutschland", "München"]);
  assert.equal(pickOption("Which of these do you know?", ["Python", "Cobol"], "Python, Kafka"), -1, "only a place can be told by a part of it");
});

test("a state of the United States is found under its whole name", () => {
  const pick = (value, ...options) => options[pickOption("Location (City)", options, value)];
  assert.equal(pick("Austin, TX", "Austin, Minnesota, United States", "Austin, Texas, United States", "Austin County, Texas, United States"), "Austin, Texas, United States");
  assert.equal(pick("Austin, Texas", "Austin, MN, USA", "Austin, TX, USA"), "Austin, TX, USA");
  assert.equal(pick("New York, NY", "New York, New York, United States", "Albany, New York, United States"), "New York, New York, United States");
  assert.deepEqual([pick("Austin, TX", "Austin, Minnesota, United States"), pick("Dallas, TX", "Texas, United States"), pick("Salem, India", "Salem, Indiana, United States")], [undefined, undefined, undefined]);
});

test("a list that takes several choices has to show all of them", () => {
  assert.equal(sameChoices(["Kafka", "Python"], "Python, Kafka"), true);
  assert.equal(sameChoices(["Python"], "Python, Kafka", ["Python", "Kafka"]), false);
  assert.equal(sameChoices(["Python", "Cobol"], "Python", ["Python", "Cobol"]), false);
  assert.equal(sameChoices(["Bangalore, Karnataka, India"], "Bengaluru, India", [], "Which locations suit you?"), true);
});

test("an option that turns the answer around is not the answer", () => {
  for (const option of ["Less than 30 days", "More than 30 days", "> 30 days", "<30 days", "Under 30 days", "Not 30 days"]) assert.equal(pickComboboxOption([option, "None of these"], "30 days"), -1, option);
  assert.equal(pickComboboxOption(["Not in India", "In India"], "India"), 1);
  assert.equal(pickComboboxOption(["Up to 30 days", "Longer"], "30 days"), 0);
});

test("regex characters in the answer are literal", () => {
  assert.equal(pickComboboxOption(["C++ (expert)", "C (expert)"], "C++"), 0);
  assert.equal(pickComboboxOption(["a.b"], "."), -1);
});

test("an empty menu or empty answer picks nothing", () => {
  assert.equal(pickComboboxOption([], "Yes"), -1);
  assert.equal(pickComboboxOption(["Yes"], "  "), -1);
});

test("the code of a country is chosen by its country, however the list writes it", () => {
  assert.equal(pickComboboxOption(["British Indian Ocean Territory +246", "India +91"], "India (+91)"), 1);
  assert.equal(pickComboboxOption(["United States Minor Outlying Islands +1", "United States +1", "Canada +1"], "United States (+1)"), 1);
  assert.equal(pickComboboxOption(["India (भारत)", "Indonesia"], "India (+91)"), 0);
  assert.equal(pickComboboxOption(["+91"], "India (+91)"), 0, "what the box shows after it was chosen");
  assert.equal(pickComboboxOption(["India +92", "+1"], "India (+91)"), -1);
});

test("an answer that the site writes in its own way is there, and one with something missing is not", () => {
  for (const [actual, intended] of [["+91 98765-43210", "+91 98765 43210"], ["(415) 555-0100", "415 555 0100"], ["20,00,000", "2000000"], ["$60,000", "60000"], ["60.000", "60000"], ["https://tara.example.test/", "tara.example.test"], ["15-01-2027", "15/01/2027"], [" Tara  Quill ", "tara quill"]]) assert.equal(sameAnswer(actual, intended), true, actual);
  for (const [actual, intended] of [["98765-43210", "+91 98765 43210"], ["+91 98765-432", "+91 98765 43210"], ["15", "1.5"], ["15", "1,5"], ["150", "1,50"], ["200000", "2000000"], ["", "Tara"], ["Tara", "Tara Quill"], ["15/01/2027", "2027-01-15"]]) assert.equal(sameAnswer(actual, intended), false, actual);
});

test("the name of a file that a page cuts short is still that file", () => {
  for (const text of ["Resume *Tara-Qui…CV.pdf (12 KB)", "Tara-Quill... Remove", "tara-quill-cv.pdf"]) assert.equal(showsFile(text, "Tara-Quill-CV.pdf"), true, text);
  for (const text of ["Drop your CV here...", "Tara-Quill…Letter.pdf", "Tara…", ""]) assert.equal(showsFile(text, "Tara-Quill-CV.pdf"), false, text);
});

test("an answer that starts with yes and goes on is no place, also in a question about one", () => {
  const office = "Can you work from our office located in Berlin five days a week?";
  assert.equal(pickOption(office, ["Yes", "No"], "Yes, but at most two days a week"), -1);
  assert.equal(pickOption("Where are you located?", ["Germany", "France"], "Berlin, Germany"), 0);
});
