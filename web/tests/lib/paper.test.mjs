import assert from "node:assert/strict";
import { test } from "node:test";
import { paperIn } from "../../src/lib/paper.mjs";

test("a link to a PDF of theirs, a download of it and a picture of it are the same file, and nothing else is one", () => {
  for (const address of ["/api/applications/3/file", "/api/applications/3/file?download", "/api/applications/3/file?picture&at=2026-10-01T07%3A00"]) assert.equal(paperIn(address), "/api/applications/3/file");
  assert.equal(paperIn("/api/applications/3/file?letter&download"), "/api/applications/3/file?letter");
  assert.equal(paperIn("/api/cv-page?n=3"), "/api/cv-page?n=3");
  for (const address of ["/api/applications/3/calendar", "/api/cv-page/fonts/Barlow.woff2", "/applications/3/cv", "https://example.com/api/cv-page", null]) assert.equal(paperIn(address), null);
});
