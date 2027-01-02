#!/usr/bin/env node
/**
 * Retakes every picture in the README and the one that a chat shows for a link, from the app itself with the made-up engineer.
 * The website needs none of them: its window and its CV are part of the page.
 *
 *   npm --prefix web run build && node site/shots.mjs
 *
 * The pictures take about two minutes. Then look at the page, because the words around a picture may no longer match it.
 * The moving picture in the README needs ffmpeg.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { saveKit } from '../agent/kits.mjs';
import { inlineLocalFonts, normalizeTextForATS } from '../engine/generate-pdf.mjs';
import { onOneRow, spread } from '../web/src/lib/cv-page/one-row.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(SITE);
const OUT = mkdtempSync(path.join(tmpdir(), 'callback-pictures-')); // they replace the old ones only when all of them are there
const PORT = process.env.PORT || '3190';

/** Callback's own window on a Mac. The website draws the window, and the app draws the page in it, so it is asked as that window asks. */
const MAC = { userAgent: 'CallbackWindow/1.12.2' };
const SCHEMES = ['light', 'dark'];
/** The moving picture in the README, five times five seconds. There it is too small to read the app in it, so these words stand in it, large. */
const CHAPTER = 5;
const PLACES = ['Today', 'Jobs', 'Jobs', 'Applications', 'Applications'];
const WORDS = ['Every morning: what is worth your time', 'A good one: score, reason, catch', 'One to skip, and why', 'The CV, letter and answers, ready', 'An offer, and what is missing in it'];

/** It is always a Monday at 8:30, as on the website: what comes first on Today depends on the hour. */
const monday = new Date();
monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7 || 7));
monday.setHours(8, 30, 0, 0);
const clock = `const now=Date.now;Date.now=()=>now()+${monday - Date.now()};globalThis.Date=new Proxy(Date,{construct:(what,of,as)=>Reflect.construct(what,of.length?of:[Date.now()],as)})`;
process.env.NODE_OPTIONS = `--import=data:text/javascript,${encodeURIComponent(clock)}`;

const demo = execFileSync(process.execPath, [path.join(ROOT, 'web', 'tests', 'fixtures', 'demo.mjs')], { encoding: 'utf8' }).trim();
saveKit('7', { offer: JSON.parse(readFileSync(path.join(SITE, 'offer.json'), 'utf8')) }, demo); // a made-up letter, as the agent read it

async function serve(work) {
  const env = { ...process.env, CALLBACK_ROOT: demo, PATH: `${path.join(demo, 'bin')}${path.delimiter}${process.env.PATH}` };
  const server = spawn(process.execPath, ['server.mjs', 'start', '-p', PORT], { cwd: path.join(ROOT, 'web'), env, stdio: 'ignore', detached: true });
  try {
    for (let i = 0; !(await fetch(`http://localhost:${PORT}`).catch(() => null)); i++) {
      if (i === 40) throw new Error(`The app did not start on port ${PORT}. Build it first: npm --prefix web run build`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await work();
  } finally {
    const gone = new Promise((resolve) => server.once('exit', resolve));
    process.kill(-server.pid);
    await gone;
  }
}

const browser = await chromium.launch({ channel: 'chromium' }); // the small one without a window, which draws the PDFs, crashes on these pages
const painter = await browser.newPage();

/** Chromium writes WebP itself, so nothing has to be installed for it. */
async function save(name, png) {
  const url = await painter.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.84);
  }, png.toString('base64'));
  writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(url.split(',')[1], 'base64'));
}

