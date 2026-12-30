// What the page of a company says about its job board, when the rules of that board keep software out. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { writeWhole } from "../../../agent/kits.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a board I may not read is never one that I check, and both pages say why", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-companies-route-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  writeWhole(path.join(root, "config", "profile.yml"), JSON.stringify({ location: { country: "India", city: "Pune" } }));
  writeWhole(path.join(root, "portals.yml"), JSON.stringify({ title_filter: { positive: ["Engineer"] }, tracked_companies: [
    { name: "Fernhill", careers_url: "https://jobs.lever.co/fernhill" }, { name: "Kite Freight", careers_url: "https://www.paycomonline.net/v4/ats/web.php/portal/1/career-page" },
    { name: "Lantern Tools", provider: "ultipro" }, { name: "Oracle", careers_url: "https://careers.oracle.com" }, { name: "Umbra", careers_url: "https://jobs.lever.co/umbra", enabled: false },
  ] }));
  const { GET } = await import("../../src/app/api/companies/route.ts");
  const says = async (name) => { const { watched, closed } = await (await GET(new Request(`http://127.0.0.1/?company=${encodeURIComponent(name)}`))).json(); return [watched, closed]; };
  assert.deepEqual(await Promise.all(["Fernhill", "Kite Freight", "Lantern Tools", "Oracle", "Umbra", "Nobody Yet"].map(says)), [[true, null], [false, "Paycom"], [false, "UKG"], [false, "Oracle"], [false, null], [false, null]]);
  const { readPortals } = await import("../../src/lib/you/server.ts");
  const { companies, closed } = await readPortals();
  assert.deepEqual([companies.map(({ name }) => name), closed.map(({ name }) => name)], [["Fernhill", "Umbra"], ["Kite Freight", "Lantern Tools", "Oracle"]]);
});
