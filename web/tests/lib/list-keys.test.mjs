import assert from "node:assert/strict";
import { test } from "node:test";
import { rowFor, rowNamed } from "../../src/lib/list-keys.mjs";

test("the arrows, a page and the ends stay inside the list, and no letter is an arrow", () => {
  const to = (key, at = 5) => rowFor(key, at, 20, 8);
  assert.deepEqual(["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].map((key) => to(key)), [6, 4, 0, 19, 13, 0]);
  assert.deepEqual([to("ArrowDown", 19), to("ArrowUp", 0), to("PageDown", 15)], [19, 0, 19]);
  assert.deepEqual([to("j"), to("k"), to("Enter")], [undefined, undefined, undefined]);
});

test("letters find the next row that begins with them, by any of its names", () => {
  const names = [["Quarrystone", "Backend Engineer"], ["Harrow Bikes", "Platform Engineer"], ["Zürich Rail", "Senior Engineer"], ["Hollis Voice", "Staff Engineer"]];
  assert.equal(rowNamed("h", 0, names), 1);
  assert.equal(rowNamed("h", 1, names), 3, "the next one");
  assert.equal(rowNamed("ha", 3, names), 1, "round to the start");
  assert.equal(rowNamed("ho", 3, names), 3, "a second letter can stay on the row");
  assert.equal(rowNamed("hh", 1, names), 3, "the same letter again is the next one");
  assert.equal(rowNamed("zu", 0, names), 2);
  assert.equal(rowNamed("staff e", 0, names), 3);
  assert.equal(rowNamed("engineer", 0, names), -1, "only the beginning of a name");
});
