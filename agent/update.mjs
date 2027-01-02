#!/usr/bin/env node
/**
 * What "Update now" and "Go back" start: `setup.mjs --update` or `--back`, beside the app, because that stops the app and starts it again.
 *
 *   node agent/update.mjs <update | back> <where the app answers now>
 *
 * Until the app is back, this answers with a page of its own. It says how far it is, and then leads to the app, also when that has another port by then.
 * Nothing here needs a part that npm brings: the update takes those away while this runs.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stoppedPage } from '../desktop/open.mjs';
import { barlow } from '../engine/lib/barlow.mjs';
import { commandLine, installLine, MAC, OURS, PORT, setupState, short, startApart } from '../engine/lib/computer.mjs';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { renameSyncWithRetry } from '../engine/lib/rename-retry.mjs';
import { isLoopbackHost } from '../web/src/lib/origin-guard.mjs';
import { lastRun, runFile } from '../web/src/lib/updating.mjs';
import { whoAnswers } from '../web/src/lib/whose.mjs';

const ROOT = path.dirname(OURS);
const HERE = fileURLToPath(import.meta.url);
const LOG = path.join(OURS, 'update.log');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const versionIn = (text) => JSON.parse(text).version;
/** What is in this folder now. The update puts another one here while this runs. */
const versionNow = () => versionIn(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/**
 * Whether a button can do it. The app has to be one that setup.mjs stops and starts again (web-service.mjs says so with CALLBACK_KEPT), and not one that somebody started by hand.
 * Only on a Mac: systemd ends everything that a service started along with it, and on Windows nobody has tried it. The page this answers with is on this computer only, so not from a phone.
 */
export const canUpdate = (host, { env = process.env, mac = MAC } = {}) => mac && env.CALLBACK_KEPT === '1' && Boolean(setupState().port) && isLoopbackHost(host);

/** The version that "Go back" brings, or null when there is none. */
export function versionBefore() {
  const { previous } = setupState();
  try { return previous ? versionIn(execFileSync('git', ['-C', ROOT, 'show', `${previous}:package.json`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) : null; } catch { return null; } // git no longer has it
}

const going = () => { const run = lastRun(ROOT); return run && !run.ended && commandLine(run.pid).includes(HERE) ? run.page : null; };

const TOLD_FOR_MS = 86_400_000;
/** What came of the last one, for a day, or until a command in the terminal brings another version. */
export function whatCame(now = Date.now()) {
  const [run, here] = [lastRun(ROOT), versionNow()];
  if (!run || going() || (run.to ?? here) !== here || now - Date.parse(run.ended ?? run.began) > TOLD_FOR_MS) return null;
  // One that never ended was cut off, as when the computer went off. What is here says how far it came.
  const { back, app, was, to = here, ok = to !== run.from, said = ok ? null : 'It was cut off before the end.' } = run;
  return { back, ok, to, said, moved: ok && app && app !== was ? app : null };
}

/** What the app was started with, and an update must not be: npm leaves out half of the parts in production, and a port that is named has to be free. */
const APPS_OWN = /^(?:NODE_ENV|PORT|CALLBACK_(?:ALONE|KEPT|FOLDER_MARK)|_*NEXT_.*|TURBOPACK.*)$/;

async function start(app, back) {
  if (going()) return going();
  rmSync(runFile(ROOT), { force: true });
  writeFileSync(LOG, '');
  startApart([HERE, back ? 'back' : 'update', app], LOG, { cwd: ROOT, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !APPS_OWN.test(name))) });
  for (let tries = 0; tries < 100; tries += 1) {
    const { page } = lastRun(ROOT) ?? {}; // it can even be over by now
    if (page) return page;
    await sleep(100);
  }
  throw new Error(`the update did not start: ${readFileSync(LOG, 'utf8')}`);
}
let starting = null;
/** Start it, and only one: a second press, also in another window, gets the same page. @returns the address of that page */
export const startUpdate = (app, back = false) => (starting ??= start(app, back).finally(() => { starting = null; }));

/** What setup.mjs is at, from what it has printed. It writes "    Building, about a minute" when it begins something, and "  ✓ Built" after it. */
export function doingIn(log, back = false) {
  const lines = log.split('\n');
  const doing = lines.findLast((line) => /^ {2,4}\S/.test(line))?.match(/^ {4}(\S.*), [^,]*$/)?.[1];
  return doing ?? (lines.some((line) => /^ {4}\S/.test(line)) ? 'Starting Callback again' : back ? 'Getting the version from before' : 'Getting the new version');
}

/** Why it stopped, in the words of setup.mjs. They end in a command to type, and here that is a button. */
export function reasonIn(log) {
  const lines = log.split('\n');
  const parts = lines.slice(lines.findLastIndex((line) => /^ {2}[✓✗] /.test(line)) + 1).join('\n').split('\n\n').map((part) => part.trim())
    .filter((part) => part && !/^(?:Updating Callback\. |Going back to the version before\. |You still have version |I put everything back )/.test(part)); // the page says that itself
  if (!parts.length || /^\s+at /m.test(parts.join('\n'))) return `It stopped before the end. The reason is at the end of ${short(LOG)}.`;
  const typed = ['--update', '--back'].map((flag) => installLine(flag)).join('|').replace(/[\\^$.*+?()[\]{}]/g, '\\$&');
  return parts.join('\n').replace(new RegExp(`(r)un(?: it once more)?: (?:${typed})`, 'gi'), (_, first) => `${first === 'R' ? 'P' : 'p'}ress the button again.`);
}

/** The colours are those of the window on a Mac (desktop/Page.swift). `look`: light or dark, when they chose one in the app, which has another address and so cannot tell this page. */
const head = (title) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} | Callback</title>
<style>${barlow()}:root{color-scheme:light dark}html{background:light-dark(#fff,#1f1f1f);color:light-dark(#1c1c1e,#f2f2f2);font:16px/1.5 "Barlow Screen",system-ui}main{max-width:36rem;margin:20vh auto 0;padding:0 1.25rem}h1{margin:0;font-size:28px;font-weight:600;line-height:1.25;text-wrap:balance}p{margin:12px 0 0;text-wrap:pretty}.quiet{color:light-dark(#5e5e62,#a9a9ad)}#doing{margin-top:24px;font-weight:600}#time{margin-top:4px;font-size:13px;font-variant-numeric:tabular-nums}
#doing::before{content:"";display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:50%;background:light-dark(#0f5f47,#8fd3b6);vertical-align:1px;animation:breathe 1.8s ease-in-out infinite}@keyframes breathe{50%{opacity:.35}}@media(prefers-reduced-motion:reduce){#doing::before{animation:none}}</style>`;
const pageOf = ({ back, began, was }) => `${head(back ? 'Going back to the version before' : 'Getting the new version')}
<main data-was="${was}" data-began="${Date.parse(began)}"><h1>${back ? 'I am going back to the version before' : 'I am getting the new version'}</h1><p class="quiet">This takes a minute or two. Leave this page open.</p><p id="doing" role="status"></p><p id="time" class="quiet"></p></main>
<script>
const { was, began } = document.querySelector('main').dataset;
document.documentElement.style.colorScheme = new URLSearchParams(location.search).get('look') ?? '';
const go = (app) => location.replace(app + location.pathname + location.search); // the app knows this name too, and goes on from there (web/src/lib/updating.mjs)
const say = (id, words) => { const at = document.getElementById(id); if (at.textContent !== words) at.textContent = words; };
const many = (n, what) => n + ' ' + what + (n === 1 ? '' : 's');
let missed = 0;
const look = async () => {
  const now = await fetch(location.pathname + '/now').then((answer) => answer.json()).catch(() => null);
  missed = now ? 0 : missed + 1;
  if (now?.ended) return now.app && now.leads ? go(now.app) : location.reload();
  if (now) say('doing', now.doing);
  // Whoever answers here is gone, as after a restart of the computer. The app can tell what came of it.
  if (missed > 5 && await fetch(was, { mode: 'no-cors' }).then(() => true, () => false)) return go(was);
  const seconds = Math.max(0, Math.round((Date.now() - began) / 1000));
  say('time', (seconds > 59 ? many(Math.floor(seconds / 60), 'minute') + ' ' : '') + many(seconds % 60, 'second') + ' so far');
  setTimeout(look, 1000);
};
look();
</script></html>`;
/** A version from before there was a button has no way in from here, and opens itself. */
const leftPage = ({ to }) => `${head(`Version ${to}`)}<main><h1>You are back on version ${to}</h1><p class="quiet">It is open in another window, so you can close this page.</p></main></html>`;
/** How long the app may take to answer after setup.mjs is done. */
const START_MS = 2 * 60_000;
/** A page in the background looks only once a minute, and a computer can sleep. */
const STAY_MS = 10 * 60_000;

async function main([what, app]) {
  process.umask(0o022); // the app keeps all it writes to one account, and what is installed is as from a terminal
  let run = { pid: process.pid, back: what === 'back', from: versionNow(), began: new Date().toISOString(), was: new URL(app).origin };
  const keep = (facts) => {
    run = { ...run, ...facts };
    writeFileSync(`${runFile(ROOT)}.new`, JSON.stringify(run));
    renameSyncWithRetry(`${runFile(ROOT)}.new`, runFile(ROOT));
  };
  const place = `/update/${randomUUID()}`; // nobody but who pressed the button knows it, so no other page can read what is said here
  const server = createServer(({ url }, res) => {
    const at = url.split('?')[0];
    const [status, type, body] = at === place ? [200, 'text/html', !run.ended ? pageOf(run) : !run.app ? stoppedPage() : run.leads ? pageOf(run) : leftPage(run)]
      : at === `${place}/now` ? [200, 'application/json', JSON.stringify({ doing: doingIn(readFileSync(LOG, 'utf8'), run.back), ended: Boolean(run.ended), app: run.app, leads: run.leads })] : [404, 'text/plain', ''];
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  keep({ page: `http://127.0.0.1:${server.address().port}${place}` });
  const code = await new Promise((resolve) => {
    spawn(process.execPath, [path.join(ROOT, 'setup.mjs'), `--${what}`], { cwd: ROOT, env: { ...process.env, CALLBACK_BY_BUTTON: '1' }, stdio: ['ignore', 'inherit', 'inherit'] }).once('error', () => resolve(1)).once('close', resolve);
  });
  const at = (name) => `http://${name}:${setupState().port ?? PORT}`; // it can have another port now
  let answers = false;
  for (const until = Date.now() + START_MS; !(answers = await whoAnswers(at('127.0.0.1'), ROOT) === 'ours') && Date.now() < until;) await sleep(500);
  const leads = answers && await fetch(at('127.0.0.1') + place).then((answer) => answer.ok, () => false);
  keep({ ended: new Date().toISOString(), leads, ok: code === 0, to: versionNow(), said: code === 0 ? null : reasonIn(readFileSync(LOG, 'utf8')), app: answers ? at(new URL(app).hostname) : null });
  setTimeout(() => process.exit(), STAY_MS);
}

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  validateFlags(args, ['--help'], 'Usage: node agent/update.mjs <update | back> <where the app answers now>');
  await main(args);
}
