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
import { barlow } from '../engine/lib/barlow.mjs';
import { onOneRow, spread } from '../web/src/lib/cv-page/one-row.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(SITE);
const OUT = mkdtempSync(path.join(tmpdir(), 'callback-pictures-')); // they replace the old ones only when all of them are there
const PORT = process.env.PORT || '3190';

const WINDOW = { width: 1200, height: 750 };
const SCHEMES = ['light', 'dark'];
/** The moving picture in the README, five times five seconds. There it is too small to read the app in it, so these words stand in it, large. */
const CHAPTER = 5;
const WORDS = ['Every morning: what is worth your time', 'A good one: score, reason, catch', 'One to skip, and why', 'The CV, letter and answers, ready', 'An offer, and what is missing in it'];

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
  await page.goto(`http://localhost:${PORT}${url}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  await page.evaluate(() => document.activeElement?.blur()); // where the keyboard is belongs in no picture
};

/** The Jobs screen of the README, by day and by night. */
async function jobs() {
  for (const colorScheme of SCHEMES) {
    const page = await browser.newPage({ viewport: WINDOW, deviceScaleFactor: 2, colorScheme, reducedMotion: 'reduce' });
    await open(page, '/jobs');
    await save(`jobs-wide-${colorScheme}`, await page.screenshot());
    await page.close();
  }
}

/** The app at work, for the README: ten pictures a second, joined by ffmpeg. */
async function film() {
  const frames = mkdtempSync(path.join(tmpdir(), 'callback-film-'));
  const context = await browser.newContext({ viewport: WINDOW, colorScheme: 'light' });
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

  // The words are drawn as pictures too, because not every ffmpeg can write.
  const strip = await browser.newPage({ viewport: { width: 800, height: 56 } });
  for (const [i, line] of WORDS.entries()) {
    await strip.setContent(`<style>${barlow()}</style><body style="margin:0;background:#143d30;color:#fff;font:600 24px/56px 'Barlow Screen',sans-serif;text-align:center">${line}`);
    await strip.screenshot({ path: path.join(frames, `words-${i}.png`) });
  }
  await strip.close();
  const over = WORDS.map((_, i) => `[${i ? `v${i}` : 'film'}][${i + 1}]overlay=0:H-h:enable='between(t,${i * CHAPTER},${(i + 1) * CHAPTER})'[v${i + 1}]`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(frames, '%04d.png'), ...WORDS.flatMap((_, i) => ['-i', path.join(frames, `words-${i}.png`)]), '-filter_complex', `[0]scale=800:-1:flags=lanczos[film];${over.join(';')};[v${WORDS.length}]split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, path.join(OUT, 'demo.gif')]);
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
