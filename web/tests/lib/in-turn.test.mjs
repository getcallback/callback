// What they press twice, and what they type about the level of a job.
import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";
import { yearsSaid } from "../../src/lib/level.mjs";

test("two saves of one thing go one after the other, also when the first is slow, and the last one stays", async () => {
  const { inTurn, settled } = await import("../../src/components/you/post.ts");
  const kept = [];
  const save = (what, ms) => inTurn("job 1", null, async (was, last) => { await new Promise((done) => setTimeout(done, ms)); kept.push([what, was, last()]); return what; });
  const both = [save("kept", 30), save("back", 0)];
  assert.equal(await settled("job 1", "nothing"), "back");
  assert.deepEqual(kept, [["kept", null, false], ["back", "kept", true]]);
  await Promise.all(both);
  assert.equal(await settled("job 1", "nothing"), "nothing", "nothing is being saved any more");
});

test("a number of years is a number from 0 to 40, and no other words", () => {
  assert.deepEqual(["5", "5+", " 2.5 ", "2,5", "0", "40", "5+ years", "1 year"].map(yearsSaid), [5, 5, 2.5, 2.5, 0, 40, 5, 1]);
  for (const said of ["", "41", "5-8", "-3", "five", "too senior", "5 years, but I have 3", "100"]) assert.equal(yearsSaid(said), null, said);
});
