// When I cannot tell what a form asks, the question stays with the person. Each page here is one that can be taken for something else.
// Everyone here is made up. Whatever is left open for Claude gets the first choice, so a wrong reading shows as a wrong answer.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-doubt.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const { extractForm } = await import("../../src/lib/apply/extract.ts");
const { fillSession } = await import("../../src/lib/apply/session.ts");
const { readAnswers } = await import("../../src/lib/apply/diagnose.ts");
const { fillValues, matchFields, unwritten, withWritten } = await import("../../src/lib/apply/match-answers.mjs");

const folder = mkdtempSync(join(tmpdir(), "apply-doubt-"));
const cv = join(folder, "cv.pdf");
writeFileSync(cv, "%PDF-1.4\n");
let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; });
  // The first press in a new Chrome takes seconds on a slow computer. It is not what these tests are about.
  const first = await browser?.newPage();
  await first?.setContent("<button>Hello</button>");
  await first?.click("button");
  await first?.close();
});
after(async () => { await browser?.close(); rmSync(folder, { recursive: true, force: true }); });

const YOU = `<div><label>Full name <input name="n"></label></div><div><label>Email <input type="email" name="m"></label></div>`;
const form = (inner) => `<form action="/sent" method="post">${YOU}${inner}<button>Send application</button></form>`;
const pressed = (...names) => names.map((name) => `<button type="button" aria-pressed="false">${name}</button>`).join("");
const drawn = (...names) => names.map((name) => `<div role="radio" aria-checked="false">${name}</div>`).join("");
const real = (...names) => names.map((name) => `<input type="radio" id="${name}"><label for="${name}">${name}</label>`).join("");
/** What the page does when one of its own choices is pressed. */
const CHOOSES = `<style>[role=radio], [role=checkbox] { display: inline-block; min-width: 20px; min-height: 20px }</style><script>document.addEventListener("click", ({ target }) => {
  const one = target.closest("[role=radio], [role=checkbox], [aria-pressed]");
  if (!one) return;
  const says = one.hasAttribute("aria-pressed") ? "aria-pressed" : "aria-checked";
  (one.closest("[role=radiogroup], .q") ?? one).querySelectorAll("[" + says + "]").forEach((other) => other.setAttribute(says, "false"));
  one.setAttribute(says, "true");
})</script>`;

