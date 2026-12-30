// What I type into a form arrives, stays there and is told as it is, whatever the page does with it. Everyone here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-arrives.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const { extractForm } = await import("../../src/lib/apply/extract.ts");
const { blockSending, closeWhenSilent, extractCurrent, fillSession, otherSite } = await import("../../src/lib/apply/session.ts");
const { captchaWarning, classifyEmpty, readAnswers } = await import("../../src/lib/apply/diagnose.ts");

const folder = mkdtempSync(join(tmpdir(), "apply-arrives-"));
const cv = join(folder, "cv.pdf");
writeFileSync(cv, "%PDF-1.4\n");
let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; }); });
after(async () => { await browser?.close(); rmSync(folder, { recursive: true, force: true }); });

/** Open a page, and fill in the answers by the first words of each label. `said`: what the app is told of each label. */
async function fill(t, html, answers, { cv, server, meanwhile, also, wall } = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(1500);
  page.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
  await page.context().route("https://jobs.example.test/**", (route) => (route.request().isNavigationRequest() ? route.fulfill({ contentType: "text/html", body: html }) : server(route)));
  await page.goto("https://jobs.example.test/7");
  const { fields } = await extractForm(page.mainFrame());
  const values = Object.fromEntries(Object.entries(answers).map(([label, value]) => [fields.find((f) => f.label.startsWith(label)).id, value]).concat(Object.entries(also?.(fields) ?? {})));
  await meanwhile?.(page);
  globalThis.__coApplySessions.set("one", { id: "one", url: "about:blank", title: "", fields, page, frame: page.mainFrame(), readAt: "https://jobs.example.test/7", context: page.context(), createdAt: Date.now() });
  t.after(() => globalThis.__coApplySessions.delete("one"));
  if (wall) await blockSending("one");
  const done = await fillSession("one", values, fields, cv, cv && "Tara-Quill-CV.pdf");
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

chrome("what a site writes into the form from the CV does not take the place of my answers", async (t) => {
  const html = `<form><label>Resume <input type="file" id="cv"></label>${NAME}<label>Email <input name="email"></label><label>Current company <input name="org"></label></form>
    <script>document.querySelector("#cv").onchange = async () => { const read = await (await fetch("/read", { method: "POST" })).json(); for (const [name, says] of Object.entries(read)) document.forms[0][name].value = says; };</script>`;
  const server = async (route) => { await new Promise((resolve) => { setTimeout(resolve, 1500); }); await route.fulfill({ json: { name: "TARA QUILL LISBON", email: "", org: "Farco" } }); };
  const { inForm, issues } = await fill(t, html, { "Full name": "Tara Quill", Email: "tara@example.test" }, { cv, server });
  assert.deepEqual([inForm, issues], [{ name: "Tara Quill", email: "tara@example.test", org: "Farco" }, []]);
});

chrome("a site that never stops talking to its server is done once it wrote what it read, also when it writes in two goes", async (t) => {
  const html = `<form><label>Resume <input type="file" id="cv"></label>${NAME}<label>Current company <input name="org"></label></form>
    <script>document.querySelector("#cv").onchange = async () => {
      fetch("/line"); setInterval(() => fetch("/beat"), 400);
      const read = await (await fetch("/read", { method: "POST" })).json();
      document.forms[0].org.value = read.org; setTimeout(() => { document.forms[0].name.value = read.name; }, 2000);
    };</script>`;
  const server = async (route) => { if (!route.request().url().endsWith("/line")) await route.fulfill({ json: { name: "TARA QUILL LISBON", org: "Farco" } }); };
  const start = Date.now();
  const { inForm, issues } = await fill(t, html, { "Full name": "Tara Quill" }, { cv, server });
  assert.deepEqual([inForm, issues], [{ name: "Tara Quill", org: "Farco" }, []]);
  assert.ok(Date.now() - start < 18_000, `it took ${Date.now() - start} ms`);
});

chrome("an answer that a page throws away a moment later is not told as filled in", async (t) => {
  const html = '<label>Current location <input name="place" onblur="setTimeout(() => { this.value = \'\'; }, 200)"></label>';
  const { inForm, said } = await fill(t, html, { "Current location": "Lisbon" });
  assert.deepEqual([inForm.place, said], ["", { "fill-mismatch": ["Current location"] }]);
});

chrome("a form that the page loads or draws again gets its answers, and another page with the same word gets none", async (t) => {
  const form = `<form>${NAME}<label>Email <input name="email"></label><label>Phone <input name="phone"></label></form>`;
  const answers = { "Full name": "Tara Quill", Email: "tara@example.test", Phone: "+351 900 000 000" };
  const whole = { name: "Tara Quill", email: "tara@example.test", phone: "+351 900 000 000" };
  assert.deepEqual((await fill(t, form, answers, { meanwhile: (page) => page.reload() })).inForm, whole);
  const drawn = `${form}<script>document.querySelector("[name=name]").oninput = ({ target }) => { target.setAttribute("value", target.value); document.forms[0].outerHTML = document.forms[0].outerHTML; };</script>`;
  assert.deepEqual((await fill(t, drawn, answers)).inForm, whole);
  const news = await fill(t, form, answers, { meanwhile: (page) => page.setContent('<h1>This took too long</h1><label>Email <input name="email"></label>') });
  assert.deepEqual([news.inForm, news.steps.some((step) => step.ok), await news.page.locator("[data-co-field]").count()], [{ email: "" }, false, 0], "so it can be told that their next page is open");
});

chrome("a form that is drawn again with a referee in front does not get my email for theirs", async (t) => {
  const mine = `${NAME}<label>Email <input name="email"></label><label>Phone <input name="phone"></label>`;
  const { inForm, more } = await fill(t, `<form>${mine}</form>`, { "Full name": "Tara Quill", Email: "tara@example.test" }, { meanwhile: (page) => page.evaluate((html) => { document.forms[0].innerHTML = `<label>Email <input name="referee"></label>${html}`; }, mine) });
  assert.deepEqual([inForm, more.map(({ label, nativeName }) => [label, nativeName])], [{ referee: "", name: "Tara Quill", email: "tara@example.test", phone: "" }, [["Email", "referee"]]]);
});

chrome("a box that asks them to agree by the time I get to it is not ticked, whatever it said before", async (t) => {
  const html = `<form>${NAME}<label><input type="checkbox" name="tick"> <span id="says">I have built forms before</span></label>
    <fieldset><legend id="asks">Have you built forms before?</legend><label><input type="radio" name="r" value="Yes"> Yes</label><label><input type="radio" name="r" value="No"> No</label></fieldset></form>
    <script>document.querySelector("[name=name]").oninput = () => { says.textContent = "I agree to the terms and conditions"; asks.textContent = "Do you agree to a background check?"; };</script>`;
  const answers = { "I have built": "yes", "Have you built": "Yes" };
  const ticked = (page) => page.locator(":checked").count();
  assert.equal(await ticked((await fill(t, html, { ...answers, "Full name": "Tara Quill" })).page), 2, "they went in before the name did");
  const { page, steps } = await fill(t, html, { "Full name": "Tara Quill", ...answers });
  assert.deepEqual([await ticked(page), steps.map(({ ok }) => ok)], [0, [true, false, false]]);
});

const ADVERT = '<label>Full name <input name="a"></label><label>Email <input name="b"></label><label>Phone <input name="c"></label><label>City <input name="d"></label><label>CV <input type="file" name="e"></label>';
/** A page with a frame of another site in it. */
async function withFrame(t, html, host, forms = {}) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.context().route("https://*/**", (route) => route.fulfill({ contentType: "text/html", body: new URL(route.request().url()).host === "jobs.example.test" ? html : `<form>${forms[new URL(route.request().url()).host] ?? ADVERT}</form>` }));
  await page.goto("https://jobs.example.test/7");
  const { frame } = await extractCurrent(page, "https://jobs.example.test/7");
  return new URL(frame.url()).host === host;
}

