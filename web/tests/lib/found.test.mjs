import assert from "node:assert/strict";
import test from "node:test";
import { AT_ONCE, groupsOf, placeIn } from "../../src/lib/you/found.mjs";
import { AT_ONCE as READ_AT_ONCE } from "../../../agent/find-work.mjs";

const repo = (more) => ({ id: `github:${more.name}`, owner: "mira", own: true, private: false, mine: 20, last: "2026-10-03", about: null, onCv: false, read: false, ...more });
const today = new Date(2026, 9, 3);

test("their own work is ticked, and work that belongs to somebody else waits for them", () => {
  const groups = groupsOf({ repos: [repo({ name: "orders", owner: "northwind", own: false, private: true }), repo({ name: "kite" }), repo({ name: "old", onCv: true }), repo({ name: "seen", read: true }), repo({ name: "tiny", mine: 1 })], papers: [{ id: "paper:/a", name: "thesis.pdf", last: "2026-10-02", read: false, work: true }, { id: "paper:/b", name: "rent.pdf", last: "2026-10-02", read: false, work: false }] }, today);
  assert.deepEqual(groups.map(({ name, items }) => [name, items.map(({ name, on }) => [name, on])]), [
    ["Your own repositories", [["kite", true], ["old", false], ["seen", false], ["tiny", false]]],
    ["northwind", [["orders", false]]],
    ["Documents", [["thesis.pdf", true], ["rent.pdf", false]]],
  ]);
  assert.equal(groups[0].items[0].about, "20 changes by you · last today");
  assert.equal(groups[0].items[3].about, "1 change by you · last today");
  assert.match(groups[1].items[0].about, /private/);
  assert.equal(groups[2].items[0].about, "changed yesterday");
});

test("no more is ticked than I read in one go", () => {
  assert.equal(AT_ONCE, READ_AT_ONCE);
  const [{ items }] = groupsOf({ repos: Array.from({ length: 60 }, (_, i) => repo({ name: `r${i}` })) }, today);
  assert.equal(items.filter(({ on }) => on).length, AT_ONCE);
});

test("a place on this computer is told apart from words about their work", () => {
  for (const place of ["~/Projects", "/srv/papers", "C:\\Users\\mira\\work", '"C:\\my work"', "'/home/mira/My work'", "~", " ~/a b/c.pdf "]) assert.equal(placeIn(place), place.trim(), place);
  for (const words of ["I finished a tool", "https://github.com/a/b", "/ or not. I built it", "~/x\nand more", "//no", ""]) assert.equal(placeIn(words), null, words);
});
