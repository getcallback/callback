import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, dateWords, noWarning } from "../../src/components/companies/company-row.ts";

test("no warning found, not looked for and could not look are three sentences", () => {
  const at = "2026-01-01";
  const found = noWarning({ at, warnings: [] }, false);
  const not = noWarning(null, false);
  const could = noWarning(null, true);
  assert.equal(new Set([found, not, could]).size, 3);
  assert.equal(noWarning({ at }, false), not, "an older research did not look for warnings");
  assert.equal(noWarning({ at, warnings: [] }, true), found, "what the research before this one found still holds");
});

test("a date that is no day stays as it was written", () => {
  assert.deepEqual([dateWords("last spring"), dateWords(null)], ["last spring", ""]);
});

test("the first page of companies is short, and no company is lost behind it", () => {
  const some = (n, id, more) => Array.from({ length: n }, (_, i) => ({ id: `${id}${i}`, name: `${id} ${i}`, fit: null, avoid: null, bestJob: null, signal: null, ...more, ...(more.score && { bestJob: { score: more.score - i / 100 } }) }));
  const seen = (rows, stays = null, on) => { const { suits, first, lists } = arrange(rows, stays, on); return [suits, first.length, first[0].id, ...Object.values(lists).map((list) => list.length)]; };
  const [good, plain, avoided, hiring] = [some(11, "good", { score: 4.5 }), some(3, "plain", { fit: 2 }), some(2, "no", { score: 5, avoid: { since: "2026-12-01" } }), some(1, "sign", { signal: { date: "2026-12-01" } })];
  assert.deepEqual(seen([...plain, ...avoided, ...good.slice(0, 10), ...hiring]), [true, 10, "good0", 10, 1, 2, 16]);
  assert.deepEqual(seen([...plain, ...avoided, ...good, ...hiring]), [true, 5, "good0", 11, 1, 2, 17]);
  // With none that suits them the closest come first, and never one they avoid.
  assert.deepEqual(seen([...hiring, ...avoided, ...plain]), [false, 4, "plain0", 0, 1, 2, 6]);
  // One they avoid from here, or take back, stays where it is until they move on.
  assert.deepEqual(seen([...good.slice(0, 3), ...avoided], "no1"), [true, 4, "no1", 4, 0, 2, 5]);
  assert.deepEqual(seen([...good.slice(0, 3), ...avoided], "good0", "avoid"), [true, 3, "good0", 3, 0, 3, 5]);
});
