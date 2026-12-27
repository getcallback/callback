import assert from "node:assert/strict";
import { test } from "node:test";
import { markSessionHandedOff, shouldPruneSession } from "../../src/lib/apply/session-retention.mjs";

const MAX_AGE = 15 * 60_000;
const now = 1_000_000;

test("cleanup prunes only old forms that were never handed to the person", () => {
  const oldUnshown = { createdAt: now - MAX_AGE - 1 };
  const atBoundary = { createdAt: now - MAX_AGE };
  const recentUnshown = { createdAt: now - 1 };
  const handedOff = { createdAt: now - MAX_AGE - 1 };

  markSessionHandedOff(handedOff);

  assert.equal(shouldPruneSession(oldUnshown, now), true, "old unshown form is cleaned up");
  assert.equal(shouldPruneSession(atBoundary, now), false, "the age boundary is retained");
  assert.equal(shouldPruneSession(recentUnshown, now), false, "recent unshown form is retained");
  assert.equal(shouldPruneSession(handedOff, now), false, "a handed-off form stays open");
});
