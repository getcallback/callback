// The app loads the agent and the engine when it runs, where the type check cannot look. So every name that a type expects of such a file has to be exported there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";

const root = new URL("../../../", import.meta.url);
const files = listTree(fileURLToPath(new URL("web/src", root))).filter((file) => /\.(?:tsx?|mjs)$/.test(file)).map((file) => [path.basename(file), readFileSync(file, "utf8").replace(/\/\*[^]*?\*\/|(?<!:)\/\/.*/g, "")]);

/** What stands between the bracket that opens at or after `from` and the one that closes it. */
function inBraces(text, from) {
  const start = text.indexOf("{", from);
  for (let i = start, depth = 0; i < text.length; i++) if (!(depth += text[i] === "{" ? 1 : text[i] === "}" ? -1 : 0)) return text.slice(start + 1, i);
}

/** The names of a type, without those of the types inside it. */
function names(type) {
  let flat = type.replaceAll("=>", " ");
  for (let before; before !== flat;) { before = flat; flat = flat.replace(/\([^()]*\)|\{[^{}]*\}|<[^<>]*>|\[[^[\]]*\]/g, ""); }
  return [...flat.matchAll(/(\w+)(\?)?\s*:/g)].filter(([, , mayMiss]) => !mayMiss).map(([, name]) => name);
}

test("every name the app expects from the agent and the engine is there", async () => {
  const missing = [];
  let asked = 0;
  for (const [file, text] of files) for (const call of text.matchAll(/\b(agent|engine)<(?:(\w+)>|\{)/g)) {
    const [, folder, named] = call;
    const at = named && new RegExp(`(?:type|interface) ${named}(?: =)? \\{`);
    const home = named ? files.find(([name, other]) => name === file && at.test(other)) ?? files.find(([, other]) => at.test(other)) : [file, text];
    assert.ok(home, `${file}: write the type ${named} as { its names }`);
    const type = inBraces(home[1], named ? home[1].search(at) : call.index);
    const [, module] = text.slice(call.index + (named ? 0 : type.length)).match(/>\("([\w/-]+)"\)/);
    const given = await import(new URL(`${folder}/${module}.mjs`, root));
    const expected = names(type);
    assert.ok(expected.length, `${file} names nothing of ${module}`);
    asked += expected.length;
    missing.push(...expected.filter((name) => !(name in given)).map((name) => `${file}: ${folder}/${module}.mjs does not export ${name}`));
  }
  assert.ok(asked > 150, `only ${asked} names were found`);
  assert.deepEqual(missing, []);
});

// A name in quotes is all that the app has of these files, so one that moved is missed only when somebody opens the page.
test("every file of the agent and the engine that the app loads by its name is there", () => {
  const loaded = files.flatMap(([file, text]) => [...text.matchAll(/\bload\("((?:agent|engine)\/[\w/-]+)"\)/g)].map(([, name]) => [file, name]));
  assert.ok(loaded.length >= 9, `only ${loaded.length} were found`);
  assert.deepEqual(loaded.filter(([, name]) => !existsSync(new URL(`${name}.mjs`, root))), []);
});
