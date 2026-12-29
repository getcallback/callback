import assert from "node:assert/strict";
import { test } from "node:test";
import { aiRule, briefOf } from "../../src/lib/their-task.mjs";

test("a line that says no to AI is found, and one about what to build is not taken for it", () => {
  const bans = (/** @type {string} */ line) => aiRule(`Build a search box.\n${line}\nSend it by Friday.`)?.bans;
  for (const line of ["Please do not use AI tools such as ChatGPT.", "Work written with the help of an LLM will be rejected.", "The use of AI is prohibited.", "Complete it yourself, without Copilot.", "You can't use AI for this."]) assert.equal(bans(line), true, line);
  for (const line of ["You may use AI, and say where you did.", "We do not mind if you use Copilot.", "There are no restrictions on using AI tools."]) assert.equal(bans(line), false, line);
  for (const line of ["Build an AI agent that files forms.", "The model may refuse when it is unsure.", "Do not use a database."]) assert.equal(bans(line), undefined, line);
  // The no has to be about AI, not about something else in the same line.
  for (const line of ["Please do not spend more than 3 hours on it, and tell us in the README if you used AI tools, that is fine with us.", "Do not take longer than a day and use AI if you can.", "Do not hesitate to use AI, you may even use Copilot.", "Bitte nicht länger als 3 Stunden, und sagen Sie uns, ob Sie KI verwendet haben, das ist in Ordnung.", "Sie dürfen KI nutzen, aber keine fertige Lösung kopieren."]) assert.equal(bans(line), false, line);
  for (const line of ["Please do not use AI.", "Solve it without the help of AI.", "AI assistance is not allowed.", "Please do not use Google, Stack Overflow or ChatGPT.", "If you use AI, you will be rejected.", "Take your time, but do not use AI.", "Do not spend more than 3 hours, and do not use AI.", "Bitte verwenden Sie keine KI.", "Lösen Sie die Aufgabe ohne KI-Hilfsmittel.", "Der Einsatz von künstlicher Intelligenz ist nicht erlaubt.", "Wenn Sie KI nutzen, können wir die Lösung nicht werten."]) assert.equal(bans(line), true, line);
  assert.equal(aiRule("Build it. Do not use AI on this one. Thank you.")?.quote, "Do not use AI on this one.");
});

test("the task is what they gave me last, then the message it came in", () => {
  const kit = { test: { what: "Build a search box." }, replies: [{ text: "Hello" }, { text: "Hello, build a search box in two days.", test: {} }] };
  assert.equal(briefOf(kit), kit.replies[1].text);
  assert.equal(briefOf({ ...kit, test: { what: "x", brief: "All of it" } }), "All of it");
  assert.equal(briefOf({ test: kit.test }), "Build a search box.");
});
