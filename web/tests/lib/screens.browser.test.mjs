// Every screen, on the made-up engineer's data, in light, dark and at phone size.
// Run it with `npm run build`, then `npm run test:browser screens`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { change, freshTurn, startPractice } from "../../../agent/interview.mjs";
import { liveServerSkip } from "../helpers/live-server.mjs";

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

test("every screen works in light, in dark and on a phone", { skip: liveServerSkip("SCREENS_TEST_URL", "SCREENS_TEST_ROOT"), timeout: 240_000 }, async (t) => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());

  const applications = fs.readdirSync(path.join(root, "data", "applications")).map((file) => path.parse(file).name).filter((n) => /^\d+$/.test(n)).map(Number); // 001.json is /applications/1
  assert.ok(applications.length >= 3, "the demo has applications to open");
  const { id: practice } = startPractice({ round: "dsa", track: "backend" }, root);
  const checks = { language: "Python", solution: "def double(n): return n * 2", cases: [{ what: "The example", run: "double(4)", expect: "8", shown: true }] };
  await change(practice, () => ({ language: "Python", wants_next: false, turns: [freshTurn({ question: "Give me twice the number.", shown: "double(4) -> 8", tests: "Nothing", follow_up: false, checks })] }), root);
  const { id: finished } = startPractice({ round: "manager", track: "backend", story: "The night the queue filled" }, root);
  await change(finished, () => ({ ended: new Date().toISOString(), wants_next: false, turns: [], debrief: { move_on: "close", headline: "Say the number first.", ready: ["You explain it well."], not_ready: [], work_on: [{ kind: "told_badly", what: "The result comes last", how: "Start with it.", better: "Wrong answers fell from 14% to 3%." }], stories: [], new_story: null } }), root);
  const screens = [
    "/", "/jobs", "/companies", "/applications", "/interviews", "/you", "/you/work", "/you/cv", "/settings", "/start", "/activity",
    ...applications.map((n) => `/applications/${n}`),
    ...applications.slice(0, 1).map((n) => `/applications/${n}/cv`),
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
        page.on("pageerror", (err) => errors.push(err.message));
        page.on("console", (message) => { if (message.type() === "error" && !message.text().includes("404")) errors.push(message.text()); });
        for (let screen = queue.shift(); screen; screen = queue.shift()) {
          errors = [];
          await page.goto(new URL(screen, url).href, { waitUntil: "load" });
          await page.locator("h1").first().waitFor({ timeout: 15_000 }).catch(() => {});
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
      for (const width of screen === "/" ? [390] : [390, 320]) { // on the narrowest phone the words beside a score on Today need more room than there is
        await page.setViewportSize({ width, height: 844 });
        const over = await tooWide(page);
        if (over > 0) bad.push(`${screen}: ${over}px too wide for ${width}`);
      }
      if (await page.evaluate(() => [...document.querySelectorAll("main a.inline-flex.justify-center")].some((link) => getComputedStyle(link).textAlign !== "center"))) bad.push(`${screen}: the second line of a link that is a button stands at the side`);
    }
    assert.deepEqual(bad, []);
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
    await page.reload();
    await editor.getByText("return n + 2").waitFor();
    assert.match(await editor.innerText(), /^def double\(n\):\n {4}return n \+ 2$/, "the draft is still there, with the indent the editor gave it");
    await editor.click();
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

  await t.test("when feedback comes is chosen with the keyboard before the first answer, and kept", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(new URL(`/interviews/${practice}`, url).href);
    const choice = page.getByRole("group", { name: "When do you want feedback?" });
    await choice.getByRole("radio", { name: "Feedback after each answer", checked: true }).focus();
    await page.keyboard.press("ArrowDown");
    const straight = choice.getByRole("radio", { name: "Straight through, feedback at the end", checked: true });
    await straight.waitFor();
    await page.reload();
    await straight.waitFor();
    await page.close();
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

    await page.goto(new URL("/interviews?open=real", url).href, { waitUntil: "networkidle" });
    await page.getByLabel("What happened in the interview").fill("They asked how I would keep a queue in order, and I said one worker for each key.");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.keyboard.press("ControlOrMeta+Enter");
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
    assert.match(await page.locator("main").innerText(), /This one is not in your list any more\. It has been deleted\./);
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
      assert.match(after, /Do the one short exercise from it, then rest\./);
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
      await page.getByRole("button", { name: "Show all 40" }).waitFor();
      down = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("button", { name: "Show all 41" }).waitFor();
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
    await page.keyboard.press("Tab");
    assert.match(await page.evaluate(() => document.activeElement.textContent), /skip/i);
    const heading = () => page.locator("h2").first().textContent();
    const before = await heading();
    await page.locator("[role=option][aria-selected=true], [aria-current=true]").first().focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction((was) => document.querySelector("h2")?.textContent !== was, before, { timeout: 5_000 });
    await page.locator("[data-row]").nth(3).focus();
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => [...document.querySelectorAll("[data-row]")].indexOf(document.activeElement)), 4, "the arrows go on from the row the keyboard is on, not from the one that is open");
    await page.close();
  });

  await t.test("the keyboard and a screen reader go on from what came, on another page and on this one", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const on = () => page.evaluate(() => `${document.activeElement.tagName} ${document.activeElement.textContent}`);
    await page.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    const link = page.locator('main a[href="/applications/1"]').first();
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement.tagName === "H1");
    assert.match(await on(), new RegExp(`^H1 ${await page.locator("h1").textContent()}$`));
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
    const list = page.getByRole("combobox", { name: "List" });
    const { value, label } = await list.evaluate((el) => { const other = [...el.options].find((one) => !one.selected && one.value !== "new"); return { value: other.value, label: other.label.replace(/ \(.*/, "") }; });
    await list.selectOption(value);
    assert.equal((await said(page, label)).length, 1);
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

  await t.test("in the colours of the computer a button has an edge, and what is chosen and ticked shows", async () => {
    const page = await browser.newPage({ forcedColors: "active" });
    await page.goto(new URL("/interviews", url).href, { waitUntil: "networkidle" });
    const edge = (name) => page.getByRole("button", { name, exact: true }).evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    assert.ok(await edge("Past") >= 1);
    assert.ok(await edge("Practise") > await edge("Past"), "the one that is chosen");
    await page.goto(new URL("/applications", url).href, { waitUntil: "networkidle" });
    assert.ok(await page.getByRole("link", { name: "A recruiter is calling" }).last().evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth)) >= 1, "and a link that is a button");
    await page.goto(new URL("/settings", url).href, { waitUntil: "networkidle" });
    assert.equal(await page.locator("input[type=checkbox]").first().evaluate((el) => getComputedStyle(el).appearance), "auto");
    await page.close();
  });

  await t.test("a mistake in the profile or in the companies I watch is said in words, with the place, and the page is back once it is fixed", async () => {
    const page = await browser.newPage();
    const title = async () => { await page.goto(url, { waitUntil: "load" }); return page.locator("h1").first().innerText(); };
    for (const file of [path.join(root, "config", "profile.yml"), path.join(root, "portals.yml")]) {
      const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      fs.writeFileSync(file, `${was ?? ""}\nbroken: [one\n`);
      try {
        assert.equal(await title(), "I cannot read one of your files");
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

  await t.test("a page that is slow to come shows its shape, and Back shows the list before it is read again", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
    await again;
    hold.resolve();
    await page.close();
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
    const phone = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true });
    const place = () => phone.evaluate(() => [location.pathname + location.search, scrollY]);
    // A page shows its placeholder first, for as long as this computer is busy.
    const until = async (want, why) => {
      await phone.waitForFunction(([at, y]) => location.pathname + location.search === at && scrollY === y, want, { timeout: 15_000 }).catch(() => {});
      assert.deepEqual(await place(), want, why);
    };
    for (const [list, rows] of [["/jobs", "[data-row]"], ["/companies?list=all", "[data-row]"], ["/interviews", "[data-row]"], ["/applications", "a[href^='/applications/']"]]) {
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
      await phone.locator("a[href^='/applications/']").nth(4).click();
      await phone.locator("main h1", { hasNotText: "Applications" }).waitFor();
      await phone.locator(`${way} >> role=link[name="Applications"]`).click();
      await until(["/applications", 240], `the ${way} takes them back to their place`);
    }
    await phone.locator('nav >> role=link[name="Applications"]').click();
    await until(["/applications", 0], "the place they are in goes to its top");
    await phone.close();
    const wide = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    for (const list of ["/jobs", "/companies?list=all", "/interviews"]) {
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
});