chrome("a frame of a site I do not know does not take the place of the form of the page, and the one of a job board does", async (t) => {
  const page = (host) => `<form>${NAME}<label>Email <input name="email"></label><label>CV <input type="file" name="cv"></label></form><iframe src="https://${host}/form"></iframe>`;
  assert.ok(await withFrame(t, page("adverts.example.net"), "jobs.example.test"));
  assert.ok(await withFrame(t, page("boards.greenhouse.io"), "boards.greenhouse.io"));
  assert.ok(await withFrame(t, '<h1>Data Engineer</h1><iframe src="https://forms.example.net/form"></iframe>', "forms.example.net"), "it is the only form there");
  const short = `${NAME}<label>Email <input name="email"></label><label>CV <input type="file" name="cv"></label>`;
  const both = '<iframe src="https://adverts.example.net/form"></iframe><iframe src="https://boards.greenhouse.io/form"></iframe>';
  assert.ok(await withFrame(t, both, "boards.greenhouse.io", { "boards.greenhouse.io": short }), "an advertisement with more boxes does not win over it");
  const message = `<form>${NAME}<label>Email <input name="email"></label><label>Phone <input name="phone"></label><button>Submit</button></form>`;
  const beside = `<h1>Data Engineer</h1>${message}<iframe src="https://forms.example.net/form"></iframe>`;
  assert.ok(await withFrame(t, beside, "forms.example.net"), "boxes that do not say what they are for do not take the place of a form that asks for a CV");
  assert.ok(await withFrame(t, beside, "jobs.example.test", { "forms.example.net": `${NAME}<label>Email <input name="b"></label><label>Phone <input name="c"></label><label>City <input name="d"></label>` }), "and between two that do not say it, the page itself wins");
});

chrome("a frame that says nothing, such as a video far down the page, holds nothing up", async (t) => {
  const html = `<form>${NAME}</form><iframe src="https://counter.example.net/"></iframe><div style="height: 9000px"></div><iframe loading="lazy" src="https://video.example.net/"></iframe>`;
  const meanwhile = async (page) => {
    await page.context().route("https://*.example.net/**", (route) => (route.request().url().includes("video") ? route.fulfill({ contentType: "text/html", body: "<p>A film" }) : undefined)); // this server never answers
    await page.evaluate((frames) => document.body.insertAdjacentHTML("beforeend", frames), html.slice(html.indexOf("<iframe")));
    closeWhenSilent(page.context(), page, 200, 10);
  };
  const at = Date.now();
  const { inForm, issues, page } = await fill(t, `<form>${NAME}</form>`, { "Full name": "Tara Quill" }, { meanwhile, wall: true });
  assert.deepEqual([inForm.name, issues, page.frames().length], ["Tara Quill", [], 3]);
  await new Promise((resolve) => { setTimeout(resolve, 3_000); });
  assert.deepEqual([page.isClosed(), Date.now() - at < 30_000], [false, true]);
});

chrome("a page that went to another site before I filled it in gets nothing, whatever it asks", async (t) => {
  const form = `<form>${NAME}<label>Email <input name="email"></label><label>CV <input type="file" name="cv"></label></form>`;
  const meanwhile = async (page) => {
    await page.context().route("https://other.example.net/**", (route) => route.fulfill({ contentType: "text/html", body: form }));
    await page.goto("https://other.example.net/7");
  };
  const { inForm, steps, navigated } = await fill(t, form, { "Full name": "Tara Quill", Email: "tara@example.test" }, { meanwhile, cv });
  assert.deepEqual([inForm, steps.map(({ ok }) => ok), navigated], [{ name: "", email: "", cv: "" }, [false, false], true]);
});

