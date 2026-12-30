// "I did it": what came of the small thing they did before they wrote to a company, saved and taken back. Everyone here is made up.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { loadKit, saveKit, writeWhole } from "../../../agent/kits.mjs";
import { loadPitch } from "../../../agent/pitch.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("what they did first is kept in their words, and the letter that says so is in doubt again once they take it back", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-did-first-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { PATCH } = await import("../../src/app/api/applications/[n]/route.ts");
  const patch = async (did_first) => (await PATCH(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify({ did_first }) }), { params: Promise.resolve({ n: "1" }) })).status;
  const says = "I ran 27 searches over your sample notes.";
  saveKit("1", { letter: says, letter_doubts: [], answers: [{ question: "Why us?", answer: says, options: [], needs_you: false, doubts: ["Kafka"] }] }, root);
  assert.deepEqual([await patch({ words: " ", link: "" }), await patch({ words: "I ran it.", link: "javascript:alert(1)" }), loadKit("1", root).did_first], [400, 400, undefined]);
  assert.equal(await patch({ words: "I ran 27 searches over your sample notes.", link: "github.com/tara-quill/notes" }), 200);
  const { did_first: did, evaluation, letter_doubts: calm } = loadKit("1", root);
  assert.deepEqual([did.words, did.link, did.what, calm], [says, "https://github.com/tara-quill/notes", evaluation.try_first.what, []]);
  assert.equal(await patch(null), 200);
  const { did_first: gone, letter_doubts: doubts, answers: [answer] } = loadKit("1", root);
  assert.equal(gone, null);
  assert.match(JSON.stringify(doubts), /27/);
  assert.match(JSON.stringify(answer.doubts), /Kafka.*27/, "what I found in it before stays");

  const { PATCH: ofCompany } = await import("../../src/app/api/companies/route.ts");
  const tell = async (body) => (await ofCompany(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify(body) }))).status;
  writeWhole(path.join(root, "data", "pitches", "fernhill.json"), JSON.stringify({ at: "2026-11-01T08:00:00.000Z", try_first: { what: "Run their matcher.", where: "https://docs.fernhill.example.com" } }));
  assert.deepEqual([await tell({ company: "Nobody Yet", did_first: null }), await tell({ company: "Fernhill" }), await tell({ company: "Fernhill", did_first: { words: "" } }), await tell({ company: "Fernhill", did_first: { words: "It missed 4.", link: "" } })], [404, 404, 400, 200]);
  assert.deepEqual([loadPitch("Fernhill", root).did_first.words, loadPitch("Fernhill", root).did_first.what], ["It missed 4.", "Run their matcher."]);
  assert.equal(await tell({ company: "Fernhill", did_first: null }), 200);
  assert.equal(loadPitch("Fernhill", root).did_first, null);
});
