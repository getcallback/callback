// Two fonts: San Francisco, which a Mac brings itself, and Barlow on paper. docs/DESIGN.md says why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const files = [...["web/src", "site", "desktop"].flatMap((dir) => listTree(root + dir, { match: /\.(?:css|html|js|mjs|tsx?|swift)$/ })), `${root}agent/update.mjs`];
const code = files.map((file) => [file.slice(root.length), readFileSync(file, "utf8")]);

test("no screen of the app, the window or the website names another font", () => {
  assert.ok(files.length > 100);
  for (const [file, text] of code) assert.doesNotMatch(text, /ui-serif|ui-rounded|Palatino|(?<!sans-)\bserif[;"}]|fonts\.googleapis|next\/font|SF[- ]?Pro/i, file);
});

test("San Francisco has both its names, because Chrome knows only the second", () => {
  for (const [file, text] of code) for (const [stack] of text.matchAll(/-apple-system\b[^;}"`]*/g)) if (!file.endsWith(".swift")) assert.match(stack, /BlinkMacSystemFont|system-ui/, `${file}: ${stack}`);
});

test("San Francisco spaces its own letters", () => {
  for (const [file, text] of code) for (const [line] of text.matchAll(/[^\n{}]*\{[^{}]*letter-spacing:[^{}]*/g)) assert.match(line, /^\s*(?:h1, \.start h2|h1|\.never strong|\.sheet h3|& \.live-name) \{/, `${file}: ${line.trim().slice(0, 90)}`);
});

test("a CV and a letter that the app draws are in Barlow", () => {
  for (const file of ["start/sheet.tsx", "applications/papers.tsx", "applications/words.tsx"]) assert.match(readFileSync(`${root}web/src/components/${file}`, "utf8"), /as-a-cv/);
});
