// Their Gmail in Settings: switched on and off there, one letter that they say where it belongs, and no word of an email in what the page gets.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { loadApplications } from "../../../agent/applications.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { readGmail } from "../../../agent/gmail.mjs";
import { listWork } from "../../../agent/work.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("Gmail is looked in from the moment they switch it on, until they stop it", async (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "callback-gmail-route-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  process.env.NODE_OPTIONS = "--import=data:text/javascript,process.exit()"; // no worker runs the queue, because this test looks itself
  const { POST } = await import("../../src/app/api/you/gmail/route.ts");
  const post = async (body) => { const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body) })); return [res.status, await res.json()]; };
  const looks = () => listWork(root).filter(({ kind }) => kind === "gmail").length;

  assert.deepEqual([(await post({}))[0], (await post({ letter: "x", n: "1" }))[0], looks()], [400, 404, 0]);
  const [status, now] = await post({ on: true });
  assert.deepEqual([status, now.on, looks()], [200, true, 1]);

  // One company, two applications, and an email that names neither.
  const [one, other] = loadApplications(root).filter(({ stage }) => stage === "applied");
  const words = "We would like to talk to you. Which day suits you?";
  const file = path.join(root, "data", "applications.md");
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(`| ${other.company} |`, `| ${one.company} |`));
  const letter = { id: "which", subject: `Your application to ${one.company}`, sender: "no-reply@greenhouse-mail.io", addressDisplayNames: { "no-reply@greenhouse-mail.io": `${one.company} Careers` }, date: new Date().toISOString(), labelIds: ["INBOX"], plaintextBody: words };
  await readGmail(root, undefined, { press: async ({ tool, inputs }) => inputs.map(() => JSON.stringify(tool === "search_threads" ? { threads: [{ id: "t", messages: [{ ...letter, plaintextBody: undefined }] }] } : { id: "t", messages: [letter] })) });
  const [, { asks: [asks] }] = await post({ on: true });
  assert.deepEqual([asks.choices.map(({ n }) => n).toSorted(), JSON.stringify(asks).includes(words)], [[one.n, other.n].toSorted(), false], "the page gets no word of the email");
  const [, placed] = await post({ letter: "which", n: other.n });
  assert.deepEqual([placed.asks, listWork(root).filter(({ kind }) => kind === "reply").map(({ subject }) => subject)], [[], [other.n]]);
  assert.deepEqual([(await post({ on: false }))[1].on, looks()], [false, 0], "and no look waits in the queue once it is off");
});
