// "Go to" on the made-up search: what it can find, and what it says of a paste and of a file.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { listTree } from "../../../engine/lib/walk-tree.mjs";
import { find, toFind } from "../../src/components/goto/find.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("the made-up search", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-goto-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { GET, POST } = await import("../../src/app/api/goto/route.ts");
  const { items } = await (await GET()).json();
  const entries = toFind(items);
  const first = (text) => find(entries, text).items.map(({ kind, id }) => `${kind} ${id}`);
  const ask = async (given) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(given)) body.set(name, value);
    const res = await POST(new Request("http://127.0.0.1/", { method: "POST", body }));
    return [res.status, await res.json()];
  };

  await t.test("two letters of a company find their application first, then the company and the interview", () => {
    assert.deepEqual(first("oak"), ["application /applications/2", "company /companies?company=Oakline+Health", "round /interviews?application=2"]);
  });

  await t.test("a job they have an application for is there once, and one address leads to the other", () => {
    const mine = items.filter(({ kind }) => kind === "application");
    assert.ok(mine.some(({ same }) => same));
    for (const { same } of mine) assert.ok(!items.some(({ kind, id }) => kind === "job" && id === same));
  });

  await t.test("what they told me is found, and the least they would take is named but never shown", () => {
    assert.ok(first("notice period").includes("fact /you#want"));
    const least = items.find(({ name }) => name === "Lowest you would take");
    assert.equal(least.more, "No employer sees this");
    assert.ok(!/\d/.test(least.more));
  });

  await t.test("a paste and an email file say what they are, with the words for the box, and nothing on the disk changes", async () => {
    const files = () => listTree(root).sort().join("\n");
    const before = files();
    const day = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }); // one that has passed is no invite any more
    const words = `Hi,\n\nWe would like to invite you to an interview on ${day} at 3 pm.\n\nBest regards,\nAnita\nOakline Health`;
    const [, pasted] = await ask({ text: words });
    assert.equal(pasted.text, words, "with the line ends of a box, which looks for them");
    assert.equal(pasted.says, "This is a message from Oakline Health about your interview.");
    assert.deepEqual(pasted.places.map(({ to, n, text }) => [to, n, text]), [["message", "2", words]]);
    const [, mail] = await ask({ file: new File([`From: Anita <anita@example.com>\r\nSubject: Your interview at Oakline Health\r\n\r\n${words}`], "mail.eml") });
    assert.deepEqual(mail.places.map(({ to, n }) => [to, n]), [["message", "2"]]);
    const [, old] = await ask({ file: new File([Buffer.from("Grüße von René", "latin1")], "mail.txt") });
    assert.equal(old.text, "Grüße von René", "from a program that writes no UTF-8");
    assert.equal(files(), before);
  });

  await t.test("what cannot be read says so, and what to do", async () => {
    assert.deepEqual(await ask({ file: new File(["x"], "photo.heic") }), [400, { error: "I cannot read that kind of file. Save it as a PDF, or paste its words." }]);
    assert.equal((await ask({ text: "  " }))[0], 400);
  });
});
