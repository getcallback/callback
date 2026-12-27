import assert from "node:assert/strict";
import { test } from "node:test";
import { permitSaid, toRow } from "../../src/components/job-list/job-row.ts";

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

test("a row says that the post offers help with a visa, only to someone who needs a sponsor there", () => {
  const job = { ids: [], view: "best", known: [], quality: {}, trust: {}, foundAt: "2026-01-01", tracked: null };
  const sponsor = (visa, permit_says) => toRow({ ...job, visa, read: { permit: "We sponsor H-1B visas.", permit_says } }, new Map()).sponsor;
  const needs = { where: "the US", country: "US", can: true };
  assert.deepEqual([sponsor(needs, "helps"), sponsor(needs, "asks"), sponsor(null, "helps")], ["The post offers help with a visa.", null, null]);
  assert.deepEqual([permitSaid("We sponsor H-1B visas."), permitSaid(null)], ["The post says: “We sponsor H-1B visas.”", "I found nothing in the post about sponsoring a permit."]);
});
