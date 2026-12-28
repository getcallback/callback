import assert from "node:assert/strict";
import test from "node:test";
import { parseFollowupId } from "../../src/lib/followup-id.mjs";

test("parseFollowupId accepts positive safe integer numbers and canonical strings", () => {
  for (const [input, expected] of [
    [1, 1],
    [42, 42],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    ["1", 1],
    [" 42 ", 42],
    [String(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER],
  ]) {
    assert.equal(parseFollowupId(input), expected);
  }
});

test("parseFollowupId rejects coercible prefixes and non-positive or unsafe values", () => {
  for (const input of [
    undefined,
    null,
    "",
    "0",
    0,
    -1,
    "-1",
    1.5,
    "1.5",
    "1e2",
    "42junk",
    "01",
    Number.MAX_SAFE_INTEGER + 1,
    String(Number.MAX_SAFE_INTEGER + 1),
    [],
    {},
  ]) {
    assert.equal(parseFollowupId(input), null, `expected ${JSON.stringify(input)} to be rejected`);
  }
});


