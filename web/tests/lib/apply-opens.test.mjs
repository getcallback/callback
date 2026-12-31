// From a job post to its form: which control opens it, and when it is all there. Every site here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-opens.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";
import { pickApplicationHref, pickApplyControl, whatFor } from "../../src/lib/apply/apply-link.mjs";

const { closeSession, openSession } = await import("../../src/lib/apply/session.ts");

test("the control that opens the form is found by what it says", () => {
  const picked = (...names) => names[pickApplyControl(names)] ?? null;
  assert.equal(picked("Apply with Indeed", "Apply Now", "Apply with LinkedIn"), "Apply Now");
  assert.equal(picked("Alumni who apply again", "Apply"), "Apply");
  assert.equal(picked("Job details", "Application", "Apply"), "Apply");
  for (const name of ["I'm interested", "Start your application", "Jetzt bewerben", "Zur Bewerbung", "Je postule", "Solliciteren", "Candidatar-se", "Postúlate", "応募する", "Application"]) assert.equal(picked("Share", name), name);
  for (const names of [["Apply later"], ["Apply filters"], ["How to apply"], ["Apply and submit", "Apply"], ["You have applied"], ["Supply chain"], ["Application process"]]) assert.equal(picked(...names), null, names[0]);
});

test("a link to the status page of a job board is no way to a form", () => {
  assert.equal(pickApplicationHref(["https://status.icims.com/incidents/7"], "https://careers.acme.test/jobs/7"), null);
});

test("what stands around a form says what it is for", () => {
  const say = (button, heading = "", labels = [], aside = false) => whatFor({ buttons: [button], heading, aside }, labels.map((label) => ({ label })));
  for (const [button, heading] of [["Apply now"], ["Submit application"], ["Send", "Apply for this job"], ["Weiter", "Ihre Bewerbung"], ["Envoyer", "Votre candidature"], ["Submit application", "Any questions? Contact us"]]) assert.equal(say(button, heading), "job", button);
  assert.equal(say("Submit", "Apply for this job", [], true), "job", "also at the edge of the page");
  for (const [button, heading, labels, aside] of [["Send message"], ["Send", "Get in touch"], ["Submit", "Join our talent community"], ["Send", "", [], true]]) assert.equal(say(button, heading, labels, aside), "other", button);
  for (const [button, heading] of [["Subscribe"], ["Submit", "Get job alerts"]]) assert.equal(say(button, heading), "news", button);
  for (const [button, heading] of [["Next", "Contact information"], ["Weiter", "Kontaktdaten"], ["Submit", "Your details"], ["Next", "Contact"], ["Weiter", "Kontakt"], ["Next", "A few more questions"]]) assert.equal(say(button, heading), null, heading);
  assert.deepEqual([say("Send", "Data Engineer", ["Your name", "Message"]), whatFor({ buttons: ["Download the job description", "Submit"], heading: "", aside: false }, [{ label: "Email" }])], [null, null], "one word decides nothing");
  assert.deepEqual([[{ label: "Email" }], [{ label: "CV", type: "file" }]].map((fields) => whatFor({ buttons: ["Send"], heading: "", aside: true }, fields)), ["other", "job"], "a form for a CV can stand beside the post");
  assert.equal(whatFor(undefined, [{ label: "Email" }]), null);
});

let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; }); });
after(async () => { await browser?.close(); });

/** Open the post of a made-up site, given as what it answers at each path. */
async function open(t, site) {
  const contexts = [];
  globalThis.__coHeadedBrowser = { isConnected: () => true, on: () => {}, close: async () => {}, newContext: async (options) => {
    const context = await browser.newContext(options);
    contexts.push(context);
    await context.route("**/*", (route) => { const html = site[new URL(route.request().url()).pathname]; return html ? route.fulfill({ contentType: "text/html", body: `<title>Data Engineer</title>${html}` }) : route.abort(); });
    context.route = async () => {}; // the guard against private addresses knows no made-up site
    return context;
  } };
  t.after(async () => { await Promise.all(contexts.map((context) => context.close())); delete globalThis.__coHeadedBrowser; });
  const opened = await openSession("https://careers.acme.test/jobs/7");
  if (opened.unsupported) return opened.unsupported.label;
  await closeSession(opened.id);
  return opened.fields.map(({ label }) => label);
}
const chrome = (name, run) => test(name, { timeout: 60_000 }, async (t) => { if (!browser) return t.skip("Chrome did not start"); await run(t); });
const FORM = "<form><label>Full name <input></label><label>Email <input type=email></label><label>Resume <input type=file></label></form>";
const WHOLE = ["Full name", "Email", "Resume"];

