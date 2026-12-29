import assert from "node:assert/strict";
import { test } from "node:test";
import "../helpers/web-ts-alias-loader.mjs";

const { forget, known, read, readAhead } = await import("../../src/lib/ahead.ts");

test("what was read ahead is used once and stays to show at once, and after a save it is asked for anew", async (t) => {
  let n = 0;
  t.mock.method(globalThis, "fetch", async (url) => (url === "/gone" ? Response.json({ error: "This job is no longer on your list." }, { status: 404 }) : Response.json({ n: ++n })));
  readAhead("/job");
  readAhead("/job");
  assert.deepEqual(await read("/job"), { n: 1 }, "one answer for the press and the row");
  assert.deepEqual(known("/job"), { n: 1 });
  assert.deepEqual(await read("/job"), { n: 2 }, "the next time it is asked for anew");

  readAhead("/job");
  forget();
  assert.equal(known("/job"), null);
  assert.deepEqual(known("/job", true), { n: 2 }, "for what they just took back");
  assert.deepEqual(await read("/job"), { n: 4 }, "an answer from before the save can be wrong");
  const late = read("/other");
  forget();
  await late;
  assert.equal(known("/other"), null, "it was on its way while they saved");

  readAhead("/gone");
  await assert.rejects(read("/gone"), { message: "This job is no longer on your list." });
});
