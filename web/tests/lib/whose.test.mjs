import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { FOLDER_HEADER, markOf, whoAnswers } from "../../src/lib/whose.mjs";

/** A server that answers like `head` says, and its address. */
async function serve(t, head, status = 200) {
  const server = http.createServer((_, answer) => answer.writeHead(status, head).end());
  await new Promise((go) => server.listen(0, "127.0.0.1", go));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test("only Callback from this folder counts as ours", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whose-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [mine, second, link] = ["tara", "second", "link"].map((name) => path.join(dir, name));
  for (const folder of [mine, second]) fs.mkdirSync(folder);
  fs.symlinkSync(mine, link, "junction");

  assert.equal(await whoAnswers(await serve(t, { [FOLDER_HEADER]: markOf(mine) }), mine), "ours");
  assert.equal(await whoAnswers(await serve(t, { [FOLDER_HEADER]: markOf(link) }), mine), "ours", "the same folder through a link");
  assert.equal(await whoAnswers(await serve(t, { [FOLDER_HEADER]: markOf(second) }), mine), "other", "a second copy");
  assert.equal(await whoAnswers(await serve(t, {}), mine), "other", "another program");
  assert.equal(await whoAnswers(await serve(t, {}, 500), mine), null, "not ready yet");
  assert.equal(await whoAnswers("http://127.0.0.1:9", mine), null, "nobody");
  assert.match(markOf(mine), /^[0-9a-f]{16}$/, "the path is not in it");
});
