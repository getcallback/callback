// What the app does in one way only, because a second way would miss what the first one knows, or look like another app.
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

test("details stand beside each other with a comma, never with a dot in the middle", () => {
  const dots = /join\(["'`] · ["'`]\)/;
  const agent = fileURLToPath(new URL("../../../agent/", import.meta.url));
  // In `history.mjs` it is in the name of what they typed and did not save yet, and the page says it with a comma.
  assert.deepEqual(having(dots), ["lib/you/history.mjs"]);
  assert.deepEqual(listTree(agent, { match: /\.mjs$/ }).filter((file) => dots.test(readFileSync(file, "utf8"))), []);
});

test("a sentence about what went wrong has the same weight everywhere", () => {
  assert.deepEqual(having(/role="alert" className="(?![^"]*font-medium)[^"]*text-problem/), []);
});
