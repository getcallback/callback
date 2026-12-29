import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { openKept } from "../../src/lib/cv-page/kept.mjs";
import { comesBack, followed, leftBy, movedOn } from "../../src/lib/kept-words.mjs";
import { sentWords } from "../../src/lib/sent-words.mjs";
import { inLine, unsaved } from "../../src/lib/unsaved.mjs";

test("words go when the work they started is done, and what was written since stays", () => {
  /** What is left of the sent words, and whether the box is emptied, as the work moves on. */
  const follow = (...steps) => {
    let sent = null, spent = false;
    for (const [status, words] of steps) ({ sent, spent } = sentWords(status, words, sent));
    return { sent, spent };
  };
  assert.equal(follow(["running", "They want a call."], ["done", "They want a call."]).spent, true);
  assert.equal(follow(["running", "They want a call."], ["done", "They want a call. On Monday."]).spent, false);
  assert.equal(follow(["running", "They want a call."], ["failed", "They want a call."]).spent, false);
  assert.equal(follow(["running", "a"], [undefined, "a b"], ["running", "a b"], ["done", "a b"]).spent, false, "written after the page was opened again");
  assert.equal(follow([undefined, "a"], ["done", "a"]).spent, false, "work that was over before says nothing about them");
});

test("a field that would not save stops the button, and is sent once more", async () => {
  let refuse = true;
  const sent = [];
  const fields = unsaved(async (change) => { sent.push(change); return !(refuse && change.email); });
  await fields.save("email", { email: "asha@example" });
  await fields.save("notice", { notice: 30 });
  assert.equal(await fields.settle(), "email");
  await fields.save("email", { email: "asha@examp" });
  refuse = false;
  assert.equal(await fields.settle(), null);
  assert.deepEqual(sent.at(-1), { email: "asha@examp" }, "the last thing they typed is what goes");
  assert.equal(fields.has("email"), false);
});

test("a slow save of older words never lands on top of newer ones", async () => {
  const turn = inLine(), slow = Promise.withResolvers(), file = [];
  const first = turn(async () => { await slow.promise; file.push("One."); });
  const second = turn(async () => { file.push("One. Two."); return "saved"; });
  slow.resolve();
  await first;
  assert.equal(await second, "saved");
  assert.deepEqual(file, ["One.", "One. Two."]);
  await assert.rejects(turn(async () => { throw new Error("no"); }));
  assert.equal(await turn(async () => "next"), "next", "one that fails does not stop the ones behind it");
});

test("edits on an earlier CV are kept beside the new ones", () => {
  const [first, second] = [{ lang: "en" }, { lang: "de" }];
  assert.deepEqual(openKept([], "2"), { cv: null, older: [] });
  assert.deepEqual(openKept([{ version: "2", cv: first }], "2"), { cv: first, older: [] });
  assert.deepEqual(openKept([{ version: "1", cv: first }], "2"), { cv: null, older: [first] });
  assert.deepEqual(openKept([{ version: "2", cv: second, older: [first] }], "2"), { cv: second, older: [first] });
  assert.deepEqual(openKept([{ version: "2", cv: second, older: [first] }], "3"), { cv: null, older: [second, first] });
  assert.deepEqual(openKept([{ version: "2", cv: second, older: [first] }], "3", (cv) => cv === second), { cv: null, older: [first] }, "they left while these were being saved, and there is nothing to bring back");
});

test("edits of two windows are both kept, the newest on the page", () => {
  const [first, second, third] = [{ lang: "en" }, { lang: "de" }, { lang: "fr" }];
  assert.deepEqual(openKept([{ version: "2", at: 1, cv: first }, { version: "2", at: 3, cv: second }, null], "2"), { cv: second, older: [first] });
  assert.deepEqual(openKept([{ version: "1", at: 5, cv: third }, { version: "2", at: 3, cv: second, older: [first] }], "2"), { cv: second, older: [third, first] }, "the newest one can be for a CV that was saved since");
  assert.deepEqual(openKept([{ version: "2", at: 1, cv: first }, { version: "2", at: 2, cv: { ...first } }], "2"), { cv: first, older: [] }, "the same edits in both are one");
});

