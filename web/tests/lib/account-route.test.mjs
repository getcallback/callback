// The page asks for the account every few seconds. During an update that may not start Claude Code, because Windows cannot replace a program that runs.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("an old Claude Code is not asked for its version while it is updated", { skip: process.platform === "win32" && "a script cannot stand in for a program there" }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-update-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  const [asked, go] = [path.join(root, "asked"), path.join(root, "go")];
  // The update takes until the file `go` is there, and it brings nothing newer.
  writeFileSync(path.join(root, "claude"), `#!/bin/sh\necho "$1" >> '${asked}'\n[ "$1" = update ] && while [ ! -e '${go}' ]; do sleep 0.05; done\necho '2.1.219 (Claude Code)'\n`, { mode: 0o755 });
  process.env.CALLBACK_ROOT = root;
  process.env.PATH = `${root}${path.delimiter}${process.env.PATH}`;
  const { GET, POST } = await import("../../src/app/api/account/route.ts");
  const calls = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n") : []);
  assert.equal((await (await GET()).json()).old, true);
  const update = POST(new Request("http://127.0.0.1/api/account", { method: "POST", body: JSON.stringify({ install: true }) }));
  while (!calls().includes("update")) await new Promise((done) => setTimeout(done, 20));
  const [{ old }, during] = [await (await GET()).json(), calls()];
  writeFileSync(go, "");
  const { error } = await (await update).json();
  assert.deepEqual([old, during], [true, ["--version", "update"]]);
  assert.match(error, /still too old/);
});

test("somebody who signed out is told so as soon as a step stops for it", { skip: process.platform === "win32" && "a script cannot stand in for a program there" }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-signed-out-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  const out = path.join(root, "out");
  writeFileSync(path.join(root, "claude"), `#!/bin/sh\n[ "$1" = auth ] && { [ -e '${out}' ] && echo '{"loggedIn": false}' || echo '{"loggedIn": true, "email": "ira@example.com"}'; exit; }\necho '99.0.0 (Claude Code)'\n`, { mode: 0o755 });
  process.env.CALLBACK_ROOT = root;
  process.env.PATH = `${root}${path.delimiter}${process.env.PATH}`;
  const { GET } = await import("../../src/app/api/account/route.ts");
  const email = async (query = "") => (await (await GET(new Request(`http://127.0.0.1/api/account${query}`))).json()).email;
  assert.equal(await email(), "ira@example.com");
  writeFileSync(out, "");
  assert.deepEqual([await email(), await email("?fresh")], ["ira@example.com", null]);
});

test("the switch for Fable shows only on a plan that includes it, is off at first, and goes once the first meeting is over", { skip: process.platform === "win32" && "a script cannot stand in for a program there" }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-fable-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  mkdirSync(path.join(root, "config"));
  const plan = path.join(root, "plan");
  writeFileSync(plan, "pro");
  writeFileSync(path.join(root, "claude"), `#!/bin/sh\n[ "$1" = auth ] && { echo "{\\"loggedIn\\": true, \\"email\\": \\"ira@example.com\\", \\"subscriptionType\\": \\"$(cat '${plan}')\\"}"; exit; }\necho '99.0.0 (Claude Code)'\n`, { mode: 0o755 });
  process.env.CALLBACK_ROOT = root;
  process.env.PATH = `${root}${path.delimiter}${process.env.PATH}`;
  const { GET, POST } = await import("../../src/app/api/account/route.ts");
  const fable = async () => (await (await GET(new Request("http://127.0.0.1/api/account?fresh"))).json()).fable;
  assert.equal(await fable(), null, "each call would cost extra there");
  writeFileSync(plan, "ultra");
  assert.deepEqual(await fable(), { on: false });
  const turned = await POST(new Request("http://127.0.0.1/api/account", { method: "POST", body: JSON.stringify({ fable: true }) }));
  assert.deepEqual((await turned.json()).fable, { on: true });
  writeFileSync(path.join(root, "config", "profile.yml"), "candidate: {}\n");
  writeFileSync(path.join(root, "portals.yml"), "");
  assert.equal(await fable(), null);
});

test("a page knows who is signed in before it is drawn, without a look of its own", { skip: process.platform === "win32" && "a script cannot stand in for a program there" }, async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-known-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  const [out, asked] = [path.join(root, "out"), path.join(root, "asked")];
  writeFileSync(path.join(root, "claude"), `#!/bin/sh\n[ "$1" = auth ] && { echo x >> '${asked}'; [ -e '${out}' ] && echo '{"loggedIn": false}' || echo '{"loggedIn": true, "email": "ira@example.com"}'; exit; }\necho '99.0.0 (Claude Code)'\n`, { mode: 0o755 });
  process.env.CALLBACK_ROOT = root;
  process.env.PATH = `${root}${path.delimiter}${process.env.PATH}`;
  const [{ GET }, { claudeNow }] = await Promise.all([import("../../src/app/api/account/route.ts"), import("../../src/lib/agent/claude-account.ts")]);
  const looks = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n").length : 0);
  writeFileSync(out, "");
  await GET(new Request("http://127.0.0.1/api/account?fresh"));
  assert.equal((await claudeNow()).signedIn, false);
  rmSync(out);
  await GET(new Request("http://127.0.0.1/api/account"));
  const before = looks();
  assert.deepEqual([(await claudeNow()).signedIn, looks()], [true, before], "the menu found that they signed in");
});
