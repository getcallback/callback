// The website in a real browser, with the headers it has online: it fits every screen, asks no other site for anything, and what can be tried on it works.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { browserLaunchOptions } from '../engine/lib/browser-launch.mjs';
import { toolRequired } from './required-tools.mjs';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
/** What the server gives, by its address. */
const FILES = new Map(readdirSync(SITE, { recursive: true }).map((name) => [name.replaceAll(path.sep, '/'), path.join(SITE, name)]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
const [{ headers }] = JSON.parse(readFileSync(path.join(SITE, 'vercel.json'), 'utf8')).headers;

const browser = await chromium.launch(browserLaunchOptions({ headless: true }, { localContentOnly: true })).catch(() => null);
const skip = !browser && !toolRequired('browser') && 'Chromium is not installed';

test('the website in a browser', { skip }, async (t) => {
  const wrong = [];
  const sent = []; // each file that was asked for, with its size on the way: Vercel packs what is text
  const server = createServer(({ url }, answer) => {
    const name = url.split('?')[0].slice(1) || 'index.html';
    for (const { key, value } of headers) answer.setHeader(key, value);
    let file = null;
    try { file = readFileSync(FILES.get(name)); } catch { wrong.push(`${name} is not there`); }
    sent.push({ name, size: (file && /html|css|js$|svg/.test(name) ? gzipSync(file) : file)?.length ?? 0 });
    answer.writeHead(file ? 200 : 404, { 'content-type': TYPES[path.extname(name)] ?? 'text/plain' }).end(file ?? '');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const HOME = `http://127.0.0.1:${server.address().port}/`;
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });

  const visit = async (options, before = () => {}, at = HOME) => {
    const page = await (await browser.newContext(options)).newPage();
    page.on('console', (said) => said.type() === 'error' && wrong.push(said.text())); // also what the content policy refuses
    page.on('pageerror', (error) => wrong.push(error.message));
    page.on('request', (asked) => asked.url().startsWith(HOME) || wrong.push(asked.url()));
    await before(page);
    await page.goto(at);
    return page;
  };
  const DESK = { viewport: { width: 1280, height: 720 } };
  const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

  await t.test('nothing is wider than the screen, also with letters twice as large', async () => {
    for (const at of [HOME, `${HOME}404.html`]) {
      const page = await visit({ viewport: { width: 320, height: 640 } }, undefined, at);
      await page.evaluate(() => { for (const more of document.querySelectorAll('details')) more.open = true; });
      for (const letters of [16, 32]) {
        await (await page.context().newCDPSession(page)).send('Page.setFontSizes', { fontSizes: { standard: letters } });
        for (const width of [320, 360, 390, 599, 600, 720, 820, 1024, 1100, 1280, 1599, 1600, 1920, 2240, 2560, 3440]) {
          await page.setViewportSize({ width, height: 800 });
          const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((part) => !part.closest('.sr, .live-stage') && part.getBoundingClientRect().right > innerWidth + 1).map((part) => `${part.tagName}.${part.className}`));
          assert.deepEqual([wide, await page.evaluate(() => document.documentElement.scrollWidth)], [[], width], `${at} ${width} px, letters of ${letters} px`);
        }
      }
    }
  });

  await t.test('a finger gets the button that sends the page on, a mouse the line, also when the page is made four times as large', async () => {
    const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.way code, .way button, .way .button')].filter((part) => part.checkVisibility()).map((part) => part.tagName));
    const phone = await visit(PHONE);
    assert.deepEqual(await shown(phone), ['A']);
    await phone.locator('.way summary').click();
    assert.deepEqual(await shown(phone), ['A', 'CODE', 'CODE'], 'the line itself is folded under it');
    assert.deepEqual(await shown(await visit({ viewport: { width: 320, height: 256 } })), ['CODE', 'BUTTON']);
    const plain = await visit({ ...DESK, javaScriptEnabled: false });
    await plain.getByText('Windows', { exact: true }).first().click();
    assert.deepEqual(await shown(plain), ['CODE'], 'without the script one press still changes the line');
    assert.match(await plain.locator('.way code:visible').textContent(), /install\.ps1/);
  });

  await t.test('a phone loads less than 150 KB before somebody moves, and less than 45 KB of it is script', async () => {
    sent.length = 0;
    await (await visit(PHONE)).waitForLoadState('networkidle');
    const sum = sent.reduce((all, { size }) => all + size, 0);
    const script = sent.filter(({ name }) => /js$/.test(name)).reduce((all, { size }) => all + size, 0);
    assert.ok(sum < 150_000 && script < 45_000, `${sum}, ${script}: ${sent.map(({ name }) => name)}`);
  });

  await t.test('each computer has its own line first, and the buttons copy it, or pass the page on where a phone can do that', async () => {
    const as = (platform, share) => (page) => page.addInitScript(([name, can]) => {
      window.sent = [];
      const set = (key, value) => Object.defineProperty(navigator, key, { value, configurable: true });
      set('platform', name);
      set('clipboard', { writeText: async (words) => { window.sent.push(words); } });
      set('share', can ? async ({ url, text }) => { window.sent.push(text ? `${text} ${url}` : url); } : undefined);
    }, [platform, share]);
    for (const [platform, last] of [['MacIntel', 'install.sh | sh'], ['Win32', 'install.ps1 | iex'], ['Linux x86_64', 'install.sh | sh']]) {
      const page = await visit(DESK, as(platform));
      await page.clock.install();
      await page.locator('.way [data-copy]:visible').click();
      assert.ok((await page.evaluate(() => window.sent[0])).endsWith(last), platform);
      assert.equal(await page.locator('.way [data-copy]:visible').textContent(), 'Copied');
      await page.locator('.way [data-copy]:visible').click();
      await page.clock.runFor(3000);
      assert.equal(await page.locator('.way [data-copy]:visible').textContent(), 'Copy', 'also after two quick presses');
      await page.context().close();
    }
    for (const share of [false, true]) {
      const page = await visit(PHONE, as('iPhone', share), `${HOME}?from=mail#cv`);
      const [link, friend] = ['.way [data-link]', '[data-friend]'].map((which) => page.locator(which));
      assert.equal(await link.getAttribute('href'), 'mailto:?subject=Callback&body=https%3A%2F%2Fgetcallback.xyz%2F', 'an email to nobody yet');
      if (share) await link.click();
      await friend.click();
      const said = await page.evaluate(() => window.sent);
      if (share) assert.equal(said.shift(), HOME, 'without what stood behind the address');
      assert.match(said[0], /^This is an app .+ https?:\S+$/s);
      await page.context().close();
    }
  });

  await t.test('three wishes sort twenty-four posts, with the keys alone too, and nothing jumps', async () => {
    const page = await visit(DESK);
    const [count, list] = [page.locator('.count'), page.locator('.posts')];
    const height = () => list.evaluate((part) => part.offsetHeight);
    const before = [await count.textContent(), await height()];
    assert.equal(await list.innerText(), await (await visit({ ...DESK, javaScriptEnabled: false })).locator('.posts').innerText(), 'the script finds them as they are, so nothing moves by itself');
    await page.locator('[name="home"]:checked').focus();
    await page.keyboard.press('ArrowRight');
    assert.match(await list.locator('li').first().textContent(), /Remote|London/);
    assert.equal(await page.locator('.wish output').textContent(), '£70,000');
    assert.equal(await list.locator('.gone', { hasText: 'Quillstack' }).locator('.why').textContent(), 'In Bengaluru, and you live in London');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    assert.equal(await list.locator('li:not(.gone)', { hasText: 'Remote' }).count(), 0);
    await page.keyboard.press('Tab');
    await page.keyboard.press('End');
    assert.equal(await count.textContent(), 'None of them is worth a closer look. Ask for a little less, and I look again.');
    await page.keyboard.press('Home');
    assert.match(await count.textContent(), /^3 of 24/);
    assert.equal(await page.getByRole('slider', { name: 'The least you would take' }).getAttribute('aria-valuetext'), '£30,000');
    await page.reload();
    assert.deepEqual([await count.textContent(), await height()], before);
    await page.locator('.choice label', { hasText: 'London' }).click();
    await page.goto(`${HOME}404.html`);
    await page.goBack();
    await page.waitForLoadState();
    const chosen = await page.evaluate(() => [document.querySelector('[name="home"]:checked').value, document.querySelector('.wish output').textContent]);
    assert.ok([['bengaluru', '₹42 lakh'].join(), ['london', '£70,000'].join()].includes(chosen.join()), `${chosen}: the browser puts the city back after the script has sorted the posts`);
    const phone = await visit(PHONE);
    assert.equal(await phone.locator('.posts li:visible').count(), 9, 'those that stay, and two of those that go');
    await phone.getByRole('button', { name: 'Show the others' }).click();
    assert.equal(await phone.locator('.posts li:visible').count(), 24);
  });

  await t.test('what matters most puts another job first, with the keys alone too, and nothing jumps', async () => {
    for (const options of [DESK, { ...PHONE, viewport: { width: 430, height: 844 } }, { ...DESK, reducedMotion: 'reduce' }]) { // at 430 px the sentences of one job have two rows or three
      const page = await visit(options);
      const ranks = page.locator('.ranks');
      const seen = () => ranks.evaluate((part) => [...part.children].map((job) => [job.querySelector('h3').textContent, ...[...job.querySelectorAll('.says p')].filter((line) => line.checkVisibility({ visibilityProperty: true })).map((line) => line.textContent)]));
      const height = () => ranks.evaluate((part) => part.offsetHeight);
      const before = [await seen(), await height()];
      if (options === DESK) assert.equal(await ranks.innerText(), await (await visit({ ...DESK, javaScriptEnabled: false })).locator('.ranks').innerText(), 'the script finds them as they are');
      await page.locator('[name="most"]:checked').focus();
      for (const first of ['Hollis Voice', 'Quillstack', 'Mosslight', 'Lumen Labs']) {
        await page.keyboard.press('ArrowRight');
        const now = await seen();
        assert.ok(now[0][0].includes(first) && now.every(({ length }) => length === 2), `${first}: ${now}`);
        assert.equal(await page.locator('#said').textContent(), `First now: ${now[0][0]}`);
        assert.equal(await height(), before[1], first);
      }
      assert.deepEqual(await seen(), before[0]);
      await page.context().close();
    }
  });

  await t.test('a number, a tool and a team that are not in the history are marked and asked about, and their yes is enough', async () => {
    const page = await visit(DESK);
    const [field, verdict, yes] = ['#line', '#verdict', '#vouch'].map((id) => page.locator(id));
    const height = () => page.locator('#true .proof').evaluate((part) => part.offsetHeight);
    const before = [await verdict.innerText(), await height()];
    for (const [name, claim] of [['Say 90%', '90%'], ['Add Kafka', 'Kafka'], ['Lead a team', 'Led a team']]) {
      await page.getByRole('button', { name, exact: true }).click();
      assert.equal(await page.locator('.behind mark').textContent(), claim);
      assert.match(await verdict.locator('b').textContent(), new RegExp(`^“${claim}” .+ Is it true\\?$`));
      assert.deepEqual([await yes.isVisible(), await height()], [true, before[1]]);
    }
    await yes.press('Enter');
    assert.equal(await verdict.locator('b').textContent(), 'It stays.');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'line', 'the keyboard is not lost on a button that is gone');
    await field.fill('Read <b>7,000</b> pages');
    assert.equal(await page.locator('.behind mark').textContent(), '7,000', 'what somebody writes is shown as they wrote it');
    await page.getByRole('button', { name: 'Tell the truth' }).click();
    assert.deepEqual([await verdict.locator('b').textContent(), await yes.isVisible(), await height()], ['It stays.', false, before[1]]);
    await page.getByRole('button', { name: 'Say 90%' }).click();
    assert.deepEqual([await verdict.innerText(), await height()], before);
  });

  await t.test('somebody who only scrolls sees a line that goes back, with script and without', async () => {
    const shown = async (page) => [await page.locator('.behind').textContent().then((text) => text.trim()), await page.locator('.behind mark').textContent(), await page.locator('#verdict').innerText()];
    const [plain, ready] = [await shown(await visit({ ...DESK, javaScriptEnabled: false })), await shown(await visit(DESK))];
    assert.deepEqual(ready, plain);
    assert.equal(plain[1], '90%');
  });

  await t.test('the CV puts first what each job asks for, stays one page, and each line keeps the rule for lines', async () => {
    const shape = (sheet) => sheet.evaluate((part) => [(part.offsetHeight / part.offsetWidth).toFixed(2), part.scrollHeight <= part.offsetHeight]);
    // At most two rows, and a second one that is begun is used at least to half.
    const bad = (sheet) => sheet.evaluate((part) => [...part.querySelectorAll('li')].filter((line) => line.offsetHeight).filter((line) => {
      const range = document.createRange();
      range.selectNodeContents(line);
      const rows = [];
      for (const { left, right, bottom } of range.getClientRects()) {
        const row = rows.find((one) => Math.abs(one.bottom - bottom) < 4);
        if (row) row.right = Math.max(row.right, right); else rows.push({ left, right, bottom });
      }
      return rows.length > 2 || (rows.length === 2 && (rows[1].right - rows[1].left) * 2 < line.getBoundingClientRect().right - rows[1].left);
    }).map((line) => line.textContent));
    for (const width of [1920, 1280, 820, 390, 320]) {
      const page = await visit({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      const sheet = page.locator('.sheet');
      const first = sheet.locator('li:visible').first();
      assert.match(await first.textContent(), /^Cut wrong answers/);
      assert.deepEqual([await shape(sheet), await bad(sheet)], [['1.41', true], []], `${width}`);
      await page.locator('[name="page"]:checked').focus();
      await page.keyboard.press('ArrowDown');
      assert.match(await first.textContent(), /^Built the assistant/);
      assert.match(await sheet.locator('.as').innerText(), /scanned documents/);
      assert.deepEqual([await shape(sheet), await bad(sheet)], [['1.41', true], []], `${width}`);
      await page.context().close();
    }
  });

  await t.test('on a computer the paper stays while the two jobs go by, and all of it can be seen', async () => {
    const page = await visit({ ...DESK, reducedMotion: 'reduce' });
    const [part, desk] = [page.locator('#page'), page.locator('.desk')];
    const to = (pixels) => part.evaluate((one, more) => scrollTo(0, one.getBoundingClientRect().top + scrollY + more), pixels);
    const turned = (job) => page.waitForFunction((name) => (document.getElementById('page').dataset.page ?? 'search') === name, job);
    // It turns when the second job passes the middle of the window, and never before all of the paper is there.
    const middle = await page.evaluate(() => { const [part, second] = [document.getElementById('page'), document.querySelectorAll('.job')[1]].map((one) => one.getBoundingClientRect().top); return second - part - innerHeight / 2; });
    await to(middle - 20);
    await turned('search');
    await to(middle + 20);
    await turned('papers');
    const { y, height } = await desk.boundingBox();
    assert.ok(y >= 0 && y + height <= DESK.viewport.height, `${y} ${height}`);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await to(-500); // a jump back to above it, as with a key
    await turned('search');
  });

  await t.test('the lines glide to their place also when the script runs before the style sheet is there, as Safari does it at times', async () => {
    const page = await visit(DESK, (one) => one.addInitScript(() => {
      const { getPropertyValue } = CSSStyleDeclaration.prototype;
      CSSStyleDeclaration.prototype.getPropertyValue = function (name) { return document.readyState === 'complete' ? getPropertyValue.call(this, name) : ''; };
    }));
    const curves = await page.evaluate(() => {
      document.querySelector('[name="page"]:not(:checked)').click();
      return document.getAnimations().map(({ effect }) => effect.getTiming().easing).filter((curve) => curve.startsWith('linear('));
    });
    assert.ok(curves.length > 0, 'with the spring of the style sheet');
    await page.context().close();
  });

  await t.test('her day goes by with the keys and with a press on an hour, one moment at a time, and nothing jumps', async () => {
    for (const options of [DESK, PHONE]) {
      const page = await visit(options);
      const line = page.getByRole('slider', { name: 'The time of day' });
      const seen = () => page.locator('.moments li').evaluateAll((all) => all.filter((one) => one.checkVisibility({ visibilityProperty: true })).map((one) => one.querySelector('h3').textContent));
      const height = () => page.locator('.moments').evaluate((part) => part.offsetHeight);
      const before = await height();
      assert.deepEqual(await seen(), ['12:10 pm Redthread Legal has written']);
      await line.focus();
      await page.keyboard.press('ArrowRight');
      assert.deepEqual([await seen(), await line.getAttribute('aria-valuetext')], [['3 pm Her call is in an hour'], '3 pm, Her call is in an hour']);
      await page.keyboard.press('End');
      assert.deepEqual([await seen(), await height()], [['9 pm I am quiet until 8'], before]);
      await page.locator('.hours span').first().click();
      assert.deepEqual([await seen(), await line.inputValue(), await height()], [['7 am I look for new jobs'], '0', before]);
      await page.context().close();
    }
    const plain = await visit({ ...DESK, javaScriptEnabled: false });
    assert.deepEqual([await plain.locator('.moments li').evaluateAll((all) => all.filter((one) => one.checkVisibility({ visibilityProperty: true })).length), await plain.locator('.hours').isVisible()], [6, false], 'without a script the whole day can be read');
  });

  await t.test('only they press Submit, and asking me to do it does nothing', async () => {
    const page = await visit(DESK);
    const [submit, please, answer] = ['#submit', '#please', '#answer'].map((id) => page.locator(id));
    const height = () => page.locator('.never').evaluate((part) => part.offsetHeight);
    const [before, start] = [await height(), await answer.textContent()];
    for (const says of [/^No\. That is the one thing I never do\.$/, /^Still no\./]) {
      await please.click();
      assert.equal(await submit.textContent(), 'Submit application');
      assert.match(await answer.textContent(), says);
    }
    await submit.press('Enter');
    assert.equal(await submit.textContent(), 'Submitted');
    assert.match(await answer.textContent(), /^That was you, not me\./);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'please', 'the keyboard is not lost on a button that is off');
    await please.press('Enter');
    assert.deepEqual([await submit.textContent(), await answer.textContent(), await height()], ['Submit application', start, before]);
    assert.equal(page.url(), HOME);
  });

  assert.deepEqual(wrong, []);
});