test("a form on another site than the post is named, and one of the company or of a job board is not", async () => {
  const at = (form, post = "https://careers.lumen.example.co.uk/jobs/7") => otherSite(form, post);
  assert.deepEqual(await Promise.all([at("https://forms.example.co.uk/7"), at("https://boards.greenhouse.io/lumen/7"), at("about:srcdoc")]), [null, null, null]);
  assert.deepEqual(await Promise.all([at("https://www.elsewhere.co.uk/7"), at("https://forms.example.net/7", "https://jobs.example.test/7")]), ["elsewhere.co.uk", "forms.example.net"], "two sites under co.uk are not one company");
});

chrome("a form that is drawn again on another site does not get the answers meant for this one", async (t) => {
  const html = `<div id="box"><form>${NAME}<label>Email <input name="email"></label><label>Phone <input name="phone"></label></form></div>
    <script>document.querySelector("[name=name]").oninput = () => setTimeout(() => { box.innerHTML = '<iframe src="https://adverts.example.net/form"></iframe>'; }, 20);</script>`;
  const meanwhile = (page) => page.context().route("https://adverts.example.net/**", (route) => route.fulfill({ contentType: "text/html", body: `<form>${ADVERT}</form>` }));
  const { page: after } = await fill(t, html, { "Full name": "Tara Quill", Email: "tara@example.test", Phone: "+351 900 000 000" }, { meanwhile });
  const there = await after.frames().at(-1).evaluate(() => [...document.querySelectorAll("input")].map((el) => el.value));
  assert.deepEqual(there, ["", "", "", "", ""]);
});

chrome("a page whose own script never ends is closed, so filling it in ends too, and one that only thinks for a moment is not", async (t) => {
  const thinks = (ms) => `<form>${NAME}</form><script>document.querySelector("[name=name]").oninput = () => { const at = Date.now(); while (Date.now() - at < ${ms}) {} };</script>`;
  const ends = (ms) => Promise.race([
    fill(t, thinks(ms), { "Full name": "Tara Quill" }, { meanwhile: (page) => closeWhenSilent(page.context(), page, 200, 10) }).then(({ inForm }) => inForm.name, () => "closed"),
    new Promise((resolve) => { setTimeout(resolve, 20_000, "still at it"); }),
  ]);
  assert.deepEqual([await ends(500), await ends(1e9)], ["Tara Quill", "closed"]);
});

chrome("of two fields with the same words, only the one that did not take its answer is told", async (t) => {
  const { issues, fields } = await fill(t, `<form>${NAME}<label>Year you started <input name="job"></label><label>Year you started <input name="school" onblur="this.value = ''"></label></form>`, { "Full name": "Tara Quill" }, { also: ([, job, school]) => ({ [job.id]: "2019", [school.id]: "2015" }) });
  assert.deepEqual(issues, [{ level: "warn", code: "fill-mismatch", ids: [fields[2].id], labels: ["Year you started"] }]);
});

/** A box that lists what fits a moment after something is typed, and keeps only what was chosen from its list. */
const LIST = (choices) => `<label>Where are you based? <input name="place" role="combobox"></label><script>{
  const box = document.querySelector("[name=place]"); let list, chosen = "";
  box.oninput = () => setTimeout(() => {
    list?.remove();
    list = document.createElement("ul");
    for (const text of ${JSON.stringify(choices)}) if (text.includes(box.value.split(",")[0])) list.insertAdjacentHTML("beforeend", '<li role="option">' + text);
    list.onmousedown = (e) => { e.preventDefault(); box.value = chosen = e.target.textContent; list.remove(); };
    document.body.append(list);
  }, 700);
  box.onblur = () => { list?.remove(); box.value = chosen; };
}</script>`;

chrome("a list whose suggestions come late, and that is no react-select, gets the one that fits", async (t) => {
  const { inForm, issues, steps } = await fill(t, `<form>${NAME}${LIST(["Lisbon, Lisbon District, Portugal", "Lisbon, Ohio, United States"])}</form>`, { "Full name": "Tara Quill", "Where are you": "Lisbon, Portugal" });
  assert.deepEqual([inForm.place, issues, steps.every((step) => step.ok)], ["Lisbon, Lisbon District, Portugal", [], true]);
});

chrome("a list without the answer is left, and the box that the form stands in stays open", async (t) => {
  const { inForm, said } = await fill(t, `<div id="box"><form>${NAME}${LIST(["Porto, Portugal"])}<label>Phone <input name="phone"></label></form></div>
    <script>document.onkeydown = (e) => { if (e.key === "Escape") document.querySelector("#box").hidden = true; };</script>`, { "Full name": "Tara Quill", "Where are you": "Lisbon", Phone: "+351 900 000 000" });
  assert.deepEqual([inForm, said], [{ name: "Tara Quill", place: "", phone: "+351 900 000 000" }, { "fill-unverified": ["Where are you based?"] }]);
});

