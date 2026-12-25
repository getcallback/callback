import assert from "node:assert/strict";
import { test } from "node:test";
import { saysSent } from "../../src/lib/apply/sent-words.mjs";

test("a page that thanks them for applying is a sent application, and a form with a fault is not", () => {
  for (const page of ["Thank you for applying!\nWe will be in touch.", "Your application was successfully submitted", "Application submitted", "We’ve received your application", "Hi Ada! Your application has been received, and we will write if it fits."]) assert.ok(saysSent(page), page);
  for (const page of ["", "Submit application", "Please fix the errors below. Resume is required.", "Sign in to finish your application", "Enter the code we sent to your email", "Applications are reviewed weekly",
    "Step 2 of 3. Thank you for your interest in Acme.", "Once your application is submitted, our team reads it.", "Once your application has been submitted, you cannot change it.", "Please make sure your application is complete before you press Submit.", "We could not confirm your application was submitted.", "Thank you for your interest. This job is no longer accepting applications.", "You applied to 3 jobs. Sign in"]) assert.equal(saysSent(page), null, page);
});
