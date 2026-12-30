// "Go to": what a few letters find, and how fast with everything a long search has in it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listTree } from "../../../engine/lib/walk-tree.mjs";
import { find, isPaste, toFind } from "../../src/components/goto/find.mjs";
import { keyWords, keysHere } from "../../src/components/goto/keys.mjs";
import { PLACES } from "../../src/components/goto/places.mjs";
import { cpuMs } from "../../../tests/helpers/cpu-ms.mjs";

const application = (n, company, title) => ({ kind: "application", id: `/applications/${n}`, name: company, more: title });
const company = (name, also) => ({ kind: "company", id: name, name, also });
const job = (id, name, more) => ({ kind: "job", id, name, more });
const items = [
  { kind: "place", id: "/jobs", name: "Jobs" }, { kind: "place", id: "/you", name: "You" },
  application("2", "Oakline Health", "Machine Learning Engineer"), application("5", "Kestrel Maps", "Machine Learning Engineer, Places"),
  company("Oakline Health"), company("Tata Consultancy Services"), company("Cognizant", ["cts"]), company("Zürich Labs"),
  ...Array.from({ length: 30 }, (_, at) => job(`j${at}`, `Data Engineer ${at}`, "Lumen Labs, Pune")),
  { kind: "fact", id: "/you#want", name: "When you can start", more: "30 days", also: ["notice period"] },
  { kind: "command", id: "add", name: "Add a job" },
];
const entries = toFind(items);
const names = (text) => find(entries, text).items.map(({ kind, name }) => `${kind} ${name}`);

test("beginnings of words find it, in any order, without spaces, and my applications come first", () => {
  assert.deepEqual(names("oa"), ["application Oakline Health", "company Oakline Health"]);
  assert.deepEqual(names("health oak"), ["application Oakline Health", "company Oakline Health"]);
  assert.deepEqual(names("oaklineh"), ["application Oakline Health", "company Oakline Health"]);
  assert.deepEqual(names("kestrel places"), ["application Kestrel Maps"]);
  assert.deepEqual(names("j"), ["place Jobs", "command Add a job"]);
  const start = toFind([company("Startup Hub"), items.find(({ kind }) => kind === "fact")]);
  assert.equal(find(start, "start").items[0].kind, "company"); // its name begins so
  assert.equal(find(toFind([company("A startup"), items.find(({ kind }) => kind === "fact")]), "start").items[0].kind, "fact", "the whole word first");
});

test("a short name, another name and a name without its accents find it", () => {
  assert.deepEqual(names("tcs"), ["company Tata Consultancy Services"]);
  assert.deepEqual(names("CTS"), ["company Cognizant"]);
  assert.deepEqual(names("zurich"), ["company Zürich Labs"]);
  assert.deepEqual(names("notice"), ["fact When you can start"]);
});

test("one slip is forgiven, but not two, and not while something fits as typed", () => {
  for (const slip of ["oaklnie", "oakine", "oakkline", "oaklime"]) assert.equal(names(slip)[0], "application Oakline Health", slip);
  assert.deepEqual(names("oqkxine"), []);
  assert.deepEqual(names("oqk"), []); // three letters with a slip can be anything
  assert.deepEqual(names("data"), names("data").filter((name) => name.startsWith("job")));
});

test("never more than eight rows, and one kind does not fill them while others wait", () => {
  assert.equal(names("data").length, 8);
  const engineers = find(entries, "engineer");
  assert.equal(engineers.count, 32);
  assert.deepEqual(engineers.items.filter(({ kind }) => kind === "application").length, 2);
  assert.deepEqual(names(" ,"), []);
});

test("a link, a letter and a long line are something to look at, and a name is not", () => {
  const site = ["example", "com"].join(".");
  for (const text of [`https://jobs.${site}/1`, `www.${site}/jobs`, `jobs.${site}/ml-engineer`, "Hi Sam,\n\nThanks", "Can we talk tomorrow at 3 pm?", "oakline called, next round friday 4 pm with the team lead", "x".repeat(81)]) assert.equal(isPaste(text), true, text);
  for (const text of ["Oakline Health", "Node.js", "Sr. Engineer, Acme Inc.", "Senior Machine Learning Engineer, Search and Ranking, Bengaluru (2 days)"]) assert.equal(isPaste(text), false, text);
});

