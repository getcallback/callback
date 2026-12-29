import { test } from "node:test";
import assert from "node:assert/strict";
import { pickComboboxOption, sameAnswer } from "../../src/lib/apply/option-match.mjs";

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

test("an answer that the site writes in its own way is there, and one with something missing is not", () => {
  for (const [actual, intended] of [["+91 98765-43210", "+91 98765 43210"], ["(415) 555-0100", "415 555 0100"], ["20,00,000", "2000000"], ["$60,000", "60000"], ["60.000", "60000"], ["https://tara.example.test/", "tara.example.test"], ["15-01-2027", "15/01/2027"], [" Tara  Quill ", "tara quill"]]) assert.equal(sameAnswer(actual, intended), true, actual);
  for (const [actual, intended] of [["98765-43210", "+91 98765 43210"], ["+91 98765-432", "+91 98765 43210"], ["15", "1.5"], ["15", "1,5"], ["150", "1,50"], ["200000", "2000000"], ["", "Tara"], ["Tara", "Tara Quill"], ["15/01/2027", "2027-01-15"]]) assert.equal(sameAnswer(actual, intended), false, actual);
});
