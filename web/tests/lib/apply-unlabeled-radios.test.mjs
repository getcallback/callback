// Radios with no choice label must still check Yes or No. Labeled radios keep
// the visible word, not the machine value. Radios without a name go by the box around them.
// Served only on 127.0.0.1, on whatever port is free.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-unlabeled-radios.test.mjs

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import "../helpers/web-ts-alias-loader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "../fixtures/apply-unlabeled-radios.html"));

test("unlabeled radios check Yes, and labeled radios keep their words", async (t) => {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "domcontentloaded" });
    const { extractForm } = await import("../../src/lib/apply/extract.ts");
    const { fillSession } = await import("../../src/lib/apply/session.ts");
    const form = await extractForm(page.mainFrame());
    const auth = form.fields.find((f) => f.type === "radio" && /authorized/i.test(f.label));
    const rel = form.fields.find((f) => f.type === "radio" && /relocate/i.test(f.label));
    assert.ok(auth);
    assert.deepEqual(auth.options, ["Yes", "No"]);
    assert.ok(rel);
    assert.deepEqual(rel.options, ["Yes", "No"]);
    const visa = form.fields.find((f) => f.type === "radio" && f.label === "visa");
    assert.ok(visa);
    assert.deepEqual(visa.options, ["Yes", "No"]);
    const id = `fixture-${crypto.randomUUID()}`;
    globalThis.__coApplySessions.set(id, { id, frame: page.mainFrame(), page });
    try {
      const filled = await fillSession(id, { [auth.id]: "Yes" }, form.fields);
      assert.equal(filled.steps.find((s) => s.fieldId === auth.id)?.ok, true);
      const checked = await page.locator('input[name="auth"]:checked').inputValue();
      assert.equal(checked, "Yes");
    } finally {
      globalThis.__coApplySessions.delete(id);
    }
  } finally {
    await browser.close();
  }
});

// Radio buttons without a name are one question only inside a box made for it. The other questions are left to the person.
const yesNo = (name) => `<label><input type="radio" ${name} value="1">Yes</label> <label><input type="radio" ${name} value="0">No</label>`;
const FORM = (name) => `<form>
  <label for="full">Full name</label><input id="full" name="full">
  <div id="move" role="radiogroup" aria-labelledby="move-q"><p id="move-q">Can you relocate?</p>${yesNo(name)}</div>
  <fieldset id="remote"><legend>Have you worked remotely? *</legend><p>Choose one.</p><div>${yesNo(name)}</div></fieldset>
  <fieldset id="values"><legend>Do you drive?</legend><input type="radio" ${name} value="Yes"><input type="radio" ${name} value="No"></fieldset>
  <fieldset id="two"><legend>About you</legend><p>Can you travel?</p>${yesNo(name)}<p>Where do you work best?</p><label><input type="radio" ${name}>Office</label> <label><input type="radio" ${name}>Home</label></fieldset>
  <fieldset id="same"><legend>More about you</legend>${yesNo(name)}${yesNo(name)}</fieldset>
  <div id="loose"><p>Do you smoke?</p>${yesNo(name)}<p>Do you ski?</p>${yesNo(name)}</div>
  <fieldset id="go"><legend>Do you know Go?</legend>${yesNo('name="go"')}</fieldset>
</form>`;

for (const name of ["", 'name=""']) {
  test(`radio buttons with ${name || "no name"} are read by their box and pressed in it`, async (t) => {
    const { extractForm } = await import("../../src/lib/apply/extract.ts");
    const { matchFields } = await import("../../src/lib/apply/match-answers.mjs");
    const { fillSession } = await import("../../src/lib/apply/session.ts");
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(2000);
    page.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
    await page.setContent(FORM(name));
    const { fields } = await extractForm(page.mainFrame());
    assert.deepEqual(fields.map((f) => [f.type, f.label, f.required, f.options]), [
      ["text", "Full name", false, undefined],
      ["radio", "Can you relocate?", false, ["Yes", "No"]],
      ["radio", "Have you worked remotely? *", true, ["Yes", "No"]],
      ["radio", "Do you drive?", false, ["Yes", "No"]],
      ["radio", "", false, []], ["radio", "", false, []], ["radio", "", false, []],
      ["radio", "Do you know Go?", false, ["Yes", "No"]],
    ]);
    const asked = matchFields({ fields, kit: {}, profile: {} });
    assert.deepEqual(asked.filter((q) => q.why === "unread").map((q) => [q.label, q.yours, q.value]), Array(3).fill(["A question I could not read", true, ""]));

    const [, move, remote, drive, unread, , , go] = fields;
    globalThis.__coApplySessions.set("nameless", { id: "nameless", url: "about:blank", title: "", fields, page, frame: page.mainFrame(), createdAt: Date.now() });
    t.after(() => globalThis.__coApplySessions.delete("nameless"));
    const { steps, issues } = await fillSession("nameless", { [move.id]: "No", [remote.id]: "Yes", [drive.id]: "No", [unread.id]: "Yes", [go.id]: "No" }, fields);
    assert.deepEqual(steps.map((step) => step.ok), [true, true, true, false, true], "a typed answer to a question I could not read goes nowhere");
    assert.deepEqual(issues.map((issue) => [issue.code, issue.labels]), [["fill-unverified", ["this field"]]], "and every other answer is in its own question");
    const pressed = await page.evaluate(() => [...document.querySelectorAll("input[type=radio]:checked")].map((radio) => `${radio.closest("[id]").id}: ${radio.closest("label")?.textContent ?? radio.value}`));
    assert.deepEqual(pressed, ["move: No", "remote: Yes", "values: No", "go: No"]);

    // The same form when Claude has to read it, and takes each control for a Yes or No.
    const { interpretForm } = await import("../../src/lib/apply/agent-interpret.ts");
    const readAsYesNo = async ({ prompt }) => ({ controls: JSON.parse(prompt.slice(7, -8)).controls.map(({ n, type, name: called }) => ({ n, skip: false, label: called || "Can you relocate?", type, options: type === "radio" ? ["Yes", "No"] : [], required: false })) });
    const read = await interpretForm(page.mainFrame(), "", readAsYesNo);
    assert.deepEqual(read.filter((f) => f.type === "radio").map((f) => [f.label, f.options]), [["", []], ["go", ["Yes", "No"]]], "what has no name is one question for the person");
  });
}
