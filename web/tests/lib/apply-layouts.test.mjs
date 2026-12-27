// Each way an employer's form is built today, on my own copies of them. Everyone here is made up, and nothing may be sent.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-layouts.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "apply-layouts-"));
const cv = join(folder, "cv.pdf");
writeFileSync(cv, "%PDF-1.4\n");
const profile = { candidate: { full_name: "Tara Quill", email: "tara@example.test", phone: "+91 90000 00000", linkedin: "linkedin.example.test/tara" } };
const { extractForm } = await import("../../src/lib/apply/extract.ts");
const { fillSession } = await import("../../src/lib/apply/session.ts");
const { fillValues, matchFields, unwritten } = await import("../../src/lib/apply/match-answers.mjs");

const seen = [];
let browser;
const server = createServer((req, res) => {
  if (req.url !== "/favicon.ico") seen.push(`${req.method} ${req.url}`);
  const name = req.url.slice(1);
  if (!/^[a-z]+$/.test(name) || name === "submitted") return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(join(here, `../fixtures/layout-${name}.html`)));
});
before(async () => {
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; });
});
after(async () => {
  await browser?.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Read the form, fill it as the app would, and say what is in it afterwards. */
async function fill(name) {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  page.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
  await page.goto(`http://127.0.0.1:${server.address().port}/${name}`);
  seen.length = 0;
  const { fields } = await extractForm(page.mainFrame());
  const questions = matchFields({ fields, kit: { answers: [{ question: "Which of these have you used?", answer: "Python, Kafka" }] }, profile });
  const id = `layout-${name}`;
  globalThis.__coApplySessions.set(id, { id, url: page.url(), title: "", fields, page, frame: page.mainFrame(), createdAt: Date.now() });
  const { steps } = await fillSession(id, fillValues({ questions, profile }), fields, cv, "Tara-Quill-CV.pdf");
  globalThis.__coApplySessions.delete(id);
  const files = await page.evaluate(() => [...document.querySelectorAll("input[type=file]")].map((box) => box.files[0]?.name ?? null));
  const typed = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("input:not([type=file]):not([type=hidden]), textarea")].filter((box) => (/^(checkbox|radio)$/.test(box.type) ? box.checked : box.value)).map((box) => [box.name || box.id, box.value]).map(([key, value], i, all) => [key, all.filter(([other]) => other === key).map(([, one]) => one).join(", ")])));
  assert.deepEqual(seen, [], "nothing left the page");
  await page.close();
  return { fields, questions, steps, files, typed, asked: fields.map(({ label, type, required }) => `${label}${required ? " (needed)" : ""}: ${type}`) };
}
const layout = (name, about, check) => test(`${name}: ${about}`, async (t) => (browser ? check(await fill(name)) : t.skip("Chrome did not start")));

layout("greenhouse", "a button named Attach takes its group's name, and the CV goes to the CV only", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["First Name (needed): text", "Email (needed): text", "Resume/CV* (needed): file", "Cover Letter: file", "LinkedIn Profile: text"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null]);
  assert.deepEqual(typed, { first_name: "Tara", email: "tara@example.test", question_1: "https://linkedin.example.test/tara" });
});

layout("lever", "tick boxes and choices that share a name keep their question", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["Resume/CV ✱ (needed): file", "Full name✱ (needed): text", "Email✱ (needed): email", "What did you build last?✱ (needed): textarea", "Which of these have you used?✱ (needed): checkbox", "Can you travel twice a year?✱ (needed): radio"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(typed, { name: "Tara Quill", email: "tara@example.test", "cards[1][field1]": "Python, Kafka" });
});

layout("ashby", "a file box that is not drawn still gets the CV, and the one that reads a CV into the form does not", ({ asked, files }) => {
  assert.deepEqual(asked, ["Name (needed): text", "Email (needed): email", "Resume (needed): file", "Why Northwind?: textarea"]);
  assert.deepEqual(files, [null, "Tara-Quill-CV.pdf"]);
});

layout("workday", "its file box is found, and its box for robots is neither shown nor filled", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["First Name* (needed): text", "Phone Number* (needed): text", "Resume/CV: file"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(typed, { "legalName--firstName": "Tara", phoneNumber: "+91 90000 00000" });
});

layout("company", "traps stay empty and out of sight, and a file nobody named is left to the person", ({ asked, files, typed, questions }) => {
  assert.deepEqual(asked, ["Your name * (needed): text", "Email * (needed): email", "Your CV * (needed): file", ": file"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null]);
  assert.deepEqual(typed, { fullname: "Tara Quill", mail: "tara@example.test" });
  assert.deepEqual(questions.filter((q) => q.by_hand).map((q) => q.label), ["A file with no name"]);
});

test("a file the page threw away is said not to be attached, and one it took and cleared is", async (t) => {
  if (!browser) return t.skip("Chrome did not start");
  for (const [does, codes] of [["", ["fill-mismatch"]], ["document.querySelector('p').textContent = this.files[0].name;", []]]) {
    const page = await browser.newPage();
    await page.setContent(`<label>Resume <input type="file" onchange="${does} this.value = ''"></label><p></p>`);
    const { fields } = await extractForm(page.mainFrame());
    globalThis.__coApplySessions.set("cleared", { id: "cleared", url: "about:blank", title: "", fields, page, frame: page.mainFrame(), createdAt: Date.now() });
    const { issues } = await fillSession("cleared", {}, fields, cv, "Tara-Quill-CV.pdf");
    globalThis.__coApplySessions.delete("cleared");
    assert.deepEqual(issues.map((issue) => issue.code), codes);
    await page.close();
  }
});

test("a question I could not read is left to the person, never answered", () => {
  const [question] = matchFields({ fields: [{ id: "co0", type: "radio", label: "", required: true, options: ["Yes", "No"] }], kit: {}, profile });
  assert.equal(question.label, "A question I could not read");
  assert.deepEqual(unwritten([question]), []);
});
