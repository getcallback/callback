import assert from "node:assert/strict";
import { test } from "node:test";
import { forReading } from "../../src/lib/old-study.mjs";

test("an old study reads in the words of the app, with the post apart and nothing meant for scripts", () => {
  const report = "# Lumen Labs\n\n**Score:** 4.2\n**URL:** https://example.com\n\n---\n\n## A) Role Summary\n\nThey build search.\n\n| Python | critical | strong |\n\n## Job Description (archived verbatim)\n\nWe need an engineer.\n\n## Machine Summary\n\nscore: 4.2\n";
  const { study, post } = forReading(report);
  assert.equal(study.trim(), "## The job\n\nThey build search.\n\n| Python | Must have | You have it |");
  assert.equal(post.trim(), "We need an engineer.");
  assert.equal(forReading("## Pay\n").post, null);
});
