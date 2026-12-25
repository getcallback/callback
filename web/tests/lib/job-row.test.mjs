import assert from "node:assert/strict";
import { test } from "node:test";
import { listIn, listOf, openOn, payWords, restOf, startOf } from "../../src/components/job-list/job-row.ts";

test("with no good job the list opens on the closest, and never on an empty one", () => {
  const rows = (...views) => views.map((view) => ({ view }));
  assert.equal(openOn(rows("weak", "best", "stretch")), "best");
  assert.equal(openOn(rows("closed", "weak", "stretch")), "stretch");
  assert.equal(openOn(rows("closed", "weak")), "weak");
  assert.equal(openOn(rows("closed")), "best");
});

test("pay the post leaves out is an estimate, and says so", () => {
  assert.equal(payWords({ read: { pay: "₹40 lakh" }, estimate: "₹60 lakh" }), "₹40 lakh");
  assert.equal(payWords({ read: { pay: null }, estimate: "₹12 to 18 lakh for SDE 1" }), "Not stated. My estimate: ₹12 to 18 lakh for SDE 1");
  assert.equal(payWords({ read: null, estimate: null }), "Not stated");
});

test("there are four lists, and an address from when there were eight still opens the right one", () => {
  assert.deepEqual(["best", "stretch", "passed", "weak", "fake", "closed", "unread", "applied"].map(listOf), ["best", "stretch", "passed", "rest", "rest", "rest", "rest", null]);
  assert.deepEqual(["best", "passed", "rest", "weak", "closed", "applied", "nothing", null].map(listIn), ["best", "passed", "rest", "rest", "rest", null, null, null]);
});

test("the last list keeps the order of the scores it shows, starts the others with the newest, and leaves out an empty heading", () => {
  const row = (id, view, ageDays) => ({ id, view, ageDays });
  const parts = restOf([row("a", "weak", 9), row("b", "closed", null), row("c", "weak", 1), row("d", "closed", 20), row("e", "closed", 3)]);
  assert.deepEqual(parts.map(({ id, rows }) => [id, rows.map((entry) => entry.id).join("")]), [["weak", "ac"], ["closed", "edb"]]);
});

test("the first page of thousands of jobs brings the start of each list, the job in the address and the true counts", () => {
  const row = (view, n) => ({ id: `${view}${n}`, ids: [`${view}${n}`, `old${view}${n}`], view, ageDays: 900 - n });
  const rows = ["best", "closed"].flatMap((view) => Array.from({ length: 900 }, (_, n) => row(view, n)));
  const { rows: start, counts, whole } = startOf(rows, "oldbest700");
  assert.deepEqual([counts, whole, start.length], [{ best: 900, closed: 900 }, false, 81]);
  assert.deepEqual([start[0].id, start[40].id, start[41].id], ["best0", "best700", "closed899"], "in the order their list shows them");
  assert.equal(startOf(rows.slice(0, 30)).whole, true);
});
