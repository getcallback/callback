import assert from "node:assert/strict";
import test from "node:test";
import { apart, askAboutShares, leftOut, offerRows } from "../../src/lib/offers.mjs";

const figures = (over) => ({ currency: "INR", total: null, paid: 4e6, fixed: 4e6, variable: null, stock: null, whole: 4e6, missing: 0, kept: [], month: null, variable_terms: null, once: [], stock_terms: null, start_on: null, answer_by: null, notice: null, probation: null, bond: null, place: null, leaving: null, ...over });
const shares = (value) => ({ what: "0.15% in options", in_total: false, years: 4, first_months: 12, leaving: null, value });
const joining = { name: "Joining bonus", amount: 1e6, currency: "INR", in_total: true, back_within_months: 24, back: "You repay all of it if you leave within 24 months.", quote: "" };

test("a full year says what it leaves out, and in which money the shares are", () => {
  assert.equal(leftOut(figures({ stock_terms: shares({ amount: 100_000, currency: "USD" }) })), "Without the shares, which are in US dollars.");
  assert.equal(leftOut(figures({ once: [joining], stock_terms: shares(null) })), "Without what is paid once, and without the shares, because the offer gives them no value in Indian rupees.");
  assert.equal(leftOut(figures({ stock: 5e5, stock_terms: shares({ amount: 2e6, currency: "INR" }) })), null);
});

test("an offer with shares lists what it does not say, and nothing that has no sense for them", () => {
  const ask = (over) => askAboutShares({ ...shares(null), options: true, listed: false, of_all: "0.15% of the company", price: "at ₹10 each", last_price: "₹900 in the last round", leaving: "You keep what is yours by then.", ...over }).map(({ what }) => what);
  assert.deepEqual(ask({}), [], "it says all of it");
  assert.deepEqual(ask({ of_all: null, price: null, years: null, first_months: null, leaving: null, last_price: null }), ["How many shares are there in all?", "What do I pay for each share?", "When do the shares become mine?", "What happens to my shares when I leave?", "What was the last price of one share?"]);
  assert.deepEqual(ask({ first_months: null }), ["When is the first part of the shares mine?"]);
  assert.deepEqual(ask({ options: false, price: null }), [], "nobody pays for shares they are given");
  assert.deepEqual(ask({ listed: true, options: false, of_all: null, price: null, last_price: null }), [], "anybody can look up a company on a stock exchange");
  assert.deepEqual([askAboutShares(null), askAboutShares({ ...shares(null), years: null })], [[], []], "no shares, or read before I looked for this");
});

test("offers beside each other compare like with like, and a row that says nothing is not drawn", () => {
  const entry = (n, answer_by, over) => ({ n, answer_by, score: null, offer: { not_written: 0, figures: figures(over) } });
  const rows = offerRows([
    entry("1", "2026-12-26", { fixed: 5.2e6, paid: 4.85e6, whole: 5.98e6, variable: 7.8e5, once: [joining], notice: { days: 60, quote: "" }, stock_terms: shares({ amount: 100_000, currency: "USD" }), place: "Pune, 4.5 days a week in the office. Hours are not given.", kept: [{ kind: "employer_pf", name: "PF", counted: "in fixed", yearly: 249_600, guess: false, quote: "" }, { kind: "gratuity", name: "Gratuity", counted: "in fixed", yearly: 100_048, guess: false, quote: "" }] }),
    entry("2", null, { bond: { says: "You pay back ₹2 lakh if you leave within a year.", quote: "" } }),
  ], new Date(2026, 11, 25));
  const row = (name) => rows.find((one) => one.name === name)?.cells.map(({ main, notes }) => [main, ...notes].join(". "));
  assert.deepEqual(row("Fixed pay, a year"), ["₹52 lakh. With their PF and gratuity inside it", "₹40 lakh. It does not say if PF is inside it"]);
  assert.deepEqual(row("In a full year"), ["₹59.8 lakh. ₹7.8 lakh of it is variable. ₹10 lakh on top, paid once. Without the shares", "₹40 lakh"]);
  assert.deepEqual(row("Shares"), ["$100,000 over 4 years. The first part after 1 year", "None named"]);
  assert.deepEqual(row("Answer by"), ["Tomorrow, 26 December", "Not stated"]);
  assert.deepEqual(row("Where you work"), ["Pune, 4.5 days a week in the office", "Not stated"]);
  assert.deepEqual(row("What you would pay back"), ["Joining bonus, ₹10 lakh. You repay all of it if you leave within 24 months.", "You pay back ₹2 lakh if you leave within a year."]);
  for (const empty of ["In your bank, a month", "Promised, but missing or different", "How well it fits you"]) assert.equal(row(empty), undefined, empty);
  const cell = (main) => ({ main, notes: [] });
  const two = [{ name: "Fixed pay, a year", cells: [cell("₹52 lakh"), cell("₹40 lakh")] }, { name: "Notice to leave them", cells: [cell("60 days"), cell("60 days")] }];
  assert.deepEqual(apart(two), { rows: [two[0]], same: [two[1]] }, "what is the same is no help in choosing");
});
