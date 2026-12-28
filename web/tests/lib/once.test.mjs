import assert from "node:assert/strict";
import { test } from "node:test";
import { askWhileSeen, oneAtATime } from "../../src/lib/once.mjs";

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

test("a page nobody sees asks nothing, and one that is seen waits for the last answer", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const page = { visibilityState: "hidden" };
  const answers = [];
  const ask = () => new Promise((good, bad) => answers.push({ good, bad }));
  const after = async (ms) => { t.mock.timers.tick(ms); await new Promise(setImmediate); return answers.length; };
  const stop = askWhileSeen(ask, 3_000, page);
  assert.equal(await after(30_000), 0);
  page.visibilityState = "visible"; // they came back
  assert.equal(await after(3_000), 1);
  assert.equal(await after(30_000), 1, "the first answer is not here yet");
  answers[0].bad(new Error("The app is restarting."));
  await new Promise(setImmediate);
  assert.equal(await after(3_000), 2, "a failure does not end it");
  answers[1].good();
  await new Promise(setImmediate);
  stop();
  assert.equal(await after(30_000), 2);
});
