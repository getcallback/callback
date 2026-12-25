// Tests for personalization.mjs — the section-safe logic behind
// /api/personalization and setPersonalization. Imports directly from the module
// (single source of truth) so test and production code can never drift.
//
// Run:  node --test tests/lib/personalization.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atomicWriteWithBackup } from "../../src/lib/core/safe-write.ts";

import * as core from "../../../engine/lib/personalization.mjs";
const { scanHeadings, sectionState } = core;


// The REAL shipped template, not a synthetic one: if its headings change, this
// fails here rather than silently leaving a section unaddressable.
const TEMPLATE = readFileSync(new URL("../../../modes/_profile.template.md", import.meta.url), "utf8");

test("an empty/missing file reports every section as 'missing'", () => {
  for (const s of sectionState("", TEMPLATE)) assert.equal(s.state, "missing");
});

test("a heading with an empty body is reported as 'missing'", () => {
  const user = `## Your Exit Narrative\n\n## Your Target Roles\n\nSome custom roles\n`;
  const st = sectionState(user, TEMPLATE);
  assert.equal(st.find((s) => s.id === "exitNarrative")?.state, "missing");
  assert.equal(st.find((s) => s.id === "targetRoles")?.state, "filled");
});

// ── byte preservation ───────────────────────────────────────────────────
// The file is the user's. Everything outside the replaced body must come back
// as the SAME BYTES, not as an equivalent document.

/** Assert `merged` is `before` with exactly one span swapped for `body`. */
function assertOnlyBodySwapped(before, merged, body) {
  const at = merged.indexOf(body);
  assert.ok(at !== -1, "the new body is in the file");
  const tail = merged.slice(at + body.length);
  assert.equal(merged.slice(0, at), before.slice(0, at), "bytes before the body are untouched");
  assert.ok(before.endsWith(tail), "bytes after the body are untouched");
}

// ── the file: template lookup, atomic write ─────────────────────────────

/** A split install: the engine checkout and the user's data in two directories. */
function splitInstall(t, { template = TEMPLATE, profile } = {}) {
  const base = mkdtempSync(join(tmpdir(), "co-personalization-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const codeRoot = join(base, "checkout");
  const dataRoot = join(base, "data");
  mkdirSync(join(codeRoot, "modes"), { recursive: true });
  mkdirSync(join(dataRoot, "modes"), { recursive: true });
  if (template !== null) writeFileSync(join(codeRoot, "modes", "_profile.template.md"), template);
  if (profile !== undefined) writeFileSync(join(dataRoot, "modes", "_profile.md"), profile);
  return { codeRoot, dataRoot, file: join(dataRoot, "modes", "_profile.md") };
}

test("template comparison strips comments until none is left", () => {
  // One pass over a nested opener leaves a new `<!--` behind (CodeQL js/incomplete-multi-character-sanitization).
  const tpl = "## Your Comp Targets\n\n<!-- hint -->\n\nbody\n";
  const user = "## Your Comp Targets\n\n<!<!-- a -->-- b -->\n\nbody\n";
  assert.equal(sectionState(user, tpl).find((s) => s.id === "compTargets").state, "template");
});

test("template comparison drops a comment that is never closed", () => {
  // The opener hides the rest of the section when rendered, so it is not content the user wrote.
  const tpl = "## Your Comp Targets\n\n<!-- hint -->\n\nbody\n";
  const user = "## Your Comp Targets\n\nbody\n\n<!-- half a note\n";
  assert.equal(sectionState(user, tpl).find((s) => s.id === "compTargets").state, "template");
});
