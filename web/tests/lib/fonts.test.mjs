// One font, Barlow: cut for a screen in the app, the window and the website, and as it is printed on paper. docs/DESIGN.md says why.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const files = [...["web/src", "site", "desktop"].flatMap((dir) => listTree(root + dir, { match: /\.(?:css|html|js|mjs|tsx?|swift)$/ })), `${root}agent/update.mjs`];
const code = files.map((file) => [file.slice(root.length).replaceAll("\\", "/"), readFileSync(file, "utf8")]);
const of = (name) => code.find(([file]) => file === name)[1];

test("no screen of the app, the window or the website names another font", () => {
  assert.ok(files.length > 100);
  for (const [file, text] of code) {
    assert.doesNotMatch(text, /ui-serif|ui-rounded|Palatino|(?<!sans-)\bserif[;"}]|fonts\.googleapis|next\/font|BlinkMacSystemFont|SF[- ]?Pro/i, file);
    // The computer's own font only stands in for a letter that Barlow lacks.
    for (const [before] of text.matchAll(/.{0,20}(?:-apple-system|system-ui)/g)) assert.match(before, /"Barlow Screen", ?(?:-apple-system|system-ui)$/, file);
  }
});

test("only the editor for code has the font for code", () => {
  assert.deepEqual(code.filter(([, text]) => /\bmonospace\b/.test(text)).map(([file]) => file), ["web/src/app/globals.css"]);
  assert.equal(of("web/src/app/globals.css").match(/monospace/g).length, 2); // "ui-monospace, …, monospace" of `.code`
});

test("the website has the same font files as the app", () => {
  const names = readdirSync(`${root}templates/fonts`).filter((name) => name.startsWith("barlow-screen-"));
  assert.deepEqual(names, [400, 500, 600].map((weight) => `barlow-screen-${weight}.woff2`));
  for (const name of names) {
    assert.ok(readFileSync(`${root}templates/fonts/${name}`).equals(readFileSync(`${root}site/fonts/${name}`)), `copy templates/fonts/${name} to site/fonts`);
    assert.ok(of("site/style.css").includes(`url(fonts/${name})`), name);
  }
});

test("the app asks for its font before the first paint, at the address that the styles use", () => {
  const [, before, after] = of("web/src/app/layout.tsx").match(/preload\(`([^`$]+)\$\{weight\}([^`]+)`/);
  for (const weight of [400, 500, 600]) assert.ok(of("web/src/app/globals.css").includes(`url("${before}${weight}${after}")`), String(weight));
});

test("only the largest titles of the website are set tighter", () => {
  for (const [file, text] of code) for (const [line] of text.matchAll(/[^\n{}]*\{[^{}]*letter-spacing:[^{}]*/g)) assert.match(line, /^\s*(?:h1, \.start h2|h1|\.never strong|\.sheet h3|& \.live-name) \{/, `${file}: ${line.trim().slice(0, 90)}`);
});

test("a CV and a letter that the app draws are in Barlow as it is printed", () => {
  for (const file of ["start/sheet.tsx", "applications/papers.tsx", "applications/words.tsx"]) assert.match(of(`web/src/components/${file}`), /as-a-cv/);
});
