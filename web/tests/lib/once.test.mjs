import assert from "node:assert/strict";
import { test } from "node:test";
import { oneAtATime } from "../../src/lib/once.mjs";

test("a press that waits says so until its page is there, and a second one does nothing", async () => {
  const told = [], pressed = [];
  let answer, show;
  const once = oneAtATime(() => new Promise((done) => { show = done; }), (busy) => told.push(busy));
  const first = once(() => { pressed.push(1); return new Promise((done) => { answer = done; }); });
  void once(() => pressed.push(2));
  assert.deepEqual([pressed, told], [[1], [true]]);
  answer("saved");
  assert.equal(await first, "saved");
  assert.deepEqual(told, [true], "the page that came of it is not on the screen yet");
  show();
  await new Promise(setImmediate);
  assert.deepEqual(told, [true, false]);
  await once(() => pressed.push(3));
  assert.deepEqual([pressed, told], [[1, 3], [true, false]], "what answers at once never waits");
});
