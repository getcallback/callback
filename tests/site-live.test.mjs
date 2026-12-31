// The window on the website (site/live.html, live.css, live.js): it says what the app says, survives every order of presses, and fits every screen.
// The first moment stands in live.html as well, for a page without a script. After a change in live.js: UPDATE=1 node --test tests/site-live.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { packageSums } from '../agent/ctc.mjs';
import { fitScore, fitWords } from '../agent/score.mjs';
import { DEFAULT_CADENCE } from '../engine/followup-cadence.mjs';
import { browserLaunchOptions } from '../engine/lib/browser-launch.mjs';
import { ACTS, JOBS, OFFERS, REST, THEIRS, hear, next, show, start } from '../site/live.js';
import { sensitiveCategory } from '../web/src/lib/apply/sensitive-questions.mjs';
import { monthly } from '../web/src/lib/offers.mjs';
import { toolRequired } from './required-tools.mjs';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
/** What the server gives, by its address. */
const FILES = new Map(readdirSync(SITE, { recursive: true }).map((name) => [name.replaceAll(path.sep, '/'), path.join(SITE, name)]));
const read = (name) => readFileSync(path.join(SITE, name), 'utf8');
const words = (html) => html.replace(/<[^>]+>/g, ' ').replaceAll('’', "'").replaceAll('&quot;', '"');
const STOPS = [1, 2, 3, 4, 5, 6, 7, 8];
const at = (n, S = start()) => ({ ...S, ...ACTS.stop(S, n) });

test('the page without a script starts with the same first moment', () => {
  const [, before, , rest] = read('live.html').match(/^(<div class="live-show" id="live-show">\n)([\s\S]*?)(\n<\/div>\n<!-- [\s\S]*)$/);
  const now = `${before}${show(start())}${rest}`;
  if (process.env.UPDATE) writeFileSync(path.join(SITE, 'live.html'), now);
  assert.equal(read('live.html'), now, 'run UPDATE=1 node --test tests/site-live.test.mjs');
});

test('the website names the version that is in the code, so a release takes its line and its day along', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(read('index.html'), new RegExp(`Version ${version.replaceAll('.', '\\.')}, from \\d{1,2} [A-Z][a-z]+ 20\\d\\d\\.`));
});

test('the made-up jobs and offers are the ones of the demo, and the figures are what the app works out', () => {
  const demo = readFileSync(new URL('../agent/demo.mjs', import.meta.url), 'utf8').replaceAll("\\'", '’').replace(/"(Remote)"/g, '“$1”');
  for (const { co, title, why, but } of Object.values(JOBS)) for (const said of [co, title, why, but]) assert.ok(demo.includes(said), said);
  for (const { co, title } of Object.values(REST)) for (const said of [co, title]) assert.ok(demo.includes(said), said);
  const { package: brindle } = JSON.parse(read('offer.json'));
  const other = { ...brindle, total: { amount: 6000000 }, lines: [{ ...brindle.lines[0], amount: 6000000 }], variable: null, once: [] };
  for (const [offer, { fixed, more, letter, month }] of [[brindle, OFFERS.brindle], [other, OFFERS.mine]]) {
    const sums = packageSums(offer, '2027-01-28');
    assert.deepEqual([sums.fixed / 1e5, (sums.variable ?? 0) / 1e5, offer.total.amount / 1e5, monthly(sums.month)], [fixed, more, letter, month]);
  }
});

