// Which tracker row /api/status was asked for, and which part of stdout is the JSON of set-status.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCliJson, trackerRowArg, clientErrorMessage } from "../../src/lib/status-cli.mjs";

test("the JSON document is read even when a warning printed a brace first", () => {
  // Reading on from the first `{` would start inside the warning, and the route would answer 500 for a write that worked.
  const stdout = [
    "warning: ledger append skipped for row {12} (no notes column)",
    '{"ok":true,"changed":true,"statusLogged":true}',
  ].join("\n");
  assert.deepEqual(parseCliJson(stdout), { ok: true, changed: true, statusLogged: true });
});

test("a brace inside a warning is not mistaken for the document when no document follows", () => {
  assert.equal(parseCliJson("warning: nothing to do for {row 4}\n"), null);
});

test("the last JSON object wins, so a diagnostic object cannot shadow the result", () => {
  const stdout = ['{"note":"pre-flight"}', '{"ok":true,"changed":false}'].join("\n");
  assert.deepEqual(parseCliJson(stdout), { ok: true, changed: false });
});

test("the PRETTY-printed success document is read (set-status.mjs prints it multi-line)", () => {
  // A parser that reads one line at a time finds nothing on exactly the runs that worked: only the error is on one line.
  const stdout = [
    "{",
    '  "changed": true,',
    '  "num": 1,',
    '  "company": "Acme",',
    '  "oldStatus": "SKIP",',
    '  "newStatus": "Discarded",',
    '  "statusLogged": true',
    "}",
    "",
  ].join("\n");
  const parsed = parseCliJson(stdout);
  assert.equal(parsed?.changed, true);
  assert.equal(parsed?.statusLogged, true);
  assert.equal(parsed?.newStatus, "Discarded");
});

test("a diagnostic ahead of a pretty document does not break it, and a nested brace is not the start", () => {
  const stdout = [
    "warning: ledger append skipped for row {12}",
    "{",
    '  "changed": true,',
    '  "meta": {',
    '    "source": "web"',
    "  }",
    "}",
  ].join("\n");
  assert.deepEqual(parseCliJson(stdout), { changed: true, meta: { source: "web" } });
});

test("an empty object nested in an array is not mistaken for the document", () => {
  // Printed over several lines, `{}` stands on a line of its own, and a scan from the end reaches it first.
  const stdout = JSON.stringify({ ok: true, changed: true, rows: [{}], statusLogged: true }, null, 2);
  assert.deepEqual(parseCliJson(stdout), { ok: true, changed: true, rows: [{}], statusLogged: true });
});

test("a plain object is required: no output, no JSON, and a bare array all read as absent", () => {
  assert.equal(parseCliJson(""), null);
  assert.equal(parseCliJson("no json at all\n"), null);
  assert.equal(parseCliJson("[1,2,3]\n"), null);
});

test("a tracker row is the # column, so only digits select one", () => {
  assert.equal(trackerRowArg("42"), "42");
  assert.equal(trackerRowArg(42), "42");
  assert.equal(trackerRowArg("  42  "), "42");
});

test("a row selector that cannot name a row is refused before anything is spawned", () => {
  // `n` comes from untrusted JSON: String(n) would send "[object Object]" to --row.
  for (const bad of [{}, [], ["42"], null, undefined, "", "  ", "42abc", "-1", "1.5", "0x2a", true]) {
    assert.equal(trackerRowArg(bad), null, `${JSON.stringify(bad) ?? String(bad)} must not select a row`);
  }
});

test("the CLI's own error text is what the client is told", () => {
  assert.equal(clientErrorMessage({ error: "no row 9999 in the tracker" }), "no row 9999 in the tracker");
});

test("a change made in another tab is said in the user's words, with where it stands now", () => {
  assert.equal(clientErrorMessage({ error: "Tracker #7 is now Interview, not Applied; review it again before retrying", code: "status-changed", currentStatus: "Interview" }), "This changed after you opened the page. It now says “Interviewing”.");
  assert.match(clientErrorMessage({ error: "Cannot write tracker at /home/someone/callback/data/applications.md: ENOSPC", code: "write-failure" }), /^This computer did not let me save that\. Check that there is room/);
  assert.doesNotMatch(clientErrorMessage({ error: "#7 has no logged status change to undo", code: "nothing-to-undo" }), /#7|logged/);
});

test("a crash that printed no JSON never puts stderr in the response body", () => {
  // Stderr is a stack trace with the folders of this computer.
  // The path is put together here because tests/absolute-paths.test.mjs refuses one written out in a source file.
  const root = ["", "Users", "someone", "Developer", "private", "callback"].join("/");
  const stack = [
    `file://${root}/set-status.mjs:41`,
    "        throw new Error('boom');",
    "Error: boom",
    `    at file://${root}/tracker-utils.mjs:118:9`,
  ].join("\n");
  const msg = clientErrorMessage(null, stack);
  assert.equal(msg, "That did not save. Try again.");
  assert.doesNotMatch(msg, new RegExp(root), "no absolute path reaches the client");
  assert.doesNotMatch(msg, /set-status\.mjs/, "no server file name reaches the client");
});

test("a non-string error field is not passed through as one", () => {
  assert.equal(clientErrorMessage({ error: { nested: true } }), "That did not save. Try again.");
  assert.equal(clientErrorMessage({}), "That did not save. Try again.");
});
