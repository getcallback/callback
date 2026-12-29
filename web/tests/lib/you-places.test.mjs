import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { loadYaml } from "../../../engine/lib/yaml-document.mjs";

test("a place added on the You page goes to the profile too, and taking the change back restores both", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "co-places-"));
  const before = Object.fromEntries(["CALLBACK_ROOT", "CALLBACK_CODE_ROOT"].map((key) => [key, process.env[key]]));
  Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: fileURLToPath(new URL("../../..", import.meta.url)) });
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; rmSync(root, { recursive: true, force: true }); });
  mkdirSync(join(root, "config"));
  const [profile, portals] = [join(root, "config", "profile.yml"), join(root, "portals.yml")];
  writeFileSync(profile, "# mine\ncompensation:\n  location_flexibility: Hamburg or Lagos\nlocation:\n  # where I live\n  country: Nigeria\n  city: Hamburg, Lagos\n  work_in: [Nigeria, Germany]\n");
  writeFileSync(portals, "location_filter:\n  allow: [Nigeria, Lagos, Hamburg]\n");
  const { POST } = await import("@/app/api/you/note/route.ts");
  const save = async (body) => (await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ key: "places", ...body }) }))).json();
  const location = () => loadYaml(readFileSync(profile, "utf8")).location;
  const [was, list] = [location(), loadYaml(readFileSync(portals, "utf8"))];

  const { searched } = await save({ value: "Lagos or London" });
  assert.deepEqual(searched.looks, ["Nigeria", "Lagos", "London"]);
  assert.deepEqual(location(), { country: "Nigeria", city: "Lagos and London", work_in: ["Nigeria", "United Kingdom"], taken_out: ["Hamburg"] }, "no place of theirs is in Germany any more");
  await save({ value: "Hamburg or Lagos", back: searched.was });
  assert.deepEqual([location(), loadYaml(readFileSync(portals, "utf8"))], [{ ...was, taken_out: [] }, list]);
  assert.match(readFileSync(profile, "utf8"), /^# mine\n[^]*# where I live/);

  // They edit the file of the search by hand while the page is open, and leave a mistake in it.
  writeFileSync(portals, "location_filter: [\n my own: : words\n");
  const kept = readFileSync(profile, "utf8");
  assert.match((await save({ value: "Lagos or London" })).error, /I cannot read your search settings any more/);
  const { PUT } = await import("@/app/api/you/visa/route.ts");
  assert.equal((await PUT(new Request("http://127.0.0.1/", { method: "PUT", body: JSON.stringify({ ends: "2027-06-30" }) }))).status, 409);
  assert.equal(readFileSync(profile, "utf8"), kept, "nothing is changed halfway");
});

test("the country in the profile follows where they live, and stays when the place does not name one", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "co-lives-"));
  const before = Object.fromEntries(["CALLBACK_ROOT", "CALLBACK_CODE_ROOT"].map((key) => [key, process.env[key]]));
  Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: fileURLToPath(new URL("../../..", import.meta.url)) });
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; rmSync(root, { recursive: true, force: true }); });
  for (const folder of ["config", "modes"]) mkdirSync(join(root, folder));
  const [profile, notes] = [join(root, "config", "profile.yml"), join(root, "modes", "_profile.md")];
  writeFileSync(profile, "candidate:\n  location: Bengaluru, India\nlocation:\n  # where I live\n  country: India\n  authorized_in: [India]\n  permit_guessed: true\n");
  writeFileSync(notes, "## Your Location Policy\n\n- Bengaluru\n");
  const { POST } = await import("@/app/api/you/note/route.ts");
  const save = async (value) => (await (await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ key: "location", value }) }))).json()).country;
  const country = () => loadYaml(readFileSync(profile, "utf8")).location.country;

  assert.deepEqual([await save("Berlin"), country()], [{ is: "India", moved: false }, "India"]);
  assert.deepEqual([await save("Pune, India"), country()], [null, "India"]);
  assert.deepEqual([await save("Berlin, Germany"), country()], [{ is: "Germany", moved: true }, "Germany"]);
  assert.match(readFileSync(profile, "utf8"), /# where I live/);
  assert.match(readFileSync(notes, "utf8"), /They live here now[^\n]* Berlin, Germany\.\n/);
});
