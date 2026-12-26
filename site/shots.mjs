#!/usr/bin/env node
/**
 * Retakes every picture on the website and in the README, from the app itself with the made-up engineer:
 *
 *   npm --prefix web run build && node site/shots.mjs
 *
 * Then look at the page, because the words around a picture may no longer match it.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { saveKit } from '../agent/kits.mjs';
import { normalizeTextForATS } from '../engine/generate-pdf.mjs';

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

const browser = await chromium.launch();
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

async function shoot(screens) {
  for (const { size, width, height } of SIZES) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      for (const [name, url] of Object.entries(screens)) {
        await page.goto(`http://localhost:${PORT}${url}`, { waitUntil: 'networkidle' });
        await page.waitForTimeout(500);
        await save(`${name}-${size}-${colorScheme}`, await page.screenshot());
      }
      await context.close();
    }
  }
}

try {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT);
  await serve(demo, () => shoot(SCREENS));
  await serve(fresh, () => shoot({ meet: '/start' }));

  // The CV itself, drawn as the PDF maker draws it: that is where **bold** turns into bold.
  const cv = path.join(demo, 'output', readdirSync(path.join(demo, 'output')).find((file) => /^001-.*\.html$/.test(file)));
  writeFileSync(cv, normalizeTextForATS(readFileSync(cv, 'utf8')).html);
  const paper = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 1.6 });
  await paper.goto(`file://${cv}`);
  await paper.addStyleTag({ content: 'html { padding: var(--page-margin) }' }); // printing adds it, a screenshot does not
  await paper.waitForTimeout(300);
  await save('cv', await paper.screenshot());

  // What a chat app and GitHub show for a link: the top of the page, without the parts nobody can press there.
  const card = await browser.newPage({ viewport: { width: 1280, height: 640 } });
  await card.goto(`file://${path.join(SITE, 'index.html')}`);
  await card.addStyleTag({ content: '.wrap { width: 72rem } .top { height: 6rem } .top .link, .command, .hero .small { display: none } .hero { padding: 0 } .brand { font-size: 1.75rem } .brand img { width: 44px; height: 44px } .paper { width: 27rem } .note { bottom: 6rem }' });
  await card.waitForTimeout(300);
  await card.screenshot({ path: path.join(OUT, 'share.png') });
} finally {
  await browser.close();
  for (const folder of [demo, fresh]) rmSync(folder, { recursive: true, force: true });
}
