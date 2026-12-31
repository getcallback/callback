import assert from "node:assert/strict";
import test from "node:test";
import { BEHIND, BUSY, ClaudeLimitError, MISSING, OLD, OUT, awayIn, whyAway } from "../../../agent/claude.mjs";
import { NO_LINE } from "../../../agent/online.mjs";
import { waitWords, whenBack } from "../../src/lib/when-back.mjs";

test("work that waits says when it goes on: once they did their part, or when it passes", () => {
  const says = (why) => waitWords(whyAway(awayIn(why))).split(". ").at(-1);
  assert.deepEqual([OUT, OLD, BEHIND, MISSING].map(says), ["Sign in, and I continue by myself.", "I continue by myself once it is updated.", "I continue by myself once it is updated.", "I continue by myself once it is here."]);
  assert.deepEqual([BUSY, NO_LINE].map(says), Array(2).fill("I continue by myself when it is back."));
  assert.equal(waitWords(whyAway(new ClaudeLimitError("resets 5pm"))), "Your Claude plan is used up until 5 pm. I continue by myself when it is back.");
});

test("what I paused by myself says once when it goes on, and that they need not wait", () => {
  const why = whyAway(awayIn("I paused my own work, because less than 30% of your Claude plan is left. It goes on Thursday at 2:30 am."));
  assert.equal(waitWords(why), "I paused my own work, because less than 30% of your Claude plan is left. It goes on Thursday at 2:30 am. What you ask me for does not wait.");
  assert.equal(whenBack(why), "then");
});
