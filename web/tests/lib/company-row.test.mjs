import assert from "node:assert/strict";
import { test } from "node:test";
import { noWarning } from "../../src/components/companies/company-row.ts";

test("no warning found, not looked for and could not look are three sentences", () => {
  const at = "2026-01-01";
  const found = noWarning({ at, warnings: [] }, false);
  const not = noWarning(null, false);
  const could = noWarning(null, true);
  assert.equal(new Set([found, not, could]).size, 3);
  assert.equal(noWarning({ at }, false), not, "an older research did not look for warnings");
  assert.equal(noWarning({ at, warnings: [] }, true), found, "what the research before this one found still holds");
});
