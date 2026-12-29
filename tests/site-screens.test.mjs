// The website in a real browser: it fits every screen, asks no other site for anything, and gives a phone and a computer each their own way on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { browserLaunchOptions } from '../engine/lib/browser-launch.mjs';
import { toolRequired } from './required-tools.mjs';

const PAGE = new URL('../site/index.html', import.meta.url).href;
const browser = await chromium.launch(browserLaunchOptions({ headless: true }, { localContentOnly: true })).catch(() => null);
const skip = !browser && !toolRequired('browser') && 'Chromium is not installed';

test('the website in a browser', { skip }, async (t) => {
  t.after(() => browser.close());
  const visit = async (options, before = () => {}) => {
    const page = await (await browser.newContext(options)).newPage();
    await before(page);
    await page.goto(PAGE);
    return page;
  };
  const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.pitch code, .pitch button')].filter((part) => part.offsetHeight).map((part) => part.tagName + (part.dataset.link === undefined ? '' : ' link')));

  await t.test('nothing is wider than the screen, also with letters twice as large, and it asks only for its own files', async () => {
    const page = await visit({ viewport: { width: 320, height: 640 } }, (it) => it.on('request', (asked) => assert.ok(asked.url().startsWith('file:') || asked.url().startsWith('data:'), asked.url())));
    await page.locator('summary').click();
    for (const letters of [16, 32]) {
      await (await page.context().newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: letters } });
      for (const width of [320, 390, 600, 744, 820, 1024, 1100, 1280, 1600, 1920, 2560, 3440]) {
        await page.setViewportSize({ width, height: 800 });
        const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((part) => !part.closest('.paper, .sr') && part.getBoundingClientRect().right > innerWidth + 1).map((part) => `${part.tagName}.${part.className}`));
        assert.deepEqual([wide, await page.evaluate(() => document.documentElement.scrollWidth)], [[], width], `${width} px, letters of ${letters} px`);
      }
    }
  });

  await t.test('a finger gets the button that sends the page on, a mouse the line, also when the page is made four times as large', async () => {
    assert.deepEqual(await shown(await visit({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })), ['BUTTON link']);
    assert.deepEqual(await shown(await visit({ viewport: { width: 320, height: 256 } })), ['CODE', 'BUTTON']);
    assert.deepEqual(await shown(await visit({ viewport: { width: 1280, height: 720 }, javaScriptEnabled: false }).then(async (page) => { await page.getByLabel('Windows').first().check({ force: true }); return page; })), ['CODE'], 'without JavaScript one press still changes the line');
  });

  await t.test('the film plays only while it is seen, and not when somebody wants less movement', async () => {
    const asked = async (reducedMotion) => {
      const page = await visit({ viewport: { width: 1280, height: 720 }, reducedMotion }, (it) => it.addInitScript(() => {
        window.played = 0; // this browser cannot play the film itself: it has no H.264
        HTMLMediaElement.prototype.play = async () => { window.played += 1; };
      }));
      await page.waitForTimeout(300);
      const before = await page.evaluate(() => window.played);
      await page.locator('video').scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      return [before, await page.evaluate(() => window.played)];
    };
    assert.deepEqual([await asked('no-preference'), await asked('reduce')], [[0, 1], [0, 0]]);
  });
});
