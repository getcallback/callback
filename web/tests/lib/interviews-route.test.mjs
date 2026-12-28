import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { acquireDirLock } from "../../../engine/lib/dir-lock.mjs";
import { change, finish, freshTurn, loadSession, nextQuestion, removeSession, saveAnswer, startPractice } from "../../../agent/interview.mjs";

const root = mkdtempSync(join(tmpdir(), "co-interviews-"));
Object.assign(process.env, { CALLBACK_ROOT: root, CALLBACK_CODE_ROOT: fileURLToPath(new URL("../../..", import.meta.url)) });
test.after(() => rmSync(root, { recursive: true, force: true }));
const question = (words) => freshTurn({ question: words, tests: "t", follow_up: false });

test("what a second window sends is never saved as the answer to the next question", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  const send = async (body) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "answer", ...body }) }), { params: Promise.resolve({ id }) }); return [res.status, (await res.json()).error]; };
  await change(id, () => ({ turns: [question("What did you build?")] }), root);
  await saveAnswer(id, { text: "From the first window." }, root);
  await change(id, ({ turns }) => ({ turns: [{ ...turns[0], feedback: { score: 3 } }], next: { question: "What broke first?" } }), root);
  const [status, error] = await send({ at: 0, text: "From the second window." });
  assert.deepEqual([status, /another window\. What you wrote is still in the box/.test(error)], [409, true]);
  await nextQuestion(id, root);
  assert.equal((await send({ at: 0, text: "From the second window." }))[0], 409);
  assert.equal(loadSession(id, root).turns[1].answer, null);
  assert.deepEqual(await send({ at: 1, text: " " }), [400, "Say or type an answer first."], "the question that is open takes an answer");
  await finish(id, root);
  assert.match((await send({ at: 1, text: "From the second window." }))[1], /finished in another window\. What you wrote/);
});

test("a window that is behind goes to the question that is open, or to how they did", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  const press = async (what) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: what }) }), { params: Promise.resolve({ id }) }); return (await res.json()).session; };
  await change(id, () => ({ turns: [{ ...question("What did you build?"), answer: "A search.", feedback: { score: 3 } }, question("What broke first?")] }), root);
  for (const what of ["next", "again"]) assert.deepEqual((await press(what)).turns.map((turn) => turn.question), ["What did you build?", "What broke first?"]);
  await finish(id, root);
  assert.ok((await press("next")).ended);
});

test("a practice that is over and that nobody has read is not called weak", async () => {
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  const { id } = startPractice({ round: "depth" }, root);
  await change(id, () => ({ straight: true, turns: [{ ...question("Why?"), answer: "Because." }] }), root);
  await finish(id, root);
  const row = async () => { const { ended, done } = (await readInterviews()).past.find((entry) => entry.id === id); return [ended === new Date().toLocaleDateString("en-CA"), done]; };
  assert.deepEqual(await row(), [true, false]);
  await change(id, ({ turns }) => ({ turns: [{ ...turns[0], feedback: { score: 3 } }] }), root);
  assert.deepEqual(await row(), [true, true]);
});

test("a second try at a question is one more try, not one more answer", async () => {
  const { id } = startPractice({ round: "manager" }, root);
  const answered = { ...question("Why this job?"), answer: "Because." };
  await change(id, () => ({ turns: [answered, { ...answered, again: true }, question("What broke first?")] }), root);
  // A page reads the list once, so this is a page of its own.
  const { readInterviews } = await import("@/lib/interviews/server.ts");
  assert.equal((await readInterviews()).past.find((entry) => entry.id === id).answers, 1);
});

test("a practice deleted in another window while this one saves is said to be deleted", async () => {
  const { POST } = await import("@/app/api/interviews/[id]/route.ts");
  const { id } = startPractice({ round: "projects" }, root);
  // The save waits for this lock, and the practice goes meanwhile.
  const lock = await acquireDirLock(join(root, "data", "interviews", `${id}.json.lock`), { timeoutMs: 1_000, retryMs: 20, staleMs: 30_000 });
  const saving = POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify({ do: "pace", straight: true }) }), { params: Promise.resolve({ id }) });
  await wait(200);
  removeSession(id, root);
  lock.release();
  const res = await saving;
  assert.deepEqual([res.status, (await res.json()).error], [404, "This one was deleted."]);
});