test("words changed somewhere else are never written over unseen, and the same words are no change", () => {
  assert.equal(movedOn("Dear team", "Dear team", "Dear Noor"), null);
  assert.equal(movedOn("Dear team", "Hello team", "Dear Noor").now, "Hello team");
  assert.equal(movedOn("Dear team", "Dear Noor", "Dear Noor"), null, "both windows say the same");
  assert.equal(movedOn("\u201cBest\u201d  work ", '"Best" work', "Good work"), null, "the page has curly quotes where the file has straight ones");
  assert.equal(movedOn(undefined, "Hello team", "Dear Noor"), null, "they have seen it and want theirs");
  assert.equal(movedOn("AI Engineer\nML Engineer", ["AI Engineer", "Data Engineer"], ["AI Engineer"]).now, "AI Engineer\nData Engineer");
});

test("a save says whether to try again, to choose, or to change something", () => {
  assert.equal(leftBy(200, null), null);
  assert.equal(leftBy(null, null), "waiting", "the app is not running");
  assert.equal(leftBy(500, null), "waiting");
  assert.deepEqual(leftBy(507, { error: "The disk is full." }), { error: "The disk is full.", again: true }, "it runs, says why, and saves when there is room again");
  assert.deepEqual(leftBy(409, { error: "Changed.", now: "" }), { now: "" });
  assert.deepEqual(leftBy(400, { error: "Too long." }), { error: "Too long." });
});

test("the second of two windows gets the words of the first one back, and saves over them only when asked", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "co-words-"));
  const before = { CALLBACK_ROOT: process.env.CALLBACK_ROOT, CALLBACK_CODE_ROOT: process.env.CALLBACK_CODE_ROOT };
  Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: fileURLToPath(new URL("../../..", import.meta.url)) });
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; rmSync(root, { recursive: true, force: true }); });
  const { loadKit, saveKit } = await import("../../../agent/kits.mjs");
  const { PATCH } = await import("@/app/api/applications/[n]/route.ts");
  const save = async (body) => { const res = await PATCH(new Request("http://127.0.0.1/", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ n: "7" }) }); return [res.status, (await res.json()).now]; };
  saveKit("7", { company: "Mock Metals", title: "Engineer", letter: "One.", answers: [{ question: "Why us?", answer: "", needs_you: true, options: [] }], messages: [{ at: "a", body: "Hello." }] }, root);
  assert.deepEqual(await save({ letter: "One. From the phone.", from: "One." }), [200, undefined]);
  assert.deepEqual(await save({ letter: "One. From the desk.", from: "One." }), [409, "One. From the phone."]);
  assert.equal(loadKit("7", root).letter, "One. From the phone.");
  assert.deepEqual(await save({ letter: "One. From the desk.", from: "One. From the phone." }), [200, undefined]);
  assert.deepEqual(await save({ question: "Why us?", answer: "Metals", from: "" }), [200, undefined]);
  assert.deepEqual(await save({ question: "Why us?", answer: "Mocks", from: "" }), [409, "Metals"]);
  assert.deepEqual(await save({ message: "a", body: "Hello Noor.", from: "Hello." }), [200, undefined]);
  assert.deepEqual(await save({ message: "a", body: "Hello Kim.", from: "Hello." }), [409, "Hello Noor."]);
  assert.equal((await save({ message: "gone", body: "Hello Kim.", from: "Hello." }))[0], 404, "a message that is gone never says that it saved");
});

test("unsaved words open their box again, unless they closed it", () => {
  assert.deepEqual([null, { text: "Two months", from: "30 days" }, { text: "Two months", from: "30 days", closed: true }].map(comesBack), [false, true, false]);
});

test("a story with a new title keeps the words that are not saved yet", async (t) => {
  const kept = new Map();
  t.after(() => delete globalThis.localStorage);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) } });
  const { keepWords, keptWords, moveWords } = await import("../../src/lib/use-rewrite.ts");
  const words = { text: "We moved it in one night.", from: "" };
  keepWords("story-Old-action", words);
  moveWords("story-Old-action", "story-New-action");
  assert.deepEqual([keptWords("story-Old-action"), keptWords("story-New-action")], [null, words]);
  moveWords("story-New-action", "story-New-action");
  assert.deepEqual(keptWords("story-New-action"), words, "the title came out the same");
});

test("a field that stays on the page follows what is saved, and never loses what they typed", () => {
  assert.equal(followed("30 days", "30 days", "60 days", false), "60 days", "changed under You");
  assert.equal(followed("45 days", "30 days", "60 days", false), "45 days", "other words of theirs");
  assert.equal(followed("30 days", "30 days", "60 days", true), "30 days", "typed, and not saved yet");
  assert.equal(followed("", "", "60 days", false), "60 days", "it was empty");
});
