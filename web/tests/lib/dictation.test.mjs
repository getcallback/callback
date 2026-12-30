import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { countWords, joined, languageOf, macSpeech, problemWords, typist, whereWords } from "../../src/lib/dictation.mjs";

test("words fit in where the caret is", () => {
  for (const [before, said, after, want] of [
    ["", "i built a tool", "", "I built a tool"],
    ["I led the team.", "then we shipped", "", " Then we shipped"],
    ["I led the team", "And we shipped.", "", " and we shipped."],
    ["I worked at ", "Lumen Labs.", " for two years", "Lumen Labs"],
    ["I worked", "at Lumen Labs", "for two years", " at Lumen Labs "],
    ["One thing\n", "the second", "", "The second"],
    ["- ", "led a team", "", "Led a team"],
    ["It works", ", and it is fast", "", ", and it is fast"],
    ["(", "The first one", ")", "the first one"],
    ["", " it works.  it is fast, e.g. the search ", "", "It works. It is fast, e.g. the search"],
    ["Ready", "   ", "", ""],
    ["東京に住んでいます。", "仕事はエンジニアです", "。", "仕事はエンジニアです"],
    ["", "東京に住んで", "います", "東京に住んで"],
  ]) assert.equal(before + joined(before, said, after) + after, before + want + after, `${before}|${after}`);
});

/** A text box, and what a hand does in it. `written` is every change, so Undo has little to take back. */
function box(value = "", at = value.length, to = at) {
  const el = { value, selectionStart: at, selectionEnd: to, written: [] };
  const type = (from, until, text) => {
    el.written.push(text);
    el.value = el.value.slice(0, from) + text + el.value.slice(until);
    el.selectionStart = el.selectionEnd = from + text.length;
  };
  return { el, type, ...typist(el, type) };
}

test("words appear as they are said, and only what changed is written", () => {
  const { el, write } = box("Before. After.", 7);
  for (const said of ["Hello", "Hello I am", "Hello I am in", "Hello, I am in Pune."]) write(said);
  assert.equal(el.value, "Before. Hello, I am in Pune. After.");
  assert.deepEqual(el.written, [" Hello", " I am", " in", ", I am in Pune."]);
  write("Hello, I am in Pune.");
  assert.equal(el.written.length, 4);
});

test("what they had selected is replaced", () => {
  const { el, write } = box("I like tea", 7, 10);
  write("coffee");
  assert.equal(el.value, "I like coffee");
});

test("what they type or where they click while they speak is kept, and the next words go there", () => {
  const { el, type, write } = box();
  write("I like tea");
  type(10, 10, " a lot.");
  write("I like tea and milk");
  assert.equal(el.value, "I like tea a lot. And milk");
  el.selectionStart = el.selectionEnd = 0;
  write("I like tea and milk well");
  assert.equal(el.value, "Well I like tea a lot. And milk");
});

test("in a language without spaces the next words go where they click too, and none is lost", () => {
  for (const [first, more, rest] of [["私は東京に住んで", "私は東京に住んで仕事はエンジニア", "仕事はエンジニア"], ["我在北京工作", "我在北京工作了三年", "了三年"], ["ผมทำงานที่กรุงเทพ", "ผมทำงานที่กรุงเทพมาสามปี", "มาสามปี"]]) {
    const { el, write } = box();
    write(first);
    el.selectionStart = el.selectionEnd = 0;
    write(more);
    assert.equal(el.value, rest + first);
  }
  assert.deepEqual(["私は東京に住んで。", "I like tea, a lot", "", "Python と SQL"].map(countWords), [6, 5, 0, 3]);
});

test("the last words come after a stop, but not into a box that has changed since", () => {
  const { el, type, write } = box();
  write("a book in tool");
  write("A booking tool.", true);
  assert.equal(el.value, "A booking tool.");
  type(0, el.value.length, "");
  write("A booking tool, now.", true);
  assert.equal(el.value, "");
});

test("a pause starts a new piece after what is there", () => {
  const { el, write, settle } = box();
  write("I built it.");
  settle();
  write("it works");
  assert.equal(el.value, "I built it. It works");
});

test("the window on a Mac hears start and stop, and only the answer to this press counts", () => {
  const sent = [];
  const win = Object.assign(new EventTarget(), { webkit: { messageHandlers: { speech: { postMessage: (message) => sent.push(message) } } } });
  const answer = (detail) => win.dispatchEvent(Object.assign(new Event("callback:speech"), { detail }));
  const got = [];
  const Speech = macSpeech(win);
  const ears = Object.assign(new Speech(), { lang: "en-IN", onresult: ({ results }) => got.push(results[0][0].transcript), onready: (ready) => got.push(ready), onerror: ({ error }) => got.push(error), onend: () => got.push("end") });
  ears.start();
  const { id } = sent[0];
  assert.deepEqual(sent, [{ do: "start", id, language: "en-IN" }]);
  answer({ id: "another", words: "not mine" });
  answer({ id, getting: true });
  answer({ id, ready: true });
  answer({ id, words: "Hello" });
  ears.stop();
  answer({ id, words: "Hello there." });
  answer({ id, end: true });
  answer({ id, words: "too late" });
  assert.deepEqual(got, [false, true, "Hello", "Hello there.", "end"]);
  assert.deepEqual(sent.slice(1), [{ do: "stop" }]);
  ears.start();
  answer({ id: sent[2].id, error: "not-allowed" });
  assert.deepEqual(got.slice(5), ["not-allowed", "end"]);
  assert.equal(macSpeech(new EventTarget()), undefined, "no window of ours, so the browser does it");
});

test("the language, and where the sound goes, are said as they are", () => {
  assert.equal(languageOf("Asia/Kolkata", "en-US"), "en-IN");
  assert.equal(languageOf("Europe/Berlin", "de-DE"), "de-DE");
  const chrome = { userAgent: "Mozilla/5.0 Chrome/159.0 Safari/537.36", vendor: "Google Inc." };
  assert.match(whereWords("online", chrome), /to Google/);
  assert.match(whereWords("online", { ...chrome, userAgent: `${chrome.userAgent} Edg/159.0` }), /to Microsoft/);
  assert.match(whereWords("online", { userAgent: "Safari/605", vendor: "Apple Computer, Inc." }), /it goes to Apple/);
  assert.equal(whereWords("online", { userAgent: "Firefox/160.0", vendor: "" }), "");
  for (const way of ["mac", "computer", "getting"]) assert.match(whereWords(way, chrome), /^Your voice stays on this/);
  assert.match(problemWords("parts", false, chrome), /Press again.+to Google/);
});

test("they can speak in every long box, but not where they paste what somebody else wrote", () => {
  // `call`: the same box also takes their own notes of a phone call, and has the microphone then.
  const folder = new URL("../../src/components/", import.meta.url);
  const without = readdirSync(folder, { recursive: true }).filter((file) => file.endsWith(".tsx")).flatMap((file) => {
    const source = readFileSync(new URL(file.replaceAll("\\", "/"), folder), "utf8");
    assert.ok(file.endsWith("field.tsx") || !source.includes("<textarea"), `${file}: use Textarea, which has the microphone`);
    return Array(source.split(/<Textarea\s+(?:ref=\{box\}\s+)?mic=\{(?:false|call|Boolean\(reply\.call\))\}/).length - 1).fill(file.split(/[\\/]/).pop());
  });
  assert.deepEqual(without.sort(), ["add-job.tsx", "answer-box.tsx", "give-cv.tsx", "introduction.tsx", "more.tsx", "offer-part.tsx", "paste-reply.tsx", "reply-card.tsx", "test-check.tsx", "test-check.tsx"]);
});
