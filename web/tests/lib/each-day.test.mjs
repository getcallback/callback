import assert from "node:assert/strict";
import { test } from "node:test";
import { eachDay } from "../../src/lib/each-day.mjs";

test("a page left open is read again once on each new day that somebody can see it, and only somebody who is there counts as a visit", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: new Date(2027, 0, 4, 22) });
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = Object.assign(new EventTarget(), { document });
  let [read, visits, down] = [0, 0, false];
  const stop = eachDay({ read: async () => { if (down) throw new Error("The app starts again."); read += 1; }, here: () => { visits += 1; } }, win);
  const now = async () => { await new Promise(setImmediate); return [read, visits]; };
  const pass = (ms) => { t.mock.timers.tick(ms); return now(); };
  const HOUR = 3_600_000;
  assert.deepEqual(await now(), [0, 1], "they opened it");
  win.dispatchEvent(new Event("focus"));
  assert.deepEqual(await now(), [0, 1], "coming back on the same day reads nothing again");

  document.visibilityState = "hidden";
  assert.deepEqual(await pass(10 * HOUR), [0, 1], "nobody sees it in the night");
  document.visibilityState = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  win.dispatchEvent(new Event("focus"));
  assert.deepEqual(await now(), [1, 2], "back in the morning");

  assert.deepEqual(await pass(24 * HOUR), [2, 2], "in front all day and all night, with nobody there");
  win.dispatchEvent(new Event("pointermove"));
  win.dispatchEvent(new Event("keydown"));
  assert.deepEqual(await now(), [2, 3]);

  down = true;
  assert.deepEqual(await pass(24 * HOUR), [2, 3]);
  down = false;
  assert.deepEqual(await pass(15_000), [3, 3], "what failed is tried again");
  stop();
  win.dispatchEvent(new Event("keydown"));
  assert.deepEqual(await pass(48 * HOUR), [3, 3]);
});