/** Read this page, fill it in as the app would, and say what each question was, what went in, and what the page has then. */
async function fill(html, profile = {}, values = null) {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const left = [];
  await page.route("**/*", (route) => { if (new URL(route.request().url()).pathname !== "/") left.push(route.request().url()); return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><title>Data Engineer</title>${html}${CHOOSES}` }); });
  await page.goto("http://forms.test/", { waitUntil: "load" });
  const { fields } = await extractForm(page.mainFrame());
  const first = matchFields({ fields, kit: { answers: [] }, profile: { candidate: { full_name: "Tara Quill", email: "tara@example.test" }, ...profile } });
  const open = unwritten(first);
  const questions = withWritten(first, open, open.map(({ options }) => ({ answer: options[0] ?? "", needs_you: false })));
  globalThis.__coApplySessions.set("doubt", { id: "doubt", url: page.url(), title: "", fields, page, frame: page.mainFrame(), createdAt: Date.now() });
  await fillSession("doubt", values?.(fields) ?? fillValues({ questions, profile }), fields, cv, "Tara-Quill-CV.pdf");
  globalThis.__coApplySessions.delete("doubt");
  const there = await readAnswers(page.mainFrame());
  const files = await page.locator("input[type=file]").evaluateAll((all) => all.map((box) => box.files[0]?.name));
  await page.close();
  assert.deepEqual(left, [], "nothing left the page");
  const asked = fields.filter(({ label }) => !/^(?:Full name|Email)$/.test(label)).map(({ id, type, label, options }) => ({ type, label, options, there: there[id] ?? null, ...questions.find((one) => one.id === id && one.by_hand) && { by_hand: true } }));
  return { asked, files, says: asked.map(({ label, options, there }) => [label, options?.join(", ") ?? "", there]) };
}
const page = (about, check) => test(about, { timeout: 60_000 }, async (t) => (browser ? check() : t.skip("Chrome did not start")));

page("two questions in one box stay two, whatever names them", async () => {
  const [byLabel, byGroup, byName] = [(id, name, inner) => `<label for="${id}">${name}</label><div class="q" id="${id}">${inner}</div>`, (_, name, inner) => `<div class="q" role="group" aria-label="${name}">${inner}</div>`, (_, name, inner) => `<div class="q" aria-label="${name}">${inner}</div>`];
  for (const [kind, box] of [[pressed, byLabel], [drawn, byLabel], [real, byLabel], [pressed, byGroup], [drawn, byName]]) {
    const { says } = await fill(form(`<div>${box("a", "Work from home?", kind("Yes", "No"))}${box("b", "Which shift suits you?", kind("Day", "Night"))}</div>`));
    assert.deepEqual(says, [["Work from home?", "Yes, No", "Yes"], ["Which shift suits you?", "Day, Night", "Day"]]);
  }
  const { says } = await fill(form(`<div role="group" aria-label="About your work"><p>Work from home?</p><div class="q">${pressed("Yes", "No")}</div></div><div role="group" aria-label="More"><div role="checkbox" aria-checked="false">I have a car</div><label>Since when? <input name="w"></label></div>`));
  assert.deepEqual(says.map(([label]) => label), ["Work from home?", "I have a car", "Since when?"], "the name of a part of the page is no question");
  const inside = await fill(form(`<div role="radiogroup" aria-label="Which city?"><div role="radio" aria-checked="false">Pune</div><div role="radio" aria-checked="false">Another one<div role="radiogroup" aria-label="Which other city?">${drawn("Delhi", "Goa")}</div></div></div>`));
  assert.deepEqual(inside.says.map(([label, options]) => `${label} ${options}`), ["Which city? Pune, Another one", "Which other city? Delhi, Goa"]);
});

page("the words that somebody agrees to are part of the question, and I agree to nothing", async () => {
  const words = "I agree that Tolva keeps my data for two years.";
  const tick = (id, name) => `<label for="${id}"><input type="checkbox" id="${id}" name="${id}">${name}</label>`;
  const { asked } = await fill(form(`<div class="form-group"><h4>Talent circle*</h4><p>${words}</p>${tick("a", "Yes")}</div><div class="form-group"><h4>Talent circle*</h4><p>${words}</p><div role="checkbox" aria-checked="false">Yes</div></div>
    <div><p>${words}</p><div role="radiogroup" aria-label="Talent circle">${drawn("Yes", "No")}</div></div><div class="form-group"><span><b>*</b><span id="t">Is everything in this application true?</span></span><fieldset role="radiogroup" aria-labelledby="t">${drawn("Yes", "No")}</fieldset></div><div class="form-group"><label>Do you need a visa to work in Poland?*</label><p>See our guide.</p><span>I have a dog</span> ${tick("y", "Yes")}</div>`));
  assert.deepEqual(asked.slice(0, 3).map(({ label, there, by_hand }) => [label, there, by_hand]), [[`Talent circle: ${words}*`, null, true], [`Talent circle: ${words}*`, null, true], [`Talent circle: ${words}`, null, true]]);
  assert.deepEqual([asked[3].label, asked[3].by_hand], ["Is everything in this application true?", true], "said once");
  assert.deepEqual([asked[4].label, asked[4].options], ["Yes", undefined], "one Yes behind other words answers those");
});

page("an answer that agrees is not given by a radio, a list or a button either, whoever asks for it", async () => {
  const question = "May we keep your CV on file?";
  const { asked } = await fill(form(`<div role="radiogroup" aria-label="${question}">${drawn("Yes", "No")}</div><div class="q" role="group" aria-label="${question}">${pressed("Yes", "No")}</div>
    <fieldset><legend>${question}</legend><label><input type="radio" name="k" value="1">Yes</label><label><input type="radio" name="k" value="2">No</label></fieldset><label>${question} <select><option value="">Select</option><option>Yes</option><option>No</option></select></label><fieldset><legend>Our rules</legend>${["Agreed", "Not agreed"].map((name) => `<label><input type="checkbox" name="r" value="${name}">${name}</label>`).join("")}</fieldset>`), {}, (fields) => Object.fromEntries(fields.slice(2).map(({ id, options }) => [id, options[0]])));
  assert.deepEqual(asked.map(({ type, label, there, by_hand }) => [type, label, there, by_hand]), [["radio", question], ["radio", question], ["radio", question], ["select", question], ["checkbox", "Our rules"]].map((one) => [...one, null, true]));
});

page("bold and italic at an answer are no question", async () => {
  const bar = `<div>${pressed("Bold", "Italic")}</div>`;
  for (const box of [`<div contenteditable="true" style="min-height: 80px"></div>`, `<textarea></textarea>`]) {
    const { asked } = await fill(form(`<div><label>Why do you want to join us?</label><div>${bar}${box}</div></div>`));
    assert.deepEqual(asked.map(({ type, label }) => [type, label]), [["textarea", "Why do you want to join us?"]]);
  }
});

page("the ways to give a CV are no question, and the CV stays", async () => {
  const paste = await fill(form(`<div class="field"><h4>Resume*</h4><div class="q">${pressed("Paste text", "Upload a file")}</div><div><input type="file" aria-label="Resume"></div></div>`));
  assert.deepEqual([paste.asked.map(({ type }) => type), paste.files], [["file"], ["Tara-Quill-CV.pdf"]]);
});

page("the steps of a form are no question", async () => {
  const steps = await fill(form(`<div><p>Your application *</p><button type="button" aria-pressed="true">About you</button><button type="button" aria-pressed="false">Review and finish</button></div>`));
  assert.deepEqual(steps.asked, []);
});

page("a pay goes in only by the year and in their own money, wherever the form says how it counts", async () => {
  const profile = { compensation: { target_range: "€60,000", currency: "EUR" } };
  const boxes = [["per year", "<span>€</span><span>per year</span>"], ["/ h", "<span>/ h</span>"], ["k", "<span>k</span>"], ["thousands per year", "<span>thousands per year</span>"], ["/ Monat", "<span>/ Monat</span>"], ["zł", "<span>zł</span>"], ["per month", "<label>per month</label>"], ["per month", `<button type="button">per month</button>`],
    ["Monthly", `<div class="q"><button type="button" aria-pressed="true">Monthly</button><button type="button" aria-pressed="false">Yearly</button></div>`], ["month", `<select aria-label="Per"><option>month</option><option>year</option></select>`], ["per month", "", `placeholder="per month"`], ["per month", "</div><small>Please give your gross salary per month.</small><div>"]];
  const { says } = await fill(form(boxes.map(([, beside, more = ""], i) => `<div class="field"><label for="p${i}">Expected salary</label><div style="display: flex"><input id="p${i}" type="number" ${more}>${beside}</div></div>`).join("")), profile);
  assert.deepEqual(says.filter(([label]) => label !== "Per").map(([label, , there]) => [label, there]), boxes.map(([unit], i) => [`Expected salary (${i ? unit : "€ per year"})`, i ? null : "60000"]));
});

page("a list of units beside a notice leaves the figure to the person", async () => {
  const { says } = await fill(form(`<div class="field"><label for="p">Notice period</label><input id="p" type="number"><select aria-label="Notice period unit"><option>Weeks</option><option>Months</option></select></div>`), { cover_letter: { notice_period_days: 28 } });
  assert.deepEqual(says[0], ["Notice period (Weeks Months)", "", null]);
});

page("columns with a heading each are one question, and nobody can tell which choices go together", async () => {
  const column = (name, ...cities) => `<div><h5>${name}</h5>${drawn(...cities)}</div>`;
  const { asked } = await fill(form(`<div class="q"><p>Which city would you like to work in?</p>${column("India", "Pune", "Delhi")}${column("Europe", "Berlin", "Paris")}</div>`));
  assert.deepEqual(asked.map(({ label, options, there }) => [label, options, there]), [["", [], null], ["", [], null]]);
  const apart = await fill(form(`<div><div class="q"><h5>Can you travel?*</h5>${drawn("Yes", "No")}</div><div class="q"><h5>Shift</h5>${drawn("Day", "Night")}</div></div>`));
  assert.deepEqual(apart.says, [["Can you travel?*", "Yes, No", "Yes"], ["Shift", "Day, Night", "Day"]], "two questions of their own are still two");
});

page("on a page without a form, the box about privacy is no part of it", async () => {
  const { says } = await fill(`<main>${YOU}<label>Resume <input type="file"></label><div class="q"><h4>Can you travel?</h4>${drawn("Yes", "No")}</div><label>Phone <input type="tel"></label></main><div><h3>Your privacy</h3><div role="radiogroup" aria-label="How we may use this">${drawn("Everything", "Only what is needed")}</div></div>`);
  assert.deepEqual(says.map(([label, , there]) => [label, there]), [["Resume", "Tara-Quill-CV.pdf"], ["Can you travel?", "Yes"], ["Phone", null]]);
});

page("a real box and the picture that is drawn over it are one question", async () => {
  const hidden = `style="position: absolute; width: 1px; height: 1px; opacity: 0"`;
  const { asked } = await fill(form(`<fieldset><legend>Can you travel?</legend>${["Yes", "No"].map((name) => `<label><input type="radio" name="t" value="${name}" ${hidden}><span role="radio" aria-checked="false"></span>${name}</label>`).join("")}</fieldset><div><label><input type="checkbox" ${hidden}><span role="checkbox" aria-checked="false"></span>I have a driving licence</label></div>`));
  assert.deepEqual(asked.map(({ label }) => label), ["Can you travel?", "I have a driving licence"]);
});

page("a choice that says it sends is not pressed, whatever it says it is", async () => {
  const { says } = await fill(form(`<div role="radiogroup" aria-label="What now?">${drawn("Submit my application", "Later")}</div>`));
  assert.deepEqual(says, [["What now?", "Submit my application, Later", null]]);
});

page("a list of three hundred boxes is read once, not once for each box", async () => {
  const one = await browser.newPage();
  await one.setContent(form(`<div>${Array.from({ length: 300 }, (_, i) => `<div><div><label><input type="checkbox" name="s${i}"> Skill ${i}</label></div></div>`).join("")}</div>`));
  await one.evaluate(() => { const copy = Element.prototype.cloneNode; window.copies = 0; Element.prototype.cloneNode = function (deep) { window.copies++; return copy.call(this, deep); }; });
  const { fields } = await extractForm(one.mainFrame());
  const copies = await one.evaluate(() => window.copies);
  await one.close();
  assert.equal(fields.length, 302);
  assert.ok(copies < 302 * 20, `${copies} copies of parts of the page`);
});
