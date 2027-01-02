// Every screen, on the made-up engineer's data, in light, dark and at phone size.
// Run it with `npm run build`, then `npm run test:browser screens`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { loadApplications } from "../../../agent/applications.mjs";
import { change, freshTurn, startPractice } from "../../../agent/interview.mjs";
import { addTest } from "../../../agent/test-task.mjs";
import { localToday } from "../../../engine/lib/local-today.mjs";
import { liveServerSkip, openBrowser, WEBKIT } from "../helpers/live-server.mjs";

const url = process.env.SCREENS_TEST_URL;
const root = process.env.SCREENS_TEST_ROOT;

const LOOKS = [
  { name: "light", width: 1440, height: 900, colorScheme: "light" },
  { name: "dark", width: 1440, height: 900, colorScheme: "dark" },
  { name: "phone", width: 390, height: 844, colorScheme: "light", hasTouch: true },
];

/** Runs in the page. @returns {string[]} what is wrong with it */
function problems({ phone }) {
  const found = [];
  const seen = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 1;
  const words = (el) => `<${el.tagName.toLowerCase()}> "${(el.innerText || el.getAttribute("aria-label") || el.name || el.className || "").toString().trim().slice(0, 40)}"`;
  const headings = [...document.querySelectorAll("h1, h2, h3, h4")].filter((el) => el.checkVisibility()); // one for a screen reader alone counts too
  const h1 = headings.filter((el) => el.tagName === "H1");
  if (h1.length !== 1) found.push(`${h1.length} main headings`);
  if (!document.querySelector('meta[name="darkreader-lock"]')) found.push("Dark Reader is not told to leave the page alone, so it changes the icons before React reads them");
  headings.forEach((el, i) => { if (i && el.tagName[1] - headings[i - 1].tagName[1] > 1) found.push(`a level of headings is left out before ${words(el)}`); });
  for (const el of document.querySelectorAll("aside, nav")) if (el.checkVisibility() && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")) found.push(`a part of the page without a name: ${words(el)}`);
  if (document.documentElement.scrollWidth > innerWidth) found.push(`${document.documentElement.scrollWidth - innerWidth}px too wide`);
  // While a page streams in, React holds the arriving half in a hidden block for a moment.
  const ids = [...document.querySelectorAll("[id]")].filter((el) => !el.closest("[hidden]")).map((el) => el.id);
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length) found.push(`ids used twice: ${[...new Set(twice)].join(", ")}`);

  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=option]")) {
    if (!seen(el)) continue;
    const label = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join("") || [...(el.labels ?? [])].map((l) => l.textContent).join("") || el.textContent || el.querySelector("img")?.alt || el.title;
    if (!label.trim()) found.push(`no name: ${words(el)}`);
    const { height } = el.getBoundingClientRect();
    if (phone && height < 24 && getComputedStyle(el).display !== "inline" && !el.closest("label")) found.push(`${Math.round(height)}px tall, hard to tap: ${words(el)}`);
  }

  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (css) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = css;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
  const behind = (el) => {
    const layers = [];
    for (let at = el; at; at = at.parentElement) {
      const color = rgba(getComputedStyle(at).backgroundColor);
      if (color[3] > 0) layers.push(color);
      if (color[3] === 1) break;
    }
    return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
  };
  const light = (rgb) => rgb.map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const checked = new Set();
  while (texts.nextNode()) {
    const el = texts.currentNode.parentElement;
    if (!texts.currentNode.data.trim() || checked.has(el) || !seen(el) || el.closest("script, style, iframe, :disabled, [aria-disabled=true]")) continue;
    checked.add(el);
    const style = getComputedStyle(el);
    const back = behind(el);
    const [hi, lo] = [light(over(rgba(style.color), back)), light(back)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    const big = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (big ? 3 : 4.5)) found.push(`hard to read (${ratio.toFixed(1)}:1): ${words(el)}`);
  }
  return found;
}

