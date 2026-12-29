import assert from "node:assert/strict";
import { test } from "node:test";
import { searchable, searchFor } from "../../src/lib/search.mjs";

test("a search finds a name however its accents and its apostrophe are typed", () => {
  const post = "Backend Engineer Müller’s Söhne Zürich";
  for (const query of ["", "zurich", "ZÜRICH", "muller's", "Müller’s  backend", "sohne zürich"]) assert.equal(searchFor(query)(post), true, query);
  for (const query of ["zurich berlin", "bern"]) assert.equal(searchFor(query)(post), false, query);
  assert.equal(searchable("Café"), "cafe");
});

test("a place is found under each of its names, and no other place with it", () => {
  for (const [typed, shown] of [["munich", "München"], ["muenchen", "Munich"], ["cologne", "Köln"], ["koeln", "Köln"], ["zurich", "Zürich"], ["bangalore", "Bengaluru"], ["bengaluru", "Bangalore"], ["gurgaon", "Gurugram"], ["calcutta", "Kolkata"], ["bombay", "Mumbai"], ["duesseldorf", "Düsseldorf"], ["vienna backend", "Backend Engineer Wien"], ["den haag", "The Hague"], ["tokyo", "東京都港区"], ["germany", "Berlin, Deutschland"]]) assert.equal(searchFor(typed)(shown), true, `${typed}: ${shown}`);
  for (const [typed, shown] of [["rome", "Bucharest, Romania"], ["munich", "Münster"], ["vienna backend", "Backend Engineer Berlin"], ["the hague", "The Office"]]) assert.equal(searchFor(typed)(shown), false, `${typed}: ${shown}`);
});
