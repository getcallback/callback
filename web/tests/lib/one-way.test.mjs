// Two things the app does in one place only, because a second way would miss what the first one knows.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const src = fileURLToPath(new URL("../../src/", import.meta.url));
const files = listTree(src, { match: /\.(tsx?|mjs)$/ }).map((file) => [path.relative(src, file).replaceAll(path.sep, "/"), readFileSync(file, "utf8")]);
const having = (words) => files.filter(([, text]) => words.test(text)).map(([file]) => file);

test("every screen asks for a page through the router that knows when it is there, so a second press waits for it", () => {
  assert.deepEqual(having(/import (?:type )?\{[^}]*\buseRouter\b[^}]*\} from "next\/navigation"/), ["lib/use-router.ts"]);
});

test("the agent is loaded through its one queue", () => {
  assert.deepEqual(having(/rootScript\(\s*["'`]agent\//), []);
});
