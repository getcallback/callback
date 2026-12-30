// The folder where they save emails: chosen and left in Settings, looked at when somebody opens the app, and a file of it is never served as a page.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { writeWhole } from "../../../agent/kits.mjs";
import { readSaved } from "../../../agent/saved-mail.mjs";
import { listWork } from "../../../agent/work.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a folder is looked in from the moment they choose it, until they stop it", async (t) => {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "callback-mail-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const [root, folder] = [path.join(base, "mine"), path.join(base, "Emails")];
  await makeDemo(root, { pdfs: false });
  mkdirSync(folder);
  process.env.CALLBACK_ROOT = root;
  process.env.NODE_OPTIONS = "--import=data:text/javascript,process.exit()"; // no worker runs the queue, because this test reads the folder itself
  const [{ GET, POST }, visit] = [await import("../../src/app/api/you/mail/route.ts"), await import("../../src/app/api/visit/route.ts")];
  const post = async (route, body) => { const res = await route.POST(new Request("http://127.0.0.1/", { method: "POST", body: JSON.stringify(body) })); return [res.status, await res.json()]; };
  const asked = () => listWork(root).filter(({ kind }) => kind === "mail").length;

  await post(visit, {});
  assert.equal(asked(), 0);
  assert.equal((await post({ POST }, { folder: path.join(base, "nowhere") }))[0], 400);
  assert.equal((await post({ POST }, {}))[0], 400);
  assert.deepEqual([(await post({ POST }, { folder }))[1].folder, asked()], [folder, 0]);

  const words = "<p>Hi Tara, Harrow Bikes would like to talk to you.</p><script>alert(1)</script>";
  writeWhole(path.join(folder, "imran.html"), words);
  utimesSync(path.join(folder, "imran.html"), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000)); // not still on its way to the disk
  await post(visit, {});
  assert.equal(asked(), 1);
  await readSaved(root);
  const [, { asks: [one] }] = await post({ POST }, { earlier: true });
  const file = await GET(new Request(`http://127.0.0.1/?id=${one.id}`));
  assert.deepEqual([file.headers.get("content-type"), file.headers.get("content-disposition"), await file.text()], ["application/octet-stream", "attachment", words]);
  assert.equal((await GET(new Request("http://127.0.0.1/?id=../../cv.md"))).status, 404);
  const [, left] = await post({ POST }, { done: one.id });
  assert.deepEqual([left.asks, left.read.map(({ id }) => id)], [[], [one.id]], "once they said what it is, it does not wait any more");
  assert.equal((await post({ POST }, { folder: null }))[1].folder, null);
  assert.equal((await GET(new Request(`http://127.0.0.1/?id=${one.id}`))).status, 404, "and nothing is opened there any more");
});