chrome("a post with a box for job alerts keeps its form behind Apply, and I wait until all of it is drawn", async (t) => {
  const post = `<form><label>Email me new jobs <input type="email"></label></form><button>Apply with Indeed</button><button id="go">I'm interested</button><div id="here"></div>
    <script>go.onclick = () => { go.remove(); here.innerHTML = "<label>Resume <input type=file></label>"; setTimeout(() => { here.innerHTML = ${JSON.stringify(FORM)}; }, 900); };</script>`;
  assert.deepEqual((await open(t, { "/jobs/7": post })).filter((label) => WHOLE.includes(label)), WHOLE);
});

chrome("a form comes late, in a frame of its own", async (t) => {
  const post = `<div class="cookies"><input type="checkbox" aria-label="Statistics"></div><a href="/apply/7">Apply</a>`;
  const late = `<div id="here"></div><script>setTimeout(() => { here.innerHTML = '<iframe src="/form/7" width="600" height="600"></iframe>'; }, 4000);</script>`;
  assert.deepEqual(await open(t, { "/jobs/7": post, "/apply/7": late, "/form/7": FORM }), WHOLE);
});

chrome("a click that does nothing, because the page is not ready, still leads where its link leads", async (t) => {
  const post = `<a href="/apply/7" onclick="event.preventDefault()">Apply now</a>`;
  assert.deepEqual(await open(t, { "/jobs/7": post, "/apply/7": FORM }), WHOLE);
});

chrome("a cookie box that I do not know is taken away from over Apply, and nothing in it is pressed", async (t) => {
  const box = (words) => `<div><div style="position:fixed;inset:0;background:#0006"></div><div style="position:fixed;inset:20% 10%;background:#fff"><p>${words}</p><button onclick="document.title = 'agreed'">Agree and proceed</button></div></div>`;
  const post = (words) => `<main><h1>Data Engineer</h1><button id="go">Apply now</button><div id="here"></div></main><template id="form">${FORM}</template>${box(words)}<script>go.onclick = () => { here.append(form.content); if (document.title === "agreed") here.insertAdjacentHTML("beforeend", "<label>Agreed <input></label>"); };</script>`;
  assert.deepEqual(await open(t, { "/jobs/7": post("Our websites use cookies.") }), WHOLE);
  assert.deepEqual(await open(t, { "/jobs/7": post("Please choose your country first.") }), [], "any other box is theirs to answer");
  assert.deepEqual(await open(t, { "/jobs/7": post("Sign in to see this job. You agree to our Terms and our Cookie Policy.") }), [], "a wall is not walked around");
});

chrome("cookies are refused when the box has a button for it, whatever it is called", async (t) => {
  const post = (no) => `<main><button id="go">Apply now</button><div id="here"></div></main><template id="form">${FORM}</template><div id="truste-consent-track" style="position:fixed;inset:0;background:#fff">We use cookies. <button id="truste-consent-button" onclick="document.title = 'agreed'; box()">Accept all</button><button onclick="box()">${no}</button></div>
    <script>const box = () => document.getElementById("truste-consent-track").remove(); go.onclick = () => { here.append(form.content); if (document.title === "agreed") here.insertAdjacentHTML("beforeend", "<label>Agreed <input></label>"); };</script>`;
  for (const no of ["Required only", "Accept only necessary cookies"]) assert.deepEqual(await open(t, { "/jobs/7": post(no) }), WHOLE);
});

chrome("a button in a frame that wants a new window gets the whole tab", async (t) => {
  const post = `<iframe src="/frame/7" width="600" height="600"></iframe>`, alone = `<div id="here"></div><script>if (top === self) here.innerHTML = ${JSON.stringify(FORM)};</script>`;
  assert.deepEqual(await open(t, { "/jobs/7": post, "/frame/7": `<button onclick="window.open('/apply/7')">Apply</button>`, "/apply/7": alone }), WHOLE);
});

