import assert from "node:assert/strict";
import { test } from "node:test";
import { searchable, searchFor } from "../../src/lib/search.mjs";

test("a search finds a name however its accents and its apostrophe are typed", () => {
  const post = "Backend Engineer Müller’s Söhne Zürich";
  for (const query of ["", "zurich", "ZÜRICH", "muller's", "Müller’s  backend", "sohne zürich"]) assert.equal(searchFor(query)(post), true, query);
  for (const query of ["zurich berlin", "bern"]) assert.equal(searchFor(query)(post), false, query);
  assert.equal(searchable("Café"), "cafe");
});
