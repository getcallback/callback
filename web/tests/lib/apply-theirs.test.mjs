// Once the filled form is theirs, its page works as it does in any other window. Everyone here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-theirs.test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

// The guard looks the address up, and this one is nowhere.
const guard = new URL("../../src/lib/apply/url-guard.mjs", import.meta.url).href;
register(`data:text/javascript,${encodeURIComponent(`
  const stub = 'export * from ${JSON.stringify(guard)}; export const assertSafeApplyUrl = async () => {}; export const installApplyEgressGuard = async () => {};';
  export const resolve = (specifier, context, nextResolve) => (specifier === "./url-guard.mjs" ? { url: "data:text/javascript," + encodeURIComponent(stub), shortCircuit: true } : nextResolve(specifier, context));
`)}`, import.meta.url);
const { allowSending, blockSending, closeSession, getSession, handoffSession, openSession } = await import("../../src/lib/apply/session.ts");

let browser;
before(async () => { browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--screen-info={1280x720}"] }).catch((err) => { if (toolRequired("browser")) throw err; }); });
after(() => browser?.close());

/** Open this form as the app does. `sent`: what reached its server. */
async function open(t, body) {
  const sent = [];
  globalThis.__coHeadedBrowser = { isConnected: () => true, newContext: async (options) => {
    const context = await browser.newContext(options);
    await context.route("**/*", (route) => {
      if (route.request().method() === "POST") sent.push(new URL(route.request().url()).pathname);
      return route.fulfill({ contentType: "text/html", body: route.request().url().endsWith("/7") ? `<form action="/sent" method="post"><label>Full name <input name="name"></label><label>Email <input name="email"></label>${body}<button>Submit application</button></form>` : "<h1>Another page</h1>" });
    });
    return context;
  } };
  const { id } = await openSession("https://jobs.example.test/7");
  t.after(async () => { await closeSession(id); clearTimeout(globalThis.__coIdleTimer); globalThis.__coHeadedBrowser = undefined; });
  return { id, page: getSession(id).page, sent };
}

const chrome = (name, run) => test(name, async (t) => { if (!browser) return t.skip("Chrome did not start"); await run(t); });

chrome("a question that the page asks after Submit waits for them, and one it asks while I fill in is answered with no", async (t) => {
  const { id, page, sent } = await open(t, '<script>document.forms[0].onsubmit = () => confirm("Send it now?")</script>');
  await blockSending(id);
  assert.equal(await page.evaluate(() => confirm("Take the old draft?")), false);
  await allowSending(id);
  await handoffSession(id);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.enable");
  const asked = new Promise((resolve) => { cdp.once("Page.javascriptDialogOpening", resolve); });
  const pressed = page.getByRole("button", { name: "Submit" }).click();
  await asked;
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  await cdp.send("Page.handleJavaScriptDialog", { accept: true });
  await pressed;
  await page.waitForURL("**/sent");
  assert.deepEqual(sent, ["/sent"]);
});

chrome("a link that opens beside the form does so again, and does not take the place of the filled form", async (t) => {
  const { id, page } = await open(t, '<a href="/privacy" target="_blank">Privacy notice</a> <button type="button" onclick="window.open(\'/pick\')">Pick a file</button>');
  await blockSending(id);
  await allowSending(id);
  await handoffSession(id);
  for (const [role, name] of [["link", "Privacy notice"], ["button", "Pick a file"]]) {
    const [tab] = await Promise.all([page.context().waitForEvent("page", { timeout: 3000 }), page.getByRole(role, { name }).click()]);
    await tab.close();
  }
  assert.equal(new URL(page.url()).pathname, "/7");
});

chrome("on a small screen the window ends on the screen, and the form in it can be read to its end", async (t) => {
  const { id, page } = await open(t, '<div style="height: 2000px"></div>');
  await allowSending(id);
  await handoffSession(id);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  await page.getByRole("button", { name: "Submit" }).scrollIntoViewIfNeeded();
  const [top, height, bottom, inside] = await page.evaluate(() => [screenY, outerHeight, document.querySelector("form > button").getBoundingClientRect().bottom, innerHeight]);
  assert.ok(top + height <= 720, `the window ends at ${top + height}`);
  assert.ok(inside < height && bottom <= inside, `${bottom} of ${inside} in a window of ${height}`);
});

chrome("the browser goes once they have closed the last window of their form, and not while the form has another one open", async (t) => {
  const { id, page } = await open(t, '<a href="/test" target="_blank">Our test</a>');
  await blockSending(id);
  await allowSending(id);
  await handoffSession(id);
  const context = page.context();
  const [test] = await Promise.all([context.waitForEvent("page", { timeout: 3000 }), page.getByRole("link", { name: "Our test" }).click()]);
  await page.close();
  assert.ok(getSession(id), "their test is still open");
  globalThis.__coIdleTimer = undefined;
  await test.close();
  // From then on the browser itself is waiting to be closed.
  for (let waited = 0; !globalThis.__coIdleTimer && waited < 3000; waited += 50) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.ok(globalThis.__coIdleTimer);
  assert.equal(getSession(id), undefined);
});
