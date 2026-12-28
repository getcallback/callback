// Many screen readers hear only what changes in a region that was there before. So a line that comes with its words has
// `data-said`, and src/lib/keep-focus.ts says it. A `role="status"` is there from the start, also while it is empty.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const src = fileURLToPath(new URL("../../src/", import.meta.url));

/** What may come with its words, and why. */
const ALLOWED = ["components/applications/message.tsx"]; // It is there when the message opens, and is said as they fill in one gap after the other.

test("no status comes on the page with its words already in it", () => {
  const files = listTree(src, { match: /\.tsx$/ }).map((file) => path.relative(src, file).split(path.sep).join("/"));
  assert.ok(files.length > 100, "it reads the app");
  assert.deepEqual(files.filter((file) => /(?:\?|&&|:) \(?\s*<\w+ role="status"/.test(readFileSync(path.join(src, file), "utf8"))).sort(), ALLOWED);
});
