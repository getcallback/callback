import assert from "node:assert/strict";
import test from "node:test";
import { BEHIND, BUSY, ClaudeLimitError, MISSING, OLD, OUT, awayIn, whyAway } from "../../../agent/claude.mjs";
import { NO_LINE } from "../../../agent/online.mjs";
import { waitWords } from "../../src/lib/when-back.mjs";

test("work that waits says when it goes on: once they did their part, or when it passes", () => {
  const says = (why) => waitWords(whyAway(awayIn(why))).split(". ").at(-1);
  assert.deepEqual([OUT, OLD, BEHIND, MISSING].map(says), ["Sign in, and I continue by myself.", "I continue by myself once it is updated.", "I continue by myself once it is updated.", "I continue by myself once it is here."]);
  assert.deepEqual([BUSY, NO_LINE].map(says), Array(2).fill("I continue by myself when it is back."));
  assert.equal(waitWords(whyAway(new ClaudeLimitError("resets 5pm"))), "Your Claude plan is used up until 5 pm. I continue by myself when it is back.");
});
