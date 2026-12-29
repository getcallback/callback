// What I type into a form arrives, stays there and is told as it is, whatever the page does with it. Everyone here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-arrives.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const { extractForm } = await import("../../src/lib/apply/extract.ts");
const { fillSession } = await import("../../src/lib/apply/session.ts");
const { classifyEmpty } = await import("../../src/lib/apply/diagnose.ts");

let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; }); });
after(() => browser?.close());

/** Open a page, and fill in the answers by the first words of each label. `said`: what the app is told of each label. */
async function fill(t, html, answers) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(1500);
  await page.setContent(html);
  const { fields } = await extractForm(page.mainFrame());
  const values = Object.fromEntries(Object.entries(answers).map(([label, value]) => [fields.find((f) => f.label.startsWith(label)).id, value]));
  globalThis.__coApplySessions.set("one", { id: "one", url: "about:blank", title: "", fields, page, frame: page.mainFrame(), context: page.context(), createdAt: Date.now() });
  t.after(() => globalThis.__coApplySessions.delete("one"));
  const done = await fillSession("one", values, fields);
  const inForm = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[name]")].map((el) => [el.name, el.value])));
  return { ...done, page, fields, inForm, said: Object.fromEntries(done.issues.map((issue) => [issue.code, issue.labels ?? []])) };
}

const chrome = (name, run) => test(name, async (t) => { if (!browser) return t.skip("Chrome did not start"); await run(t); });
const NAME = '<label>Full name <input name="name"></label>';

chrome("a sign-in box that the site keeps hidden in its header stops nothing", async (t) => {
  const header = '<div style="display:none"><input type="password"></div>';
  const { inForm, issues, page } = await fill(t, `${header}<form>${NAME}</form>`, { "Full name": "Tara Quill" });
  assert.deepEqual([inForm.name, issues], ["Tara Quill", []]);
  await page.setContent(`${header}<h1>Data Engineer</h1>`);
  assert.equal((await classifyEmpty(page, "https://jobs.example.test/7", [])).code, "no-form");
});
