#!/usr/bin/env node
/**
 * Build Callback.app (macOS) and put it in ~/Applications.
 *
 *   node desktop/build.mjs [--port 3100] [--out <folder>]
 *
 * Needs Apple's command line tools (`xcode-select --install`) and Chrome, which draws the icon.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { barlow } from '../engine/lib/barlow.mjs';
import { flagValue, validateFlags } from '../engine/lib/cli-flags.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { stoppedPage } from './open.mjs';
import { plist } from './plist.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
validateFlags(args, ['--port', '--out'], 'Usage: node desktop/build.mjs [--port 3100] [--out <folder>]', { valueFlags: ['--port', '--out'], requireOperand: true, rejectPositionals: true });
const port = String(Number(flagValue(args, '--port') ?? 3100));
const out = path.resolve(flagValue(args, '--out') ?? path.join(homedir(), 'Applications'));

/** The icon at every size macOS asks for, on Apple's grid. The smallest sizes take the drawing with fewer lines, the one the browser shows. */
async function drawIcon(dir) {
  const small = readFileSync(path.join(HERE, '..', 'web', 'src', 'app', 'icon.svg'), 'utf8').replace(/<style>.*?<\/style>/, ''); // the Mac darkens an icon itself
  const large = readFileSync(path.join(HERE, 'icon.svg'), 'utf8');
  const set = path.join(dir, 'Callback.iconset');
  mkdirSync(set);
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  try {
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: scale });
        await page.setContent(`<style>body{margin:0;display:grid;place-content:center;height:100vh}div{width:${size * 0.805}px;height:${size * 0.805}px;border-radius:22.5%;overflow:hidden}svg{display:block}</style><div>${size < 128 ? small : large}</div>`);
        await page.screenshot({ path: path.join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`), omitBackground: true });
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', path.join(dir, 'Callback.icns')]);
}

const work = mkdtempSync(path.join(tmpdir(), 'callback-app-'));
try {
  const contents = path.join(work, 'Callback.app', 'Contents');
  mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
  mkdirSync(path.join(contents, 'Resources'));
  writeFileSync(path.join(contents, 'Info.plist'), plist(port));
  writeFileSync(path.join(contents, 'Resources', 'stopped.html'), stoppedPage());
  writeFileSync(path.join(contents, 'Resources', 'font.css'), barlow());
  for (const weight of [400, 500, 600]) cpSync(path.join(HERE, '..', 'templates', 'fonts', `barlow-screen-${weight}.woff2`), path.join(contents, 'Resources', `barlow-screen-${weight}.woff2`));
  await drawIcon(work);
  cpSync(path.join(work, 'Callback.icns'), path.join(contents, 'Resources', 'Callback.icns'));
  const code = readdirSync(HERE).filter((name) => name.endsWith('.swift')).map((name) => path.join(HERE, name));
  execFileSync('swiftc', ['-O', '-wmo', ...code, '-o', path.join(contents, 'MacOS', 'Callback')], { stdio: 'inherit' });
  execFileSync('codesign', ['--force', '--sign', '-', path.join(work, 'Callback.app')], { stdio: 'pipe' });
  mkdirSync(out, { recursive: true });
  const target = path.join(out, 'Callback.app');
  rmSync(`${target}.old`, { recursive: true, force: true });
  try {
    renameSyncWithRetry(target, `${target}.old`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  cpSync(path.join(work, 'Callback.app'), target, { recursive: true });
  rmSync(`${target}.old`, { recursive: true, force: true });
  console.log(target);
} finally {
  rmSync(work, { recursive: true, force: true });
}