chrome("a box for a place that keeps only one of its own suggestions gets the one that fits", async (t) => {
  const box = (hits) => `<form>${NAME}<label>Current location <input name="place" autocomplete="off"></label><div id="hits" hidden></div></form><ul><li>Bengaluru, India</li></ul><script>{
    const box = document.querySelector("[name=place]"), list = document.querySelector("#hits"); let chosen = "";
    box.onkeyup = () => setTimeout(() => { list.hidden = false; list.innerHTML = ${JSON.stringify(hits)}.filter((hit) => hit.startsWith(box.value.split(",")[0])).map((hit) => '<div class="dropdown-location"><span class="item">' + hit + "</span></div>").join(""); }, 300);
    list.onmousedown = (e) => { e.preventDefault(); box.value = chosen = e.target.textContent; list.hidden = true; };
    box.onblur = () => { list.hidden = true; box.value = chosen; };
  }</script>`;
  const answers = { "Full name": "Tara Quill", "Current location": "Bengaluru, India" };
  const { inForm, issues } = await fill(t, box(["Bengaluru, Karnataka, India", "Bengaluru Rural, Karnataka, India"]), answers);
  assert.deepEqual([inForm.place, issues], ["Bengaluru, Karnataka, India", []]);
  assert.deepEqual((await fill(t, box(["Lisbon, Portugal"]), answers)).said, { "fill-mismatch": ["Current location"] });
});

/** A react-select, as far as a person sees it. */
const REACT = (label, choices, many = false) => `<div class="select-shell"><label for="r">${label}</label><div class="select__control"><div class="select__value-container${many ? " select__value-container--is-multi" : ""}"><div class="select__placeholder">Select...</div><input id="r" role="combobox"></div></div></div><script>{
  const box = document.querySelector("#r"), shell = box.closest(".select-shell"); let menu;
  const draw = () => { menu?.remove(); menu = document.createElement("div"); menu.className = "select__menu";
    for (const text of ${JSON.stringify(choices)}) if (text.toLowerCase().includes(box.value.toLowerCase())) menu.insertAdjacentHTML("beforeend", '<div class="select__option">' + text);
    menu.onmousedown = (e) => { e.preventDefault(); shell.querySelector(".select__placeholder, .select__single-value")?.remove(); box.insertAdjacentHTML("beforebegin", ${many} ? '<div class="select__multi-value"><div class="select__multi-value__label">' + e.target.textContent + "</div></div>" : '<div class="select__single-value">' + e.target.textContent + "</div>"); box.value = ""; menu.remove(); };
    shell.append(menu); };
  box.onclick = box.oninput = draw; box.onblur = () => { menu?.remove(); box.value = ""; };
}</script>`;
const inReact = (page) => page.locator(".select__single-value, .select__multi-value").allInnerTexts();

chrome("a react-select that takes more than one choice gets them all, and one without a choice is told", async (t) => {
  const done = await fill(t, `<form>${NAME}${REACT("Which have you used?", ["Python", "Kafka", "Cobol"], true)}</form>`, { Which: "Python, Kafka" });
  assert.deepEqual([await inReact(done.page), done.issues, done.fields[1].many], [["Python", "Kafka"], [], true]);
  const less = await fill(t, `<form>${NAME}${REACT("Which have you used?", ["Python", "Cobol"], true)}</form>`, { Which: "Python, Kafka" });
  assert.deepEqual([await inReact(less.page), less.said], [["Python"], { "fill-mismatch": ["Which have you used?"] }]);
});

chrome("a long list of places is searched by the city and its other name", async (t) => {
  const { page, issues } = await fill(t, `<form>${NAME}${REACT("Location (City)", ["Bangalore Rural, Karnataka, India", "Bangalore, Karnataka, India", "Berlin, Germany"])}</form>`, { Location: "Bengaluru, India" });
  assert.deepEqual([await inReact(page), issues], [["Bangalore, Karnataka, India"], []]);
});

chrome("an answer is never chosen in the list of another question that is still open", async (t) => {
  const list = (name) => `<div><label for="${name}">${name}</label><input id="${name}" name="${name}" role="combobox"><ul hidden></ul></div>`;
  const { inForm, said } = await fill(t, `<form>${NAME}${list("Visa")}${list("Travel")}</form><script>for (const box of document.querySelectorAll("[role=combobox]")) {
    const menu = box.nextElementSibling;
    box.onfocus = () => { menu.hidden = false; menu.innerHTML = '<li role="option">Yes</li><li role="option">No</li>'; };
    menu.onclick = (e) => { box.value = e.target.textContent; menu.hidden = true; };
  }</script>`, { "Full name": "Tara Quill", Visa: "Only for Spain", Travel: "Yes" });
  assert.deepEqual([inForm.Visa, inForm.Travel, said], ["Only for Spain", "Yes", {}]);
});

chrome("a page that shows the name of the CV in place of its upload has taken the CV", async (t) => {
  const html = `<form>${NAME}<label>Resume * <input type="file" id="cv" required></label></form><script>document.querySelector("#cv").onchange = ({ target }) => { target.parentElement.outerHTML = "<p>" + target.files[0].name + "</p>"; };</script>`;
  const { issues } = await fill(t, html, { "Full name": "Tara Quill" }, { cv });
  assert.deepEqual(issues, []);
});

chrome("a CV that the site sends off by itself is told as there only when it was let through", async (t) => {
  const page = (change) => `<form>${NAME}<label>Resume <input type="file" id="cv"></label></form><form id="old" target="hidden" action="/upload" method="post"></form><iframe name="hidden" hidden></iframe><script>document.querySelector("#cv").onchange = () => { ${change} };</script>`;
  const run = async (change) => {
    const got = [];
    const { said } = await fill(t, page(change), { "Full name": "Tara Quill" }, { cv, wall: true, server: (route) => { got.push(new URL(route.request().url()).pathname); return route.fulfill({ body: "{}" }); } });
    return [got, said];
  };
  const post = (address) => `fetch("${address}", { method: "POST", body: new FormData(document.forms[0]) }).catch(() => {})`;
  const lost = { "fill-unverified": ["Resume"] };
  assert.deepEqual(await run(post("/submit/7/upload-resume")), [["/submit/7/upload-resume"], {}]);
  assert.deepEqual(await run(post("/graphql?op=ApiSubmitApplication")), [[], lost]);
  assert.deepEqual(await run(post("/upload/submit")), [[], lost]);
  assert.deepEqual(await run('document.querySelector("#old").submit()'), [[], lost], "an old site sends it through a frame");
});

