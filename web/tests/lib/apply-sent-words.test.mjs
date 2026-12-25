import assert from "node:assert/strict";
import { test } from "node:test";
import { saysSent } from "../../src/lib/apply/sent-words.mjs";

test("a page that thanks them for applying is a sent application, and a form with a fault is not", () => {
  for (const page of ["Thank you for applying!\nWe will be in touch.", "Your application was successfully submitted", "Application submitted", "We’ve received your application", "Thanks for your interest in Acme"]) assert.ok(saysSent(page), page);
  for (const page of ["", "Submit application", "Please fix the errors below. Resume is required.", "Sign in to finish your application", "Enter the code we sent to your email", "Applications are reviewed weekly"]) assert.equal(saysSent(page), null, page);
});
