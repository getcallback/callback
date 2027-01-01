// Every page at every size of window, right before and after each step at which something changes (globals.css, docs/DESIGN.md):
// nothing is too wide, lines are easy to read, what is pressed is large enough, and what matters is in view.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { liveServerSkip, openBrowser } from "../helpers/live-server.mjs";
import { startPractice } from "../../../agent/interview.mjs";

const [url, root] = [process.env.SIZES_TEST_URL, process.env.SIZES_TEST_ROOT];

/** Width, height, and whether it is a finger that presses. */
const SIZES = [[320, 256], [320, 568, true], [390, 844, true], [639, 900, true], [640, 860], [667, 375, true], [760, 900], [947, 900], [948, 900], [1107, 860], [1280, 720], [1320, 860], [1703, 1000], [1920, 1080]];

/** Runs in the page. What is wrong with it at this size. */
function wrong({ finger }) {
  const [W, H] = [innerWidth, innerHeight];
  const found = [];
  const words = (el) => `"${(el.getAttribute("aria-label") || el.innerText || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50)}"`;
  const all = [...document.body.querySelectorAll("*")].filter((el) => !el.closest("script, style, template, iframe, svg *, .sr-only, [class*='sr-only']") && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
  const inside = (el, what) => { for (let at = el.parentElement; at; at = at.parentElement) if (what.test(getComputedStyle(at).overflowX)) return true; };

  if (document.documentElement.scrollWidth > W) found.push(`${document.documentElement.scrollWidth - W}px too wide`);
  for (const el of all) {
    const box = el.getBoundingClientRect();
    if (box.width > 1 && box.height > 1 && (box.right > W + 1 || box.left < -1) && !inside(el, /auto|scroll|hidden|clip/)) found.push(`outside the window: ${words(el)}`);
    if (el.matches("button, a, select") && getComputedStyle(el).display !== "inline" && getComputedStyle(el).overflowX === "visible" && el.clientWidth && el.scrollWidth > el.clientWidth + 2) found.push(`its words run out of it: ${words(el)}`);
  }

  // How many letters stand in a line, on average over the lines of a text, last one left out.
  for (const el of all) {
    if (getComputedStyle(el).display === "inline" || el.closest(".code, pre, select, textarea, table, nav, aside[aria-label=Menu]") || ![...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) continue;
    const text = el.innerText.trim();
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = new Map();
    for (const { top, height, left, right, width } of range.getClientRects()) {
      if (width < 1) continue;
      const key = [...lines.keys()].find((at) => Math.abs(at - top) < height * 0.6) ?? top;
      const [from, to] = lines.get(key) ?? [left, right];
      lines.set(key, [Math.min(from, left), Math.max(to, right)]);
    }
    const widths = [...lines.values()].map(([from, to]) => to - from);
    const letters = Math.round((text.length * Math.max(...widths)) / widths.reduce((sum, width) => sum + width, 0));
    if (widths.length > 1 && letters > 80) found.push(`${letters} letters in a line: ${words(el)}`);
    if (widths.length > 3 && letters < 26 && W >= 360) found.push(`only ${letters} letters in a line: ${words(el)}`);
  }

  for (const el of all) {
    if (!el.matches("a[href], button, select, input:not([type=hidden]), textarea, summary") || el.disabled || el.closest(".sr-only") || el.matches(".sr-only")) continue;
    const box = (el.matches("[type=checkbox], [type=radio]") && el.closest("label") ? el.closest("label") : el).getBoundingClientRect();
    const amongWords = getComputedStyle(el).display === "inline" && [...el.parentElement.childNodes].some((node) => node.nodeType === 3 && node.data.trim().length > 3);
    if (box.width > 1 && !amongWords && box.height < (finger ? 44 : 20) - 0.6) found.push(`${Math.round(box.height)}px high: ${words(el)}`);
  }

  const held = all.filter((el) => /sticky|fixed/.test(getComputedStyle(el).position) && !el.matches("aside")).map((el) => el.getBoundingClientRect()).filter((box) => box.height > 8 && box.height < H * 0.8 && box.top < H && box.bottom > H * 0.6 && box.width > W * 0.3);
  const foot = held.length ? (H - Math.min(...held.map((box) => box.top))) / H : 0;
  if (foot > 1 / 3) found.push(`what stays at the foot takes ${Math.round(foot * 100)}% of the height`);

  const page = document.getElementById("main-content");
  const row = page.querySelector("[data-row]");
  if (row && row.closest(".flex-col")) {
    const both = row.checkVisibility() && [...page.querySelectorAll("article, h2[tabindex]")].some((el) => el.checkVisibility() && !el.contains(row));
    const room = page.clientWidth >= 54 * parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (both && !room) found.push("a list and what it opens, with no room for both");
  }
  return [...new Set(found)];
}

/** Runs in the page, with all that opens open. Words that are there and cannot be seen. A row of a list may be cut, because it opens beside the list. */
function cut() {
  const shown = [...document.querySelectorAll("main *")].filter((el) => el.innerText?.trim() && el.clientWidth > 1 && !el.closest("[data-row], [data-may-cut], [inert], [aria-hidden=true], [class*=sr-only], button, select, textarea, input, iframe"));
  return [...new Set(shown.filter((el) => { const { overflowX, overflowY } = getComputedStyle(el); return (/hidden|clip/.test(overflowX) && el.scrollWidth > el.clientWidth + 1) || (/hidden|clip/.test(overflowY) && el.scrollHeight > el.clientHeight + 2); }).map((el) => `its words are cut: "${el.innerText.trim().replace(/\s+/g, " ").slice(0, 60)}"`))];
}

test("every page at every size", { skip: liveServerSkip("SIZES_TEST_URL", "SIZES_TEST_ROOT"), timeout: 600_000 }, async (t) => {
  const browser = await openBrowser();
  t.after(() => browser.close());

  const applications = fs.readdirSync(path.join(root, "data", "applications")).map((file) => parseInt(file, 10)).filter(Boolean);
  const code = startPractice({ round: "dsa", track: "backend" }, root).id;
  const talk = startPractice({ round: "manager", track: "backend" }, root).id;
  const first = await browser.newPage();
  await first.goto(new URL("/jobs", url).href, { waitUntil: "load" });
  const job = await first.locator('a[href*="?job="]').first().getAttribute("href");
  const known = await first.locator('a[href*="?job="]', { hasText: "Quillstack" }).first().getAttribute("href"); // they know two people there, and have an application
  await first.goto(new URL("/companies", url).href, { waitUntil: "load" });
  const company = await first.locator('a[href*="?company="]').first().getAttribute("href");
  const applied = await first.locator('a[href*="?company="]', { hasText: "Quillstack" }).first().getAttribute("href");
  await first.close();
  const pages = ["/", "/jobs", job, known, "/jobs/links", "/companies", company, applied, "/applications", "/applications/call", "/applications/messages", ...applications.map((n) => `/applications/${n}`), `/applications/${applications[0]}/cv`,
    "/interviews", "/interviews?open=round-dsa", "/interviews?view=stories", `/interviews/${code}`, `/interviews/${talk}`, "/you", "/you/cv", "/you/work", "/you/talk", "/settings", "/start", "/activity"];

  const goTo = async (page, address) => {
    await page.goto(new URL(address, url).href, { waitUntil: "load" });
    await page.locator("h1").first().waitFor({ state: "attached", timeout: 15_000 });
    await page.locator(".skeleton").first().waitFor({ state: "detached", timeout: 3_000 }).catch(() => {}); // what waits for Claude keeps its shape, because there is none here
  };

  await t.test("nothing is too wide, too long, too small or in the way", { timeout: 480_000 }, async () => {
    const bad = new Map();
    const queue = pages.flatMap((address) => [[address, true], [address, false]]);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [address, finger] = next;
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: finger, isMobile: finger, reducedMotion: "reduce" });
        const page = await context.newPage();
        await goTo(page, address);
        for (const [width, height, touch = false] of SIZES) {
          if (touch !== finger) continue;
          await page.setViewportSize({ width, height });
          await page.evaluate(() => new Promise((done) => { scrollTo(0, 0); requestAnimationFrame(() => requestAnimationFrame(done)); }));
          await page.evaluate(() => { const all = [...document.querySelectorAll("details:not([open])")]; for (const one of all) one.open = true; window.closeAgain = () => all.forEach((one) => { one.open = false; }); });
          const hidden = await page.evaluate(cut);
          await page.evaluate(() => window.closeAgain());
          for (const problem of [...hidden, ...await page.evaluate(wrong, { finger })]) bad.set(`${address}: ${problem}`, [...(bad.get(`${address}: ${problem}`) ?? []), `${width}x${height}`]);
        }
        await context.close();
      }
    }));
    assert.deepEqual([...bad].map(([problem, sizes]) => `${problem} (${sizes.join(", ")})`).sort(), []);
  });

  await t.test("a wider window never makes the text narrower than 55 letters", async () => {
    const page = await browser.newPage({ viewport: { width: 600, height: 900 } });
    await goTo(page, job);
    const lines = [];
    for (let width = 600; width <= 1920; width += 24) {
      await page.setViewportSize({ width, height: 900 });
      const letters = await page.evaluate(() => { const [text] = [...document.querySelectorAll("article p")].filter((el) => el.checkVisibility()).sort((a, b) => b.innerText.length - a.innerText.length); return Math.round(text.getBoundingClientRect().width / (parseFloat(getComputedStyle(text).fontSize) * 0.47)); });
      if (letters < 55) lines.push(`${width}: ${letters}`);
    }
    assert.deepEqual(lines, []);
    await page.close();
  });

  await t.test("what somebody reads stays in view when a pane goes and comes back", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
    await goTo(page, job);
    const heading = page.getByRole("heading", { name: "What you have" });
    await heading.evaluate((el) => el.scrollIntoView({ block: "start" })); // just under the lines of the score, which are folded away
    await page.waitForTimeout(250);
    for (const width of [700, 1440, 390, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.waitForTimeout(250);
      const top = await heading.evaluate((el) => el.getBoundingClientRect().top);
      assert.ok(top > -2 && top < 200, `at ${width} it is at ${Math.round(top)}`);
    }
    await page.close();
  });

  await t.test("the help for a line of the CV is in view beside it at every width, and so is the line", async () => {
    for (const [width, height, finger] of [[390, 844, true], [667, 375, true], [700, 860], [1100, 860], [1320, 860]]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: Boolean(finger), isMobile: Boolean(finger), reducedMotion: "reduce" });
      const page = await context.newPage();
      await goTo(page, "/you/cv");
      const line = page.frameLocator("iframe").locator('[data-path="experience.1.bullets.2"]');
      await (finger ? line.tap() : line.click());
      const help = page.getByRole("button", { name: "Stronger" });
      await help.waitFor({ timeout: 5_000 });
      await page.waitForTimeout(300);
      /** Whether the middle of it is what they see there. The paper is a document of its own, drawn larger or smaller. */
      const seen = (el) => {
        const box = el.getBoundingClientRect();
        const frame = el.ownerDocument.defaultView.frameElement;
        if (!frame) return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
        const paper = frame.getBoundingClientRect();
        const by = paper.width / frame.offsetWidth;
        return Boolean(top.document.elementFromPoint(paper.x + (box.x + box.width / 2) * by, paper.y + (box.y + box.height / 2) * by)?.closest("[data-sheet]"));
      };
      assert.deepEqual([await help.evaluate(seen), await line.evaluate(seen)], [true, true], `${width}x${height}`);
      await context.close();
    }
  });

  await t.test("a date in the CV stands in one line while it is edited, as it does in the PDF", async () => {
    const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
    await goTo(page, "/you/cv");
    const dates = page.frameLocator("iframe").locator(".job-period, .project-badge, .edu-year, .award-meta, .award-meta [data-path]");
    await dates.first().waitFor({ timeout: 10_000 });
    assert.deepEqual(await dates.evaluateAll((all) => all.filter((el) => el.innerText.trim() && !/^(pre|nowrap)$/.test(getComputedStyle(el).whiteSpace)).map((el) => el.innerText)), []);
    await page.close();
  });

  await t.test("a job they read without having picked it is still there when only one pane has room", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
    await goTo(page, "/jobs");
    const title = await page.locator("article h2").first().innerText();
    await page.locator("article").first().hover();
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(250);
    await page.setViewportSize({ width: 700, height: 860 });
    await page.getByRole("heading", { level: 2, name: title }).waitFor({ timeout: 5_000 });
    await page.goBack();
    await page.locator("[data-row]").first().waitFor({ timeout: 5_000 });
    await page.close();
  });
});
