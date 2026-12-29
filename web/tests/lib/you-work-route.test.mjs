// What they put right under Your work reaches what I wrote before and they have not sent: a date by printing it again, a number by asking them once.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { loadApplications } from "../../../agent/applications.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { loadKit, saveKit } from "../../../agent/kits.mjs";
import { listWork } from "../../../agent/work.mjs";
import { fieldsOf, withFields } from "../../src/lib/you/fields.mjs";
import { apart, readHistory, UNREADABLE } from "../../src/lib/you/history.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in
process.env.NODE_OPTIONS = "--import=data:text/javascript,process.exit()"; // the queue is only looked at here, and no worker runs it

test("two changes at once are both kept, also while the app has only just started", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-both-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const own = () => readFileSync(path.join(root, "cv.md"), "utf8");
  const { PATCH } = await import("../../src/app/api/you/work/route.ts");
  const change = (from, to) => {
    const part = readHistory(own()).find(({ items }) => items.some(({ text }) => text.includes(from)));
    const { title, text } = part.items.find((one) => one.text.includes(from));
    return PATCH(new Request("http://127.0.0.1/api/you/work", { method: "PATCH", body: JSON.stringify({ part: part.name, title, was: text, text: text.replace(from, to) }) }));
  };
  const said = await Promise.all([change("14% to 3%", "14% to 5%"), change("88% to 97%", "88% to 96%")]);
  assert.deepEqual([...said.map(({ status }) => status), own().includes("14% to 5%"), own().includes("88% to 96%")], [200, 200, true, true]);
});

test("a date and a number put right are printed again, said to them, and put right with one press", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-right-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const file = (name) => path.join(root, name);
  const { PATCH, POST } = await import("../../src/app/api/you/work/route.ts");
  const send = async (to, body) => { const res = await to(new Request("http://127.0.0.1/api/you/work", { method: "POST", body: JSON.stringify(body) })); return [res.status, await res.json()]; };

  const [job] = JSON.parse(readFileSync(file("data/cv-approved.json"), "utf8")).experience;
  const line = job.bullets.find((words) => words.includes("14% to 3%"));
  writeFileSync(file("config/profile.yml"), `${readFileSync(file("config/profile.yml"), "utf8").replace(/^narrative:\n(?: .*\n)+/m, "")}\nnarrative:\n  superpowers:\n    - Cut wrong answers from 14% to 3% with a hybrid search index\n    - Explains hard things\n`);
  // Two CVs that wait. One says the number, and the other shows only the date.
  const [{ n }, { n: other }] = loadApplications(root).filter(({ stage, after }) => stage === "looked" && !after);
  const cv = JSON.parse(readFileSync(file("data/cv-approved.json"), "utf8"));
  mkdirSync(file("output"), { recursive: true });
  for (const [at, bullets] of [[n, job.bullets], [other, ["Wrote the guide"]]]) {
    writeFileSync(file(`output/${at}.json`), JSON.stringify({ ...cv, experience: [{ ...job, bullets }] }));
    saveKit(at, (kit) => ({ letter: "Hello", answers: [], cv: { ...kit.cv, json: `output/${at}.json`, html: `output/${at}.html`, pdf: `output/${at}.pdf`, untrue: [] } }), root);
  }

  const [part] = readHistory(readFileSync(file("cv.md"), "utf8")).filter(({ items }) => items.some(({ text }) => text.includes("14% to 3%")));
  const { title, text: was } = part.items.find(({ text }) => text.includes("14% to 3%"));
  const [status, { old, cvs }] = await send(PATCH, { part: part.name, title, was, text: was.replace("14% to 3%", "14% to 5%").replace(job.dates, "Feb 2015 - Present") });
  assert.equal(status, 200);
  assert.deepEqual([cvs, listWork(root).filter(({ kind }) => kind === "contact").length], [1, 1], "the PDF with the old date is printed again");
  assert.deepEqual(old.map((one) => [one.n, one.line.slice(0, 34), one.now.slice(0, 34)]), [[null, "Cut wrong answers from 14% to 3% w", "Cut wrong answers from 14% to 5% w"], [n, line.replaceAll("**", "").slice(0, 34), "Cut wrong answers from 14% to 5% w"]]);
  assert.equal(loadApplications(root).find((one) => one.n === n).untrue, "stopped", "it goes on no form until it is written again");

  const [done] = await send(POST, { do: "right", numbers: [n], best: old.filter((one) => one.n === null) });
  assert.equal(done, 200);
  assert.match(readFileSync(file("config/profile.yml"), "utf8"), /14% to 5% with a hybrid search index[\s\S]*Explains hard things/);
  assert.deepEqual(listWork(root).filter(({ kind }) => kind === "cv").map(({ subject, input }) => [subject, input]), [[loadKit(n, root).job_id, { untrue: true }]]);

  // A line they take out may still be true, so it is shown, and only their press takes it off the CV.
  const last = job.bullets.at(-1);
  writeFileSync(file(`output/${other}.json`), JSON.stringify({ ...cv, experience: [{ ...job, bullets: [last] }] }));
  const whole = readHistory(readFileSync(file("cv.md"), "utf8")).flatMap(({ items }) => items).find(({ text }) => text.includes(last));
  const [, { old: asked }] = await send(PATCH, { part: part.name, title: whole.title, was: whole.text, text: whole.text.split("\n").filter((one) => !one.includes(last)).join("\n") });
  const mine = asked.filter((one) => one.n === other);
  assert.deepEqual([mine.map(({ line: words, now, sure }) => [words, now, sure]), loadKit(other, root).cv.untrue], [[[last.replaceAll("**", ""), null, false]], []]);
  await send(POST, { do: "right", numbers: [other], best: [], lines: mine });
  assert.deepEqual(loadKit(other, root).cv.untrue, [{ line: last.replaceAll("**", ""), instead: null }]);
  assert.ok(listWork(root).some(({ kind, subject }) => kind === "cv" && subject === loadKit(other, root).job_id));
});

