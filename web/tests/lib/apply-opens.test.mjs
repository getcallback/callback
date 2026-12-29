// From a job post to its form: which control opens it, and when it is all there. Every site here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-opens.test.mjs
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";
import { pickApplicationHref, pickApplyControl } from "../../src/lib/apply/apply-link.mjs";

const { closeSession, openSession } = await import("../../src/lib/apply/session.ts");

test("the control that opens the form is found by what it says", () => {
  const picked = (...names) => names[pickApplyControl(names)] ?? null;
  assert.equal(picked("Apply with Indeed", "Apply Now", "Apply with LinkedIn"), "Apply Now");
  assert.equal(picked("Alumni who apply again", "Apply"), "Apply");
  for (const name of ["I'm interested", "Start your application", "Jetzt bewerben", "Zur Bewerbung", "Je postule", "Solliciteren", "Candidatar-se", "Postúlate", "応募する"]) assert.equal(picked("Share", name), name);
  for (const names of [["Apply later"], ["Apply filters"], ["How to apply"], ["Apply and submit", "Apply"], ["You have applied"], ["Supply chain"]]) assert.equal(picked(...names), null, names[0]);
});

test("a link to the status page of a job board is no way to a form", () => {
  assert.equal(pickApplicationHref(["https://status.icims.com/incidents/7"], "https://careers.acme.test/jobs/7"), null);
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

chrome("a sign-in that asks for the email first is a sign-in, not the form", async (t) => {
  const post = `<a href="/signin?next=7">Apply</a>`;
  const signIn = `<form><label>Email <input type="email"></label><button>Next</button></form>`;
  await assert.rejects(open(t, { "/jobs/7": post, "/signin": signIn }), (err) => err.code === "login-wall");
});

chrome("a form in another language, without a box for a file, is the form also when another Apply stands on the page", async (t) => {
  const post = `<a href="/apply/open">Initiativ bewerben</a><form><label>Vorname <input></label><label>Nachname <input></label><label>E-Mail <input type="email"></label><label>Warum wir? <textarea></textarea></label></form>`;
  assert.deepEqual(await open(t, { "/jobs/7": post, "/apply/open": FORM }), ["Vorname", "Nachname", "E-Mail", "Warum wir?"]);
});