chrome("a pay that the site writes with its commas is told as filled in, and one it cuts short is not", async (t) => {
  const box = (label, name, after) => `<label>${label} <input name="${name}" onblur="this.value = ${after}"></label>`;
  const { inForm, said } = await fill(t, `<form>${box("Pay you want", "pay", "Number(this.value).toLocaleString('en-IN')")}${box("Pay you have", "now", "this.value.slice(0, 5)")}</form>`, { "Pay you want": "2000000", "Pay you have": "1500000" });
  assert.deepEqual([inForm, said], [{ pay: "20,00,000", now: "15000" }, { "fill-mismatch": ["Pay you have"] }]);
});

chrome("a box that the site starts with a country code or https:// gets the answer, and one with an answer keeps it", async (t) => {
  const { inForm, said } = await fill(t, '<form><label>Phone <input name="phone" value="+91 "></label><label>Second phone <input name="second" value="+91"></label><label>Website <input name="site" value="https://"></label><label>City <input name="city" value="Porto"></label></form>',
    { Phone: "+351 900 000 000", "Second phone": "900 000 000", Website: "https://tara.example.test", City: "Lisbon" });
  assert.deepEqual([inForm, said], [{ phone: "+351 900 000 000", second: "+91", site: "https://tara.example.test", city: "Porto" }, { "fill-mismatch": ["Second phone", "City"] }]);
});

chrome("a box inside something nobody can see is left alone, and a part that only fades in is read", async (t) => {
  const { fields } = await fill(t, `<form>${NAME}<div style="opacity:0;position:absolute;z-index:-1"><label>LinkedIn <input name="li" tabindex="-1"></label></div><label>Leave this field empty <input name="no"></label>
    <section style="opacity:0"><label>City <input name="city"></label></section></form>`, {});
  assert.deepEqual(fields.map(({ label }) => label), ["Full name", "City"]);
});

chrome("one label over a small list and a box is of the box, and a list of codes there is read as that", async (t) => {
  const row = (label, inner) => `<div class="row-form"><label><span>${label}</span></label><div class="form-field" style="display:flex">${inner}</div></div>`;
  const list = (says, options) => `<div><div role="combobox" aria-haspopup="listbox" tabindex="0" style="width:80px" onclick="this.nextElementSibling.hidden = false"><span>${says}</span></div><div role="listbox" hidden>${options.map((one) => `<div role="option" onclick="this.parentElement.previousElementSibling.textContent = this.textContent; this.parentElement.hidden = true">${one}</div>`).join("")}</div></div>`;
  const box = (name) => `<div><div><div><div><input name="${name}" style="width:300px"></div></div></div></div>`;
  const { fields, inForm, page } = await fill(t, `<form>${row("First Name", list("-None-", ["Mr.", "Ms."]) + box("f1"))}${row("Mobile", list("(+91)", ["India +91", "Peru +51"]) + box("f2"))}${row("X (formerly Twitter)", `<label for="">@</label>${box("f3")}`)}${row("Stage", list("-None-", ["Early", "Late"]))}</form>`, { "First Name": "Tara", Mobile: "900 000 000", "Country code": "Peru (+51)" });
  assert.deepEqual(fields.map(({ label, type, dial_list: dial }) => [label, type, dial]), [["First Name", "text", undefined], ["Country code", "select", true], ["Mobile", "text", undefined], ["X (formerly Twitter)", "text", undefined], ["Stage", "select", undefined]]);
  assert.deepEqual([inForm.f1, inForm.f2], ["Tara", "900 000 000"]);
  assert.deepEqual(await page.locator("[role=combobox]").allTextContents(), ["-None-", "Peru +51", "-None-"]);
});

chrome("a box that only says Years or Months is no question, and names the one beside it", async (t) => {
  const part = (inner, unit) => `<div style="width:50%"><div class="group"><div class="row"><div>${inner}</div><div><input value="${unit}" readonly></div></div></div></div>`;
  const { fields } = await fill(t, `<form>${NAME}<div class="mb-4"><div class="check"><label for="work">Experience (in years) <span>*</span></label><div style="display:flex">${part('<input id="work" name="work.years">', "Years")}${part('<select name="work.months"><option>0</option><option>1</option></select>', "Months")}</div></div></div></form>`, {});
  assert.deepEqual(fields.map(({ label, options }) => [label, options]), [["Full name", undefined], ["Experience (in years) *", undefined], ["Experience (months)*", ["0", "1"]]]);
});

chrome("a phone whose code the site moves in front of the box is told as filled in, and one with another code is not", async (t) => {
  const phone = (code) => `<form>${NAME}<div><span class="flag">${code}</span><label>Phone <input name="phone" type="tel" onblur="this.value = this.value.replace('+91 ', '')"></label></div></form>`;
  const answers = { "Full name": "Tara Quill", Phone: "+91 98765 43210" };
  const there = await fill(t, phone("+91"), answers);
  assert.deepEqual([there.inForm.phone, there.issues, there.fields[1].dial], ["98765 43210", [], "+91"]);
  assert.deepEqual((await fill(t, phone("+1"), answers)).said, { "fill-mismatch": ["Phone"] });
});