test("a field changed under Your work changes that line of cv.md and no other letter, and a file I cannot read is never written over", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-field-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const file = path.join(root, "cv.md");
  const { DELETE, PATCH } = await import("../../src/app/api/you/work/route.ts");
  const { PUT } = await import("../../src/app/api/you/add/route.ts");
  const send = async (way, method, body) => { const res = await way(new Request("http://127.0.0.1/api/you/work", { method, body: JSON.stringify(body) })); return [res.status, await res.json()]; };
  // Written by hand on Windows: its own list signs, two spaces that break a line, a remark, and a job that ends without a line under it.
  const own = "# Asha Rao\r\n\r\nPune | asha@example.com\r\n\r\n<!-- for me: ask Ravi about the dates -->\r\n\r\n## Work Experience\r\n\r\n### Kite & Co. -- Pune  \r\n**Engineer**\r\nJan 2022 - Mar 2024\r\n\r\n* Cut the *slowest* page from **9 s** to 2 s  \r\n*   Kept the `cron` jobs running\r\n\r\n## Hobbies\r\n\r\nLong walks";
  writeFileSync(file, own);
  const [part, item] = [readHistory(own).find(({ name }) => name === "Work Experience"), readHistory(own).find(({ name }) => name === "Work Experience").items[0]];
  const fields = fieldsOf(item.text, part.name).map((one) => (one.value.startsWith("Cut the") ? { ...one, value: "Cut the slowest page from 9 s to 1 s" } : one));
  const text = withFields(item.text, fields, part.name);
  const about = { part: part.name, title: item.title, was: item.text };
  assert.equal((await send(PATCH, "PATCH", { ...about, text, exact: true }))[0], 200);
  assert.equal(readFileSync(file, "utf8"), own.replace("to 2 s  ", "to 1 s  "));
  const [again, { now }] = await send(PATCH, "PATCH", { ...about, text, exact: true });
  assert.deepEqual([again, now], [409, text], "what it is now, when it was changed in the meantime");

  const broken = Buffer.from(own.replace("Asha", "Zoë"), "latin1");
  writeFileSync(file, broken);
  const shown = readHistory(readFileSync(file, "utf8")).find(({ name }) => name === part.name).items[0].text;
  const tries = [[PATCH, "PATCH", { ...about, was: shown, text, exact: true }], [DELETE, "DELETE", { ...about, was: shown }], [PUT, "PUT", { entries: [{ section: "Projects", role: null, title: "Kite", entry: "- **Kite** -- A small tool" }] }]];
  for (const [way, method, body] of tries) {
    const [status, { error }] = await send(way, method, body);
    assert.deepEqual([status, error], [409, UNREADABLE], method);
  }
  assert.ok(readFileSync(file).equals(broken));
});

