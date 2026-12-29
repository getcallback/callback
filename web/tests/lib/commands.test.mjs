import assert from "node:assert/strict";
import { test } from "node:test";
import { ariaKeys, commandFor, isForALetter, isWindow, keysOf, letterOn } from "../../src/lib/commands.mjs";

const key = (key, ...held) => ({ key, metaKey: held.includes("meta"), ctrlKey: held.includes("ctrl"), altKey: held.includes("alt"), shiftKey: held.includes("shift") });
const commands = [
  { id: "add", title: "Add a job", key: "mod+n" },
  { id: "prepare", title: "Get ready to apply", main: true },
  { id: "pass", title: "Not for me", key: "mod+backspace" },
  { id: "say", title: "Say it again", key: "shift+mod+r" },
  { id: "keys", title: "All keys", key: "mod+/" },
];
const [window, browser] = [{ inWindow: true, mac: true, typing: false }, { inWindow: false, mac: true, typing: false }];
const found = (event, where, list = commands) => commandFor(event, list, where)?.id;

test("Callback's own window is known by its user agent, and nothing else is", () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.equal(isWindow(`${safari} CallbackWindow/1.9.0`), true);
  for (const other of [safari, `${safari} Version/26.0 Safari/605.1.15`, `${safari} CallbackWindow`, "", null, undefined]) assert.equal(isWindow(other), false);
});

test("in the window every key of a command works", () => {
  assert.equal(found(key("n", "meta"), window), "add");
  assert.equal(found(key("Enter", "meta"), window), "prepare");
  assert.equal(found(key("Backspace", "meta"), window), "pass");
  assert.equal(found(key("R", "meta", "shift"), window), "say");
});

test("a browser keeps its own keys: only the main button, Go to and all keys are ours there", () => {
  assert.equal(found(key("n", "meta"), browser), undefined);
  assert.equal(found(key("Backspace", "meta"), browser), undefined);
  assert.equal(found(key("Enter", "meta"), browser), "prepare");
  assert.equal(found(key("Enter", "ctrl"), { ...browser, mac: false }), "prepare");
  assert.equal(found(key("/", "ctrl"), { ...browser, mac: false }), "keys");
});

test("a letter alone, or with other keys held, is never a command", () => {
  for (const event of [key("n"), key("Enter"), key("n", "ctrl"), key("n", "meta", "ctrl"), key("n", "meta", "shift"), key("n", "meta", "alt")]) assert.equal(found(event, window), undefined);
});

test("while they write, what changes the text stays with the text", () => {
  const typing = { ...window, typing: true };
  assert.equal(found(key("Backspace", "meta"), typing), undefined);
  assert.equal(found(key("z", "meta"), typing, [{ id: "undo", title: "Undo", key: "mod+z" }]), undefined);
  assert.equal(found(key("n", "meta"), typing), "add");
});

test("the main button of what came last has the key", () => {
  assert.equal(found(key("Enter", "meta"), window, [...commands, { id: "send", title: "Send it", main: true }]), "send");
});

test("a button that is the main one and has a key of its own takes both, and a screen reader hears those that work here", () => {
  const both = { key: "mod+backspace", main: true };
  assert.equal(ariaKeys(keysOf(both, true), true), "Meta+Enter Meta+Backspace");
  assert.equal(ariaKeys(keysOf(both, false), false), "Control+Enter");
  assert.equal(ariaKeys(keysOf({ key: "shift+mod+r" }, true), true), "Shift+Meta+R");
  assert.equal(ariaKeys(keysOf({ key: "mod+n" }, false), true), undefined);
});

test("a key means the same on a German, a French, a Hindi and a Russian keyboard", () => {
  const elsewhere = { ...browser, mac: false };
  const goTo = [{ id: "go", title: "Go to", key: "mod+k" }];
  assert.equal(found(key("/", "ctrl", "shift"), elsewhere), "keys"); // Shift and 7 in Germany, Shift and : in France
  assert.equal(found(key("?", "ctrl", "shift"), elsewhere), undefined);
  for (const written of ["k", "\u0915", "\u043b"]) assert.equal(found({ ...key(written, "ctrl"), keyCode: 75 }, elsewhere, goTo), "go");
  assert.equal(letterOn({ key: "\u0153", keyCode: 81 }), "q"); // Option and Q on a Mac
  assert.equal(letterOn({ key: "\u00f6", keyCode: 192 }), "\u00f6");
  assert.equal(letterOn({ key: "Enter", keyCode: 13 }), "enter");
});

test("Return and Escape belong to a letter that is still being put together, also where Safari says so only by a number", () => {
  const press = (key, isComposing = false, keyCode = 0) => isForALetter({ key, isComposing, keyCode });
  assert.equal(press("Enter", true, 229), true);
  assert.equal(press("Enter", false, 229), true);
  assert.equal(press("Escape", false, 229), true);
  assert.equal(press("Enter", false, 13), false);
  assert.equal(press("Dead", false, 229), false); // the CV takes out what is picked with the first key of an accent
});