const open = async (page, url) => {
  await page.clock.setSystemTime(monday);
  await page.goto(`http://localhost:${PORT}${url}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.evaluate(() => document.activeElement?.blur()); // where the keyboard is belongs in no picture
};

/** An empty window of this size with `air` around it, and `words` under it. `page` is how large the page in it is, and `show` is a picture of the window with that page. */
async function macWindow({ width, height, air, words = false, ...look }) {
  const around = await browser.newPage({ viewport: { width: width + 2 * air, height: height + (words ? 1 : 2) * air + (words ? 92 : 0) }, reducedMotion: 'reduce', ...look });
  await around.goto(`file://${path.join(SITE, 'index.html')}`);
  const page = await around.evaluate(({ width, height, air }) => {
    const win = document.querySelector('.live-win');
    win.style.cssText = `width:${width}px;height:${height}px;margin:${air}px`;
    win.querySelector('.live-glass').style.boxShadow = '0 0 0 1px var(--line), 0 6px 20px rgb(0 0 0 / 0.14)'; // one that ends before the picture does
    win.querySelector('.live-main').innerHTML = '<img alt="" style="display:block;width:100%;height:100%;border-radius:inherit">';
    // All else of the page goes, and what stands around the window keeps its name, because its colours are written there.
    for (let one = win; one !== document.body; one = one.parentElement) {
      for (const other of [...one.parentElement.children]) if (other !== one && !other.matches('.live-signs')) other.remove();
      if (one !== win) one.style.cssText = 'display:block;max-width:none;margin:0;padding:0;border:0';
    }
    document.documentElement.style.cssText = document.body.style.cssText = 'background:none;margin:0;padding:0;overflow:hidden';
    const main = win.querySelector('.live-main').getBoundingClientRect();
    return { width: main.width, height: main.height };
  }, { width, height, air });
  const show = async (png, place, line = '') => {
    await around.evaluate(async ([data, place, line]) => {
      document.querySelector('.live-bar b').textContent = place;
      for (const button of document.querySelectorAll('.live-nav button')) { if (button.textContent === place) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); }
      if (line) {
        document.querySelector('.film-words')?.remove();
        document.body.append(Object.assign(document.createElement('p'), { className: 'film-words', textContent: line, style: 'max-width:none;margin:-10px 0 0;text-align:center;color:#fff;font:600 34px/56px "Barlow Screen"' }));
        document.documentElement.style.background = '#143d30';
      }
      const image = document.querySelector('.live-main img');
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
    }, [png.toString('base64'), place, line]);
    return around.screenshot({ omitBackground: true });
  };
  return { page, show, close: () => around.close() };
}

/** The Jobs screen of the README, by day and by night. */
async function jobs() {
  for (const colorScheme of SCHEMES) {
    const look = { deviceScaleFactor: 2, colorScheme };
    const window = await macWindow({ width: 1200, height: 750, air: 28, ...look });
    const page = await browser.newPage({ viewport: window.page, reducedMotion: 'reduce', ...look, ...MAC });
    await open(page, '/jobs');
    await save(`jobs-wide-${colorScheme}`, await window.show(await page.screenshot(), 'Jobs'));
    await page.close();
    await window.close();
  }
}

