#!/usr/bin/env node
/**
 * Opens Callback in a window of its own, on Windows and Linux. The Mac has a program of its own, which main.swift begins.
 *
 *   node desktop/open.mjs [--quiet] [--env KEY=VALUE]
 *
 *   --quiet   only start it, for when the computer starts
 *   --env     as web/scripts/web-service.mjs takes it: their own folder or port
 *
 * The window is their own browser without its bars, so a link opens where they are signed in. Firefox has no such window, and shows a tab.
 */
import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { commandLine, installLine, OURS, PORT, SERVICE, serverPid, setupState, startServer, stopServer, TERMINAL, WIN } from '../engine/lib/computer.mjs';
import { barlow } from '../engine/lib/barlow.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { definitionPath, parseRunArgs, SERVICE as NAMES } from '../web/src/lib/web-service.mjs';
import { whoAnswers } from '../web/src/lib/whose.mjs';

const CHROMIUM = /(?:^|[\\/.])(?:google-chrome|chrome|chromium|msedge|microsoft[-.]edge|brave|vivaldi)[^\\/]*$/i;

const run = (command, ...args) => { const { status, stdout } = spawnSync(command, args, { encoding: 'utf8', windowsHide: true }); return status === 0 ? stdout : ''; };

/** The program behind `reg query`, whose answer looks like: (Default)  REG_SZ  "C:\\Program Files\\x.exe" --single-argument %1 */
export const programIn = (said) => said.match(/REG_(?:EXPAND_)?SZ\s+"?([^"\r\n]+?\.exe)\b/i)?.[1] ?? null;
/** On Linux a browser goes by the name of its entry in the list of programs: google-chrome.desktop, chromium_chromium.desktop. */
export const commandsFor = (entry) => (CHROMIUM.test(entry) ? [entry.replace(/\.desktop$/, ''), entry.replace(/\.desktop$|_.*$/g, ''), ...(/^chromium/.test(entry) ? ['chromium', 'chromium-browser'] : /chrome/.test(entry) ? ['google-chrome', 'google-chrome-stable'] : [])] : []);

/** The browser they use, when it can show a page as an app, or null. */
function appBrowser() {
  if (WIN) {
    const id = run('reg', 'query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\http\\UserChoice', '/v', 'ProgId').match(/REG_SZ\s+(\S+)/)?.[1];
    const theirs = id && programIn(run('reg', 'query', `HKCR\\${id}\\shell\\open\\command`, '/ve'));
    if (theirs) return CHROMIUM.test(theirs) && existsSync(theirs) ? theirs : null;
    return programIn(run('reg', 'query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe', '/ve')); // they never chose one
  }
  const found = (name) => (process.env.PATH ?? '').split(path.delimiter).map((folder) => path.join(folder, name)).find((file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } });
  return commandsFor(run('xdg-settings', 'get', 'default-web-browser').trim()).map(found).find(Boolean) ?? null;
}

const start = (command, ...args) => new Promise((resolve) => {
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('spawn', () => { child.unref(); resolve(true); });
});

async function show(address) {
  const browser = appBrowser();
  if (browser && await start(browser, `--app=${address}`, '--no-first-run')) return;
  await start(WIN ? 'explorer.exe' : 'xdg-open', address);
}

/** Ask systemd, when it is what starts this Callback at login. */
function systemd(verb) {
  const unit = WIN ? null : definitionPath({ platform: 'linux', home: homedir(), xdgConfigHome: process.env.XDG_CONFIG_HOME });
  return Boolean(unit) && existsSync(unit) && readFileSync(unit, 'utf8').includes(SERVICE) && spawnSync('systemctl', ['--user', verb, NAMES.systemdUnit]).status === 0;
}
function startCallback(passed) {
  if (!systemd('start') && !serverPid()) startServer(passed);
}

/** What a person sees when Callback does not come up. The window on a Mac shows it too. */
export const stoppedPage = () => `<!doctype html><meta charset="utf-8"><title>Callback</title><style>${barlow()}:root{color-scheme:light dark}body{font:17px/1.5 "Barlow Screen",system-ui;max-width:34rem;margin:20vh auto;padding:0 1rem}h1{font-weight:600}code{font:inherit}code{user-select:all;overflow-wrap:anywhere}</style><h1>Callback did not start</h1><p>Your files are safe. To repair it, paste this line into ${TERMINAL}:</p><p><code>${installLine().replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</code></p>`;

async function main() {
  const args = process.argv.slice(2);
  validateFlags(args, ['--quiet', '--env', '--help', '-h'], 'Usage: node desktop/open.mjs [--quiet] [--env KEY=VALUE]', { valueFlags: ['--env'], requireOperand: true, rejectPositionals: true });
  const [quiet, passed] = [args.includes('--quiet'), args.filter((arg) => arg !== '--quiet')];
  const state = setupState();
  const port = Number(parseRunArgs(passed).PORT ?? state.port ?? PORT);
  const address = `http://127.0.0.1:${port}/`;
  const updating = Boolean(state.by) && commandLine(state.by).includes('setup.mjs'); // it starts Callback itself when it is done
  const who = () => whoAnswers(address, path.dirname(OURS));
  // Ours from before 1.7 cannot say so, and goes on after a `git pull`. Stopped, it leaves the port to the new version. Another program does not.
  if (!updating && port === (state.port ?? PORT) && await who() === 'other') {
    systemd('stop');
    stopServer();
  }
  if (await who() !== 'ours') {
    if (!updating) startCallback(passed);
    if (quiet) return;
    for (const until = Date.now() + (updating ? 15 : 3) * 60_000; ;) {
      const now = await who();
      if (now === 'ours') break;
      if (Date.now() > until || (now === 'other' && !updating)) { // setup gives Callback another port when somebody else has this one
        const page = path.join(OURS, 'stopped.html');
        writeFileSync(page, stoppedPage());
        return void await start(WIN ? 'explorer.exe' : 'xdg-open', page);
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  if (!quiet) await show(address);
}

if (isMainModule(import.meta.url)) await main();