test("every screen works in light, in dark and on a phone", { skip: liveServerSkip("SCREENS_TEST_URL", "SCREENS_TEST_ROOT"), timeout: 600_000 }, async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  const applications = fs.readdirSync(path.join(root, "data", "applications")).map((file) => path.parse(file).name).filter((n) => /^\d+$/.test(n)).map(Number); // 001.json is /applications/1
  assert.ok(applications.length >= 3, "the demo has applications to open");
  const { id: practice } = startPractice({ round: "dsa", track: "backend" }, root);
  const checks = { language: "Python", solution: "def double(n): return n * 2", cases: [{ what: "The example", run: "double(4)", expect: "8", shown: true }] };
  await change(practice, () => ({ language: "Python", wants_next: false, turns: [freshTurn({ question: "Give me twice the number.", shown: "double(4) -> 8", tests: "Nothing", follow_up: false, checks })] }), root);
  const { id: finished } = startPractice({ round: "manager", track: "backend", story: "The night the queue filled" }, root);
  await change(finished, () => ({ ended: new Date().toISOString(), wants_next: false, turns: [], debrief: { move_on: "close", headline: "Say the number first.", ready: ["You explain it well."], not_ready: [], work_on: [{ kind: "told_badly", what: "The result comes last", how: "Start with it.", better: "Wrong answers fell from 14% to 3%." }], stories: [], new_story: null } }), root);
  const jobOf = (company) => fs.readFileSync(path.join(root, "data", "job-reads.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).find((job) => job.company === company).id;
  const besides = `/jobs?compare=${["Lumen Labs", "Quillstack", "Orrery Science"].map(jobOf).join(",")}`;
  const screens = [
    "/", "/jobs", "/jobs/links", "/companies", "/applications", "/interviews", "/you", "/you/work", "/you/cv", "/settings", "/start", "/activity",
    ...applications.map((n) => `/applications/${n}`),
    ...applications.slice(0, 1).map((n) => `/applications/${n}/cv`),
    ...["Birchwell", "Pennant Supply", "Halden Books"].map((company) => `/jobs?job=${jobOf(company)}`), besides,
    `/interviews/${practice}`, `/interviews/${finished}`, `/interviews?past=${finished}`, `/interviews?application=${applications[0]}`, "/this-page-does-not-exist",
  ];

  for (const { name, ...look } of LOOKS) {
    await t.test(name, async () => {
      const context = await browser.newContext({ viewport: { width: look.width, height: look.height }, colorScheme: look.colorScheme, hasTouch: Boolean(look.hasTouch), reducedMotion: "reduce" });
      const bad = [];
      const queue = [...screens];
      await Promise.all(Array.from({ length: 4 }, async () => {
        const page = await context.newPage();
        let errors = [];
        // Safari's engine calls a request of ours an error when the page moves on before the answer, as /start does.
        const cutOff = (text) => WEBKIT && text.includes(`127.0.0.1:${new URL(url).port}/`) && text.endsWith("due to access control checks.");
        page.on("pageerror", (err) => { if (!cutOff(err.message)) errors.push(err.message); });
        page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("404") && !cutOff(message.text())) errors.push(message.text()); });
        for (let screen = queue.shift(); screen; screen = queue.shift()) {
          await page.goto("about:blank"); // Safari's engine calls what the last page was still asking for an error
          errors = [];
          await page.goto(new URL(screen, url).href, { waitUntil: "load" });
          await page.locator("h1:visible").first().waitFor({ timeout: 15_000 }).catch(() => {});
          await page.locator(".skeleton").first().waitFor({ state: "detached", timeout: 15_000 }).catch(() => errors.push("still loading after 15 seconds"));
          if (screen.startsWith("/applications/") && (await page.title()).startsWith("Application")) errors.push("the application is not found");
          for (const problem of [...errors, ...(await page.evaluate(problems, { phone: name === "phone" }))]) bad.push(`${screen}: ${problem}`);
        }
        await page.close();
      }));
      await context.close();
      assert.deepEqual(bad.sort(), []);
    });
  }

  const tooWide = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  await t.test("with letters twice as large, a phone still shows every page and the whole menu", { timeout: 90_000 }, async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const bad = [];
    await page.goto(new URL("/jobs", url).href, { waitUntil: "load" });
    const job = await page.locator('a[href*="?job="]').first().getAttribute("href");
    for (const screen of [...screens, job, "/companies?company=Quillstack"]) {
      await page.goto(new URL(screen, url).href, { waitUntil: "load" });
      await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
      await page.locator(".skeleton").first().waitFor({ state: "detached", timeout: 15_000 });
      // The letters of Linux are wider than those of a Mac, and what is folded has to fit once it is opened.
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; document.body.style.fontFamily = "Helvetica, Arial, sans-serif"; document.querySelectorAll("main details").forEach((part) => { part.open = true; }); });
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const over = await tooWide(page);
        if (over > 0) bad.push(`${screen}: ${over}px too wide for ${width}`);
      }
      if (await page.evaluate(() => [...document.querySelectorAll("main a.inline-flex.justify-center")].some((link) => getComputedStyle(link).textAlign !== "center"))) bad.push(`${screen}: the second line of a link that is a button stands at the side`);
    }
    assert.deepEqual(bad, []);
    await page.close();
  });

  await t.test("with letters twice as large the CV on a phone is mostly paper, and what has no room is under More", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    for (const screen of screens.filter((at) => /\/cv$/.test(at))) {
      await page.goto(new URL(screen, url).href, { waitUntil: "networkidle" });
      await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; document.body.style.fontFamily = "Helvetica, Arial, sans-serif"; });
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const [paper, title, state] = await page.evaluate(() => {
          const [desk, head, bar] = ["[data-desk]", "#cv > header", "nav.bar"].map((at) => document.querySelector(at).getBoundingClientRect());
          const says = document.querySelector("#cv header p > span");
          return [desk.height / (bar.top - head.bottom), document.querySelector("#cv h1").getBoundingClientRect().height, says.scrollWidth - says.clientWidth];
        });
        assert.ok(paper > 0.4 && title < 60 && state <= 0, `${screen} at ${width}: ${paper} is paper, a title ${title}px high, ${state}px of the state cut`);
      }
      await page.frameLocator("iframe").locator('[data-path="experience.0.bullets.0"]').click();
      await page.getByRole("button", { name: "More tools" }).click();
      const more = await page.locator(":popover-open button").evaluateAll((all) => all.filter((one) => one.checkVisibility()).map((one) => one.innerText.trim()));
      for (const name of ["Bold", "Italic", "Move up", "Colour of the words", "Copy as text"]) assert.ok(more.some((one) => one.startsWith(name)), `${name}: ${more}`);
      assert.ok(more.some((one) => /^(Open|Make) the PDF/.test(one)), more.join());
    }
    await page.close();
  });

  await t.test("with larger letters the mark on More is whole on a phone", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
    await page.context().setOffline(true);
    await page.locator("nav.bar a", { hasText: "Applications" }).click({ noWaitAfter: true });
    const mark = page.locator("nav.bar button span[aria-hidden]");
    await mark.waitFor({ state: "attached" });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await mark.evaluate((el) => el.getBoundingClientRect().right <= innerWidth), `${width}`);
    }
    await page.close();
  });

  await t.test("a company with one very long word for a name stays inside its button and its row", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    for (const [screen, name] of [["/applications/call", '[aria-label="Which one is it?"] button'], ["/you", 'main li a[href^="/companies?company="] span']]) {
      await page.goto(new URL(screen, url).href, { waitUntil: "networkidle" });
      await page.locator(name).first().evaluate((el) => { el.textContent = "Donaudampfschiff".repeat(6); });
      assert.equal(await tooWide(page), 0, screen);
    }
    await page.close();
  });

  await t.test("for somebody who wants less movement the page turns dark at once, with every text", { timeout: 30_000 }, async () => {
    const page = await browser.newPage({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate(`void (window.turned = new Promise((done) => matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => done((${problems})({ phone: false })))))`); // it listens before the change
    await page.emulateMedia({ colorScheme: "dark" });
    assert.deepEqual(await page.evaluate("window.turned"), []);
    await page.close();
  });

  await t.test("a page asks the browser about speech only when they press the microphone", async () => {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.asked = 0; (window.SpeechRecognition ?? window.webkitSpeechRecognition).available = async () => { window.asked += 1; return "unavailable"; }; (window.SpeechRecognition ?? window.webkitSpeechRecognition).prototype.start = () => {}; });
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    assert.equal(await page.evaluate("window.asked"), 0);
    const microphone = page.getByRole("button", { name: /^Speak instead of typing/ }).first();
    await microphone.click();
    await page.getByRole("button", { name: /^Stop listening/ }).first().waitFor({ timeout: 5_000 });
    assert.equal(await page.evaluate("window.asked"), 1);
    await page.close();
  });

  await t.test("code in a practice round runs, is kept, and lets the keyboard out", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL(`/interviews/${practice}`, url).href);
    const editor = page.getByRole("textbox", { name: "Your code" });
    await editor.click();
    await page.keyboard.type("def double(n):\nreturn n + 2");
    await page.getByRole("button", { name: "Run the examples" }).click();
    await page.locator("main").getByText("It fails the one test.").waitFor({ timeout: 40_000 });
    await page.getByRole("button", { name: "Run the examples" }).click();
    await page.getByRole("button", { name: "Running" }).waitFor();
    assert.ok(await page.locator("main").getByText("It fails the one test.").isVisible(), "what came out last stays until the new run ends");
    await page.reload();
    await editor.getByText("return n + 2").waitFor();
    assert.match(await editor.innerText(), /^def double\(n\):\n {4}return n \+ 2$/, "the draft is still there, with the indent the editor gave it");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+ArrowDown");
    await page.keyboard.press("End");
    await page.keyboard.press("Tab");
    await page.keyboard.type("# n");
    assert.match(await editor.innerText(), /\n {4}return n \+ 2 {4}# n$/, "behind a word Tab goes to the next stop, and the line stays in its place");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Run the examples");
    await page.close();
  });

  await t.test("Enter goes to what it opened, with a line only the keyboard sees, and Escape goes back to the row", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const on = () => page.evaluate(() => [document.activeElement.tagName, getComputedStyle(document.activeElement, "::before").borderLeftWidth]);
    for (const [screen, rows] of [["/jobs", "[data-row]"], ["/interviews", '[data-row^="job-"]']]) {
      await page.goto(new URL(screen, url).href, { waitUntil: "networkidle" });
      const row = page.locator(rows).first();
      await row.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.activeElement.tagName === "H2");
      assert.deepEqual(await on(), ["H2", "2px"], screen);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Escape");
      await page.waitForFunction((id) => document.activeElement.dataset.row === id, await row.getAttribute("data-row"));
    }
    await page.setViewportSize({ width: 390, height: 844 }); // here a mouse goes to the heading too
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator("[data-row]").first().click();
    await page.waitForFunction(() => document.activeElement.tagName === "H2");
    assert.deepEqual(await on(), ["H2", "0px"], "no line for a mouse");
    await page.keyboard.press("PageDown");
    assert.deepEqual(await on(), ["H2", "0px"], "nor when a key only scrolls after it");
    await page.close();
  });

  await t.test("a letter never moves an application on, the keys scroll what a row opened, and Escape closes the box for what a company wrote", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 600 } });
    const saves = [];
    page.on("request", (request) => { if (request.method() !== "GET" && !request.url().endsWith("/api/visit")) saves.push(request.url()); });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    const stage = page.getByRole("combobox", { name: "Where this stands" });
    const was = await stage.inputValue();
    await stage.focus();
    for (const letter of "ions") await page.keyboard.press(letter);
    await page.waitForTimeout(500);
    assert.deepEqual([await stage.inputValue(), saves], [was, []]);

    await page.goto(new URL("/interviews", url).href, { waitUntil: "networkidle" });
    await page.locator('[data-row^="job-"]').first().press("Enter");
    await page.waitForFunction(() => document.activeElement.tagName === "H2");
    await page.keyboard.press("PageDown");
    await page.waitForFunction(() => document.activeElement.closest("article").scrollTop > 0);
    assert.ok(await page.evaluate(() => document.activeElement.getBoundingClientRect().top) >= 0, "and the title stays in sight");

    await page.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    const paste = page.getByRole("button", { name: "Paste what a company wrote" });
    await paste.press("Enter");
    await page.locator("textarea:focus").pressSequentially("We would like to meet you");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Paste what a company wrote");
    await paste.press("Enter");
    await page.waitForFunction(() => document.activeElement.value === "We would like to meet you", null, { timeout: 5_000 }); // what they typed is still there
    await page.locator("textarea:focus").fill("");
    await page.close();
  });

  await t.test("a stage they picked by mistake goes back with one key", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    const stage = page.getByRole("combobox", { name: "Where this stands" });
    const still = stage.and(page.locator(":not([aria-disabled])")); // nothing is being saved
    const was = await stage.inputValue();
    await stage.selectOption("Assessment");
    const saved = page.getByText("Saved. This now says “Their test”.", { exact: true }); // a screen reader hears it with its button
    await saved.waitFor();
    await still.waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await saved.waitFor({ state: "detached" });
    await still.waitFor(); // until then the page does not know it yet
    assert.equal(await stage.inputValue(), was);
    await page.close();
  });

  await t.test("a yes to look for the jobs of a company begins the look by itself, and only for that company", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const asked = [];
    await page.route("**/api/companies/watch", (route) => { asked.push(route.request().postDataJSON().company); return route.fulfill({ json: { board: { url: "https://jobs.example.com/fernhill", jobs: 3 }, watched: false } }); });
    try {
      await page.goto(new URL("/companies?company=Fernhill&look", url).href, { waitUntil: "networkidle" });
      await page.getByText("I found a job board with 3 open jobs. Is it theirs?").first().waitFor();
      await page.locator("[data-row]").filter({ hasText: "Saltmarsh" }).first().click();
      await page.getByRole("heading", { name: "Saltmarsh", level: 2 }).waitFor();
      await page.waitForURL((at) => !at.searchParams.has("look")); // the address follows a moment after the press
      assert.deepEqual(asked, ["Fernhill"]);
    } finally {
      await page.close();
    }
  });

  await t.test("when feedback comes is chosen on the page before the practice, kept, and sent along with it", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const asked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/interviews"));
    await page.route("**/api/interviews", (route) => (route.request().method() === "POST" ? route.fulfill({ json: { id: practice } }) : route.continue()));
    const choice = page.getByRole("combobox", { name: "When do you want feedback?" });
    const chosen = () => choice.evaluate((select) => select.selectedOptions[0].text);
    await page.goto(new URL("/interviews?round=behaviour", url).href, { waitUntil: "networkidle" });
    assert.equal(await chosen(), "Feedback after each answer");
    await choice.selectOption("Straight through, feedback at the end");
    await page.goto(new URL("/interviews?round=manager", url).href, { waitUntil: "networkidle" });
    assert.equal(await chosen(), "Straight through, feedback at the end", "asked once, for every round");
    await page.keyboard.press("ControlOrMeta+Enter");
    assert.equal((await asked).postDataJSON().straight, true);
    await page.close();
  });

  await t.test("a link can name the round to practise for an application, and one it does not know changes nothing", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const next = async (round) => {
      await page.goto(new URL(`/interviews?application=5${round}`, url).href, { waitUntil: "networkidle" });
      return page.getByText(/^Next: /).innerText();
    };
    const usual = await next("");
    assert.match(await next("&round=behaviour"), /^Next: Behaviour\./);
    assert.equal(await next("&round=juggling"), usual);
    await page.close();
  });

  await t.test("the green button of a practice is in one place, and what is typed is still there after a reload", async () => {
    for (const [width, height] of [[1320, 860], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      const top = async (name) => Math.round((await page.getByRole("button", { name }).boundingBox()).y);
      await page.goto(new URL(`/interviews/${practice}`, url).href, { waitUntil: "networkidle" });
      const box = page.getByRole("textbox", { name: "What you say as you work" });
      const empty = await top("Send answer");
      await box.fill("I would double it, and try it on zero first.\n".repeat(30));
      assert.equal(await top("Send answer"), empty);
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForFunction(() => /^I would double it/.test(document.querySelector("main textarea").value));
      assert.equal(await top("Send answer"), empty);
      await box.fill("");
      await page.close();
    }
  });

  await t.test("a second press sends nothing, also while the page the first one brought is on its way", async () => {
    const file = path.join(root, "data", "applications", "005.json");
    const message = { at: new Date().toISOString(), channel: "LinkedIn", purpose: "follow_up", to: null, subject: null, body: "Hello, how is it going?", logged: 0 };
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), messages: [message] }));
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    let sent = 0;
    await page.route("**/api/followups/log", (route) => { sent += 1; return route.continue(); });
    await page.route(/_rsc=/, async (route) => { await page.waitForTimeout(1_500); await route.continue(); });
    const button = page.getByRole("button", { name: "I sent it" });
    await button.dblclick();
    await page.waitForTimeout(700);
    if (await button.count()) await button.click();
    await button.waitFor({ state: "detached" });
    assert.equal(sent, 1);
    // The same for the key that takes it back.
    const note = page.getByText("You wrote to them today.", { exact: true });
    await note.waitFor();
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await note.waitFor({ state: "detached" });
    assert.equal(sent, 2);
    await page.unrouteAll({ behavior: "wait" }); // Chrome goes down with a page that still has a request held back
    await page.close();
  });

  await t.test("a company that wrote and a real interview are saved once, however fast the second press comes", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const saved = [];
    /** Answers instead of the app, so that nothing is asked of Claude. */
    const answer = (to, body) => page.route(to, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      saved.push(new URL(route.request().url()).pathname);
      await page.waitForTimeout(500);
      await route.fulfill({ json: body });
    });
    await answer("**/api/applications", { n: "1" });
    await answer("**/api/work", {});
    await answer("**/api/interviews", { id: practice });

    await page.goto(new URL("/applications?wrote", url).href, { waitUntil: "networkidle" });
    await page.getByLabel(/^What they wrote/).fill("Hello, we would like to talk to you next week.");
    await page.getByRole("button", { name: "Tell me what it means" }).click();
    await page.getByLabel("Which one is it from?").selectOption("Another company");
    await page.getByLabel("The company", { exact: true }).fill("Quillmoor");
    await page.getByLabel("The title of the job").fill("Backend Engineer");
    await page.getByRole("button", { name: "Tell me what it means" }).dblclick();
    await page.waitForURL("**/applications/1#next");
    assert.deepEqual(saved.splice(0), ["/api/applications", "/api/work"]);

    // What they began on the page for any interview is there on the page of that one, and the other way round.
    const told = page.getByRole("textbox", { name: "How did it go, and what did they say?" });
    await page.goto(new URL("/interviews?open=real", url).href, { waitUntil: "networkidle" });
    const about = await page.getByLabel("Which job").inputValue();
    await told.fill("They asked how I would keep a queue in order,");
    await page.goto(new URL(`/interviews?open=real&job=${about}`, url).href, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelector("main textarea").value === "They asked how I would keep a queue in order,");
    await told.fill("");
    await told.fill("They asked how I would keep a queue in order, and I said one worker for each key.");
    await page.goto(new URL("/interviews?open=real", url).href, { waitUntil: "networkidle" });
    await page.waitForFunction(() => /one worker for each key/.test(document.querySelector("main textarea").value));
    await told.focus();
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.getByRole("button", { name: "Yes", exact: true }).dblclick(); // I have it for a later day, so I ask once
    await page.waitForURL(`**/interviews/${practice}`);
    assert.deepEqual(saved, ["/api/interviews"]);
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
  });

  await t.test("practising a story again is about the same story", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const asked = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/interviews"));
    await page.route("**/api/interviews", (route) => (route.request().method() === "POST" ? route.fulfill({ json: { id: practice } }) : route.continue()));
    await page.goto(new URL(`/interviews/${finished}`, url).href);
    await page.getByRole("button", { name: "Practise again" }).click();
    assert.equal((await asked).postDataJSON().story, "The night the queue filled");
    await page.close();
  });

  await t.test("a practice that is deleted is said to be gone", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/interviews?past=2020-01-01-000000", url).href, { waitUntil: "networkidle" });
    assert.match(await page.locator("main").innerText(), /This one was deleted\./);
    await page.close();
  });

  await t.test("a source that is no web address is shown as words, and the interview page stands", async () => {
    const file = path.join(root, "data", "applications", "008.json");
    const was = fs.readFileSync(file, "utf8");
    const kit = JSON.parse(was);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      fs.writeFileSync(file, JSON.stringify({ ...kit, research: { ...kit.research, interviews: [{ fact: "They start with a system design round.", source: "https://[their careers page" }] } }));
      await page.goto(new URL("/interviews?application=8", url).href, { waitUntil: "networkidle" });
      const said = page.getByText("https://[their careers page", { exact: true });
      await said.first().waitFor();
      assert.equal(await said.count(), 2, "at the round, and at what candidates say");
      assert.equal(await page.getByRole("link", { name: "their careers page" }).count(), 0);
    } finally {
      fs.writeFileSync(file, was);
    }
    await page.close();
  });

  await t.test("the page of an interview begins with what they wrote, and the evening before one practice is enough", async () => {
    const files = applications.map((n) => path.join(root, "data", "applications", `${String(n).padStart(3, "0")}.json`));
    const file = files.find((one) => JSON.parse(fs.readFileSync(one, "utf8")).company === "Oakline Health");
    const was = fs.readFileSync(file, "utf8");
    const kit = JSON.parse(was);
    const [day, at] = [new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA"), new Date().toISOString()];
    const interview = { ...kit.interview, on: day, starts: null, round: null, round_name: null, says: ["Show us something you built, then a small fix in React."] };
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const open = async () => { await page.goto(new URL(`/interviews?application=${Number(kit.n)}`, url).href, { waitUntil: "networkidle" }); await page.getByRole("heading", { name: "What they wrote about it" }).waitFor(); return page.locator("article").innerText(); };
    let done;
    try {
      fs.writeFileSync(file, JSON.stringify({ ...kit, interview_on: day, interview, replies: [{ at, kept: at, kind: "interview", text: "x", from: null, status: "Interview", meaning: "", quote: "", test: null, hear_by: null, asks: [], answer: false, clash: null, interview }] }));
      assert.match(await open(), /“Show us something you built, then a small fix in React\.”[\s\S]+Next: [\s\S]+What they wrote names no round that I know/);
      done = startPractice({ round: "projects", n: String(kit.n) }, root).id;
      await change(done, () => ({ ended: at, wants_next: false, turns: [{ ...freshTurn({ question: "Why?", tests: "Nothing", follow_up: false }), answer: "Because.", feedback: { score: 3 } }] }), root);
      const after = await open();
      assert.match(after, /Do only the one short exercise from your practice today\./);
      assert.doesNotMatch(after, /Next: /);
    } finally {
      fs.writeFileSync(file, was);
      if (done) fs.rmSync(path.join(root, "data", "interviews", `${done}.json`), { force: true });
    }
    await page.goto(new URL("/interviews", url).href, { waitUntil: "networkidle" });
    await page.getByRole("link", { name: "Paste what a company wrote" }).click();
    await page.getByLabel(/^What they wrote/).waitFor();
    await page.close();
  });

  await t.test("the applications with no interview yet are a list behind the first one, and the way back keeps the kind of work", async () => {
    const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
    await page.goto(new URL("/interviews?track=backend", url).href, { waitUntil: "networkidle" });
    const line = page.getByRole("link", { name: /^Your applications/ });
    const count = Number((await line.innerText()).match(/\d+/)[0]);
    await line.press("Enter");
    await page.getByRole("heading", { name: "Your applications", level: 1 }).waitFor();
    assert.equal(await page.locator("[data-row]").count(), count);
    await page.waitForFunction(() => document.activeElement.matches("[data-row]"), null, { timeout: 5_000 });
    const row = await page.locator("[data-row]").first().getAttribute("data-row");
    await page.getByRole("link", { name: "Interviews", exact: true }).last().click();
    await page.getByRole("heading", { name: "Coming up" }).waitFor();
    assert.equal(await page.getByRole("combobox", { name: "Kind of work" }).inputValue(), "backend");
    // A link from another page opens it on the list that has it.
    await page.goto(new URL(`/interviews?application=${row.slice(4)}`, url).href, { waitUntil: "networkidle" });
    assert.equal(await page.locator("[aria-current=true][data-row]").getAttribute("data-row"), row);
    await page.close();
  });

  await t.test("a list of jobs that did not come whole says so, and a press brings the rest", async () => {
    const file = path.join(root, "data", "job-reads.jsonl");
    const was = fs.readFileSync(file, "utf8");
    const more = Array.from({ length: 41 }, (_, i) => `${JSON.stringify({ id: `quillmoor${i}`, url: `https://jobs.example.com/quillmoor/${i}`, company: "Quillmoor", title: `Engineer ${i}`, place: "Remote", at: new Date().toISOString(), state: "unread", why: "The page could not be read" })}\n`);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    let down = true;
    await page.route("**/api/jobs", (route) => (down ? route.abort() : route.continue()));
    try {
      fs.writeFileSync(file, was + more.join(""));
      await page.goto(new URL("/jobs?view=rest&q=Quillmoor", url).href, { waitUntil: "networkidle" });
      await page.getByText("I could not load all of your jobs.").waitFor();
      await page.getByRole("heading", { name: "Could not read 40" }).waitFor();
      down = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: "Could not read 41" }).waitFor();
      assert.equal(await page.getByText("I could not load all of your jobs.").count(), 0);
    } finally {
      fs.writeFileSync(file, was);
    }
    await page.close();
  });

  await t.test("words typed while an earlier save comes back stay", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    let saves = 0;
    const second = Promise.withResolvers();
    await page.route("**/api/applications/1", async (route) => {
      if (route.request().method() === "PATCH" && ++saves === 2) { second.resolve(); await page.waitForTimeout(1_500); }
      await route.continue();
    });
    // The page read after the first save arrives while the second one is on its way.
    await page.route(/_rsc=/, async (route) => { const answer = await route.fetch(); if (saves === 1) await second.promise; await route.fulfill({ response: answer }); });
    await page.goto(new URL("/applications/1#letter", url).href, { waitUntil: "networkidle" });
    const letter = page.getByRole("textbox", { name: "Letter", exact: true });
    const was = await letter.inputValue();
    await letter.evaluate((box) => { box.focus(); box.setSelectionRange(box.value.length, box.value.length); });
    await page.keyboard.type(" One.");
    await page.waitForTimeout(1_000);
    await page.keyboard.type(" Two.");
    await second.promise;
    await page.keyboard.type(" Three.");
    await page.waitForTimeout(3_500);
    assert.equal(await letter.inputValue(), `${was} One. Two. Three.`);
    await page.reload({ waitUntil: "networkidle" });
    assert.equal(await letter.inputValue(), `${was} One. Two. Three.`, "and the file has them all, though the second save was slower than the third");
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
  });

  await t.test("the keyboard can skip the menu and move through the jobs", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href);
    await page.locator("[role=option], [aria-current=true]").first().waitFor();
    await page.keyboard.press(WEBKIT ? "Alt+Tab" : "Tab"); // Safari's own key for going to links; our window on a Mac needs no Option
    assert.match(await page.evaluate(() => document.activeElement.textContent), /skip/i);
    const heading = () => page.locator("article h2").textContent();
    const before = await heading();
    await page.locator("[role=option][aria-selected=true], [aria-current=true]").first().focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction((was) => document.querySelector("article h2")?.textContent !== was, before, { timeout: 5_000 });
    await page.locator("[data-row]").nth(3).focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("[data-row]")].indexOf(document.activeElement)), 4, "the arrows go on from the row the keyboard is on, not from the one that is open");
    await page.close();
  });

  await t.test("what is pressed shows it before it is let go, and a row beside its page is chosen then, once", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const look = (of) => of.evaluate((el) => { const { backgroundImage, backgroundColor, opacity } = getComputedStyle(el); return `${backgroundImage} ${backgroundColor} ${opacity}`; });
    for (const of of [page.locator("[aria-current=true]"), page.getByRole("button", { name: "Not for me" }), page.getByRole("link", { name: "Companies" }), page.locator("article summary").first()]) {
      await of.hover();
      const before = await look(of);
      await page.mouse.down();
      const down = await look(of);
      await page.mouse.move(700, 5); // let go beside it, it does nothing
      await page.mouse.up();
      await page.mouse.click(700, 5); // a link that was dragged keeps the button down in Safari's engine
      assert.notEqual(down, before, await of.textContent());
    }
    const [row, steps] = [page.locator("[data-row]").nth(2), () => page.evaluate(() => history.length)];
    const before = await steps();
    await row.hover();
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelectorAll("[data-row]")[2].getAttribute("aria-current") === "true", null, { timeout: 5_000 });
    await page.mouse.up();
    assert.deepEqual([await row.evaluate((el) => el === document.activeElement), await steps()], [true, before], "the keyboard goes on from it, and letting go chooses nothing again");
    await page.close();
  });

  await t.test("in every list Tab stops at one row, letters find one, Space reads on, the right arrow goes in and the left one comes back", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 560 } });
    const now = () => page.evaluate(() => {
      const [at, rows] = [document.activeElement, [...document.querySelectorAll("[data-row]")]];
      return { at: rows.indexOf(at), open: rows.findIndex((row) => row.getAttribute("aria-current") === "true"), stops: rows.filter((row) => row.tabIndex === 0).map((row) => rows.indexOf(row)), title: at.tagName === "H2", down: document.querySelector("article")?.scrollTop ?? 0 };
    });
    for (const list of ["/jobs", "/companies", "/interviews"]) {
      await page.goto(new URL(list, url).href, { waitUntil: "networkidle" });
      await page.locator('[data-row][tabindex="0"]').focus();
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(() => document.activeElement.getAttribute("aria-current") === "true");
      const row = (await now()).at;
      assert.deepEqual(await now(), { at: row, open: row, stops: [row], title: false, down: 0 }, list);
      await page.waitForFunction(() => { const text = document.querySelector("article"); return text && text.scrollHeight > text.clientHeight + 200; }); // it has come
      await page.keyboard.press("Space");
      await page.waitForFunction(() => document.querySelector("article").scrollTop > 200);
      assert.equal((await now()).at, row, `${list}: the keyboard stays in the list`);
      await page.keyboard.press("Shift+Space");
      await page.waitForFunction(() => document.querySelector("article").scrollTop === 0);
      const end = await page.evaluate(() => [...document.querySelectorAll("[data-row]")].at(-1).querySelector(".font-medium").textContent);
      await page.waitForTimeout(100);
      await page.keyboard.type(end);
      assert.match(await page.evaluate(() => document.activeElement.innerText), new RegExp(end), `${list}: found by its letters, a space among them`);
      const found = (await now()).at;
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(() => document.activeElement.tagName === "H2");
      await page.keyboard.press("ArrowLeft");
      await page.waitForFunction(() => document.activeElement.matches("[data-row]"));
      assert.equal((await now()).at, found);
    }
    // With one pane the list opens nothing on the way, and Tab still finds the row they are on.
    await page.setViewportSize({ width: 700, height: 560 });
    await page.goto(new URL("/companies", url).href, { waitUntil: "networkidle" });
    await page.locator('[data-row][tabindex="0"]').focus();
    await page.keyboard.press("PageDown");
    const { at, stops } = await now();
    assert.ok(at > 2);
    assert.deepEqual(stops, [at]);
    assert.equal(new URL(page.url()).search, "");
    await page.close();
  });

  await t.test("a job counts as opened after a moment, or at once with Enter, and not when they only pass it", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem("callback:opened-jobs") ?? "[]"));
    const row = () => page.evaluate(() => document.activeElement.dataset.row);
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator('[data-row][tabindex="0"]').focus();
    for (let n = 0; n < 3; n += 1) await page.keyboard.press("ArrowDown");
    assert.deepEqual(await read(), []);
    const stayed = await row();
    await page.waitForFunction(() => localStorage.getItem("callback:opened-jobs"), null, { timeout: 5_000 });
    assert.ok((await read()).includes(stayed));
    await page.keyboard.press("ArrowUp");
    const entered = await row();
    await page.keyboard.press("Enter");
    assert.ok((await read()).includes(entered));
    await page.evaluate(() => localStorage.setItem("callback:opened-jobs", JSON.stringify([...document.querySelectorAll("[data-row]")].slice(0, 2).map((row) => row.dataset.row))));
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    assert.deepEqual(await page.locator("[data-row] .line-clamp-2").evaluateAll((titles) => titles.slice(0, 2).map((title) => getComputedStyle(title).fontWeight)), ["500", "400"], "the one that is on the page is not grey");
    await page.close();
  });

  await t.test("Jobs opens on a few of different companies, every other list has a line there, and Back comes back", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const first = page.getByRole("region", { name: "Look at these first" }).locator("[data-row]");
    const companies = await first.evaluateAll((rows) => rows.map((row) => row.querySelector(".text-xs").textContent.split(",")[0]));
    assert.equal(companies.length, 5);
    assert.equal(new Set(companies).size, 5);
    const line = page.getByRole("link", { name: /^Not for me/ });
    const count = Number((await line.innerText()).match(/\d+/)[0]);
    await line.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { level: 1, name: "Not for me" }).waitFor();
    await page.waitForFunction(() => document.activeElement.matches("[data-row]"));
    assert.equal(await page.locator("[data-row]").count(), count);
    assert.equal(new URL(page.url()).search, "?view=passed");
    await page.goBack();
    await first.first().waitFor();
    // The search looks through every list at once, each under its own name.
    const title = await page.evaluate(async () => (await (await fetch("/api/jobs")).json()).rows.find((row) => row.view === "passed").title);
    await page.getByRole("searchbox", { name: "Search these jobs" }).fill(title);
    await page.getByRole("region", { name: "Not for me" }).getByText(title).waitFor();

    // Companies has the same shape.
    await page.goto(new URL("/companies", url).href, { waitUntil: "networkidle" });
    const suits = page.getByRole("region", { name: "Look at these first" }).locator("[data-row]");
    assert.ok(await suits.count() <= 10);
    await page.getByRole("link", { name: /^Avoid/ }).click();
    await page.getByRole("heading", { level: 1, name: "Avoid" }).waitFor();
    const avoided = await page.locator("[data-row] .font-medium").first().textContent();
    await page.goBack();
    await suits.first().waitFor();
    assert.equal(await suits.filter({ hasText: avoided }).count(), 0, "the first page has none they avoid");
    await page.getByRole("searchbox", { name: "Search these companies" }).fill(avoided);
    await page.locator("[data-row]", { hasText: avoided }).filter({ hasText: "You avoid it" }).waitFor();
    await page.close();
  });

  await t.test("a job says why it is here before anything else, and what its score is made of in five lines and in words", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const open = async (company) => { await page.goto(new URL(`/jobs?job=${jobOf(company)}`, url).href, { waitUntil: "networkidle" }); return page.locator("article"); };
    let job = await open("Quillstack");
    const top = (text) => job.getByText(text).first().evaluate((el) => el.getBoundingClientRect().top);
    const [why, fits, against] = [await top(/^You know Noor Ashby and Omar Finch there/), await top("Why it fits"), await top("Why it may not fit")];
    assert.ok(why < fits && against < 400, "all three are in sight at once");
    assert.equal(await job.getByText(/^You know /).count(), 1, "whom they know is said once");
    await job.getByText("Everything it demands is proven.").waitFor();
    const [shut, atOnce, later] = await job.locator("details", { hasText: "Why 4.8" }).evaluate(async (fold) => {
      const high = () => fold.getBoundingClientRect().height;
      const all = [high()];
      fold.open = true;
      all.push(high());
      await new Promise((done) => { setTimeout(done, 400); });
      all.push(high());
      fold.open = false;
      return all;
    });
    assert.ok(shut < atOnce && atOnce === later, `what I open for them is there at once: ${shut}, ${atOnce}, ${later}`);
    await job.getByText("Why 4.8", { exact: true }).focus();
    await page.keyboard.press("Enter");
    await job.locator("details[open] dt").first().waitFor();
    assert.deepEqual(await job.locator("details[open] dt").allInnerTexts(), ["The work", "Your skills", "The level", "The place", "The company"]);
    job = await open("Birchwell");
    for (const fact of ["Ends after 26 weeks", "Weekends"]) await job.getByText(fact, { exact: true }).waitFor();
    await job.getByText("Why 4.4", { exact: true }).click();
    await job.locator("details[open] dt").first().waitFor();
    const said = await job.locator("details[open]").innerText();
    assert.match(said, /The company\s+Not known yet\. \S[\s\S]*It ends after 26 weeks, which takes 0\.5 off\./);
    assert.doesNotMatch(said, /\d\.\d\d|%/);
    await page.close();
  });

  await t.test("on a phone the first jobs say in one sentence why they are there, and beside an open job they do not", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const says = page.getByRole("region", { name: "Look at these first" }).getByText(/^You know Noor Ashby and Omar Finch there, and/);
    assert.equal(await says.isVisible(), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(await says.isVisible(), false);
    await page.close();
  });

  await t.test("the buttons of a job stand in one line beside the list, and the word of a row is always in the same place", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const company of ["Pennant Supply", "Lumen Labs", "Halden Books"]) {
        await page.goto(new URL(`/jobs?job=${jobOf(company)}`, url).href, { waitUntil: "networkidle" });
        const tops = await page.locator("article .buttons > *").evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
        assert.ok(tops.length > 3 && new Set(tops).size === 1, `${company} at ${width}: ${tops}`);
      }
    }
    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
      for (const words of ["Ready", "You know Asha Rowe there", "Old post", "Ends after 26 weeks"]) {
        const [word, facts] = await page.locator("[data-row]").getByText(words, { exact: true }).first().evaluate((el) => { const line = el.closest(".block"); return [line, line.previousElementSibling].map((one) => { const box = document.createRange(); box.selectNodeContents(one); return box.getBoundingClientRect(); }).map(({ left, top, bottom }) => ({ left, top, bottom })); });
        assert.ok(Math.abs(word.left - facts.left) < 1 && word.top >= facts.bottom - 2, `"${words}" at ${width}`);
      }
    }
    await page.close();
  });

  await t.test("a job a little under the line where they know somebody stands under the best, and the main key leads to that person", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const row = page.getByRole("region", { name: "You know somebody there, so ask first" }).locator("[data-row]");
    assert.match(await row.innerText(), /You know Asha Rowe there/);
    await row.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: "Ask Asha first" }).waitFor();
    await page.locator("#known").waitFor();
    assert.equal(await page.getByText(/I would skip this one/).count(), 0);
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(() => document.activeElement.closest("#known"));
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Write to them");
    await page.close();
  });

  await t.test("the one thing that keeps a job under the line is asked where they read it, and with it the job is worth applying to", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const file = path.join(root, "cv.md");
    const was = fs.readFileSync(file, "utf8");
    const line = "- Built the review screen in TypeScript";
    const entry = { section: "Projects", role: null, title: "Review screen", entry: line, instead: null, facts: [{ fact: "You built it", quote: "built" }] };
    await page.route("**/api/you/add", async (route) => {
      if (route.request().method() === "POST") return route.fulfill({ json: { entries: [entry], questions: [], stories: 0, problem: null } });
      fs.writeFileSync(file, was.replace(/^- .+$/m, (first) => `${first}\n${line}`));
      return route.fulfill({ json: { added: [entry], kept: [], cvs: 0 } });
    });
    try {
      await page.goto(new URL(`/jobs?job=${jobOf("Halden Books")}`, url).href, { waitUntil: "networkidle" });
      const job = page.locator("article");
      await page.locator("[data-row]", { hasText: "Halden Books" }).filter({ hasText: "One thing missing" }).waitFor();
      await job.getByText("Have you done this: TypeScript?").waitFor();
      assert.equal(await job.getByRole("heading", { name: "What is missing" }).count(), 0, "it is asked once");
      await job.getByRole("button", { name: "I have done this" }).click();
      await page.keyboard.type("I built a review screen in it");
      await job.getByRole("button", { name: "Show me the line" }).click();
      await job.getByRole("button", { name: "Put on my CV" }).click();
      await job.getByText("You have this now: TypeScript.").waitFor();
      await job.getByRole("button", { name: "Get my application ready" }).waitFor();
      await job.getByText(/^On your CV now/).waitFor();
    } finally {
      fs.writeFileSync(file, was);
    }
    await page.close();
  });

  await t.test("the best jobs stand side by side with what is different first, and on a phone one under the other", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Compare" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement.textContent === "Side by side");
    const table = page.getByRole("table");
    await table.waitFor();
    const heads = () => table.getByRole("columnheader").getByRole("link").allInnerTexts();
    assert.deepEqual(await heads(), ["Lumen Labs", "Quillstack", "Orrery Science"]);
    const facts = await table.getByRole("row").evaluateAll((rows) => rows.slice(1).map((row) => [row.querySelector("th").textContent, row.querySelectorAll("td").length]));
    assert.deepEqual(facts.map(([name]) => name).slice(0, 2), ["Score", "Pay"]);
    assert.ok(facts.findIndex(([, cells]) => cells === 1) > facts.findLastIndex(([, cells]) => cells === 3), "what is the same comes last");
    const which = page.getByRole("group", { name: "Which jobs, two or three" });
    await which.getByRole("button", { name: "Quillstack" }).click();
    await page.waitForFunction(() => document.querySelectorAll("table thead th").length === 2);
    assert.equal(await which.getByRole("button", { name: "Lumen Labs" }).isDisabled(), true, "one alone is nothing to compare");
    await which.getByRole("button", { name: "Hollis Voice" }).click();
    await page.waitForFunction(() => document.querySelectorAll("table thead th").length === 3);
    assert.deepEqual(await heads(), ["Lumen Labs", "Orrery Science", "Hollis Voice"]);
    await table.getByRole("link", { name: "Orrery Science" }).click();
    await page.locator("article h2", { hasText: "Research Engineer, Evaluation" }).waitFor();
    await page.getByRole("button", { name: "Compare" }).click();
    assert.deepEqual(await heads(), ["Lumen Labs", "Orrery Science", "Hollis Voice"], "the ones they picked are still picked");

    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await tooWide(page), 0);
    const pay = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: "Pay" }) }).getByRole("cell");
    const tops = await pay.evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().top));
    assert.deepEqual(tops, tops.toSorted((a, b) => a - b));
    assert.equal(new Set(tops).size, 3);
    assert.match(await pay.first().innerText(), /^Lumen Labs\s/);
    await page.close();
  });

  await t.test("on a phone, Back from a job opened in the comparison leads there first and then to the list, and the keyboard goes along", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    // As fast as a person, and no faster: with nothing between eight such presses Next.js gives up and loads the page anew.
    const rest = () => page.waitForTimeout(100);
    const on = (words) => page.waitForFunction((text) => document.activeElement.textContent === text, words, { timeout: 5_000 }).then(rest);
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    for (const back of [() => page.goBack(), () => page.locator("#main-content .page-top a:visible").first().press("Enter")]) {
      await page.getByRole("button", { name: "Compare" }).press("Enter");
      await on("Side by side");
      await page.getByRole("table").getByRole("link", { name: "Quillstack" }).press("Enter");
      await on("AI Engineer, Search");
      assert.equal((await page.locator("#main-content .page-top a:visible").first().innerText()).trim(), "Side by side");
      await back();
      await page.getByRole("table").waitFor();
      await rest();
      await back();
      await on("Compare");
      assert.equal(new URL(page.url()).search, "");
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    const compare = page.getByRole("button", { name: "Compare" });
    await compare.click();
    assert.equal(await compare.getAttribute("aria-pressed"), "true");
    await compare.click();
    assert.equal(await page.getByRole("table").count(), 0, "a second press closes it");
    // The page changes in the same moment, when the browser still calls what is hidden the one with the keyboard.
    await compare.focus();
    await page.evaluate(() => { const on = document.activeElement; on.style.display = "none"; on.parentElement.append(document.createElement("i")); });
    await page.waitForFunction(() => document.activeElement.matches("h1, h2"), null, { timeout: 5_000 });
    await page.close();
  });

  await t.test("after a no the next job is open, and what I did stands under the list and not in its page", async () => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
      await page.locator("[data-row]").nth(1).click();
      const [title, next] = [await page.locator("article h2").innerText(), await page.locator("[data-row]").nth(2).locator(".line-clamp-2").textContent()];
      await page.waitForTimeout(600);
      await page.getByRole("button", { name: "Not for me", exact: true }).click();
      await page.locator("article h2", { hasText: next }).waitFor();
      const said = page.getByText(/ is in Not for me\.$/).filter({ visible: true });
      const [note, text] = [await said.boundingBox(), await page.locator("article h3").first().boundingBox()];
      assert.ok(note.y + note.height <= viewport.height);
      assert.ok(viewport.width < 600 ? note.y > text.y : note.x + note.width < text.x, "it covers nothing of the next job");
      const [taps, at] = [page.getByRole("group", { name: "Why not?" }).filter({ visible: true }), () => page.locator("article h2").evaluate((heading) => heading.getBoundingClientRect().y + scrollY)];
      const before = await at();
      await taps.getByRole("button").first().click();
      await page.getByText("Saved.", { exact: true }).filter({ visible: true }).waitFor();
      assert.equal(await taps.getByRole("button").first().getAttribute("aria-pressed"), "true");
      assert.equal(await at(), before, "a tap leaves the next job where it is");
      const saved = page.waitForResponse((answer) => answer.request().postData() === '{"passed":false}'); // the no itself can still be on its way
      await page.getByRole("button", { name: "Undo" }).filter({ visible: true }).click();
      await page.locator("article h2", { hasText: title }).waitFor();
      await saved;
      await page.close();
    }
  });

  await t.test("on a phone the end of a job leads to the next one, and one kept for later waits on a list of its own until they bring it back", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const rows = async () => (await page.locator("[data-row] .line-clamp-2").allTextContents()).map((text) => text.replace(/, opened$/, ""));
    const titles = await rows();
    const title = page.locator("article h2");
    const saved = () => page.waitForResponse((answer) => answer.request().method() === "PUT" && answer.ok());
    await page.locator("[data-row]").first().tap();
    await page.getByRole("region", { name: "The next job" }).getByRole("link").tap();
    await title.filter({ hasText: titles[1] }).waitFor();
    assert.equal(await page.evaluate(() => scrollY), 0, "it opens at its top");
    await page.waitForTimeout(600);
    await Promise.all([saved(), page.getByRole("button", { name: "Keep for later" }).click()]);
    await title.filter({ hasText: titles[2] }).waitFor();
    await page.locator("article").getByText(/ is in Kept for later\./).waitFor();
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    assert.ok(!(await rows()).includes(titles[1]), "it left the first page");
    await page.getByRole("link", { name: "Kept for later 1" }).tap();
    await page.locator("[data-row]", { hasText: titles[1] }).tap();
    await page.waitForTimeout(600);
    await Promise.all([saved(), page.getByRole("button", { name: "Bring it back" }).click()]);
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    assert.deepEqual(await rows(), titles);
    await page.close();
  });

  await t.test("the last reason they press is the one I keep, their own words stay in the box, and Undo takes back one that is still being saved", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route("**/api/corrections", async (route) => { if (route.request().method() === "POST") await new Promise((done) => setTimeout(done, 500)); await route.continue(); });
    // The list reads itself again after a reason, and what it read before the Undo was saved is old.
    await page.route("**/api/jobs/*", async (route) => { if (route.request().postData()?.includes("false")) await new Promise((done) => setTimeout(done, 2_000)); await route.continue(); });
    await page.route("**/api/jobs", async (route) => { await new Promise((done) => setTimeout(done, 500)); await route.continue(); });
    const kept = () => { const file = path.join(root, "data", "corrections.json"); return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).filter(({ kind }) => kind === "no").map(({ line }) => line) : []; };
    const before = kept();
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator("[data-row]").nth(1).click();
    const pass = async () => { await page.getByRole("heading", { name: "What you have" }).waitFor(); await page.waitForTimeout(600); await page.getByRole("button", { name: "Not for me", exact: true }).click(); };
    await pass();
    const taps = page.getByRole("group", { name: "Why not?" });
    const tap = (n) => taps.getByRole("button").nth(n);
    const pressed = (words) => taps.locator('[aria-pressed="true"]', { hasText: words }).waitFor();
    const saved = () => page.waitForResponse((answer) => answer.url().endsWith("/api/corrections") && answer.ok());
    const [first, second] = [await tap(0).innerText(), await tap(1).innerText()];
    await tap(0).click();
    // The answer to "Not for me" itself can still be on its way.
    await Promise.all([saved(), page.waitForResponse((answer) => answer.request().method() === "PUT" && answer.request().postData().includes("false") && answer.ok()), page.getByRole("button", { name: "Undo" }).click()]);
    await pass();
    assert.deepEqual(kept(), before, "nothing is left of a reason they took back at once");
    await tap(0).click();
    const both = saved().then(saved);
    await tap(1).click();
    await both;
    await pressed(second);
    assert.deepEqual(kept(), [second, ...before]);
    await taps.getByRole("button", { name: "Something else" }).click();
    const box = page.getByRole("textbox", { name: "Why not?" });
    await box.fill("The team is too small");
    await Promise.all([saved(), box.press("Enter")]);
    await pressed("The team is too small");
    await Promise.all([saved(), taps.getByRole("button", { name: first }).click()]);
    await pressed(first);
    await taps.getByRole("button", { name: "Something else" }).click();
    assert.equal(await box.inputValue(), "The team is too small");
    await Promise.all([page.waitForResponse((answer) => answer.request().method() === "PUT" && answer.ok()), page.getByRole("button", { name: "Undo" }).click()]);
    assert.deepEqual(kept(), before);
    await page.close();
  });

  await t.test("the level is put right with one tap, and only a number of years is typed", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator("[data-row]").nth(1).click();
    for (const [press, type, says] of [["Too senior for me", null, "Too senior for me"], ["It is right for me", null, "It is right for me"], ["Another number of years", "5+", "5+ years"]]) {
      await page.getByRole("button", { name: "Tell me what is wrong" }).click();
      await page.getByRole("button", { name: "The level is wrong" }).click();
      await page.getByRole("button", { name: press }).click();
      if (type) {
        const box = page.getByLabel("How many years does it ask for?");
        await box.fill("5-8");
        await page.keyboard.press("Enter");
        await page.getByText("Give the years as a number from 0 to 40.").waitFor();
        await box.fill(type);
        await page.keyboard.press("Enter");
      }
      await page.getByText(`You told me: “${says}”`, { exact: true }).waitFor();
      await page.getByRole("button", { name: "Undo" }).click();
    }
    await page.getByRole("button", { name: "Tell me what is wrong" }).waitFor();
    await page.close();
  });

  await t.test("a slow save of a no asks for the list once, is taken back once, and one that fails leaves them on the job they opened", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [saves, lists, full] = [[], [], "There is no room left on this computer."];
    let fails = false;
    page.on("request", (asked) => { if (asked.url().endsWith("/api/jobs")) lists.push(asked.url()); });
    await page.route("**/api/jobs/*", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      saves.push(route.request().postData());
      await new Promise((done) => setTimeout(done, 1_000));
      return fails ? route.fulfill({ status: 500, json: { error: full } }) : route.continue();
    });
    const settled = async (n) => { while (saves.length < n) await page.waitForTimeout(50); await page.waitForTimeout(2_000); };
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator("[data-row]").nth(1).click();
    lists.length = 0;
    await page.getByRole("button", { name: "Not for me", exact: true }).click();
    await page.getByRole("group", { name: "Why not?" }).getByRole("button").first().click();
    await settled(1);
    assert.ok(lists.length < 5, `${lists.length} times`);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await settled(2);
    assert.deepEqual(saves, ['{"passed":true}', '{"passed":false}']);
    fails = true;
    await page.getByRole("button", { name: "Keep for later" }).click();
    await page.waitForTimeout(300);
    await page.locator("[data-row]").nth(4).click();
    const open = page.locator("article h2").first();
    const job = await open.innerText();
    await page.getByText(full).filter({ visible: true }).waitFor();
    assert.equal(await open.innerText(), job);
    await page.close();
  });

  await t.test("on a phone the note about the job before leaves the next one free to tap", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await page.locator("[data-row]").first().tap();
    await page.getByRole("button", { name: "Not for me", exact: true }).tap();
    await page.getByRole("group", { name: "Why not?" }).waitFor();
    await page.getByRole("heading", { name: "The next job" }).last().waitFor();
    await page.waitForTimeout(500);
    const hit = await page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const link = [...document.querySelectorAll("[aria-labelledby=onward] a")].find((a) => a.checkVisibility());
      const { x, y, width, height } = link.getBoundingClientRect();
      return link.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    assert.ok(hit);
    await Promise.all([page.waitForResponse((answer) => answer.request().method() === "PUT" && answer.ok()), page.getByRole("button", { name: "Undo" }).click()]);
    await page.close();
  });

  await t.test("a no to the very first job is said aloud, asks again when the next one does not come, and is taken back once", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { rows } = await (await fetch(new URL("/api/jobs", url))).json();
    const [file, at] = [path.join(root, "data", "first-meeting.json"), new Date().toISOString()];
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    fs.writeFileSync(file, JSON.stringify({ at, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, jobs: [], pay: [3_000_000, 4_000_000], questions: [] }, agreed: at, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: at, first: { id: rows.find((row) => row.company === "Quillstack").id, ready: true } }));
    const [heard, saves] = [[], []];
    let fails = true;
    await page.exposeFunction("heard", (words) => heard.push(words));
    await page.addInitScript(() => addEventListener("callback:say", (event) => window.heard(event.detail)));
    await page.route("**/api/start", (route) => (fails && route.request().method() === "POST" ? route.fulfill({ status: 500, json: { error: "x" } }) : route.continue()));
    page.on("request", (asked) => { if (asked.method() === "PUT") saves.push(asked.postData()); });
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      const job = page.locator("h1");
      const first = await job.innerText();
      await page.getByRole("button", { name: "Not for me", exact: true }).click();
      await page.getByText("I could not load the job.").waitFor();
      fails = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await job.filter({ hasNotText: first }).waitFor();
      heard.length = 0;
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      await job.filter({ hasText: first }).waitFor();
      await page.waitForTimeout(500);
      assert.deepEqual(saves, ['{"passed":true}', '{"passed":false}']);
      await page.getByRole("button", { name: "Not for me", exact: true }).click();
      await job.filter({ hasNotText: first }).waitFor();
      await page.waitForTimeout(500);
      assert.deepEqual(heard, ["Quillstack is back in Jobs.", "Quillstack is in Not for me."]);
      await Promise.all([page.waitForResponse((answer) => answer.request().method() === "PUT" && answer.ok()), page.getByRole("button", { name: "Undo" }).click()]);
    } finally {
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("a double click in the first meeting answers one question, and not the next one that came under it", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [file, at] = [path.join(root, "data", "first-meeting.json"), new Date().toISOString()];
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    const unsure = [{ what: "Your voice bot was not shipped. Should I leave it out?", quote: "voice bot, not shipped" }, { what: "It was rolled out to all. Did you do that alone?", quote: "rolled out to all" }];
    fs.writeFileSync(file, JSON.stringify({ at, source: "A voice bot, not shipped. The search was rolled out to all.", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure, tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, jobs: [], pay: [3_000_000, 4_000_000], questions: [] }, agreed: null, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: null }));
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: "Leave it out", exact: true }).dblclick();
      await page.getByText("Did you do that alone?").waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual([await page.getByText("2 of 2").count(), await page.getByRole("button", { pressed: true }).count(), JSON.parse(fs.readFileSync(file, "utf8")).fixes], [1, 0, []]);
    } finally {
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("Next right after a tap that went on by itself does not pass the page after it unseen", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [file, at] = [path.join(root, "data", "first-meeting.json"), new Date().toISOString()];
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    const said = (picked) => ({ picked, said: "", skipped: false, at, on: at.slice(0, 10) });
    const intro = { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, employer: null, jobs: [], pay: [3_000_000, 4_000_000], questions: [] };
    fs.writeFileSync(file, JSON.stringify({ at, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro, agreed: at, fixes: [], answers: { work: said(["ai"]), where: said(["remote"]) }, details: {}, working: {}, problems: {}, done: null }));
    const never = page.getByRole("heading", { name: "Which jobs should I never show you?" });
    const next = page.getByRole("button", { name: "Next", exact: true });
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /^₹30 lakh/ }).click();
      await page.getByRole("button", { name: /^₹30 lakh.*no less/ }).click();
      await never.waitFor();
      await next.click();
      await page.waitForTimeout(1_100);
      assert.equal(await never.count(), 1);
      await next.click();
      await never.waitFor({ state: "detached" });
    } finally {
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("the last page of the first meeting asks for the phone alone, folds what was left open, and Next never passes a page without a tap", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [file, at] = [path.join(root, "data", "first-meeting.json"), new Date().toISOString()];
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    const said = (picked, skipped = false) => ({ picked, said: "", skipped, at, on: at.slice(0, 10) });
    const intro = { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, employer: "Quillstack", jobs: [], pay: [3_000_000, 4_000_000], questions: [{ kind: "drains", name: "", ask: "Which of these do you want less of?", why: "", options: ["Night calls", "Old reports"] }] };
    const answers = { work: said(["ai"]), where: said(["remote"]), pay: said([], true), never: said([]), start: said([], true), own1: said([], true) };
    fs.writeFileSync(file, JSON.stringify({ at, source: "x", words: 40, cv: { markdown: "# Ira Sample\n\n**Email:** ira@example.com", check: [] }, intro, agreed: at, fixes: [], answers, details: {}, working: {}, problems: {}, done: null }));
    const page7 = page.getByRole("heading", { name: "Your next job" });
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      await page7.waitFor();
      assert.equal(await page.evaluate(() => document.activeElement.tagName), "BODY", "no line stands beside the title of a page that just loaded");
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByText("Pick at least one, or skip it.").waitFor();
      await page.getByRole("button", { name: "Skip", exact: true }).click();
      await page.getByRole("heading", { name: "Check this before I start" }).waitFor();
      assert.deepEqual([await page.getByLabel("Phone (optional)").isVisible(), await page.getByLabel("Name", { exact: true }).isVisible(), await page.getByText("Left open", { exact: true }).first().isVisible()], [true, false, false]);
      await page.getByText("questions you left open").click();
      await page.locator('[data-row="next:level"]').click();
      await page.getByRole("button", { name: "A step up", exact: true }).click();
      await page.waitForFunction(() => document.activeElement.dataset.row === "next:level" && document.activeElement.innerText.includes("A step up"));
    } finally {
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("the page of the first application asks for the last month of a job that ended, before its form can be opened", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [file, profile, at] = [path.join(root, "data", "first-meeting.json"), path.join(root, "config", "profile.yml"), new Date().toISOString()];
    const [before, settings] = [fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null, fs.readFileSync(profile, "utf8")];
    const job = JSON.parse(fs.readFileSync(path.join(root, "data", "applications", "001.json"), "utf8")).job_id;
    const intro = { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, jobs: [], pay: [], questions: [] };
    fs.writeFileSync(file, JSON.stringify({ at, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro, agreed: at, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: at, first: { id: job, ready: true } }));
    fs.writeFileSync(profile, `${settings.replace(/^cover_letter:\n(?:[ #].*\n|\n)*/m, "")}\ncover_letter:\n  notice_period_days: 0\n  left_company: true\n`);
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      const ask = page.getByRole("region", { name: "A question for you" });
      await ask.getByText(/^What was your last month at .*\?$/).waitFor();
      assert.deepEqual([await ask.getByRole("button", { name: /^\p{Lu}\p{L}+ \d{4}$/u }).count(), await ask.getByRole("button", { name: "I still work there" }).count()], [3, 1]);
      const [asked, form] = [await ask.boundingBox(), await page.getByRole("button", { name: "Not for me", exact: true }).boundingBox()];
      assert.ok(asked.y + asked.height <= form.y, "it stands above what they press next");
    } finally {
      fs.writeFileSync(profile, settings);
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("the page that waits for the first application goes from no good job to a good one, and back, by itself", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { rows } = await (await fetch(new URL("/api/jobs", url))).json();
    const [file, at] = [path.join(root, "data", "first-meeting.json"), new Date().toISOString()];
    const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    fs.writeFileSync(file, JSON.stringify({ at, source: "x", words: 40, cv: { markdown: "# Ira Sample", check: [] }, intro: { text: "x", proof: "x", unsure: [], tracks: ["ai"], own: null, country: "India", city: "Pune", cities: ["Pune"], years: 5, jobs: [], pay: [3_000_000, 4_000_000], questions: [] }, agreed: at, fixes: [], answers: {}, details: {}, working: {}, problems: {}, done: at, first: { id: rows.at(-1).id, ready: false } }));
    let good = false;
    await page.route("**/api/start", async (route) => { const json = await (await route.fetch()).json(); if (!good) json.first.others = { ...json.first.others, count: 0 }; await route.fulfill({ json }); });
    await page.clock.install();
    try {
      await page.goto(new URL("/start", url).href, { waitUntil: "networkidle" });
      const title = page.locator("h1");
      await title.filter({ hasText: /^I found \d+ good jobs? for you$/ }).waitFor();
      for (const [now, words] of [[false, /^Nothing fits you well yet$/], [true, /^I found \d+ good jobs? for you$/]]) {
        good = now;
        await page.clock.runFor(16_000);
        await title.filter({ hasText: words }).waitFor();
      }
    } finally {
      if (before === null) fs.rmSync(file); else fs.writeFileSync(file, before);
      await page.close();
    }
  });

  await t.test("a line about what they have done waits for them, also when they opened another job while I read", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const entry = { section: "Projects", role: null, title: "Order queue", entry: "- Ran the queue behind our orders for two years", instead: null, facts: [{ fact: "You ran it for two years", quote: "for two years" }] };
    await page.route("**/api/you/add", async (route) => { await new Promise((done) => setTimeout(done, 1_000)); await route.fulfill({ json: { entries: [entry], questions: [], stories: 0, problem: null } }); });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const done = page.getByRole("button", { name: /^I have done this/ });
    let at = 0;
    for (; !(await done.count()); at += 1) { await page.locator("[data-row]").nth(at).click(); await page.getByRole("heading", { name: "What you have" }).waitFor(); }
    const row = page.locator('[data-row][aria-current="true"], [data-row][aria-selected="true"]').first();
    const id = await row.getAttribute("data-row");
    await done.first().click();
    await page.getByRole("textbox", { name: "Tell me in one line what you did" }).fill("Yes, for two years at Northwind");
    const answered = page.waitForResponse("**/api/you/add");
    await page.getByRole("button", { name: "Show me the line" }).click();
    await page.locator("[data-row]").nth(at + 1).click();
    await answered;
    await page.waitForTimeout(200);
    assert.equal(await page.getByRole("button", { name: "Put on my CV" }).count(), 0, "this is another job");
    await page.locator(`[data-row="${id}"]`).click();
    await page.getByRole("button", { name: "Put on my CV" }).waitFor();
    await page.close();
  });

  await t.test("from the search an arrow leads to what it found", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/companies?list=all", url).href, { waitUntil: "networkidle" });
    const last = await page.locator("[data-row] .font-medium").last().innerText();
    await page.getByRole("searchbox", { name: "Search these companies" }).fill(last);
    await page.waitForFunction(() => document.querySelectorAll("[data-row]").length === 1);
    await page.keyboard.press("ArrowDown");
    assert.match(await page.evaluate(() => document.activeElement.innerText), new RegExp(last));
    await page.close();
  });

  await t.test("the keyboard and a screen reader go on from what came, on another page and on this one", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const on = () => page.evaluate(() => `${document.activeElement.tagName} ${document.activeElement.textContent}`);
    await page.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    const link = page.locator('main a[href="/applications/1"]').first();
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL("**/applications/1");
    await page.waitForFunction(() => document.activeElement.tagName === "H2");
    assert.equal(await on(), `H2 ${await page.locator("main article h2").first().textContent()}`);
    assert.notEqual(await page.title(), "Applications | Callback");
    // The button goes, and something I am at stands there. Then what came of it.
    const show = (html) => page.evaluate((html) => { document.getElementById("trial").innerHTML = html; }, html);
    await page.evaluate(() => { const part = document.createElement("div"); part.id = "trial"; document.querySelector("main article").append(part); part.innerHTML = "<button>Read it</button>"; part.firstChild.focus(); });
    await show("<div data-wait><h2>I am reading it</h2></div>");
    await page.waitForFunction(() => document.activeElement.textContent === "I am reading it");
    await show("<h2>What I read</h2>");
    await page.waitForFunction(() => document.activeElement.textContent === "What I read");
    // Elsewhere on the page, they stay where they are and hear it there.
    await show("<div data-wait><h2>I am reading it again</h2></div>");
    await page.locator("main a").first().focus();
    const stays = await on();
    await show("<h2>What I read this time</h2>");
    await page.locator("[role=status].sr-only", { hasText: "What I read this time" }).waitFor({ state: "attached" });
    assert.equal(await on(), stays);
    // A note that comes with its words is said.
    const said = page.locator("[role=status].sr-only");
    await show("<button>Save it</button>");
    await page.getByRole("button", { name: "Save it" }).focus();
    await show("<div><p data-said>Saved for later.</p></div>");
    await said.filter({ hasText: "Saved for later." }).waitFor({ state: "attached" });
    await show("<div><p data-said>One more.</p></div>");
    await said.filter({ hasText: "One more." }).waitFor({ state: "attached" });
    // A press beside everything is no place to come back to.
    await page.evaluate(() => { document.activeElement.blur(); });
    await page.waitForTimeout(100);
    await show("");
    await page.waitForTimeout(200);
    assert.match(await on(), /^BODY/);
    await page.close();
  });

  /** What is said from now on, each time it is another text. */
  const listen = (page) => page.evaluate(() => {
    window.said = [];
    new MutationObserver(() => { const now = [...document.querySelectorAll("[role=status].sr-only")].map((el) => el.textContent.trim()).filter(Boolean).join(" "); if (now && now !== window.said.at(-1)) window.said.push(now); }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const said = (page, words) => page.waitForFunction((words) => window.said.some((one) => one.includes(words)), words, { timeout: 5_000 }).then(() => page.evaluate(() => window.said.splice(0)));

  await t.test("a field is read by its name, then its hint, and its microphone says where the words go", async () => {
    const page = await browser.newPage();
    await page.addInitScript(() => { window.SpeechRecognition = class {}; }); // so that there is a microphone to press; nothing listens
    await page.goto(new URL("/applications?wrote", url).href, { waitUntil: "networkidle" });
    const field = page.getByRole("textbox", { name: "What they wrote", exact: true });
    await field.waitFor();
    assert.match(await field.evaluate((el) => (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ")), /\w+ \w+/, "the hint is what describes it");
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Speak instead of typing: Your notes", exact: true }).waitFor();
    await page.close();
  });

  await t.test("Enter in a line of their work starts a new one that has the keyboard before the next letter, and Backspace takes it away", async () => {
    const page = await browser.newPage();
    await page.goto(new URL("/you/work", url).href, { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Work Experience" }).click();
    await page.getByRole("button", { name: "Edit: Fernway Systems" }).click();
    const lines = page.getByRole("group", { name: "What you did" }).getByRole("textbox");
    const [first, count] = [await lines.first().inputValue(), await lines.count()];
    await lines.first().evaluate((box) => { box.focus(); box.setSelectionRange(box.value.length, box.value.length); });
    const at = await page.evaluate(() => { document.execCommand("insertText", false, "\n"); return document.activeElement.getAttribute("aria-label"); });
    assert.equal(at, `What you did, line 2 of ${count + 1}`);
    await page.keyboard.type("New");
    assert.deepEqual([await lines.nth(0).inputValue(), await lines.nth(1).inputValue()], [first, "New"]);
    for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
    assert.deepEqual([await lines.count(), await lines.first().evaluate((box) => box === document.activeElement)], [count, true]);
    await page.close();
  });

  await t.test("Home and End go to the ends of a list, and another list says how long it is", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    const at = () => page.evaluate(() => { const rows = [...document.querySelectorAll("[data-row]")]; return [rows.indexOf(document.activeElement), rows.length - 1]; });
    await page.locator("[data-row]").nth(1).focus();
    await page.keyboard.press("End");
    const [last, end] = await at();
    assert.equal(last, end);
    await page.keyboard.press("Home");
    assert.equal((await at())[0], 0);
    await listen(page);
    await page.getByRole("link", { name: "Harder to get" }).click();
    assert.equal((await said(page, "in Harder to get")).filter((one) => one.includes("Harder to get")).length, 1);
    await page.close();
  });

  await t.test("on a call, who it is is said once they stop typing, and not for every letter", async () => {
    const page = await browser.newPage();
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    await listen(page);
    await page.getByRole("searchbox", { name: "Which company?" }).pressSequentially("Zebra Co", { delay: 60 });
    assert.equal((await said(page, "Zebra Co")).length, 1);
    assert.equal(await page.locator("main [aria-live=polite]").count(), 0, "nothing else says it at each letter");
    await page.close();
  });

  await t.test("on a call, Return goes on to the notes and writes nothing there", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    await page.keyboard.type("Zebra Co");
    await page.keyboard.press("Enter");
    await page.keyboard.type("3 rounds");
    assert.equal(await page.evaluate(() => document.activeElement.value), "3 rounds");
    await page.close();
  });

  await t.test("Go to: two letters and Return lead there, Escape gives the keyboard back, and what a company wrote is read at once", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const mod = await page.evaluate(() => /mac/i.test(navigator.platform)) ? "Meta" : "Control";
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    const box = page.getByRole("combobox", { name: "Go to, or paste anything" });
    await page.getByRole("searchbox", { name: "Which company?" }).focus();
    await page.keyboard.press(`${mod}+k`);
    await box.press("Escape");
    assert.equal(await page.evaluate(() => document.activeElement.type), "search");
    await page.keyboard.press(`${mod}+k`);
    await box.pressSequentially("oa");
    const first = page.locator("#goto [role=option]").first();
    await first.filter({ hasText: "Oakline Health" }).waitFor();
    assert.equal(await box.getAttribute("aria-activedescendant"), await first.getAttribute("id"));
    await box.press("Enter");
    await page.waitForURL("**/applications/2");
    const asked = [];
    let starts = true;
    await page.route("**/api/work", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      asked.push(route.request().postDataJSON());
      return starts ? route.fulfill({ json: {} }) : route.fulfill({ status: 409, json: { error: "Not now." } });
    });
    const paste = async (text, heading) => {
      await page.evaluate((words) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", words);
        document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      }, text);
      await page.getByRole("heading", { name: heading }).waitFor();
      await page.keyboard.press("Enter");
    };
    const words = "Hi,\n\nWe would like to invite you to an interview on Tuesday 5 January at 3 pm.\n\nBest regards,\nAnita\nOakline Health";
    await paste(words, "This is a message from Oakline Health about your interview.");
    await page.waitForURL("**/applications/2#next");
    assert.deepEqual(asked.splice(0), [{ kind: "reply", subject: "2", label: "Oakline Health: read what they wrote", input: { text: words, call: false } }]);
    // One they never told me that they sent has its place for what the company wrote too, and the words wait there when I cannot begin.
    starts = false;
    const no = "Hi,\n\nUnfortunately we decided to go with somebody else this time.\n\nBest regards,\nAnita\nQuillstack";
    await paste(no, "This is a message from Quillstack. It reads like a no.");
    await page.waitForFunction((text) => document.activeElement.value === text, no);
    assert.match(page.url(), /\/applications\/1#wrote$/, "their words are in no address");
    assert.equal(asked.length, 1);
    await page.evaluate(() => localStorage.clear());
    await page.close();
  });

  await t.test("what a company wrote about the application that is open leads to its answer, also while that page loads what has begun", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    let begun = false;
    await page.route("**/api/work", async (route) => {
      if (route.request().method() === "POST") { begun = true; return route.fulfill({ json: {} }); }
      const json = await (await route.fetch()).json();
      if (begun) json.work.push({ id: "reply--5", kind: "reply", subject: "5", label: "Kestrel Maps: read what they wrote", status: "running", step: null, addedAt: new Date().toISOString(), startedAt: new Date().toISOString(), error: null });
      return route.fulfill({ json });
    });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Paste what a company wrote" }).click();
    await page.getByRole("textbox", { name: /^What they wrote/ }).fill("Hi,\n\nWe would like to invite you to an interview on Tuesday 5 January at 3 pm.\n\nBest regards,\nAnita\nKestrel Maps");
    await page.getByRole("button", { name: "Tell me what it means" }).click();
    await page.getByText("I am reading what they wrote.").waitFor();
    await page.waitForTimeout(1_500);
    assert.match(page.url(), /\/applications\/5#next$/);
    assert.equal(await page.getByRole("button", { name: "Tell me what it means" }).isVisible(), false, "the box is closed, and the answer comes in its place");
    await page.close();
  });

  await t.test("one press of the key for undo takes back what was typed at once, and not one letter", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/call", url).href, { waitUntil: "networkidle" });
    const notes = page.getByRole("textbox", { name: /^Your notes/ });
    await notes.click();
    await page.keyboard.type("round two on Friday", { delay: 20 });
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await notes.inputValue(), "");
    await page.close();
  });

  await t.test("in the lines of a job the key for undo brings back a line that was split or taken out, and the one for saving saves", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/work", url).href, { waitUntil: "networkidle" });
    await page.locator("summary", { hasText: "Work Experience" }).click();
    await page.getByRole("button", { name: "Edit: Fernway Systems" }).click();
    const lines = page.getByRole("group", { name: "What you did" }).getByRole("textbox");
    const words = () => lines.evaluateAll((all) => all.map((one) => one.value));
    const before = await words();
    await lines.nth(1).evaluate((box) => { box.focus(); box.setSelectionRange(6, 6); });
    await page.keyboard.press("Enter");
    assert.equal((await words()).length, before.length + 1);
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await words(), before);
    await page.getByRole("button", { name: "Remove line 1", exact: true }).click();
    assert.equal((await words()).length, before.length - 1);
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await words(), before);
    await page.keyboard.press("ControlOrMeta+s");
    await lines.first().waitFor({ state: "detached" });
    await page.close();
  });

  await t.test("the arrows walk the tools over the CV, and what a tool did is said", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    await page.frameLocator("iframe").locator("[data-path]").nth(4).click();
    await page.locator('button[aria-label="Bold"][aria-disabled=false]').waitFor(); // the tools hear of the line a moment after it
    await listen(page);
    await page.getByRole("button", { name: "Bold", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Italic");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Undo", "and round to the first");
    await page.getByRole("button", { name: "Bold", exact: true }).press("Enter");
    assert.match((await said(page, "Bold")).join(), /Bold (on|off)\./);
    await page.close();
  });

  await t.test("a key held down in the CV, with no pause between the letters, breaks nothing", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    const line = page.frameLocator("iframe").locator('[data-path="experience.0.bullets.0"]');
    await line.click();
    await page.keyboard.press("End");
    await line.evaluate(async (el) => { for (let n = 0; n < 120; n += 1) { el.ownerDocument.execCommand("insertText", false, "a"); await null; } });
    assert.match(await line.textContent(), /a{120}/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test("a line of the CV taken by its grip goes back with Escape, and has the caret where it lands", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    const lines = page.frameLocator("iframe").locator('[data-path^="experience.0.bullets."]');
    const before = await lines.allTextContents();
    const take = async () => {
      await lines.nth(0).hover();
      const grip = await page.getByTitle("Drag to move").boundingBox();
      const under = await lines.nth(1).boundingBox();
      await page.mouse.move(grip.x + 8, grip.y + 8);
      await page.mouse.down();
      await page.mouse.move(grip.x + 8, under.y + under.height, { steps: 4 });
      const held = await lines.nth(0).boundingBox();
      assert.ok(held.y > under.y - 4, "it follows the hand");
    };
    await take();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await lines.allTextContents(), before);
    await take();
    await page.mouse.up();
    assert.deepEqual((await lines.allTextContents()).slice(0, 2), [before[1], before[0]]);
    assert.equal(await page.locator("iframe").evaluate((el) => el.contentDocument.activeElement.dataset.path), "experience.0.bullets.1");
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await lines.allTextContents(), before);
    // A quick hand lets go before the last move is drawn.
    await lines.nth(0).hover();
    const [grip, under] = [page.getByTitle("Drag to move"), await lines.nth(1).boundingBox()];
    await grip.hover();
    await page.mouse.down();
    await grip.evaluate((el, clientY) => ["pointermove", "pointerup"].forEach((type) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientY }))), under.y + under.height);
    await page.mouse.up();
    assert.deepEqual((await lines.allTextContents()).slice(0, 2), [before[1], before[0]], "it lands where the hand let go");
    await page.keyboard.press("ControlOrMeta+z");
    // Taken at the edge of what they see, it stays under the hand. The page comes along once the hand goes on that way.
    const top = async () => (await page.locator("iframe").boundingBox()).y;
    await lines.nth(0).evaluate((el) => el.scrollIntoView());
    await lines.nth(0).hover();
    await grip.hover();
    const [was, hand] = [await top(), await grip.boundingBox()];
    await page.mouse.down();
    await page.waitForTimeout(300);
    assert.equal(await top(), was, "the page stands still under a hand that does");
    await page.mouse.move(hand.x + 8, hand.y - 20);
    await page.waitForTimeout(300);
    assert.ok(await top() > was, "the page comes along");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.close();
  });

  await t.test("the tools over the CV stay where they are while it saves", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    await page.frameLocator("iframe").locator('[data-path="experience.0.bullets.0"]').click();
    await page.evaluate(() => { window.places = new Set(); (function look() { window.places.add(document.querySelector('[aria-label="Bold"]').getBoundingClientRect().left); requestAnimationFrame(look); })(); });
    await page.keyboard.type("a");
    await page.keyboard.press("Backspace");
    const saved = page.waitForResponse((answer) => answer.url().endsWith("/api/cv-page"));
    await page.keyboard.press("ControlOrMeta+s");
    await saved;
    await page.waitForTimeout(500);
    assert.equal((await page.evaluate(() => [...window.places])).length, 1);
    await page.close();
  });

  await t.test("back on the CV before what they left is saved, their words stand there and the next save goes on from that one", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    const [saves, slow] = [[], Promise.withResolvers()];
    await page.route("**/api/cv-page", async (route) => { saves.push(route.request().postDataJSON().version); await slow.promise; await route.fulfill({ json: { version: `save ${saves.length}`, fill: 1 } }); });
    const line = page.frameLocator("iframe").locator('[data-path="experience.0.bullets.0"]');
    const write = async (words) => { await line.click(); await page.keyboard.press("End"); await page.keyboard.type(words); };
    await write(" once");
    await page.locator("aside nav a", { hasText: "Jobs" }).click();
    await page.waitForURL("**/jobs");
    await page.goBack();
    await line.filter({ hasText: "once" }).waitFor();
    await page.waitForTimeout(1_200); // longer than it waits before it saves
    slow.resolve();
    await page.waitForTimeout(300);
    assert.match(await line.textContent(), /once/);
    await write(" twice");
    await page.frameLocator("iframe").locator('[data-path="experience.0.bullets.1"]').click();
    await page.waitForResponse("**/api/cv-page");
    assert.deepEqual(saves.slice(1), ["save 1"]);
    await page.close();
  });

  await t.test("two lines picked over the CV move as one, and stay picked", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    const lines = page.frameLocator("iframe").locator('[data-path^="experience.0.bullets."]');
    await lines.nth(0).click();
    await page.keyboard.press("Home");
    for (let row = 0; row < 12 && await page.locator('iframe').evaluate((el) => !el.contentDocument.querySelector(".page[contenteditable]")); row += 1) await page.keyboard.press("Shift+ArrowDown");
    const before = await lines.allTextContents();
    await page.locator('button[aria-label^="Move down"][aria-disabled=false]').click();
    assert.deepEqual((await lines.allTextContents()).slice(0, 3), [before[2], before[0], before[1]]);
    await page.locator('button[aria-label^="Move up"][aria-disabled=false]').click();
    assert.deepEqual(await lines.allTextContents(), before);
    await page.close();
  });

  await t.test("words typed over two lines of the CV are one step to undo, and the page prints whole on its own paper", async () => {
    const page = await browser.newPage({ viewport: { width: 700, height: 860 } });
    await page.goto(new URL("/you/cv", url).href, { waitUntil: "networkidle" });
    const lines = page.frameLocator("iframe").locator('[data-path^="experience.0.bullets."]');
    const before = await lines.allTextContents();
    await lines.nth(0).click();
    await lines.nth(1).click({ modifiers: ["Shift"] });
    await page.keyboard.type("Other words");
    assert.equal((await lines.allTextContents()).length, before.length - 1);
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await lines.allTextContents(), before);
    if (!WEBKIT) { // only Chrome prints without a dialog
      const pdf = await page.pdf({ preferCSSPageSize: true });
      assert.equal(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g).length, 1);
      assert.match(pdf.toString("latin1"), /\/MediaBox\s*\[0 0 59[45][.\d]* 84[12][.\d]*\]/, "A4, whatever the dialog starts with");
    }
    await page.close();
  });

  await t.test("in the colours of the computer a button has an edge, and what is chosen and ticked shows", async () => {
    const page = await browser.newPage({ forcedColors: "active" });
    await page.goto(new URL("/interviews", url).href, { waitUntil: "networkidle" });
    const edge = (name) => page.getByRole("group", { name: "Show" }).getByRole("button", { name, exact: true }).evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    assert.ok(await edge("Past") >= 1);
    assert.ok(await edge("Practise") > await edge("Past"), "the one that is chosen");
    await page.goto(new URL("/applications/4", url).href, { waitUntil: "networkidle" });
    assert.ok(await page.getByRole("link", { name: "Read your message and send it" }).evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)) >= 1, "and a link that is a button");
    await page.goto(new URL("/settings", url).href, { waitUntil: "networkidle" });
    assert.equal(await page.locator("input[type=checkbox]").first().evaluate((el) => getComputedStyle(el).appearance), "auto");
    await page.close();
  });

  await t.test("a mistake in the profile is said in words, with the place, and one in the search settings stands above a page that still works", async () => {
    const page = await browser.newPage();
    const title = async () => { await page.goto(url, { waitUntil: "load" }); return page.locator("h1").first().innerText(); };
    for (const [file, stops] of [[path.join(root, "config", "profile.yml"), true], [path.join(root, "portals.yml"), false]]) {
      const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      fs.writeFileSync(file, `${was ?? ""}\nbroken: [one\n`);
      try {
        assert.equal(await title() === "I cannot read one of your files", stops);
        assert.match(await page.locator("main").innerText(), new RegExp(`${path.basename(file)}[^]*broken: \\[one`));
      } finally {
        if (was === null) fs.rmSync(file); else fs.writeFileSync(file, was);
      }
      assert.notEqual(await title(), "I cannot read one of your files");
    }
    await page.close();
  });

  await t.test("on a phone the menu and what a job is about stay in reach while it is read", async () => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 664 }, hasTouch: true });
    await phone.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await phone.locator("[data-row]").first().click();
    await phone.locator("article h2").waitFor();
    const no = phone.getByRole("button", { name: "Not for me" });
    for (const far of [0, 400, 99_999]) {
      await phone.evaluate((y) => scrollTo(0, y), far);
      assert.ok(await no.evaluate((button) => { const { x, y, width, height } = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(x + width / 2, y + height / 2)); }), `"Not for me" can be pressed ${far} down`);
    }
    await phone.getByRole("button", { name: /^More/ }).click();
    await phone.getByRole("dialog", { name: "More" }).getByRole("link", { name: "Companies" }).click();
    await phone.waitForURL("**/companies");
    assert.equal(await phone.locator("dialog[open]").count(), 0, "More closes once they have picked a place");
    await phone.getByRole("button", { name: /^More/ }).click();
    await phone.setViewportSize({ width: 1100, height: 664 });
    await phone.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Jobs" }).click({ timeout: 5_000 });
    await phone.waitForURL("**/jobs");
    await phone.close();
  });

  await t.test("the menu marks the page they are on when they go back or open a row before the one they pressed has come", async () => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await phone.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await phone.locator("[data-row]").first().click();
    await phone.waitForURL(/job=/);
    const menu = phone.getByRole("navigation", { name: "Main" });
    const slow = Promise.withResolvers();
    await phone.route(/_rsc=/, async (route) => { await slow.promise; await route.continue(); });
    await menu.getByRole("link", { name: "Interviews" }).click({ noWaitAfter: true });
    await menu.locator("[aria-current]", { hasText: "Interviews" }).waitFor();
    await phone.goBack({ waitUntil: "commit" });
    await menu.locator("[aria-current]", { hasText: "Jobs" }).waitFor({ timeout: 5_000 });
    await menu.getByRole("link", { name: "Interviews" }).click({ noWaitAfter: true });
    await menu.locator("[aria-current]", { hasText: "Interviews" }).waitFor();
    await phone.locator("[data-row]").first().click();
    await phone.waitForURL(/job=/);
    slow.resolve();
    await menu.locator("[aria-current]", { hasText: "Jobs" }).waitFor({ timeout: 5_000 });
    await phone.close();
  });

  await t.test("a page that is slow to come shows its shape, and Back shows the list before it is read again", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await page.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    let hold = Promise.withResolvers();
    await page.route(/_rsc=/, async (route) => { if (!route.request().headers()["next-router-prefetch"]) await hold.promise; await route.continue(); });
    await page.locator('main a[href^="/applications/"]').first().click();
    await page.locator(".skeleton").first().waitFor({ timeout: 5_000 });
    hold.resolve();
    await page.locator(".skeleton").first().waitFor({ state: "detached" });
    hold = Promise.withResolvers();
    const again = page.waitForRequest((request) => /\/applications\?_rsc=/.test(request.url()) && !request.headers()["next-router-prefetch"]);
    await page.goBack({ waitUntil: "commit" });
    await page.getByRole("heading", { level: 1, name: "Applications" }).waitFor({ timeout: 5_000 }); // the answer is still held back
    await page.locator("[data-row]").first().waitFor({ timeout: 5_000 });
    await again;
    hold.resolve();
    await page.close();

    // Beside the list only what opens has a shape, and the list stays.
    const wide = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await wide.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    const held = Promise.withResolvers();
    await wide.route(/_rsc=/, async (route) => { if (!route.request().headers()["next-router-prefetch"]) await held.promise; await route.continue(); });
    const row = wide.locator("[data-row]").nth(2);
    await row.click();
    await wide.locator("main .skeleton").first().waitFor({ timeout: 5_000 });
    assert.deepEqual([await row.isVisible(), await row.getAttribute("aria-current")], [true, "true"], "the row they pressed is chosen at once");
    held.resolve();
    await wide.locator("main .skeleton").first().waitFor({ state: "detached" });
    await wide.close();
  });

  await t.test("once Callback has stopped, a press moves no line at the top", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/", url).href, { waitUntil: "networkidle" });
    await page.context().setOffline(true);
    await page.locator("aside nav a", { hasText: "Applications" }).click({ noWaitAfter: true });
    await page.locator("aside [data-said]").waitFor();
    await page.locator('.route-bar[data-state="idle"]').waitFor({ state: "attached", timeout: 1_000 });
    await page.close();
  });

  await t.test("a page is not read again after a save that failed", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Tell me what is wrong" }).click();
    await page.getByRole("button", { name: "The pay is wrong" }).click();
    const note = page.getByRole("textbox", { name: /^What does it pay/ });
    await note.waitFor();
    const undo = page.getByRole("button", { name: "Undo", exact: true }).last(); // an earlier check leaves one above it
    await page.waitForLoadState("networkidle");
    await page.route("**/api/corrections", (route) => route.fulfill({ status: 500, json: {} }));
    let read = 0;
    page.on("request", (request) => { if (/\/applications\/5\?_rsc=/.test(request.url()) && !request.headers()["next-router-prefetch"]) read += 1; });
    await undo.click();
    await page.getByText("That did not save. Try again.").waitFor();
    await page.waitForTimeout(500);
    assert.equal(read, 0);
    await page.unrouteAll({ behavior: "wait" });
    await undo.click();
    await note.waitFor({ state: "detached" });
    await page.close();
  });

  await t.test("notes of a call that was about another company go along to it", async () => {
    const file = path.join(root, "data", "applications", "005.json");
    const was = fs.readFileSync(file, "utf8");
    const reply = { at: "2026-01-05T10:00:00.000Z", text: "harrow bikes, dana. backend role, talk again friday", call: true, elsewhere: "Harrow Bikes", kind: "other", meaning: "You talked about a job at Harrow Bikes.", quote: "harrow bikes", status: null, interview: null, test: null, hear_by: null, asks: [], facts: [], answer: false, kept: null };
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(was), replies: [reply] }));
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL("/applications/5", url).href, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Take my notes to Harrow Bikes" }).click();
    await page.waitForURL("**/applications/call");
    await page.getByText("I do not know Harrow Bikes yet.").waitFor();
    assert.equal(await page.getByRole("textbox", { name: /^Your notes/ }).inputValue(), reply.text);
    assert.equal(await page.getByLabel("The company, or the agency").inputValue(), "Harrow Bikes");
    fs.writeFileSync(file, was);
    await page.close();
  });

  await t.test("on a phone Back in the same moment as the tap still shows the list", async () => {
    const phone = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true });
    for (const list of ["/jobs", "/companies?list=all", "/interviews"]) {
      await phone.goto(new URL(list, url).href, { waitUntil: "networkidle" });
      const row = phone.locator("[data-row]").nth(4);
      await row.evaluate((link) => { link.click(); history.back(); });
      await phone.waitForFunction((at) => location.pathname + location.search === at, list);
      await row.waitFor({ state: "visible", timeout: 5_000 }).catch(() => assert.fail(`the address is ${list} again, and the screen still shows what was opened`));
    }
    await phone.close();
  });

  await t.test("on a phone Back returns to the list where it was left, and a wide screen gets no step for each click", async () => {
    const phone = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, reducedMotion: "reduce" }); // a press on a list that still slides in would scroll it first
    const place = () => phone.evaluate(() => [location.pathname + location.search, scrollY]);
    // A page shows its placeholder first, for as long as this computer is busy.
    const until = async (want, why) => {
      await phone.waitForFunction(([at, y]) => location.pathname + location.search === at && scrollY === y, want, { timeout: 15_000 }).catch(() => {});
      assert.deepEqual(await place(), want, why);
    };
    for (const [list, rows] of [["/jobs", "[data-row]"], ["/companies?list=all", "[data-row]"], ["/interviews", "[data-row]"], ["/applications", "[data-row]"]]) {
      await phone.goto(new URL(list, url).href, { waitUntil: "networkidle" });
      await phone.evaluate(() => scrollTo(0, 240));
      const was = await place();
      await phone.locator(rows).nth(4).click();
      await phone.waitForFunction((at) => location.pathname + location.search !== at, was[0], { timeout: 15_000 });
      const [opened] = await place();
      await until([opened, 0], `${opened} opens at its top`);
      await phone.goBack();
      await until(was, "Back");
      await phone.goForward();
      await phone.waitForURL((now) => now.pathname + now.search === opened);
      await phone.reload({ waitUntil: "networkidle" });
      await phone.goBack();
      await until(was, "Back after a refresh");
    }
    // The app's own way back is no other one, from the page itself and from the menu.
    await phone.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    for (const way of ["main", "nav"]) {
      await phone.evaluate(() => scrollTo(0, 240));
      await phone.locator("[data-row]").nth(4).click();
      await phone.locator("main article h2").first().waitFor();
      await phone.locator(`${way} >> role=link[name="Applications"]`).click();
      await until(["/applications", 240], `the ${way} takes them back to their place`);
    }
    await phone.locator('nav >> role=link[name="Applications"]').click();
    await until(["/applications", 0], "the place they are in goes to its top");
    await phone.close();
    const wide = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    for (const list of ["/jobs", "/companies?list=all", "/interviews", "/applications"]) {
      await wide.goto(new URL(list, url).href, { waitUntil: "networkidle" });
      const steps = await wide.evaluate(() => history.length);
      for (const n of [1, 2, 3]) await wide.locator("[data-row]").nth(n).click();
      await wide.waitForTimeout(300);
      assert.equal(await wide.evaluate(() => history.length), steps, list);
    }
    await wide.close();
  });

  await t.test("on a phone the last no ends on the list, with what I did and Undo in sight", async () => {
    const phone = await browser.newPage({ viewport: { width: 390, height: 420 }, hasTouch: true }); // low, so the short list of the demo scrolls
    await phone.goto(new URL("/jobs", url).href, { waitUntil: "networkidle" });
    await phone.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await phone.locator("[data-row]").last().click();
    const title = await phone.locator("article h2").innerText();
    await phone.getByRole("button", { name: "Not for me" }).click();
    await phone.waitForURL((now) => !now.searchParams.has("job"));
    await phone.waitForTimeout(500); // the browser puts the list back where it was a moment after the address
    await phone.waitForFunction(() => {
      const inSight = (tag, words) => [...document.querySelectorAll(tag)].some((part) => {
        const { top, bottom } = part.getBoundingClientRect();
        return part.textContent.includes(words) && part.checkVisibility() && top > 0 && bottom < innerHeight;
      });
      return inSight("p", "That was the last one.") && inSight("button", "Undo");
    }, null, { timeout: 5_000 });
    const saved = phone.waitForResponse((answer) => answer.request().method() === "PUT");
    await phone.getByRole("button", { name: "Undo" }).click();
    await phone.locator("article h2", { hasText: title }).waitFor();
    await saved;
    await phone.close();
  });

  // The last ones: they move applications on, and nothing takes that back.
  const kitOf = (company) => fs.readdirSync(path.join(root, "data", "applications")).filter((file) => /^\d+\.json$/.test(file)).map((file) => path.join(root, "data", "applications", file)).find((file) => JSON.parse(fs.readFileSync(file, "utf8")).company === company);
  const putIn = (company, more) => fs.writeFileSync(kitOf(company), JSON.stringify({ ...JSON.parse(fs.readFileSync(kitOf(company), "utf8")), ...more }));
  const applicationOf = (company) => loadApplications(root).find((entry) => entry.company === company);
  const setStatus = (row, status) => execFileSync(process.execPath, [path.resolve("../engine/set-status.mjs"), String(row), status, "--force"], { cwd: root, env: { ...process.env, CALLBACK_ROOT: root } });
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const REPLY = { logged: 0, answer: true, asks: [], facts: [], meaning: "", quote: "", interview: null, test: null, hear_by: null, clash: null, status: null };

  await t.test("a link to a part of the page, and the key for it, open that part again after they folded it", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL(`/applications/${applicationOf("Quillstack").n}`, url).href, { waitUntil: "networkidle" });
    const part = page.locator("details", { has: page.locator("#follow-up") }), isOpen = (open) => page.waitForFunction((want) => document.querySelector("#follow-up").closest("details").open === want, open, { timeout: 5_000 });
    const ask = page.getByRole("link", { name: "Ask Noor first", exact: true });
    for (const press of [() => page.keyboard.press("ControlOrMeta+Enter"), () => page.keyboard.press("ControlOrMeta+Enter"), () => ask.click()]) {
      await press();
      await isOpen(true);
      await part.locator("summary").first().click();
      await isOpen(false);
    }
    await page.close();
  });

  await t.test("a note that asks for another hour stays in sight, also when they had said yes to the first one", async () => {
    const [mine, theirs] = ["Saltmarsh", "Kestrel Maps"].map(applicationOf);
    for (const { row } of [mine, theirs]) setStatus(row, "Interview");
    const on = localToday(new Date(Date.now() + 3 * 86_400_000));
    const call = (at) => ({ on, at, starts: new Date(`${on}T${at}`).toISOString(), minutes: null, link: null, round: null, round_name: null, with: [], notes: [], says: [] });
    putIn("Kestrel Maps", { interview_on: on, interview: call("11:00"), messages: [], replies: [] });
    putIn("Saltmarsh", { interview_on: on, interview: call("11:30"), replies: [{ ...REPLY, at: ago(48), kept: ago(48), text: "Can we talk at 11:30?", kind: "interview", interview: call("11:30") }], messages: [{ purpose: "reply", moves: true, subject: "Our call", body: "I am taken at 11:30. Could we do Thursday at 10:00?", doubts: [], at: ago(0), logged: 1 }] });
    fs.writeFileSync(path.join(root, "data", "follow-ups.md"), `# Follow-ups\n\n| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 99 | ${mine.row} | ${localToday(new Date(Date.now() - 86_400_000))} | Saltmarsh | AI Engineer | Email |  | Your reply |\n`);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL(`/applications/${mine.n}`, url).href, { waitUntil: "networkidle" });
    assert.equal(await page.getByRole("textbox").filter({ hasText: "I am taken at 11:30" }).count(), 1);
    await page.close();
  });

  await t.test("an offer in writing does not promise a reply that I do not write yet", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const names = [];
    for (const text of ["We offer you ₹42,00,000 a year. The letter is attached.", "We would love to have you. The offer letter follows next week."]) {
      putIn("Orrery Science", { replies: [{ ...REPLY, at: ago(1), kept: null, text, kind: "offer", status: "Offer" }] });
      await page.goto(new URL(`/applications/${applicationOf("Orrery Science").n}`, url).href, { waitUntil: "networkidle" });
      names.push(await page.getByRole("button", { name: /^Save it/ }).textContent());
    }
    assert.deepEqual(names, ["Save it", "Save it and see my reply"]);
    await page.close();
  });

  await t.test("a test that comes after an offer they only talked about leaves the note that asks for the letter in its place, and has the one green button", async () => {
    const { n, row } = applicationOf("Quillstack");
    setStatus(row, "Offer");
    const replies = [
      { ...REPLY, at: ago(2), kept: ago(2), text: "Before we send the paper, please do this small task.", kind: "test", test: { what: "A small task", on: null } },
      { ...REPLY, at: ago(30), kept: ago(30), text: "They want me. The letter comes next week.", call: true, kind: "offer", status: "Offer" },
    ];
    putIn("Quillstack", { offer: undefined, messages: [], replies });
    await addTest(n, { what: "A small task", hand_in: null, on: null, at: null, starts: null }, root);
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const green = () => page.locator("main .bg-action:visible").allTextContents();
    await page.goto(new URL(`/applications/${n}`, url).href, { waitUntil: "networkidle" });
    const seen = async (words) => [(await green()).length, await page.getByRole("textbox").filter({ hasText: words }).count(), await page.getByRole("heading", { name: "Ask Quillstack for the offer in writing." }).count(), await page.getByRole("button", { name: "Write it for me" }).count()];
    assert.deepEqual(await seen("Friday"), [1, 0, 1, 1]);
    const [test, offer] = [{ body: "Thank you, I will send it by Friday." }, { body: "Could you send me the offer in writing?", answers: replies[1].at }].map((more) => ({ purpose: "reply", subject: "Your message", doubts: [], at: ago(0), logged: 0, ...more }));
    putIn("Quillstack", { messages: [test] });
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(await seen("Friday"), [1, 1, 1, 1], "my reply about the test stands beside the test, and nowhere else");
    putIn("Quillstack", { messages: [offer] });
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(await seen("in writing?"), [1, 1, 1, 0]);
    await page.getByRole("heading", { name: "Your reply about the test" }).waitFor({ state: "detached", timeout: 2_000 });
    const asked = async () => [await page.getByRole("button", { name: "I sent it", exact: true }).count(), await page.getByRole("button", { name: "I did it", exact: true }).count(), await page.getByRole("heading", { name: "Check your work before you send it" }).count()];
    assert.deepEqual(await asked(), [2, 0, 1], "the letter and the test");
    putIn("Quillstack", { test: { ...JSON.parse(fs.readFileSync(kitOf("Quillstack"), "utf8")).test, hand_in: "online" } });
    await page.reload({ waitUntil: "networkidle" });
    assert.deepEqual(await asked(), [1, 1, 0], "on a test site nothing is sent, and I have nothing to check");
    await page.close();
  });

  await t.test("they connect their Gmail with one press here and one at Claude, and the rest goes by itself", async () => {
    const [program, connected] = [path.join(root, "bin", "claude"), path.join(root, "bin", "connected")];
    const before = fs.readFileSync(program, "utf8");
    fs.writeFileSync(program, before.replace('case "$1" in', `case "$1" in\n  mcp) [ -f "${connected}" ] && echo "  Status: ✔ Connected" ;;`));
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route(({ hostname }) => hostname === "claude.ai", (route) => route.fulfill({ contentType: "text/html", body: "Connect" }));
    const page = await context.newPage();
    await page.goto(new URL("/settings#email", url).href, { waitUntil: "networkidle" });
    const [theirs] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Connect Gmail" }).click()]);
    assert.match(theirs.url(), /^https:\/\/claude\.ai\/customize\/connectors/);
    await page.getByText("I begin as soon as it is connected.").waitFor();
    assert.equal(fs.existsSync(path.join(root, "data", "gmail.json")), false, "and nothing is on before they said yes there");
    fs.writeFileSync(connected, "");
    await page.getByRole("button", { name: "Stop looking there" }).waitFor({ timeout: 20_000 });
    assert.ok(JSON.parse(fs.readFileSync(path.join(root, "data", "gmail.json"), "utf8")).on);
    await page.getByRole("button", { name: "Stop looking there" }).click();
    // Claude has it still, so the next time there is nothing to do at Claude.
    await page.getByRole("button", { name: "Look in my Gmail" }).waitFor();
    fs.rmSync(connected);
    fs.writeFileSync(program, before);
    await context.close();
  });
});
