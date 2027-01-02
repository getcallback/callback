// The list of what is done, under way and still to come while an application is made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prepareSteps } from "../../src/lib/prepare-steps.mjs";

const now = (step) => prepareSteps(step, "Larkfield").find(({ done }) => done === false);

test("each part is done, under way or still to come, and says so in its own words", () => {
  assert.deepEqual(prepareSteps("Comparing the job with your CV", "Larkfield"), [
    { words: "Read the post", more: null, done: true }, { words: "Looked into Larkfield", more: null, done: true },
    { words: "Comparing the job with your CV", more: null, done: false },
    { words: "Write your CV for it", more: null, done: null }, { words: "Write the letter and answers", more: null, done: null },
  ]);
  for (const start of [null, undefined, "", "Starting", "Something new"]) assert.equal(now(start).words, "Reading the post");
  for (const nobody of ["", "?"]) assert.equal(prepareSteps("Researching the job", nobody)[1].words, "Looking into the company");
});

test("what I am on at this moment stands under its part, unless it says the same", () => {
  assert.deepEqual(now("Reading your CV as the hiring manager"), { words: "Writing your CV for it", more: "Reading your CV as the hiring manager.", done: false });
  assert.equal(now("Writing the CV").more, null);
});

test("every sentence the agent says while it gets an application ready has its part", () => {
  const code = ["tasks", "cv", "read-jobs"].map((name) => readFileSync(new URL(`../../../agent/${name}.mjs`, import.meta.url), "utf8")).join("\n");
  for (const [says, words] of [
    ["Opening the post", "Reading the post"], ["Looking for this job on ", "Reading the post"], ["Researching ", "Looking into Larkfield"], ["Comparing the job with your CV", "Comparing the job with your CV"],
    ["Writing the CV", "Writing your CV for it"], ["Checking the CV", "Writing your CV for it"], ["Fixing the CV, try ", "Writing your CV for it"], ["Giving each line its full row", "Writing your CV for it"],
    ["Reading your CV as the hiring manager", "Writing your CV for it"], ["Writing the letter and answers", "Writing the letter and answers"],
  ]) {
    assert.ok(code.includes(says), `the agent says something else now than "${says}"`);
    assert.equal(now(says).words, words);
  }
});
