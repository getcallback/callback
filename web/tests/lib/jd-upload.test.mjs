// jd-upload.mjs: the browser-safe half of the job description upload,
// shared by the form's check before sending and the route's check on arrival.
//
// Run (from web/):  node --test tests/lib/jd-upload.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { MAX_JD_UPLOAD_BYTES, extensionOf, jdUploadError, jdUploadFormat } from "../../src/lib/jd-upload.mjs";

test("extensionOf: lowercased, and a dotfile has no extension", () => {
  assert.equal(extensionOf("Job Description.PDF"), ".pdf");
  assert.equal(extensionOf("a.b.docx"), ".docx");
  assert.equal(extensionOf("README"), "");
  assert.equal(extensionOf(".txt"), "");
  assert.equal(extensionOf(undefined), "");
});

test("the size limit is 10 MB, and a whole upload stays under Next's 10 MiB proxy body", () => {
  // Next's proxy passes a request body on only up to proxyClientMaxBodySize
  // (10 MiB by default) and cuts the rest, so the route would see a damaged
  // upload instead of one it can call too large.
  assert.equal(MAX_JD_UPLOAD_BYTES, 10_000_000);
  assert.ok(MAX_JD_UPLOAD_BYTES + 64 * 1024 <= 10 * 1024 * 1024);
});

test("jdUploadError: type first, then empty, then size", () => {
  assert.equal(jdUploadError({ name: "posting.pdf", size: 1 }), null);
  assert.equal(jdUploadError({ name: "posting.txt", size: MAX_JD_UPLOAD_BYTES }), null);
  assert.match(jdUploadError({ name: "posting.txt", size: MAX_JD_UPLOAD_BYTES + 1 }), /larger than 10 MB/);
  assert.match(jdUploadError({ name: "posting.md", size: 0 }), /empty/);
  assert.match(jdUploadError({ name: "old.doc", size: 0 }), /\.docx or PDF/, "a known format gets its own reason, even empty");
  for (const name of ["macro.docm", "sheet.xlsx", "page.html", "posting.pdf.exe", "noext", ""]) {
    assert.match(jdUploadError({ name, size: 10 }), /Choose a PDF/, name);
  }
  assert.match(jdUploadError(null), /Choose a PDF/);
});

// A real server on loopback, so the deadline is checked against Node's own
// fetch: the abort has to end both a request with no answer and an answer
// whose body stopped arriving.
async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetchImpl = (path, init) => fetch(base + path, init);
  try {
    return await run(fetchImpl);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const posting = () => new Blob(["Senior engineer posting"], { type: "text/plain" });

