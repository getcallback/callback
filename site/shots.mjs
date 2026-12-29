#!/usr/bin/env node
/**
 * Retakes every picture on the website and in the README, and the film, from the app itself with the made-up engineer:
 *
 *   npm --prefix web run build && node site/shots.mjs
 *
 * Then look at the page, because the words around a picture may no longer match it. The film and the CV need ffmpeg.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { saveKit } from '../agent/kits.mjs';
import { normalizeTextForATS } from '../engine/generate-pdf.mjs';
import { onOneRow, spread } from '../web/src/lib/cv-page/one-row.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(SITE);
const OUT = path.join(SITE, 'img');
const PORT = process.env.PORT || '3190';

const SCREENS = { jobs: '/jobs', offer: '/applications/7' };
// A phone gets a picture of the phone's own screen, not a shrunken desktop.
const SIZES = [{ size: 'wide', width: 1200, height: 750 }, { size: 'phone', width: 390, height: 620 }];

const demo = execFileSync(process.execPath, [path.join(ROOT, 'web', 'tests', 'fixtures', 'demo.mjs')], { encoding: 'utf8' }).trim();
saveKit('7', { offer: JSON.parse(readFileSync(path.join(SITE, 'offer.json'), 'utf8')) }, demo); // a made-up letter, as the agent read it
const fresh = mkdtempSync(path.join(tmpdir(), 'callback-fresh-'));
mkdirSync(path.join(fresh, 'data'));
cpSync(path.join(SITE, 'meeting.json'), path.join(fresh, 'data', 'first-meeting.json')); // a first meeting, just after the agent read their CV

async function serve(root, work) {
  const env = { ...process.env, CALLBACK_ROOT: root, PATH: `${path.join(demo, 'bin')}${path.delimiter}${process.env.PATH}` };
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
async function save(name, png, part = 1) {
  const url = await painter.evaluate(async ([data, part]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width * part, height: image.height * part });
    const pen = canvas.getContext('2d');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.84);
  }, [png.toString('base64'), part]);
  writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(url.split(',')[1], 'base64'));
}

async function shoot(screens) {
  for (const { size, width, height } of SIZES) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      for (const [name, url] of Object.entries(screens)) {
        await page.goto(`http://localhost:${PORT}${url}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        await page.evaluate(() => document.activeElement?.blur()); // where the keyboard is belongs in no picture
        const picture = await page.screenshot();
        await save(`${name}-${size}-${colorScheme}`, picture);
        if (size === 'wide') await save(`${name}-${size}-${colorScheme}-1200`, picture, 1 / 2); // for a screen with ordinary density
      }
      await context.close();
    }
  }
}

/** Half a minute of the app at work, for the top of the README and the website: ten pictures a second, joined by ffmpeg. */
async function film() {
  const frames = mkdtempSync(path.join(tmpdir(), 'callback-film-'));
  const context = await browser.newContext({ viewport: { width: 1200, height: 750 }, colorScheme: 'light' });
  // A screenshot has no pointer in it, so the page draws one where the mouse is.
  await context.addInitScript(() => addEventListener('mousemove', ({ clientX, clientY }) => {
    const dot = document.getElementById('film-pointer') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'film-pointer', style: 'position:fixed;z-index:9999;width:18px;height:18px;margin:-9px;border-radius:50%;background:rgb(20 26 23 / 0.35);pointer-events:none' }));
    Object.assign(dot.style, { left: `${clientX}px`, top: `${clientY}px` });
  }));
  const page = await context.newPage();
  let [count, at] = [0, { x: 640, y: 420 }];
  const frame = async () => writeFileSync(path.join(frames, `${String(count++).padStart(4, '0')}.png`), await page.screenshot());
  const hold = async (seconds) => { for (let i = 0; i < seconds * 10; i++) { await frame(); await page.waitForTimeout(60); } };
  const press = async (target, seconds) => {
    const box = await target.boundingBox();
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    for (let i = 1; i <= 6; i++) { await page.mouse.move(at.x + ((to.x - at.x) * i) / 6, at.y + ((to.y - at.y) * i) / 6); await frame(); }
    at = to;
    await target.click();
    await hold(seconds);
  };
  const down = async (pixels) => { for (let i = 0; i < pixels / 50; i++) { await page.mouse.wheel(0, 50); await frame(); } };
  // On a phone the film is too small to read the app in it, so a few words in large type say what is seen.
  const say = (words) => page.evaluate((text) => {
    const line = document.getElementById('film-words') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'film-words', style: 'position:fixed;z-index:9998;inset:auto 0 0;padding:14px 32px 18px;background:#143d30;color:#fff;font-size:34px;font-weight:600;line-height:1.2;text-align:center;pointer-events:none' }));
    line.textContent = text;
  }, words);
  const link = (name) => page.getByRole('link', { name }).first();
  const menu = (href) => page.locator(`a[href="${href}"]`).first();

  await page.goto(`http://localhost:${PORT}/jobs`, { waitUntil: 'networkidle' });
  const view = page.locator('main select').first();
  const best = await view.inputValue();
  await view.selectOption('rest');
  await say('It says which posts to skip, and why');
  await page.mouse.move(at.x, at.y);
  await hold(0.5);
  await press(link(/Remote AI Specialist/), 4);
  await save('demo-poster', await page.screenshot({ style: '#film-pointer { display: none }' })); // what the website shows before the film is played
  await view.selectOption(best);
  await say('The good ones get a score, a reason and a catch');
  await hold(1);
  await press(link(/AI Engineer, Search/), 3);
  await say('Your CV, letter and answers are ready. You send them');
  await press(menu('/applications'), 1.5);
  await press(link(/Quillstack/), 3.5); // one that is ready
  await down(450);
  await hold(1.5);
  await say('It reads the offer, and finds what is missing');
  await press(menu('/applications'), 1);
  await press(link(/Brindle/), 3.5);
  await down(500);
  await hold(2.5);
  await context.close();

  const join = (...to) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', path.join(frames, '%04d.png'), ...to]);
  join('-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '24', '-movflags', '+faststart', path.join(OUT, 'demo.mp4'));
  join('-vf', 'scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle', path.join(OUT, 'demo.gif'));
  rmSync(frames, { recursive: true, force: true });
}

