import assert from "node:assert/strict";
import { test } from "node:test";
import { trustVerdict } from "../../../agent/trust.mjs";
import { arrange, figureOf, firstOf, permitSaid, toRow, trustOf } from "../../src/components/job-list/job-row.ts";

test("the main button of a job says what its application says", () => {
  const job = { id: "a", ids: ["a"], company: "Acme", title: "AI Engineer", view: "best", score: 4.8, words: "", known: [], quality: { note: null, aside: false }, trust: { verdict: "verified" }, read: null, foundAt: "2026-01-01", tracked: { report: "7" } };
  const row = (entry) => { const { ready, held, skip } = toRow(job, new Map(entry ? [["7", entry]] : [])); return [ready, held, skip]; };
  assert.deepEqual(row(null), [false, null, false]);
  assert.deepEqual(row({ stage: "ready", next: "Check it and apply", doubt: false, after: null }), [true, null, false]);
  assert.deepEqual(row({ stage: "ready", next: "Decide if you want it", doubt: true, skip: true, after: null }), [true, "Decide if you want it", true]);
  assert.deepEqual(row({ stage: "ready", next: "Wait for the one you sent", doubt: false, after: { n: "3" } }), [true, "Wait for the one you sent", false]);
  assert.deepEqual(row({ stage: "looked", next: "Decide if you want it", doubt: true, skip: true, after: null }), [false, "Decide if you want it", true]);
});

test("a row says the pay as the job does, and nothing for a post I could not read", () => {
  const job = { ids: [], view: "best", known: [], quality: {}, trust: {}, foundAt: "2026-01-01", tracked: null };
  const pay = (read, estimate = null) => toRow({ ...job, read, estimate }, new Map()).pay;
  assert.deepEqual([pay({ pay: "₹50 lakh" }), pay({ pay: null }), pay({ pay: null }, "₹40 lakh"), pay(null)], ["₹50 lakh", "Not stated", "Not stated. My estimate: ₹40 lakh", null]);
});

test("a row has the figure when the post states the pay, and never my estimate", () => {
  const figure = (pay, view = "best") => figureOf({ pay, view, place: "Pune, India" });
  const says = {
    "₹50 lakh": "₹50 lakh", "₹40 to 55 lakh and equity": "₹40 to 55 lakh", "$150,000 to $180,000 base, plus 10% bonus": "$150,000 to 180,000 base", "Between ₹40 and ₹55 lakh (fixed)": "₹40 to 55 lakh",
    "Competitive, up to ₹40,00,000 a year": "up to ₹40 lakh", "₹30 lakh fixed plus up to ₹5 lakh": "₹30 lakh fixed", "From £50,000": "£50,000 or more", "Band 6 (£35,392 to £42,618)": "£35,392 to 42,618",
    // A figure that is no pay, or one that I am not sure of, is left out. The job itself has the words of the post.
    "Competitive with 25 days of holiday": null, "Market salary plus 0.5% equity": null, "Band 6": null, "between $120,000 and up to $150,000": null, "Zone 1 (SF, NYC): $180,000 - $220,000; Zone 2: $150,000 - $180,000": null,
  };
  for (const [pay, words] of Object.entries(says)) assert.equal(figure(pay), words, pay);
  assert.deepEqual([figure("Not stated. My estimate: ₹40 lakh"), figure("Not stated"), figure(null), figure("Competitive"), figure("$180,000", "fake")], Array(5).fill(null));
});

test("a row says that the post offers help with a visa, only to someone who needs a sponsor there", () => {
  const job = { ids: [], view: "best", known: [], quality: {}, trust: {}, foundAt: "2026-01-01", tracked: null };
  const sponsor = (visa, permit_says) => toRow({ ...job, visa, read: { permit: "We sponsor H-1B visas.", permit_says } }, new Map()).sponsor;
  const needs = { where: "the US", country: "US", can: true };
  assert.deepEqual([sponsor(needs, "helps"), sponsor(needs, "asks"), sponsor(null, "helps")], ["The post offers help with a visa.", null, null]);
  assert.deepEqual([permitSaid("We sponsor H-1B visas."), permitSaid(null)], ["The post says: “We sponsor H-1B visas.”", "I found nothing in the post about sponsoring a permit."]);
});

test("first come five jobs, the best of each company, and none that my study said to leave", () => {
  const rows = ["Acme", "Acme", "Birch", "Cedar", "Dune", "Elm", "Fir"].map((company, id) => ({ id, company, skip: company === "Birch" }));
  assert.deepEqual(firstOf(rows).map(({ id }) => id), [0, 3, 4, 5, 6]);
  assert.deepEqual(firstOf(rows.slice(0, 3)).map(({ id }) => id), [0]);
});

test("every job that has not gone out is on one list, and a few more good ones stand under the first", () => {
  const rows = (view, n) => Array.from({ length: n }, (_, i) => ({ id: `${view}${i}`, company: `${view} ${i}`, view, skip: false, isNew: i === 1 }));
  const lists = (all) => Object.fromEntries(Object.entries(arrange(all).lists).map(([name, list]) => [name, list.length]));
  const others = [...rows("stretch", 2), ...rows("passed", 3), ...rows("weak", 4), ...rows("fake", 1), ...rows("applied", 9)];
  assert.deepEqual(lists([...rows("best", 10), ...others]), { first: 10, more: 0, later: 0, new: 1, stretch: 2, passed: 3, rest: 5 });
  assert.deepEqual(lists([...rows("best", 11), ...others]), { first: 5, more: 6, later: 0, new: 1, stretch: 2, passed: 3, rest: 5 });
  // With no good one the closest there are come first, and are not counted again on their own list.
  assert.deepEqual(lists(others), { first: 2, more: 0, later: 0, new: 1, stretch: 0, passed: 3, rest: 5 });
});

test("a job they keep for later leaves the first ones for a list of its own, and stands over them once its post is about to close", () => {
  const job = (id, view, later = null) => toRow({ id, ids: [id], company: id, view, home: view === "passed" ? "best" : view, later, known: [], quality: {}, trust: {}, foundAt: "2026-01-01", tracked: null, read: null }, new Map());
  const rows = [job("a", "best"), job("b", "best", "aside"), job("c", "closed", "aside"), job("d", "stretch", "aside"), job("e", "best", "back"), job("f", "applied", "aside"), job("g", "passed", "back")];
  const { back, lists } = arrange(rows);
  const ids = (list) => list.map(({ id }) => id).join("");
  assert.deepEqual([ids(back), ids(lists.first), ids(lists.later), ids(lists.passed), ids(lists.stretch), ids(lists.rest)], ["e", "ea", "ebdc", "g", "", ""], "one that closed stays on it, at the end");
  assert.equal(rows.at(-1).home, "later", "a no they take back leads there again");
});

test("a row warns of a doubt that can stop them, and not of the age of a post", () => {
  const facts = { url: "https://acme.example/jobs/123", company: "Acme", page: { own: true, by: "domain" }, opened: "2026-12-20", ageDays: 3, reposts: 0, read: true, employerNamed: true };
  const row = (change) => trustOf(trustVerdict({ ...facts, ...change }));
  assert.deepEqual([row({}), row({ ageDays: 90 }), row({ ageDays: null }), row({ reposts: 4 }), row({ ageDays: 90, reposts: 4 })], ["verified", null, null, null, null]);
  assert.deepEqual([row({ employerNamed: false }), row({ page: { own: false } }), row({ opened: null, ageDays: 90 }), row({ closed: "It is over" })], ["check", "check", "check", "closed"]);
});
