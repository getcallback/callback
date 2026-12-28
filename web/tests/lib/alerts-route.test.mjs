// A job alert comes in as files or as pasted words. One job's own post goes on to be added as before.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { keepAlert, loadAlert } from "../../../agent/alert.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("an alert is kept, pasted or from several files, a post is not taken for one, and a picture is refused by its name", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "callback-alerts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "data"));
  process.env.CALLBACK_ROOT = root;
  const { POST } = await import("../../src/app/api/jobs/alerts/route.ts");
  const send = async (...given) => {
    const body = new FormData();
    for (const [name, value] of given) body.append(name, value);
    const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body }));
    return [res.status, await res.json()];
  };
  const html = (site, company = "Fernbank") => ["Search Engineer", "Data Engineer", "AI Engineer"].map((title, i) => `<p><a href="${site}/${4012345678 + i}">${title}</a><br>${company}, Pune</p>`).join("") + "<p>Unsubscribe</p>";
  const linkedIn = html("https://www.linkedin.com/comm/jobs/view");
  const [status, { alert }] = await send(["text", "Search Engineer\nFernbank, Pune\nData Engineer\nFernbank, Pune\nAI Engineer\nFernbank, Pune"], ["html", linkedIn]);
  assert.equal(status, 200);
  assert.deepEqual([loadAlert(alert, root).mails.length, loadAlert(alert, root).from], [1, ["LinkedIn"]]);
  const eml = `From: Jobs <jobs@example.com>\r\nSubject: New jobs\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html("https://www.naukri.com/job-listings", "Tidewell")}`;
  const [, both] = await send(["file", new File([eml], "naukri.eml")], ["file", new File([linkedIn], "linkedin.html")]);
  assert.deepEqual([loadAlert(both.alert, root).mails.length, loadAlert(both.alert, root).from.toSorted()], [2, ["LinkedIn", "Naukri"]]);
  assert.deepEqual(await send(["text", "Search Engineer at Fernbank. You will build the search that small shops use. Three years of Python."]), [200, { alert: null }]);
  const list = "Search Engineer, Fernbank, Pune. Data Engineer, Tidewell, Pune.";
  assert.equal((await send(["text", list]))[1].alert, null);
  const kept = keepAlert([{ text: list, links: [] }], root); // what the work does once it has read it and seen a list
  assert.equal((await send(["text", list], ["html", `<p>${list}</p><p>See all</p>`]))[1].alert, kept, "given again, it is not read again as one post");
  const [refused, { error }] = await send(["file", new File(["x"], "alert.png")]);
  assert.deepEqual([refused, /alert\.png/.test(error)], [400, true]);
  for (const words of [" ", ""]) assert.equal((await send(["file", new File([words], "alert.txt")]))[0], 400, "a file with nothing in it is not passed over in silence");
});