try {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT);
  await serve(demo, async () => { await shoot(SCREENS); await film(); });
  await serve(fresh, () => shoot({ meet: '/start' }));

  // The CV itself, drawn as the PDF maker draws it: that is where **bold** turns into bold.
  const cv = path.join(demo, 'output', readdirSync(path.join(demo, 'output')).find((file) => /^001-.*\.html$/.test(file)));
  writeFileSync(cv, normalizeTextForATS(readFileSync(cv, 'utf8')).html);
  // Twice as large as the page shows it, and also as AVIF, because it is the first picture that everybody waits for.
  const paper = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 944 / 794 });
  await paper.goto(`file://${cv}`);
  await paper.addStyleTag({ content: 'html { padding: var(--page-margin) }' }); // printing adds it, a screenshot does not
  await paper.evaluate(() => document.fonts.ready);
  await paper.evaluate(onOneRow);
  await paper.evaluate(spread, await paper.evaluate(() => innerHeight - 2 * parseFloat(getComputedStyle(document.documentElement).paddingTop)));
  await paper.waitForTimeout(300);
  const sheet = await paper.screenshot();
  await save('cv', sheet);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', '-', '-frames:v', '1', '-c:v', 'libsvtav1', '-crf', '32', '-preset', '4', '-pix_fmt', 'yuv420p10le', path.join(OUT, 'cv.avif')], { input: sheet, stdio: ['pipe', 'ignore', 'ignore'] });

  // What a chat app and GitHub show for a link: the top of the page, without the parts nobody can press there.
  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await card.goto(`file://${path.join(SITE, 'index.html')}`);
  await card.addStyleTag({ content: '.wrap { width: 68rem } .top { padding-block: 1.5rem } .top .link, .install, .facts { display: none } .hero { padding: 0 } .brand { font-size: 1.75rem } .brand img { width: 44px; height: 44px } .paper { width: 27rem } .note { bottom: 6rem }' });
  await card.waitForTimeout(300);
  await card.screenshot({ path: path.join(OUT, 'share.png') });

  // The icon on a phone's home screen: the phone rounds the corners itself.
  const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
  await icon.goto(`file://${path.join(SITE, 'icon.svg')}`);
  await icon.evaluate(() => document.querySelector('rect').removeAttribute('rx'));
  await icon.screenshot({ path: path.join(SITE, 'apple-touch-icon.png') });
} finally {
  await browser.close();
  for (const folder of [demo, fresh]) rmSync(folder, { recursive: true, force: true });
}