chrome("a box to stay in touch is not the form when Apply leads to a job board", async (t) => {
  const post = (to) => `<a href="${to}" aria-label="Link opens in new tab">Apply now</a><form>${YOU}<label>May we contact you? <input type="checkbox"></label><button>Submit</button></form>`;
  assert.equal(await open(t, { "/jobs/7": post("https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Pune/Data-Engineer_R7/apply") }), "Workday");
  assert.deepEqual(await open(t, { "/jobs/7": post("https://job-boards.greenhouse.io/acme/jobs/70"), "/acme/jobs/70": FORM }), WHOLE);
});

chrome("the form behind a tab, and a job that may be gone", async (t) => {
  const post = `<div role="tablist"><a role="tab" tabindex="0">Overview</a><a role="tab" tabindex="0" onclick="here.innerHTML = this.dataset.form" data-form="${FORM.replaceAll('"', "&quot;")}">Application</a></div><div id="here"></div>`;
  assert.deepEqual(await open(t, { "/jobs/7": post }), WHOLE);
  await assert.rejects(open(t, { "/jobs/7": "<p>The job you are looking for may have closed.</p>" }), (err) => err.code === "expired");
});

chrome("a sign-in that asks for the email first is a sign-in, not the form", async (t) => {
  const post = `<a href="/signin?next=7">Apply</a>`;
  const signIn = `<form><label>Email <input type="email"></label><button>Next</button></form>`;
  await assert.rejects(open(t, { "/jobs/7": post, "/signin": signIn }), (err) => err.code === "login-wall");
});

chrome("a form in another language, without a box for a file, is the form also when another Apply stands on the page", async (t) => {
  const post = `<a href="/apply/open">Initiativ bewerben</a><form><label>Vorname <input></label><label>Nachname <input></label><label>E-Mail <input type="email"></label><label>Warum wir? <textarea></textarea></label></form>`;
  assert.deepEqual(await open(t, { "/jobs/7": post, "/apply/open": FORM }), ["Vorname", "Nachname", "E-Mail", "Warum wir?"]);
});

const YOU = `<label>Your name <input></label><label>Your email <input type="email"></label>`;

chrome("a form that asks only for a name and an email is the form, also when another Apply stands on the page", async (t) => {
  for (const [head, button] of [["", "Submit"], ["<h2>Apply for this job</h2>", "Send"], ["", "Send my application"]]) {
    const post = `<nav><a href="/apply/open">Apply</a></nav>${head}<form>${YOU}<label>Tell us about yourself <textarea></textarea></label><button>${button}</button></form>`;
    assert.deepEqual(await open(t, { "/jobs/7": post, "/apply/open": FORM }), ["Your name", "Your email", "Tell us about yourself"], button);
  }
});

chrome("a message to the company or its news is not the form", async (t) => {
  const message = `<form><h2>Contact us</h2>${YOU}<label>Phone <input type="tel"></label><label>Message <textarea></textarea></label><button>Send</button></form>`;
  const news = `<footer><form>${YOU}<button>Subscribe</button></form></footer>`;
  for (const other of [message, news]) {
    assert.deepEqual(await open(t, { "/jobs/7": `${other}<a href="/apply/7">Apply</a>`, "/apply/7": `${FORM}${other}` }), WHOLE);
  }
  assert.deepEqual(await open(t, { "/jobs/7": `<p>Write to jobs@acme.test</p>${news}` }), [], "news alone is no form to fill in");
  assert.deepEqual((await open(t, { "/jobs/7": message })).slice(-1), ["Message"], "a small company can take applications by a message");
});

chrome("a form at the edge of the page is kept, and a box to search in never wins against it", async (t) => {
  const search = `<header><form><input type="search" aria-label="Search jobs"><button>Search</button></form></header>`;
  for (const place of [`<aside><h2>Apply for this job</h2>`, `<main><h2>Contact</h2>`]) assert.deepEqual((await open(t, { "/jobs/7": `${search}${place}<form>${YOU}<label>Phone <input type="tel"></label><button>Next</button></form>` })).slice(-3), ["Your name", "Your email", "Phone"]);
});

chrome("the filters under a closed post are no form", async (t) => {
  const filters = ["Work model", "Contract", "Level", "Hours"].map((name, i) => `<div><h4>${name}</h4><button type="button" aria-pressed="false">One ${i}</button><button type="button" aria-pressed="false">Two ${i}</button></div>`).join("");
  await assert.rejects(open(t, { "/jobs/7": `<main><h1>This job is closed</h1>${filters}</main>` }), { code: "expired" });
});
