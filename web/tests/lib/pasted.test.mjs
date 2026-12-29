import assert from "node:assert/strict";
import { test } from "node:test";
import { besideList, opened, partNamed, sameQuery } from "../../src/lib/opened.mjs";
import { readPasted, shortName } from "../../src/lib/pasted.mjs";

test("a link is a link with or without its https://, and words stay words", () => {
  const url = (text) => readPasted(text).url;
  assert.deepEqual(["www.linkedin.com/jobs/view/123", " jobs.lever.co/acme/1a2b ", "HTTPS://acme.test/jobs/1", "acme.com"].map(url), ["https://www.linkedin.com/jobs/view/123", "https://jobs.lever.co/acme/1a2b", "HTTPS://acme.test/jobs/1", "https://acme.com"]);
  assert.deepEqual(readPasted("jobs.acme.com/roles/12\n\nBackend engineer\nPune"), { url: "https://jobs.acme.com/roles/12", text: "Backend engineer\nPune" });
  for (const words of ["Backend engineer at Acme", "Node.js\nWe need someone", "Node.js/React\nWe need someone", "hello", "ada@acme.com", "https://", ""]) assert.deepEqual(readPasted(words), { url: "", text: words });
});

test("a short message with one link in it is that link, and a post with one in it is still a post", () => {
  for (const said of ["Have a look at this one https://acme.test/jobs/1", "Hi!\n(https://acme.test/jobs/1).\nLooks like you"]) assert.deepEqual(readPasted(said), { url: "https://acme.test/jobs/1", text: "" });
  for (const words of ["https://acme.test/1 or https://acme.test/2", `Backend engineer. ${"We build tools. ".repeat(20)}Apply at https://acme.test/jobs/1`]) assert.deepEqual(readPasted(words), { url: "", text: words });
});

test("each job I am adding has a name of its own before I have read it", () => {
  assert.equal(shortName("https://www.jobs.acme.test/roles/12/?utm=x", ""), "jobs.acme.test/roles/12");
  assert.equal(shortName("", "\n Backend engineer \nPune"), "“Backend engineer”");
  assert.equal(shortName("", `Engineer ${"x".repeat(80)}`).length, 63);
});

test("an address has something open only when it names a job, a company or a part of Interviews", () => {
  assert.deepEqual(["view=stretch&q=ai", "list=all", "", "view=stretch&job=a1", "company=Acme&list=all", "application=7", "open=real&job=7"].map(opened), ["", "", "", "a1", "Acme", "7", "7 real"]);
});

test("the part an address names is found, and a bare % in it breaks nothing", () => {
  assert.deepEqual(["", "#", "#cv", "#what%20they%20said", "#100%"].map(partNamed), ["", "", "cv", "what they said", "100%"]);
});

test("two spellings of one address are the same address", () => {
  assert.ok(sameQuery("company=Zebra%20Works", "company=Zebra+Works"));
  assert.ok(!sameQuery("company=Zebra+Works", "company=Zebra"));
});

test("an application stands beside its list, and its CV or its form does not", () => {
  assert.deepEqual(["/applications/12", "/applications/offers", "/applications", "/applications/12/cv", "/applications/call", "/jobs"].map(besideList), [true, true, false, false, false, false]);
});