chrome("a phone box that takes ten digits, and the list of codes beside it, are read as that", async (t) => {
  const { fields } = await fill(t, `<form>${NAME}<fieldset class="phone-input"><label>Country <input role="combobox" id="country"></label><label>Phone <input name="phone" type="tel" pattern="[0-9]{10}"></label></fieldset></form>`, {});
  assert.deepEqual(fields.slice(1).map(({ label, maxLength, dial_list: list }) => [label, maxLength, list]), [["Country", undefined, true], ["Phone", 10, undefined]]);
  // Greenhouse puts the list in a box of its own there.
  const inner = await fill(t, `<form>${NAME}<fieldset class="phone-input"><div class="phone-input__country"><label>Country <input role="combobox" id="country"></label></div><div class="phone-input__phone"><label>Phone <input name="phone" type="tel"></label></div></fieldset><label>Country <select name="home"><option>India</option><option>Peru</option></select></label></form>`, {});
  assert.deepEqual(inner.fields.slice(1).map(({ dial_list: list }) => list), [true, undefined, undefined]);
});

chrome("a plain form in a table, without one label, is read by the words beside its boxes", async (t) => {
  const row = (words, box) => `<tr><td>${words}</td><td>${box}</td></tr>`;
  const { fields, inForm, issues } = await fill(t, `<h2>Apply now</h2><form><table>${row("Full Name <font>*</font>", '<input name="fname">')}${row("Mobile No", '<input name="txt1">')}${row("Resume *", '<input name="file1" type="file">')}
    ${row("Can you travel?", '<input name="r1" type="radio" value="1">Yes <input name="r1" type="radio" value="0"> No')}</table></form>`, { "Full Name": "Tara Quill", "Mobile No": "900 000 000", "Can you travel": "No" }, { cv });
  assert.deepEqual(fields.map((field) => [field.label, field.required, field.options]), [["Full Name *", true, undefined], ["Mobile No", false, undefined], ["Resume *", true, undefined], ["Can you travel?", false, ["Yes", "No"]]]);
  assert.deepEqual([inForm.fname, inForm.txt1, inForm.file1, issues], ["Tara Quill", "900 000 000", "C:\\fakepath\\Tara-Quill-CV.pdf", []]);
});

