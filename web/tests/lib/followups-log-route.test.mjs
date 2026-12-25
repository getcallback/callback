// POST /api/followups/log must answer 400, not 500, when `channel` arrives as
// a non-string JSON value: it is trimmed before validation, so a number or
// object there used to throw a TypeError out of the handler.
//
// Run:  node --experimental-strip-types --test tests/lib/followups-log-route.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/web-ts-alias-loader.mjs";

const { POST } = await import("../../src/app/api/followups/log/route.ts");

for (const channel of [20261124, true, {}, ["Email"]]) {
  test(`a non-string channel (${JSON.stringify(channel)}) answers 400`, async () => {
    const res = await POST(new Request("http://127.0.0.1/api/followups/log", { method: "POST", body: JSON.stringify({ appNum: 1, company: "Acme", channel }) }));
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "channel must be a string");
  });
}
