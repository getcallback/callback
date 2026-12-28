import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "../../src/lib/soon.mjs";

test("one press waits once, however often React asks, and the next press waits anew", async () => {
  const jobs = waitFor("/jobs", 5_000);
  let over = false;
  void jobs.then(() => { over = true; });
  assert.equal(waitFor("/jobs", 5_020), jobs);
  assert.equal(over, false);
  await jobs;
  assert.equal(waitFor("/jobs", 5_210), jobs, "it is over, so the shape may show");
  const you = waitFor("/you", 5_300);
  assert.notEqual(you, jobs);
  const again = waitFor("/jobs", 5_400);
  assert.notEqual(again, jobs, "they went back to the first one");
  assert.notEqual(waitFor("/jobs", 9_000), again, "and pressed it later on");
});
