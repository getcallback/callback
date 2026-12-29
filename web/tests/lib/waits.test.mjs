// The numbers beside the places in the window of the Mac.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitsIn } from "../../src/lib/waits.mjs";

const step = (href, button = "Open it") => ({ href, button });

test("each place has the number of things Today has for it", () => {
  assert.deepEqual(waitsIn([step("/applications/3#offer"), step("/applications/3"), step("/applications/messages"), step("/interviews/round-1?track=ai"), step("/you#people")], 4), { "/jobs": 4, "/applications": 2, "/interviews": 1 });
});

test("a day that needs nothing has no number", () => {
  assert.deepEqual(waitsIn([step("/applications/3", null), step("/jobs")], 0), { "/jobs": 0, "/applications": 0, "/interviews": 0 });
});
