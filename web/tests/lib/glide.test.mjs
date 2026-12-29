import assert from "node:assert/strict";
import { test } from "node:test";
import { glide } from "../../src/lib/glide.mjs";

const heading = { tag: "H2" };
/** @param {(string | object)[]} keys */
const at = (...keys) => new Map(keys.map((key, i) => [key, i * 50]));

test("a row that goes lets those under it come up, and the same row that comes back moves them down", () => {
  const [all, without] = [at("a", "b", heading, "c"), at("a", heading, "c")];
  assert.deepEqual(glide(all, without), { from: new Map([[heading, 50], ["c", 50]]), fresh: [] });
  assert.deepEqual(glide(without, all), { from: new Map([[heading, -50], ["c", -50]]), fresh: ["b"] });
});

test("one row can go to another part of the list, and a list in another order just changes", () => {
  assert.deepEqual(glide(at("a", "b", heading, "c", "d"), at("b", heading, "c", "a", "d")).from, new Map([["b", 50], [heading, 50], ["c", 50], ["a", -150]]));
  assert.equal(glide(at("a", "b", "c", "d"), at("d", "c", "b", "a")), null);
});
