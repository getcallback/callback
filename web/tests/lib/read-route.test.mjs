// What they paste or drop goes through a form. It arrives with the line ends of their own files, and whole or not at all.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "../../src/lib/cv/upload.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

const form = (given) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(given)) body.set(name, value);
  return new Request("http://127.0.0.1/", { method: "POST", body });
};

test("words from the box and from a file saved on Windows come with plain line ends", async () => {
  const { readGiven } = await import("../../src/lib/you/document.ts");
  const file = new File(["## Projects\r\n\r\n- Kite\r\n"], "cv.md");
  const { form: _, ...read } = await readGiven(form({ text: "# CV\n\nMira Example\n", file }));
  assert.deepEqual(read, { given: "# CV\n\nMira Example\n\n## Projects\n\n- Kite", typed: "# CV\n\nMira Example", from: "cv.md" });
});

test("a long message comes back whole, and one that is too long is refused, pasted or in an email file", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-read-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { POST } = await import("../../src/app/api/applications/read/route.ts");
  const send = async (given) => { const res = await POST(form(given)); return [res.status, await res.json()]; };
  const words = (length) => `${"One more page. ".repeat(length / 15)}You repay the bonus.`;
  const [, { text }] = await send({ text: words(45_000) });
  assert.equal(text, words(45_000));
  const long = words(MAX_CV_SOURCE_CHARS);
  for (const given of [{ text: long }, { file: new File([long], "offer.txt") }, { file: new File([`From: Noor <noor@example.com>\r\nSubject: Your offer\r\n\r\n${long}`], "offer.eml") }]) assert.deepEqual(await send(given), [400, { error: TOO_LONG }]);
});