test('the scores, the words of trust and what to say on the phone are the app’s own', () => {
  const demo = readFileSync(new URL('../agent/demo.mjs', import.meta.url), 'utf8');
  for (const { co, score, says } of [...Object.values(JOBS), REST.nimbus]) {
    const row = demo.split('\n').find((line) => line.startsWith(`  ['${co}', `)), [work, skills, level, place, company] = JSON.parse(row.match(/\[[\d., ]+\]/)[0]);
    const worth = fitScore({ fit: { work, skills, level, place, company }, dealbreakers: row.includes('abroad:') ? ['They would have to move'] : [], pay_below_floor: false });
    assert.deepEqual([worth.toFixed(1), fitWords(worth)], [score, says], co);
  }
  const code = ['web/src/components/ui/fit.tsx', 'agent/call.mjs', 'web/src/components/applications/call-screen.tsx', 'web/src/components/applications/moment.tsx'].map((file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).join('\n');
  const call = words(show({ ...start(), view: 'call' }));
  for (const said of ['I would rather talk about what this role is worth.', 'Does that fit your budget for this role?', 'Good questions to ask', 'What is the budget for this role, the fixed part and all of it?', 'Which rounds are there, how long do they take, and who decides?']) assert.ok(call.includes(said) && code.includes(said), said);
  for (const said of ['Verified', 'Likely fake', 'Congratulations.', 'I have stopped looking']) assert.ok(code.includes(said), said);
});

test('the note after an application falls on the day the app sets for it', () => {
  const day = new Date(Date.UTC(2027, 0, 4 + DEFAULT_CADENCE.applied_first)).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');
  assert.ok(words(show({ ...start(), m: 4, view: 'form', prep: 11, form: 9 })).includes(`If they do not answer by ${day}, I will help you write a short note.`), day);
});

test('the box they have to agree to is left to them, and what I left out is from their own history', () => {
  assert.equal(sensitiveCategory(THEIRS), 'consent');
  assert.match(words(show(at(4))), new RegExp(`${THEIRS}\\s+Only you can answer this one`));
  for (const id of Object.keys(JOBS)) {
    const out = words(show({ ...at(3), mine: id, prep: 11 }).split('What I left out')[1].split('</section>')[0]);
    assert.ok(out.includes('Research Intern') && !out.includes(JOBS[id].line), id);
  }
});

test('any press in any order leads to a whole window, and what plays by itself comes to an end', () => {
  const every = [...Object.keys(ACTS).filter((name) => !['see', 'place', 'stop', 'read', 'job', 'no', 'back', 'prepare', 'line', 'way', 'say', 'yes', 'fold'].includes(name))];
  const seen = new Set();
  let seed = 7;
  const pick = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
  let S = start();
  for (let i = 0; i < 6000; i++) {
    const html = show(S);
    seen.add(`${S.m} ${S.view}`);
    assert.doesNotMatch(html, /undefined|NaN|\[object|null/, `${S.m} ${S.view}`);
    // Only what can be pressed now, and now and then something that is long gone.
    const here = [...html.matchAll(/data-do="([^"]+)"/g)].map(([, act]) => act).filter((act) => ACTS[act.split(' ')[0]]);
    const [name, arg] = (i % 11 ? pick(here) : pick(every)).split(' ');
    const patch = ACTS[name](S, arg);
    if (patch) S = { ...S, ...patch };
    if (i % 3) for (let then, n = 0; (then = next(S)); n++) { assert.ok(n < 20); S = { ...S, ...then[1] }; if (i % 5 === 0) break; }
  }
  for (const n of STOPS) assert.ok([...seen].some((one) => one.startsWith(`${n} `)), `moment ${n}`);
});

test('an answer in practice gets the sentence it needs', () => {
  assert.match(hear('It broke.')[0], /over before/);
  assert.match(hear('I always test everything very carefully before release.')[0], /one time/);
  assert.match(hear('One night the service went down and everybody was stressed.')[0], /What you did/);
  assert.match(hear('One night it broke and I rolled the change back myself.')[0], /How much/);
  assert.match(hear('One night it broke and I rolled it back in 12 minutes.')[0], /^Strong/);
});

test('it speaks like the rest of the page, keeps to its rules and is light', () => {
  const said = words([...STOPS.map((n) => { let S = at(n), all = show(S); for (let then; (then = next(S)); ) { S = { ...S, ...then[1] }; all += show(S); } return all; }), ...Object.keys(REST).map((id) => show({ ...at(2), job: id })), read('live.html')].join(' '));
  assert.doesNotMatch(said, /\b(?:I|you|we|they|it|he|she|that|there|what|who)'(?:m|re|ve|ll|d|s)\b|n't\b|!|·|\p{Extended_Pictographic}/iu);
  assert.doesNotMatch(said, /₹42 lakh/, 'the least somebody would take is on no page but their own');
  for (const name of ['live.html', 'live.css', 'live.js']) assert.doesNotMatch(read(name), / style="|<style|\son\w+="|https?:\/\/(?!\/)[\w.]+\.\w|url\(|@import|innerHTML \+=/, name);
  for (const [, name] of read('live.html').matchAll(/(?:class|id)="([^"]+)"/g)) for (const one of name.split(' ')) assert.match(one, /^live-|^sr$/, one);
  const size = (name) => gzipSync(read(name)).length;
  assert.ok(size('live.js') < 35_000 && size('live.js') + size('live.css') + size('live.html') < 60_000);
});

test('the window in a browser', async (t) => {
  const browser = await chromium.launch(browserLaunchOptions({ headless: true }, { localContentOnly: true })).catch((error) => { if (toolRequired('browser')) throw error; });
  if (!browser) return t.skip('Chromium is not installed');
  const wrong = [], [{ headers }] = JSON.parse(read('vercel.json')).headers;
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The window</title><link rel="icon" href="icon.svg"><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="live.css"><script type="module" src="live.js"></script><body><main><div class="wrap"><section class="live" id="live">${read('live.html')}</section></div><h2 id="start">How do I start?</h2></main></body></html>`;
  const types = { '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = createServer(({ url }, answer) => {
    for (const { key, value } of headers) answer.setHeader(key, value);
    const file = url === '/' ? page : (() => { try { return readFileSync(FILES.get(url.slice(1))); } catch { wrong.push(`${url} is not there`); return ''; } })();
    answer.writeHead(200, { 'content-type': url === '/' ? 'text/html; charset=utf-8' : types[path.extname(url)] ?? 'text/plain' }).end(file);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const visit = async (options) => {
    const tab = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, ...options })).newPage();
    tab.on('console', (said) => said.type() === 'error' && wrong.push(said.text()));
    tab.on('pageerror', (error) => wrong.push(error.stack));
    await tab.goto(`http://127.0.0.1:${server.address().port}/`);
    return tab;
  };
  const go = (tab) => tab.locator('.live-go:visible, .live-submit[data-next]:visible').first().click();
  const heading = (tab) => tab.locator('.live-main h3:visible').first().innerText();

  await t.test('the green button alone leads from the first morning to a signed offer, on a computer and on a phone', async () => {
    for (const options of [{}, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]) {
      const tab = await visit({ reducedMotion: 'reduce', ...options });
      const moments = [];
      for (let i = 0; i < 24 && !(await tab.locator('.live-signed').count()); i++) {
        moments.push(await tab.locator('.live-stops [aria-current] span').textContent());
        await go(tab);
      }
      assert.deepEqual([...new Set(moments)], ['Morning', 'Jobs', 'CV', 'Form', 'Reply', 'Practice', 'Call', 'Offers']);
      assert.equal(await heading(tab), 'You signed with Lumen Labs.');
      await go(tab);
      assert.match(tab.url(), /#start$/);
      await tab.context().close();
    }
  });

  await t.test('everything can be pressed fast, twice and in the wrong order while things still move', async () => {
    const tab = await visit({});
    for (const n of [3, 5, 3, 8, 4, 1, 7, 2, 6, 3]) { const stop = tab.locator('.live-stops li button').nth(n - 1); await stop.dispatchEvent('click'); await stop.dispatchEvent('click'); await tab.locator('.live-go').first().dispatchEvent('click', {}, { timeout: 300 }).catch(() => {}); }
    await tab.locator('.live-lights button').nth(1).dispatchEvent('click');
    await tab.locator('.live-stops li button').nth(1).dispatchEvent('click');
    await tab.waitForTimeout(900);
    assert.equal(await tab.locator('.live-win').isVisible(), true);
    assert.equal(await tab.locator('.live-ghosts > *').count(), 0, 'no picture of the past stays behind');
    assert.equal(await heading(tab), 'Senior AI Engineer, Claims');
    await tab.context().close();
  });

  await t.test('the keyboard does all of it, and only inside the window', async () => {
    const tab = await visit({ reducedMotion: 'reduce' });
    await tab.keyboard.press('ControlOrMeta+k');
    assert.equal(await tab.locator('.live-goto').count(), 0, 'the page keeps its own keys');
    await tab.locator('.live-win').focus();
    await tab.keyboard.press('ControlOrMeta+k');
    await tab.keyboard.type('hollis');
    await tab.keyboard.press('Enter');
    assert.equal(await heading(tab), 'Applied AI Engineer');
    await tab.getByRole('button', { name: 'Not for me', exact: true }).last().press('Enter');
    assert.equal(await heading(tab), 'Founding AI Engineer');
    await tab.keyboard.press('ControlOrMeta+z');
    assert.equal(await heading(tab), 'Applied AI Engineer');
    await tab.locator('.live-row[aria-current]').focus();
    await tab.keyboard.press('ControlOrMeta+k');
    await tab.keyboard.press('Escape');
    assert.equal(await tab.evaluate(() => document.activeElement.matches('.live-row[aria-current]')), true, 'who had the keyboard has it again');
    await tab.keyboard.press('ArrowDown');
    await tab.keyboard.press('Enter');
    assert.equal(await heading(tab), 'Founding AI Engineer');
    for (const [light, way] of [['Close the window', 'Open it again'], ['Put the window away', 'Bring Callback back']]) {
      await tab.getByRole('button', { name: light }).press('Enter');
      await tab.waitForFunction((words) => document.activeElement.textContent === words, way, { timeout: 5000 }); // the keyboard is where the window can be brought back
      await tab.keyboard.press('Enter');
      assert.equal(await tab.evaluate(() => document.activeElement.className), 'live-win');
    }
    for (const width of [390, 720]) {
      await tab.setViewportSize({ width, height: 900 });
      await tab.locator('.live-stops li button').first().click();
      for (const act of ['see jobs', 'job quill', 'close']) {
        await tab.locator(`.live-main [data-do="${act}"]`).press('Enter');
        assert.equal(await tab.evaluate(() => document.activeElement.closest('.live-win') !== null), true, `${width} px: after ${act} the keyboard is still in the window`);
      }
    }
    await tab.context().close();
  });

  await t.test('it fits every screen, also with letters twice as large, and a finger has room', async () => {
    const tab = await visit({ reducedMotion: 'reduce', viewport: { width: 320, height: 640 } });
    const letters = await tab.context().newCDPSession(tab);
    for (const size of [16, 32]) {
      await letters.send('Page.setFontSizes', { fontSizes: { standard: size } });
      for (const width of [320, 390, 768, 1024, 1440, 1920, 3440]) {
        await tab.setViewportSize({ width, height: 900 });
        for (const n of STOPS) {
          await tab.locator('.live-stops li button').nth(n - 1).click();
          const out = await tab.evaluate(() => {
            const box = document.querySelector('.live-stage').getBoundingClientRect();
            const shown = [...document.querySelectorAll('.live-stage *')].filter((el) => !el.closest('.sr, .live-grip, svg, .live-sheet') && el.checkVisibility({ visibilityProperty: true }) && getComputedStyle(el).clipPath === 'none');
            return [document.documentElement.scrollWidth - innerWidth, ...shown.filter((el) => el.getBoundingClientRect().right > box.right + 1 || el.getBoundingClientRect().bottom > box.bottom + 1).map((el) => `${el.className || el.tagName} ${el.textContent.slice(0, 30)}`)];
          });
          assert.deepEqual(out, [0], `${width} px, letters of ${size} px, moment ${n}`);
          if (width === 390 && size === 16) assert.deepEqual(await tab.evaluate(() => [...document.querySelectorAll('.live-show button, .live-show a')].filter((el) => el.checkVisibility() && !el.closest('.live-sheet') && !el.matches('.live-link') && el.getBoundingClientRect().height < 43.5).map((el) => el.outerHTML.slice(0, 90))), [], `moment ${n}`);
        }
      }
    }
    await tab.context().close();
  });

  await t.test('the CV keeps the rules for a CV: two rows for a line at most, and a second row is used to half', async () => {
    const tab = await visit({ reducedMotion: 'reduce' });
    await tab.evaluate(() => Promise.all([400, 600].map((weight) => document.fonts.load(`${weight} 13px Barlow`))));
    for (const width of [360, 375, 390, 412, 430, 600, 700, 768, 820, 900, 960, 1024, 1180, 1280, 1440, 1920, 3440]) {
      await tab.setViewportSize({ width, height: 900 });
      await tab.locator('.live-stops li button').nth(2).click();
      const rows = await tab.evaluate(() => [...document.querySelectorAll('.live-sheet ul:not(.live-bare) > li')].filter((li) => li.checkVisibility()).map((li) => {
        const text = document.createRange(), rows = new Map(), el = li.querySelector('button'), { left, width } = el.getBoundingClientRect();
        text.selectNodeContents(el);
        for (const { bottom, right } of text.getClientRects()) rows.set(Math.round(bottom / 4), Math.max(rows.get(Math.round(bottom / 4)) ?? 0, right));
        const last = [...rows.values()].at(-1);
        return { line: el.textContent.slice(0, 40), rows: rows.size, used: (last - left) / width };
      }));
      assert.ok(rows.length >= 6, `${width} px`);
      for (const { line, rows: count, used } of rows) assert.ok(count === 1 || (count === 2 && used > 0.47), `${width} px, ${line}: ${count} rows, the last one used to ${Math.round(used * 100)} %`);
    }
    const drawn = await tab.evaluate(() => [...new Set([...document.querySelectorAll('.live-sheet, .live-sheet *')].map((el) => getComputedStyle(el).textRendering))]);
    assert.deepEqual(drawn, ['geometricprecision'], 'without it, Chrome on Linux rounds the width of each letter, and lines break elsewhere');
    await tab.context().close();
  });

  await t.test('the window stands in one place, whatever is said above it', async () => {
    const tab = await visit({ reducedMotion: 'reduce' });
    const top = () => tab.evaluate(() => Math.round(document.querySelector('.live-stage').getBoundingClientRect().top + scrollY));
    for (const width of [360, 390, 1440]) {
      await tab.setViewportSize({ width, height: 900 });
      await tab.locator('.live-stops li button').first().click();
      const first = await top();
      for (const [step, press, then] of [[2], [3], [4], [5], [6, 'Send answer', 'Thirteen days later'], [7], [8]]) {
        await tab.locator('.live-stops li button').nth(step - 1).click();
        if (press) await tab.getByRole('button', { name: press }).click({ clickCount: 2 }); // the first press writes an answer, the second sends it
        if (then) await tab.getByRole('button', { name: then }).waitFor();
        assert.equal(await top(), first, `${width} px, moment ${step}`);
      }
    }
    await tab.context().close();
  });

  await t.test('pulled narrow it becomes the app of a phone, and without a script the page is whole', async () => {
    const tab = await visit({});
    const edge = await tab.locator('.live-grip').boundingBox();
    await tab.mouse.move(edge.x + 8, edge.y + 300);
    await tab.mouse.down();
    for (const x of [900, 700, 480, 420]) await tab.mouse.move(x, edge.y + 300);
    await tab.mouse.up();
    await tab.waitForTimeout(500);
    assert.equal(await tab.evaluate(() => getComputedStyle(document.querySelector('.live-app')).getPropertyValue('--live-form')), '0');
    await tab.context().close();
    const plain = await visit({ javaScriptEnabled: false });
    assert.equal(await plain.locator('#live-jobs').isVisible(), true);
    assert.equal(await plain.getByText('Lumen Labs looks right for you.').isVisible(), true);
    await plain.context().close();
  });
  assert.deepEqual(wrong, []);
});
