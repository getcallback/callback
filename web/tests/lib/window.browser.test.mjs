// What the page is in Callback's own window on a Mac: no menu of its own, the letters of a Mac, and one list of commands for the keys and the menu bar. And what of it is in a browser.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { liveServerSkip, openBrowser } from "../helpers/live-server.mjs";

const [url, root] = [process.env.WINDOW_TEST_URL, process.env.WINDOW_TEST_ROOT];
const PLACES = ["/", "/jobs", "/companies", "/applications", "/interviews", "/you", "/settings"];
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

test("the page in the window of the Mac, and its keys", { skip: liveServerSkip("WINDOW_TEST_URL", "WINDOW_TEST_ROOT"), timeout: 300_000 }, async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());
  /** `told`: what the page said to the window. */
  const open = async (path, { inWindow }) => {
    const page = await browser.newPage({ viewport: { width: 1220, height: 848 }, userAgent: inWindow ? `${MAC} CallbackWindow/1.9.0` : MAC });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
      window.told = [];
      window.webkit = { messageHandlers: { callback: { postMessage: async (what) => { window.told.push(what); } } } };
    });
    await page.goto(new URL(path, url).href, { waitUntil: "networkidle" });
    return page;
  };
  const commands = (page) => page.evaluate(() => window.told.findLast((what) => what.do === "commands")?.commands ?? []);

  await t.test("the menu is not there, not even for a moment, and no letters are smaller than 11", async () => {
    const page = await open("/", { inWindow: true });
    for (const place of PLACES) {
      const first = await (await page.request.get(new URL(place, url).href)).text();
      assert.doesNotMatch(first, /aria-label="M(ain|enu)"/, place);
      await page.goto(new URL(place, url).href, { waitUntil: "networkidle" });
      const small = await page.evaluate(() => {
        const [found, texts] = [[], document.createTreeWalker(document.getElementById("main-content"), NodeFilter.SHOW_TEXT)];
        while (texts.nextNode()) {
          const el = texts.currentNode.parentElement;
          // A page of a CV drawn small is a picture and not something to read.
          if (texts.currentNode.data.trim() && el.checkVisibility() && !el.closest("script, style, [aria-hidden=true]") && parseFloat(getComputedStyle(el).fontSize) < 11) found.push(texts.currentNode.data);
        }
        return found;
      });
      assert.deepEqual(small, [], place);
    }
    await page.close();
  });

  await t.test("the window asks before something is deleted, and then the page does not ask as well", async () => {
    fs.mkdirSync(path.join(root, "interview-prep"), { recursive: true });
    fs.writeFileSync(path.join(root, "interview-prep", "story-bank.md"), "# Stories\n\n### [Delivery] The old cluster\n**S (Situation):** The old cluster was at its end.\n**T (Task):** Empty it.\n**A (Action):** I moved one part a week.\n**R (Result):** Nobody noticed.\n");
    const page = await open("/interviews?view=stories", { inWindow: true });
    await page.route("**/api/interviews/stories", (route) => route.fulfill({ json: {} }));
    const deleted = [];
    page.on("request", (request) => { if (request.method() === "DELETE") deleted.push(request.url()); });
    const press = page.getByRole("button", { name: "Delete", exact: true });
    await press.click();
    await page.waitForFunction(() => window.told.some((what) => what.do === "ask"));
    assert.deepEqual(await page.evaluate(() => window.told.findLast((what) => what.do === "ask")), { do: "ask", title: "Delete it for good?", yes: "Delete", danger: true });
    assert.deepEqual([await page.getByText("Delete it for good?").count(), deleted], [0, []], "they said no");
    await page.evaluate(() => { window.webkit.messageHandlers.callback.postMessage = async (what) => what.do === "ask"; });
    await Promise.all([page.waitForRequest((request) => request.method() === "DELETE"), press.click()]);
    await page.close();
  });

  await t.test("it says what can be done now, and the menu bar can do it", async () => {
    const page = await open("/jobs", { inWindow: true });
    const now = await commands(page);
    assert.deepEqual(now.filter(({ id }) => /^(add|search|prepare|post|pass)$/.test(id)).map(({ id }) => id).sort(), ["add", "pass", "post", "prepare", "search"]);
    assert.equal(now.filter(({ main }) => main).length, 1);
    const first = await page.locator("[aria-current=true]").getAttribute("data-row");
    await page.evaluate(() => window.callback.run("pass", false));
    await page.waitForFunction((was) => document.querySelector("[aria-current=true]").dataset.row !== was, first);
    assert.ok((await commands(page)).some(({ id, title }) => id === "undo" && title === "Undo Not for me"));
    await page.keyboard.press("Meta+z");
    await page.waitForFunction((was) => document.querySelector("[aria-current=true]").dataset.row === was, first);
    // From the list the keyboard stays in it, on the row that is open then.
    await page.locator("[aria-current=true]").focus();
    await page.waitForTimeout(600); // a job that has just come does not take the second press of a double one
    await page.keyboard.press("Meta+Backspace");
    await page.waitForFunction((was) => document.activeElement.matches("[aria-current=true]") && document.activeElement.dataset.row !== was, first);
    const saved = page.waitForResponse((answer) => answer.request().postData() === '{"passed":false}'); // it is shown before it is saved
    await page.keyboard.press("Meta+z");
    await page.waitForFunction((was) => document.activeElement.dataset.row === was, first);
    await saved;
    await page.close();
  });

  await t.test("Format changes the words picked in the CV, and Print waits for a question about them", async () => {
    const page = await open("/you/cv", { inWindow: true });
    const line = page.frameLocator("iframe").locator('[data-path="experience.0.bullets.1"]');
    const sheet = () => page.evaluate(() => document.getElementById("cv-link").matches(":popover-open"));
    const head = () => page.evaluate(() => [document.title, document.querySelector("#cv h1").textContent, document.querySelector("#cv h1").offsetWidth, document.querySelector("#cv header p").checkVisibility(), document.querySelector("#cv header a[title]").checkVisibility()]);
    assert.deepEqual(await head(), ["Your CV | Callback", "Your CV", 1, true, false], "the window says the title and has Back");
    await line.click();
    await page.keyboard.press("Meta+k");
    await page.locator("dialog[open] input").first().waitFor();
    assert.equal(await sheet(), false, "with nothing picked these keys are for Go to");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("iframe").contentDocument.hasFocus() && document.querySelector("iframe").contentDocument.activeElement.dataset.path === "experience.0.bullets.1"); // and they write on
    await line.click({ clickCount: 3 });
    await page.waitForFunction(() => window.told.findLast((what) => what.do === "commands")?.commands.some(({ id }) => id === "link"));
    await page.keyboard.press("Meta+k");
    assert.equal(await sheet(), true, "and with words picked for a link");
    await page.keyboard.press("Escape");
    await line.click({ clickCount: 3 });
    assert.deepEqual((await commands(page)).map(({ id }) => id).filter((id) => /^(pdf|bold|italic|underline|larger|smaller|link|plain|up|down)$/.test(id)).sort(), ["bold", "down", "italic", "larger", "link", "pdf", "plain", "smaller", "underline", "up"]);
    const thick = () => line.evaluate((el) => [...el.querySelectorAll("*")].filter((one) => Number(getComputedStyle(one).fontWeight) >= 600).map((one) => one.textContent).join("").length);
    const was = await thick();
    assert.equal(await page.evaluate(() => window.callback.run("bold", true)), true);
    assert.ok(await thick() > was);
    await page.evaluate(() => window.callback.run("undo", false));
    await page.evaluate(() => { window.opened = []; window.open = (address) => { window.opened.push(address); return null; }; });
    await line.press("End");
    await page.keyboard.type(" for 91 teams");
    await page.evaluate(() => window.callback.run("pdf", false));
    await page.getByRole("button", { name: "Yes, keep it" }).waitFor({ timeout: 30_000 });
    assert.deepEqual(await page.evaluate(() => window.opened), [], "it is not the page they see");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.close();
  });

  await t.test("the PDF waits for what they changed while a save was on its way", async () => {
    const page = await open("/you/cv", { inWindow: true });
    const sent = [];
    await page.route("**/api/cv-page", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      sent.push(route.request().postData());
      await new Promise((later) => setTimeout(later, 1_000));
      await route.fulfill({ json: { version: `made-up-${sent.length}` } });
    });
    await page.evaluate(() => { window.opened = []; window.open = (address) => { window.opened.push(address); return null; }; });
    await page.frameLocator("iframe").locator('[data-path="experience.0.bullets.1"]').click({ clickCount: 3 });
    const first = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/cv-page"));
    await page.evaluate(() => window.callback.run("bold", false));
    await page.evaluate(() => window.callback.run("save", false));
    await first;
    await page.evaluate(() => window.callback.run("italic", false));
    await page.evaluate(() => window.callback.run("pdf", false));
    await page.waitForFunction(() => window.opened.length > 0);
    assert.equal(sent.length, 2);
    assert.notEqual(sent[1], sent[0]);
    assert.deepEqual(await page.evaluate(() => window.opened), ["/api/cv-page"]);
    await page.close();
  });

  await t.test("while they write, a key never passes on a job, and Go opens a place without loading the page anew", async () => {
    const page = await open("/jobs", { inWindow: true });
    const first = await page.locator("[aria-current=true]").getAttribute("data-row");
    await page.getByLabel("Search these jobs").focus();
    await page.keyboard.press("Meta+Backspace");
    await page.evaluate(() => window.callback.run("pass", true)); // the menu bar got the key, because the empty field did not use it
    assert.equal(await page.locator("[aria-current=true]").getAttribute("data-row"), first);
    await page.evaluate(() => { window.same = true; window.callback.go("/companies", true); });
    await page.waitForFunction(() => location.pathname === "/companies" && document.activeElement.matches("[data-row]"));
    assert.equal(await page.evaluate(() => window.same), true);
    await page.close();
  });

  await t.test("a link out of Settings goes to the other window, and one inside stays", async () => {
    const page = await open("/settings", { inWindow: true });
    // Next's own link goes nowhere either when the press is already taken.
    const press = (href) => page.evaluate((to) => new Promise((taken) => {
      const link = Object.assign(document.createElement("a"), { href: to, onclick: (event) => taken(event.defaultPrevented) });
      document.querySelector("main").append(link);
      link.click();
    }), href);
    assert.equal(await press("/you?from=settings#want"), true);
    assert.deepEqual(await page.evaluate(() => window.told.filter((what) => what.do === "open")), [{ do: "open", path: "/you?from=settings#want" }]);
    assert.equal(await press("#report"), false);
    await page.waitForFunction(() => location.hash === "#report");
    assert.equal(await page.evaluate(() => window.told.filter((what) => what.do === "open").length), 1);
    await page.close();
  });

  await t.test("Settings says how high its part is, again when something opens in it, and no more than that is there to scroll", async () => {
    const page = await open("/settings#privacy", { inWindow: true });
    await page.setViewportSize({ width: 640, height: 300 });
    const high = () => page.evaluate(() => window.told.findLast((what) => what.do === "part").height);
    await page.waitForFunction(() => window.told.some((what) => what.do === "part"));
    const before = await high();
    await page.locator("#privacy summary").click();
    await page.waitForFunction((was) => window.told.findLast((what) => what.do === "part").height > was + 200, before);
    const there = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(Math.abs(there - (await high())) < 2, `${there} are there, and the window was told ${await high()}`);
    await page.close();
  });

  await t.test("the menu under the right button knows where a link leads", async () => {
    const page = await open("/jobs", { inWindow: true });
    const under = (href) => page.evaluate((to) => {
      const at = Object.assign(document.createElement(to ? "a" : "p"), to && { href: to });
      document.querySelector("main").append(at);
      at.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      return window.told.findLast((what) => what.do === "menu").link;
    }, href);
    assert.deepEqual([await under("/jobs?job=1"), await under("/api/applications/1/file"), await under("https://example.com/job"), await under(null)], ["page", "file", "away", null]);
    await page.close();
  });

  await t.test("a PDF on the page is a file: Space shows it, a drag takes it out, and a file from outside goes to Go to", async () => {
    const page = await open("/jobs", { inWindow: true });
    await page.evaluate(() => {
      const link = Object.assign(document.createElement("a"), { href: "/api/applications/1/file?download", id: "paper", textContent: "Download" });
      document.querySelector("main").append(link);
    });
    await page.waitForFunction(() => window.told.some((what) => what.do === "paper" && what.paper === "/api/applications/1/file"));
    const told = (what) => page.evaluate((name) => window.told.filter((one) => one.do === name), what);
    await page.getByLabel("Search these jobs").focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await told("show"), [], "in a field it is a space");
    await page.locator("#paper").focus();
    await page.keyboard.press("Space");
    assert.equal((await told("show")).length, 1);
    await page.locator("#paper").dispatchEvent("dragstart");
    assert.deepEqual(await told("drag"), [{ do: "drag", paper: "/api/applications/1/file" }]);
    const drop = () => page.evaluate(() => { const data = new DataTransfer(); data.items.add(new File(["x"], "Alert.eml")); document.querySelector("h1").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data })); });
    await drop();
    const goto = page.getByRole("dialog", { name: "Go to" });
    await goto.getByText("Alert.eml").waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.callback.take([{ name: "CV.pdf", data: btoa("%PDF") }]));
    await goto.getByText("CV.pdf").waitFor();
    assert.deepEqual(await told("untaken"), []);
    await page.close();
  });

  await t.test("a browser has the menu, tells nobody, and keeps its keys", async () => {
    const page = await open("/jobs", { inWindow: false });
    assert.equal(await page.getByRole("complementary", { name: "Menu" }).count(), 1);
    assert.deepEqual(await page.evaluate(() => window.told), []);
    const first = await page.locator("[aria-current=true]").getAttribute("data-row");
    await page.locator("[aria-current=true]").focus();
    await page.keyboard.press("Meta+Backspace");
    assert.equal(await page.locator("[aria-current=true]").getAttribute("data-row"), first);
    let asked = 0;
    await page.route("**/api/work", (route) => { if (route.request().method() !== "POST") return route.continue(); asked += 1; return route.fulfill({ status: 500, json: { error: "Not in a test." } }); });
    await page.keyboard.press("Meta+Enter");
    await page.getByText("Not in a test.").waitFor();
    assert.equal(asked, 1);
    await page.close();
  });
});
