// The page of a job they brought says why no search showed it, and its one button changes the search and takes that back.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { loadReads, saveNote } from "../../../agent/job-reads.mjs";
import { writeWhole } from "../../../agent/kits.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a job they brought says why I had not shown it, and the fix is made and taken back", async (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "callback-missed-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const file = path.join(root, "portals.yml");
  const portals = () => readFileSync(file, "utf8");
  const before = 'title_filter:\n  positive: ["Tailor"]\nlocation_filter:\n  allow: ["India", "Remote"]\ntracked_companies: []\n';
  writeWhole(file, before);
  const { id } = [...loadReads(root).values()].find(({ state, read }) => state === "read" && read.employer_named);
  const [{ GET }, { POST }] = [await import("../../src/app/api/jobs/[id]/route.ts"), await import("../../src/app/api/jobs/[id]/missed/route.ts")];
  const params = Promise.resolve({ id });
  const missed = async () => (await (await GET(new Request("http://127.0.0.1/"), { params })).json()).missed;
  const post = async (body) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body) }), { params }); return [res.status, await res.json()]; };

  assert.equal(await missed(), null, "I found it myself");
  saveNote(id, { added: true }, root);
  const { why, fix } = await missed();
  assert.match(why, /^I do not look for the title “/);
  assert.equal((await post({ fix: "watch" }))[0], 409);
  assert.equal(portals(), before);
  const [status, { id: change, done, next }] = await post({ fix: fix.kind });
  assert.deepEqual([status, next?.fix?.kind === "title"], [200, false]);
  assert.match(done, /too from now on\.$/);
  assert.notEqual(portals(), before);
  assert.equal((await post({ undo: "another" }))[0], 409, "another window made that one");
  assert.deepEqual(await post({ undo: change }), [200, { ok: true }]);
  assert.equal(portals(), before);
  assert.equal((await post({ undo: change }))[0], 409);
});
