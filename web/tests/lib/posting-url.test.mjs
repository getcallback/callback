import assert from "node:assert/strict";
import test from "node:test";
import { soleMarkdownLinkTarget } from "../../src/lib/posting-url.mjs";
import { soleMarkdownLink } from "../../../engine/tracker-parse.mjs";

test("soleMarkdownLinkTarget reads a cell that is exactly one link, as tracker-parse.mjs does", () => {
  const cells = [
    "[1](../reports/001-acme-(berlin)-2026-10-01.md)",
    "  [1](<../reports/001 acme.md>)  ",
    "[1](../reports/001-a.md), [2](../reports/002-b.md)",
    "see [1](../reports/001-a.md)",
    "[1](../reports/001-a.md) (moved)",
    "—",
    "",
  ];
  for (const cell of cells) {
    assert.equal(soleMarkdownLinkTarget(cell), soleMarkdownLink(cell)?.target ?? null, cell);
  }
  assert.equal(soleMarkdownLinkTarget("[1](../reports/001-a.md), [2](../reports/002-b.md)"), null);
  assert.equal(soleMarkdownLinkTarget(" [1](../reports/001-a.md) "), "../reports/001-a.md");
  assert.equal(soleMarkdownLinkTarget(undefined), null);
});
