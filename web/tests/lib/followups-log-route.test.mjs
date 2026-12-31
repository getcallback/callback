// POST /api/followups/log must answer 400, not 500, when `channel` arrives as
// a non-string JSON value: it is trimmed before validation, so a number or
// object there used to throw a TypeError out of the handler.
//
// Run:  node --experimental-strip-types --test tests/lib/followups-log-route.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { tmpdir } from "node:os";
import "../helpers/web-ts-alias-loader.mjs";

process.env.CALLBACK_ROOT = fs.mkdtempSync(path.join(tmpdir(), "followups-root-"));
test.after(() => fs.rmSync(process.env.CALLBACK_ROOT, { recursive: true, force: true }));
const { DELETE, POST } = await import("../../src/app/api/followups/log/route.ts");

for (const channel of [20261124, true, {}, ["Email"]]) {
  test(`a non-string channel (${JSON.stringify(channel)}) answers 400`, async () => {
    const res = await POST(new Request("http://127.0.0.1/api/followups/log", { method: "POST", body: JSON.stringify({ appNum: 1, company: "Acme", channel }) }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "channel must be a string");
  });
}

test("a full disk leaves the follow-ups as they were, and says that nothing was saved", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(tmpdir(), "followups-")), "follow-ups.md");
  process.env.CALLBACK_FOLLOWUPS = file;
  t.after(() => { delete process.env.CALLBACK_FOLLOWUPS; fs.rmSync(path.dirname(file), { recursive: true, force: true }); });
  const save = () => POST(new Request("http://127.0.0.1/api/followups/log", { method: "POST", body: JSON.stringify({ appNum: 1, company: "Acme", channel: "Email" }) }));
  assert.equal((await save()).status, 200);
  const before = fs.readFileSync(file, "utf8");
  for (const name of ["writeFileSync", "appendFileSync"]) {
    const write = fs[name];
    t.mock.method(fs, name, (to, text, ...rest) => {
      if (!String(to).includes("follow-ups.md") || String(to).includes(".lock")) return write(to, text, ...rest);
      write(to, String(text).slice(0, String(text).length / 2), ...rest);
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    });
  }
  syncBuiltinESMExports();
  const res = await save();
  t.mock.restoreAll();
  syncBuiltinESMExports();
  assert.deepEqual([res.status, /no room/.test((await res.json()).error)], [500, true]);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("a message that was taken back in another window is said to be gone, in words", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(tmpdir(), "followups-")), "follow-ups.md");
  process.env.CALLBACK_FOLLOWUPS = file;
  t.after(() => { delete process.env.CALLBACK_FOLLOWUPS; fs.rmSync(path.dirname(file), { recursive: true, force: true }); });
  const undo = async () => (await (await DELETE(new Request("http://127.0.0.1/api/followups/log", { method: "DELETE", body: JSON.stringify({ num: 3 }) }))).json()).error;
  assert.equal(await undo(), "That one is already gone. Reload the page.");
  fs.writeFileSync(file, "# Follow-ups\n");
  assert.equal(await undo(), "That one is already gone. Reload the page.");
});