test("a letter takes a moment with 5,000 jobs, 270 applications and a slip in it", () => {
  const word = (n) => ["amber", "birch", "cobalt", "delta", "ember", "fjord", "garnet", "harbor"][n % 8] + String.fromCharCode(97 + (n % 26), 97 + ((n * 7) % 26));
  const many = toFind([
    ...Array.from({ length: 270 }, (_, n) => application(String(n), `${word(n)} ${word(n + 3)}`, "Machine Learning Engineer")),
    ...Array.from({ length: 1500 }, (_, n) => company(`${word(n * 3)} ${word(n)} ${n}`)),
    ...Array.from({ length: 5000 }, (_, n) => job(String(n), `Senior ${word(n)} Engineer`, `${word(n * 3)} ${word(n)}, Bengaluru`)),
  ]);
  const started = cpuMs();
  for (const text of ["e", "en", "engineer", "garnet eng", "gernet enginer"]) find(many, text);
  assert.ok(cpuMs() - started < 500, `${cpuMs() - started} ms for five letters`);
});

test("every place that Go to names is there", () => {
  const src = new URL("../../src/", import.meta.url);
  const pages = listTree(fileURLToPath(new URL("app/", src)), { match: /page\.tsx$/ }).map((file) => `/${path.relative(fileURLToPath(new URL("app/", src)), path.dirname(file)).replaceAll(path.sep, "/").replace(/\([^)]*\)\/?/g, "").replace(/\/$/, "")}`);
  const code = listTree(fileURLToPath(src), { match: /\.tsx$/ }).map((file) => readFileSync(file, "utf8")).join("\n");
  for (const { id } of PLACES) {
    const [, page, part] = id.match(/^([^?#]+)(?:\?\w+)?(?:#(\w+))?$/);
    assert.ok(pages.includes(page), `no page ${page}`);
    if (part) assert.ok([`id="${part}"`, `part("${part}"`].some((made) => code.includes(made)), `no part ${id}`);
  }
});

test("a key is written as in the menus of their computer", () => {
  assert.deepEqual(keyWords("shift+mod+enter", true), { shown: "⇧⌘ Return", said: "Shift Command Return" });
  assert.deepEqual(keyWords("shift+mod+enter", false), { shown: "Ctrl+Shift+Enter", said: "Control Shift Enter" });
  assert.deepEqual(["alt+mod+f", "mod+backspace", "mod+k", "letters", "up"].map((key) => keyWords(key, true).shown), ["⌥⌘F", "⌘⌫", "⌘K", "Letters", "↑"]);
});

test("the sheet begins with the keys of this page, and has no key that does not work there", () => {
  const buttons = [{ does: "Get it ready", keys: ["mod+enter"] }, { does: "Not for me", keys: ["mod+backspace"] }, { does: "Add a job", keys: ["mod+n"] }];
  const jobs = keysHere("/jobs", buttons, true);
  assert.deepEqual(jobs.map(({ id }) => id), ["here", "list", "anywhere", "cv", "practice"]);
  assert.deepEqual(jobs[0].lines.map(({ does }) => does), ["Get it ready", "Not for me"]);
  assert.equal(JSON.stringify(jobs).split("mod+backspace").length, 2, "said once");
  assert.ok(jobs.at(-1).lines.some(({ does }) => does === "Send your answer"), "a button here takes no key from another page");
  const browser = keysHere("/you/cv", [], false);
  assert.deepEqual(browser.map(({ id }) => id), ["cv", "anywhere", "list", "practice"]);
  assert.ok(!/mod\+(?:n|1|backspace)"/.test(JSON.stringify(browser)));
});
