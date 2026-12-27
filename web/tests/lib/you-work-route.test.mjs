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

test("a date and a number put right are printed again, said to them, and put right with one press", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-right-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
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
});