test("with two jobs at one company, two lines that say the same, and a second window, only the thing they had open is changed", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-twins-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const file = path.join(root, "cv.md");
  const { DELETE, PATCH } = await import("../../src/app/api/you/work/route.ts");
  const { PUT } = await import("../../src/app/api/you/add/route.ts");
  const own = "# Asha Rao\n\n## Work Experience\n\n### Kite -- Pune\n\n**Lead**\n2022 - now\n\n- Runs the shop\n\n### Kite -- Pune\n\n**Intern**\n2019 - 2020\n\n- Wrote tests\n\n## Skills\n\n- Python\n- Go\n\n## Courses\n\n- Python\n";
  /** What the page sends for one thing on it, as it was when the page was opened. */
  const opened = (name, n) => { const parts = readHistory(own); const { items } = parts.find((part) => part.name === name); const { title, text } = items[n]; return { part: name, title, was: text, ...apart(parts, name, items[n]) }; };
  const send = async (way, method, body) => { const res = await way(new Request("http://127.0.0.1/api/you/work", { method, body: JSON.stringify(body) })); return [res.status, await res.json()]; };
  const [first, second] = [opened("Work Experience", 0), opened("Work Experience", 1)];

  // Another window changed the second job, and here its other line is changed: "Keep mine" writes over what comes back as `now`.
  writeFileSync(file, own.replace("Wrote tests", "Wrote 40 tests"));
  const mine = second.was.replace("2020", "2021");
  const [status, { now }] = await send(PATCH, "PATCH", { ...second, text: mine, exact: true });
  assert.deepEqual([status, now], [409, second.was.replace("Wrote tests", "Wrote 40 tests")], "not the other job at this company");
  writeFileSync(file, own.replace(`${second.was}\n\n`, ""));
  const [gone, answer] = await send(PATCH, "PATCH", { ...second, text: mine, exact: true });
  assert.deepEqual([gone, answer.now], [409, undefined], "it was taken out there, and the job that is left is another one");

  // A line that came under the job since would stand under the job above it.
  const longer = `${own.replace("- Wrote tests\n", "- Wrote tests\n- Wrote the guide\n")}`;
  writeFileSync(file, longer);
  assert.equal((await send(DELETE, "DELETE", second))[0], 409);
  assert.equal(readFileSync(file, "utf8"), longer);
  assert.equal((await send(PATCH, "PATCH", { ...second, text: mine, exact: true }))[0], 200);
  assert.equal(readFileSync(file, "utf8"), longer.replace("2020", "2021"), "words that nobody took out are both kept");

  writeFileSync(file, own);
  assert.equal((await send(PATCH, "PATCH", { ...opened("Courses", 0), text: "- Python for data", exact: true }))[0], 200);
  assert.equal(readFileSync(file, "utf8"), own.replace(/- Python\n$/, "- Python for data\n"));
  assert.equal((await send(DELETE, "DELETE", first))[0], 200);
  assert.match(readFileSync(file, "utf8"), /## Work Experience\n\n### Kite -- Pune\n\n\*\*Intern\*\*/);
});

test("a change saved while other lines are added is kept", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-add-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const file = path.join(root, "cv.md");
  const { PATCH } = await import("../../src/app/api/you/work/route.ts");
  const { PUT } = await import("../../src/app/api/you/add/route.ts");
  const own = "# Asha Rao\n\n## Skills\n\n- Python\n- Go\n";
  const add = () => PUT(new Request("http://127.0.0.1/api/you/add", { method: "PUT", body: JSON.stringify({ left: ["- Knows Rust", "- Knows C"], entries: [{ section: "Skills", role: null, title: "Kotlin", entry: "- Kotlin" }] }) }));
  const change = () => PATCH(new Request("http://127.0.0.1/api/you/work", { method: "PATCH", body: JSON.stringify({ part: "Skills", title: "Go", was: "- Go", text: "- Go and Rust", exact: true }) }));
  for (const both of [[add, change], [change, add]]) {
    writeFileSync(file, own);
    const said = await Promise.all(both.map((go) => go()));
    assert.deepEqual([...said.map(({ status }) => status), readFileSync(file, "utf8")], [200, 200, "# Asha Rao\n\n## Skills\n\n- Python\n- Go and Rust\n- Kotlin\n"]);
  }
});
