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
import { readHistory } from "../../src/lib/you/history.mjs";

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
