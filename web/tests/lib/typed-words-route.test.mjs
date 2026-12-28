// Their own words in a letter or an answer are saved before they are checked, and a check that fails is not one that found nothing.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { loadKit, saveKit } from "../../../agent/kits.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("when the check fails, the words are saved and the earlier doubts that still stand stay", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-typed-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { PATCH } = await import("../../src/app/api/applications/[n]/route.ts");
  const patch = async (body) => (await PATCH(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ n: "1" }) })).status;
  const [stays, goes] = [{ claim: "I'd led 70 people at Fernway", line: "Led a team" }, "95%"];
  saveKit("1", { letter: "Hello", letter_doubts: [stays, goes], answers: [{ question: "Why us?", answer: "x", options: [], needs_you: false, doubts: [goes] }] }, root);

  // The check writes its files in the temporary folder. Without one it cannot run.
  const names = ["TMPDIR", "TEMP", "TMP"];
  const before = names.map((name) => process.env[name]);
  const logged = t.mock.method(console, "error", () => {}).mock;
  for (const name of names) process.env[name] = path.join(root, "gone");
  try {
    assert.deepEqual([await patch({ letter: "Hello. I\u2019d led 70 people at Fernway." }), await patch({ question: "Why us?", answer: "I cut costs by 95% there." })], [200, 200]);
  } finally {
    names.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; });
  }
  const { letter, letter_doubts: doubts, answers: [answer] } = loadKit("1", root);
  assert.deepEqual([letter, doubts, answer.answer, answer.doubts], ["Hello. I\u2019d led 70 people at Fernway.", [stays], "I cut costs by 95% there.", [goes]]);
  assert.equal(logged.callCount(), 2);
  assert.doesNotMatch(JSON.stringify(logged.calls.map(({ arguments: said }) => said)), /Fernway|95/);
});