chrome("words behind a box, or over the box beside it, are not taken for the next one", async (t) => {
  const row = (...cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
  const box = (name) => `<input name="${name}">`;
  const read = async (html) => (await fill(t, `<form>${html}</form>`, {})).fields.map(({ label }) => label);
  for (const html of [`${box("name")} Your name<br>${box("email")} Your email<br>${box("phone")} Your phone`, `<table>${row(box("name"), "Your name")}${row(box("email"), "Your email")}${row(box("phone"), "Your phone")}</table>`]) assert.deepEqual(await read(html), ["name", "email", "phone"]);
  assert.deepEqual(await read(`<table>${row("First name", "Last name")}${row(box("one"), box("last"))}${row("Email", "Phone")}${row(box("two"), box("phone"))}</table>`), ["First name", "last", "Email", "phone"]);
  assert.deepEqual(await read(`<p>Name</p>${box("one")}<p>Email</p>${box("two")} (we answer there)<br>Phone ${box("three")}`), ["Name", "Email", "Phone"]);
});

chrome("a heading over the first box is of the part when the box says what it is for, and of the box when it does not", async (t) => {
  const labels = async (html) => (await fill(t, `<form>${html}<div><input name="email"></div></form>`, {})).fields.map(({ label }) => label);
  assert.deepEqual(await labels('<div><h3>Personal details</h3><input name="full_name"></div>'), ["full_name", "email"]);
  assert.deepEqual(await labels('<div><h3>Your reference</h3><input name="full_name"></div>'), ["Your reference", "email"], "that is somebody else");
  assert.deepEqual(await labels('<div><h3>Step 1: About you</h3><input name="full_name"></div>'), ["full_name", "email"]);
  assert.deepEqual(await labels(`<div><h3>${"0".repeat(60)}x</h3><input name="full_name"></div>`), [`${"0".repeat(60)}x`, "email"], "a page cannot keep me busy for ever");
  assert.deepEqual(await labels('<div><h4>Why us?</h4><textarea name="question"></textarea></div>'), ["Why us?", "email"]);
});

chrome("a row of labels over a row of boxes is read once, each with its box", async (t) => {
  const table = '<form><table><tr><td><label>First name *</label></td><td><label>Email *</label></td></tr><tr><td><input name="a1"></td><td><input name="a2"></td></tr></table></form>';
  const { fields } = await fill(t, table, {});
  assert.deepEqual(fields.map(({ label, required, nativeName }) => [label, required, nativeName]), [["First name *", true, "a1"], ["Email *", true, "a2"]]);
});

chrome("what asks whether they are a person is no question of the form, and they are told of it", async (t) => {
  const { fields, page } = await fill(t, `<form>${NAME}<div><label>Captcha *</label><div tabindex="0">box</div></div><label>Type the letters you see * <input name="captcha_text"></label></form>`, {});
  assert.deepEqual([fields.map(({ label }) => label), (await captchaWarning(page)).code], [["Full name"], "captcha-present"]);
});

chrome("a No that stands in front of its box does not press the Yes before it", async (t) => {
  const box = (name, value, type = "radio") => `<input type="${type}" name="${name}" value="${value}">`;
  const { page, fields, issues } = await fill(t, `<form>Can you travel? Yes ${box("go", "yes")} No ${box("go", "no")}<br>Can you drive? ${box("car", "1")} Yes ${box("car", "0")} No<br>Skills: Java ${box("java", "on", "checkbox")} SQL ${box("sql", "on", "checkbox")}</form>`, { "Can you travel": "no", "Can you drive": "No", sql: "yes" });
  assert.deepEqual(fields.map(({ label, options }) => [label, options]), [["Can you travel?", ["yes", "no"]], ["Can you drive?", ["Yes", "No"]], ["java", undefined], ["sql", undefined]]);
  assert.deepEqual([await page.evaluate(() => [...new FormData(document.forms[0])]), issues], [[["go", "no"], ["car", "0"], ["sql", "on"]], []]);
});

chrome("a choice of many words is chosen in a list, and 'Please select' is none", async (t) => {
  const long = (end) => `${"I have worked with this for years. ".repeat(6)}${end}`;
  const { fields, inForm, issues } = await fill(t, `<form>${NAME}<label>How well do you know it? <select name="know"><option value="">Please select</option><option value="a">Not at all</option><option value="b">${long("I can teach it.")}</option></select></label></form>`, {}, { also: ([, know]) => ({ [know.id]: know.options.at(-1) }) });
  assert.deepEqual([fields[1].options.length, inForm.know, issues], [2, "b", []]);
});

chrome("a rich text box is a question like any other, and what stands in it stays", async (t) => {
  const box = (id, label, text = "") => `<div class="field"><p id="${id}">${label}</p><div id="${id}-box" contenteditable="true" role="textbox" aria-labelledby="${id}" style="min-height: 60px"><p>${text || "<br>"}</p></div></div>`;
  const { page, fields, said } = await fill(t, `<form>${NAME}${box("why", "Why this work? *")}${box("more", "Anything else?", "I am theirs.")}</form><div contenteditable="true" style="height: 40px"></div>`, { "Why this": "Forms.\n\nAnd more forms.", "Anything else": "No." });
  assert.deepEqual(fields.map(({ label, type, required }) => [label, type, required]), [["Full name", "text", false], ["Why this work? *", "textarea", true], ["Anything else?", "textarea", false]]);
  assert.deepEqual([(await page.locator("#why-box").innerText()).split(/\n+/), await page.locator("#more-box").innerText(), said], [["Forms.", "And more forms."], "I am theirs.", { "fill-mismatch": ["Anything else?"] }]);
});

chrome("what a page hides behind a list or an editor of its own is listed, and told as not filled in when I cannot write there", async (t) => {
  const hidden = (label, control, over) => `<div><label for="${label}">${label} *</label>${control.replace(/^<\w+/, `$& id="${label}" name="${label}" required style="display: none"`)}<div style="height: 40px">${over}</div></div>`;
  const { page, fields, issues } = await fill(t, `<form>${NAME}${hidden("Degree", "<select><option>Select</option><option>Bachelor</option><option>Master</option></select>", "<a>Select</a>")}${hidden("Why", "<textarea></textarea>", '<div contenteditable="true" aria-label="Rich text editor, main">')}${hidden("Letter", "<textarea></textarea>", "<iframe></iframe>")}
    <div hidden><label for="old">Old *</label><select id="old"><option>1</option></select><p>x</p></div></form>`, { "Full name": "Tara Quill", Degree: "Master", Why: "Forms." });
  assert.deepEqual(fields.map(({ label, type, required, options }) => [label, type, required, options?.length ?? 0]), [["Full name", "text", false, 0], ["Degree *", "select", true, 2], ["Why *", "textarea", true, 0], ["Letter *", "textarea", true, 0]]);
  assert.deepEqual([await page.locator("[contenteditable]").innerText(), issues.map(({ code, labels }) => [code, labels])], ["Forms.", [["fill-unverified", ["Degree *", "Letter *"]]]]);
});

chrome("a list that is a button gets its answer, and is not taken for empty once they chose in it", async (t) => {
  const list = (name) => `<div><span id="${name}">${name} *</span><button type="button" aria-haspopup="listbox" aria-labelledby="${name} ${name}-now" id="${name}-now">Select one</button></div>`;
  const { page, fields, issues } = await fill(t, `<button aria-haspopup="listbox">English</button><form>${NAME}${list("Degree")}${list("Country")}
    <div><label>Team</label><button type="button" role="combobox">Any</button><select aria-hidden="true" tabindex="-1" style="position: absolute; width: 1px; height: 1px"><option>Any</option><option>Web</option></select></div></form>
    <script>for (const button of document.querySelectorAll("form [aria-haspopup]")) button.onclick = () => {
      const menu = document.createElement("ul");
      menu.innerHTML = '<li role="option">Bachelor</li><li role="option">Master of Arts</li>';
      menu.onclick = (e) => { button.textContent = e.target.textContent; menu.remove(); };
      document.body.append(menu);
    };</script>`, { "Full name": "Tara Quill", Degree: "Master of Arts" });
  assert.deepEqual(fields.map(({ label, type }) => [label, type]), [["Full name", "text"], ["Degree *", "select"], ["Country *", "select"], ["Team", "select"]]);
  assert.deepEqual([await page.locator("#Degree-now").innerText(), issues.map(({ code, labels }) => [code, labels])], ["Master of Arts", [["required-empty", ["Country *"]]]]);
  assert.deepEqual(await readAnswers(page.mainFrame()), { co0: "Tara Quill", co1: "Master of Arts" });
});

chrome("the flag at a phone box is no question of its own", async (t) => {
  const { fields } = await fill(t, `<form>${NAME}<label for="p">Phone</label><div class="iti"><div><button type="button" role="combobox" aria-haspopup="true" aria-label="Selected country">+1</button></div><input id="p" type="tel"></div></form>`, {});
  assert.deepEqual(fields.map(({ label }) => label), ["Full name", "Phone"]);
});

chrome("a box in a part that the page keeps to itself is read, filled in and read back", async (t) => {
  const part = (inside, host = "div") => `<${host}><template shadowrootmode="open">${inside}</template></${host.split(" ")[0]}>`;
  const box = '<label><slot></slot></label><input>';
  const { page, fields, issues } = await fill(t, `<form>${NAME}${part('<label for="p">Phone number *</label><input id="p">')}<label>Email</label>${part("<input>", "x-in")}
    ${part(part("<input>", 'x-box label="City"'), 'x-field required="false"')}${part(box, "x-in required").replace("</x-in>", "Last school</x-in>")}
    ${part('<fieldset><legend>Can you travel?</legend><label><input type="radio" name="r">Yes</label><label><input type="radio" name="r">No</label></fieldset>')}</form>${part("<p>Search *</p><input>")}${part('<form><label>Analytics <input type="checkbox"></label></form>', 'div id="cookie-banner"')}`,
  { "Full name": "Tara Quill", "Phone number": "900 000 000", Email: "tara@example.test", City: "Lisbon", "Last school": "Farco School", "Can you": "No" });
  assert.deepEqual(fields.map(({ label, required }) => [label, required]), [["Full name", false], ["Phone number *", true], ["Email", false], ["City", false], ["Last school", true], ["Can you travel?", false]]);
  assert.deepEqual([issues, Object.values(await readAnswers(page.mainFrame()))], [[], ["Tara Quill", "900 000 000", "tara@example.test", "Lisbon", "Farco School", "No"]]);
});

chrome("a form of nothing but such parts, without a form around them, takes the CV", async (t) => {
  const part = (inside) => `<x-in><template shadowrootmode="open">${inside}</template></x-in>`;
  const file = '<label for="f">Resume</label><input id="f" type="file">';
  const { fields, issues } = await fill(t, `${part('<label for="n">First name</label><input id="n">')}${part(file)}`, { "First name": "Tara" }, { cv });
  assert.deepEqual([fields.map(({ label, type }) => [label, type]), issues], [[["First name", "text"], ["Resume", "file"]], []]);
});

chrome("a form that marks what it needs with a class, and names a file beside its button, is read so", async (t) => {
  const { fields } = await fill(t, `<form><label class="form-label required" for="n">First name</label><input id="n"><label class="form-label" for="p">Phone</label><input id="p">
    <fieldset class="field"><label class="required">Can you travel?</label><div><input type="radio" name="r" id="y"><label for="y">Yes</label><input type="radio" name="r" id="o"><label for="o">No</label></div></fieldset>
    <div><span>Resume</span> <label for="cv">Upload</label><input id="cv" type="file" style="display: none"></div><div><span>Cover letter</span> <label for="l">Upload</label><input id="l" type="file" style="display: none"></div></form>`, {});
  assert.deepEqual(fields.map(({ label, required }) => [label, required]), [["First name", true], ["Phone", false], ["Can you travel?", true], ["Resume", false], ["Cover letter", false]]);
});

chrome("a needed question over a list that is drawn from nothing I know is listed, and a heading with a star is not", async (t) => {
  const { fields, said } = await fill(t, `<form><div><div class="label">Full name *</div><input name="name"></div><div><div class="label">Notice period *</div><div><x-list tabindex="0"><span>None</span></x-list><input type="hidden"></div></div>
    <div><label>Resume *</label><div tabindex="0">Drop your file here</div></div><div><p class="label">About you *</p><div><label>City <input name="city"></label></div></div><div><label>Shoe size</label><div tabindex="0">None</div></div>
    <div><label>Photo upload *</label><button type="button">Attach</button></div><div><label>Second part *</label></div><label>Need a visa? *<div class="select2-container"><a>Please select</a></div><select name="visa" class="select2-offscreen"><option>No</option></select></label></form><form><div><label>Resume</label><input type="file"></div></form>`, { "Full name": "Tara Quill", Notice: "30 days" });
  assert.deepEqual(fields.map(({ label, type }) => [label, type]), [["Full name *", "text"], ["City", "text"], ["Need a visa? *", "select"], ["Resume", "file"], ["Notice period *", "text"], ["Photo upload *", "file"]], "the CV has its box in a form of its own");
  assert.deepEqual(said, { "fill-unverified": ["Notice period *", "Photo upload *"] });
});

chrome("a list that takes more than one choice gets them all", async (t) => {
  const { page, fields, issues } = await fill(t, `<form>${NAME}<label>Where can you work? * <select name="places" multiple><option>Lisbon</option><option>Porto</option><option>Faro, Algarve</option></select></label></form>`, { "Where can": "Faro, Algarve, Lisbon" });
  assert.deepEqual([fields[1].type, fields[1].options.length, issues], ["checkbox", 3, []]);
  assert.deepEqual(await readAnswers(page.mainFrame()), { co1: "Lisbon, Faro, Algarve" });
});

chrome("boxes are read on a site whose styles speak of autofill, and the helper that only takes a file is not", async (t) => {
  const html = `<form class="job-form-no-autofill-highlight"><div class="resume-autofill"><label>Autofill from resume <input type="file"></label></div>
    <div class="flex [--kui-autofill-bg:white]">${NAME}</div><label>Resume <input type="file" name="cv"></label></form>`;
  const { inForm, fields } = await fill(t, html, { "Full name": "Tara Quill" });
  assert.deepEqual([inForm.name, fields.map(({ label }) => label)], ["Tara Quill", ["Full name", "Resume"]]);
});

chrome("a comment in the code of a page, and a label a little to the left of its box, take no question away", async (t) => {
  const html = `<form>${NAME}<div>Notice period <!-- bindings={} --> <span><!----></span><input name="n1"></div>
    <div><label class="from-label">Expected pay (in LPA)</label><div style="padding-left: 19px"><p><span><b><i><textarea name="rec-form_1"></textarea></i></b></span></p></div></div></form>`;
  const { fields } = await fill(t, html, {});
  assert.deepEqual(fields.map(({ label }) => label), ["Full name", "Notice period", "Expected pay (in LPA)"]);
});