/** The app at work, for the README: ten pictures a second, joined by ffmpeg. */
async function film() {
  const frames = mkdtempSync(path.join(tmpdir(), 'callback-film-'));
  const window = await macWindow({ width: 1100, height: 690, air: 20, words: true, colorScheme: 'light' });
  const context = await browser.newContext({ viewport: window.page, colorScheme: 'light', ...MAC });
  // A screenshot has no pointer in it, so the page draws one where the mouse is.
  await context.addInitScript(() => addEventListener('mousemove', ({ clientX, clientY }) => {
    const dot = document.getElementById('film-pointer') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'film-pointer', style: 'position:fixed;z-index:9999;width:18px;height:18px;margin:-9px;border-radius:50%;background:rgb(0 0 0 / 0.35);pointer-events:none' }));
    Object.assign(dot.style, { left: `${clientX}px`, top: `${clientY}px` });
  }));
  const page = await context.newPage();
  const { width, height } = page.viewportSize();
  let [count, at] = [0, { x: width / 2, y: height * 0.6 }];
  const frame = async () => writeFileSync(path.join(frames, `${String(count++).padStart(4, '0')}.png`), await page.screenshot());
  const hold = async (seconds) => { for (let i = 0; i < seconds * 10; i++) { await frame(); await page.waitForTimeout(60); } };
  const glide = async (to) => {
    for (let i = 1; i <= 6; i++) { await page.mouse.move(at.x + ((to.x - at.x) * i) / 6, at.y + ((to.y - at.y) * i) / 6); await frame(); }
    at = to;
  };
  const press = async (name) => {
    const target = page.getByRole('link', { name }).first();
    const box = await target.boundingBox();
    const to = { x: box.x + Math.min(box.width / 2, 160), y: box.y + box.height / 2 };
    await glide(to);
    await target.click();
  };
  const down = async (pixels) => { await glide({ x: width * 0.72, y: height * 0.6 }); for (let i = 0; i < pixels / 30; i++) { await page.mouse.wheel(0, 30); await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))); await frame(); } }; // a picture taken while the page still moves has a strip at its top
  const chapter = async (url, run) => {
    const end = count + CHAPTER * 10;
    await open(page, url);
    await page.mouse.move(at.x, at.y);
    await run();
    if (count > end) throw new Error(`${url} takes longer than ${CHAPTER} seconds of the film`);
    await hold((end - count) / 10);
  };

  await open(page, '/jobs?view=rest');
  const fake = new URL(await page.getByRole('link', { name: /Remote AI Specialist/ }).first().getAttribute('href'), page.url());
  await chapter('/', async () => { await hold(2.2); await down(300); });
  await chapter('/jobs', async () => { await hold(0.6); await press(/AI Engineer, Search/); await hold(1.6); await down(240); });
  await chapter(`${fake.pathname}${fake.search}`, async () => {}); // open from its first picture on, because its words stand under that one too
  await chapter('/applications/1', async () => { await hold(1.8); await down(450); });
  await chapter('/applications/7', async () => { await hold(1.8); await down(450); });
  await context.close();

  for (let i = 0; i < count; i++) {
    const file = path.join(frames, `${String(i).padStart(4, '0')}.png`), chapter = Math.floor(i / (CHAPTER * 10));
    writeFileSync(file, await window.show(readFileSync(file), PLACES[chapter], WORDS[chapter]));
  }
  await window.close();
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(frames, '%04d.png'), '-filter_complex', '[0]scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', path.join(OUT, 'demo.gif')]);
  rmSync(frames, { recursive: true, force: true });
}

try {
  await serve(async () => {
    await jobs();
    await film();
  });

  // The CV on the card below, drawn as the PDF maker draws it: that is where **bold** turns into bold.
  const cv = path.join(demo, 'output', readdirSync(path.join(demo, 'output')).find((file) => /^001-.*\.html$/.test(file)));
  writeFileSync(cv, await inlineLocalFonts(normalizeTextForATS(readFileSync(cv, 'utf8')).html));
  const paper = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await paper.goto(`file://${cv}`);
  await paper.addStyleTag({ content: 'html { padding: var(--page-margin) }' }); // printing adds it, a screenshot does not
  await paper.evaluate(() => document.fonts.ready);
  await paper.evaluate(onOneRow);
  await paper.evaluate(spread, await paper.evaluate(() => innerHeight - 2 * parseFloat(getComputedStyle(document.documentElement).paddingTop)));
  await paper.waitForTimeout(300);
  await save('cv', await paper.screenshot());

  rmSync(path.join(SITE, 'img'), { recursive: true, force: true });
  cpSync(OUT, path.join(SITE, 'img'), { recursive: true });

  // What a chat app and GitHub show for a link. It leans on the CV that was drawn above.
  const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await card.goto(`file://${path.join(SITE, 'share.html')}`);
  await card.evaluate(() => document.fonts.ready);
  await card.screenshot({ path: path.join(SITE, 'img', 'share.png') });

  // The icon on a phone's home screen: the phone rounds the corners itself.
  const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
  await icon.goto(`file://${path.join(SITE, 'icon.svg')}`);
  await icon.evaluate(() => document.querySelector('rect').removeAttribute('rx'));
  await icon.screenshot({ path: path.join(SITE, 'apple-touch-icon.png') });
} finally {
  await browser.close();
  for (const folder of [demo, OUT]) rmSync(folder, { recursive: true, force: true });
}
