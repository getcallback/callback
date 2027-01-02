// The buttons that update Callback and take it back: agent/update.mjs, around a stand-in for setup.mjs. What the real one does is in setup.test.mjs.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newsOfVersion } from '../../agent/newest.mjs';
import { canUpdate, doingIn, reasonIn } from '../../agent/update.mjs';
import { installLine } from '../../engine/lib/computer.mjs';
import { online, whatToDo } from '../../setup.mjs';
import { pageMeanwhile, runFile, wayBack } from '../../web/src/lib/updating.mjs';
import { FOLDER_HEADER, markOf } from '../../web/src/lib/whose.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const UNIX = { skip: process.platform === 'win32' && 'the button is on a Mac only' };
const until = async (is) => { for (let tries = 0; tries < 400; tries += 1) { const now = await is(); if (now) return now; await new Promise((go) => setTimeout(go, 50)); } return assert.fail(`never came: ${is}`); };

test('the page says what setup.mjs is at, and why it stopped, without a command to type', () => {
  const begun = '\nUpdating Callback. It takes a minute or two.\n\n';
  const got = `${begun}  ✓ Copied your files\n  ✓ Got the newest version\n`;
  const building = `${got}    Getting the parts Callback is built from, a few seconds\n  ✓ Got the parts  9s\n    Getting the rest and building the app, about a minute\n`;
  assert.deepEqual([begun, got, building, `${building}  ✓ Built the app  61s\n`].map((log) => doingIn(log)), ['Getting the new version', 'Getting the new version', 'Getting the rest and building the app', 'Starting Callback again']);
  assert.equal(doingIn(begun, true), 'Getting the version from before');

  const line = installLine('--update');
  const back = '\nYou still have version 1.0.0, and nothing is lost.\n';
  assert.equal(reasonIn(`${building}  ✗ Getting the rest and building the app\n\n${whatToDo('ENOSPC', line)}\n${back}`), 'The disk is full. Free up about 2 GB, then press the button again.');
  assert.equal(reasonIn(`${begun}\nI could not reach the place new versions come from. ${online(line, {})}\n`).split('\n')[0], 'I could not reach the place new versions come from. When your connection is back, press the button again.');
  assert.match(reasonIn(`${building}  ✗ Building\n\n${whatToDo('', line)}\n${back}`), /^Press the button again\.\nIf it stops here again, tell us at https:/);
  assert.match(reasonIn(`${building}  ✗ Building\n\n${whatToDo('npm broke\n  code: 1', line)}\n${back}`), /^Press the button again\.\n[^]*paste the lines below[^]*npm broke\n {4}code: 1$/, 'the lines to paste are not taken for steps');
  assert.equal(reasonIn(`${begun}Before an update I copy your files, and that did not work: no room\n\nI changed nothing.\n`), 'Before an update I copy your files, and that did not work: no room\nI changed nothing.');
  assert.match(reasonIn(`${building}TypeError: x is undefined\n    at take (file:///home/tara/callback/setup.mjs:1:1)\n`), /^It stopped before the end\. The reason is at the end of /);
});

test('there is a button only where setup.mjs can stop the app and start it again, and on this computer', () => {
  const kept = { CALLBACK_KEPT: '1' };
  assert.equal(canUpdate('127.0.0.1:3100', { env: {}, mac: true }), false, 'somebody started it by hand');
  assert.equal(canUpdate('127.0.0.1:3100', { env: kept, mac: false }), false);
  assert.match(readFileSync(path.join(ROOT, 'web', 'scripts', 'web-service.mjs'), 'utf8'), /\[path\.join\(webDir, "server\.mjs"\), "start"\], \{ cwd: webDir, env: \{ \.\.\.env, CALLBACK_KEPT: "1" \}/);
});

test('Today does not bring up a version that they went back from, and does the next one', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'left-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'newest-version.json'), JSON.stringify({ on: '2026-01-05', version: '2.1.0' }));
  assert.deepEqual([undefined, '2.1.0', '2.0.9'].map((left) => newsOfVersion(root, '2.0.0', { left })), ['2.1.0', null, '2.1.0']);
});

test('during an update whoever opens a page is sent to the one that says how far it is, and not by the app that comes after it', (t) => {
  const code = mkdtempSync(path.join(tmpdir(), 'meanwhile-'));
  t.after(() => rmSync(code, { recursive: true, force: true }));
  mkdirSync(path.join(code, '.callback'));
  const [before, began, after] = [1, 2, 3].map((minute) => Date.UTC(2026, 0, 5, 9, minute));
  const run = { pid: process.pid, began: new Date(began).toISOString(), page: 'http://127.0.0.1:5/update/a' };
  const says = (facts, startedAt = before) => { writeFileSync(runFile(code), JSON.stringify({ ...run, ...facts })); return pageMeanwhile(code, startedAt); };
  assert.equal(pageMeanwhile(code, before), null, 'no button was ever pressed');
  assert.deepEqual([says({}), says({}, after), says({ ended: run.began }), says({ pid: 2 ** 30 }), says({ page: undefined })], [run.page, null, null, null, null]);
});

/** A copy of the code with a stand-in for setup.mjs, which says how it was started, waits for the file `go`, and then does `does`. The app that answers from that folder is a stand-in too. */
async function button(t, does) {
  const base = mkdtempSync(path.join(realpathSync(tmpdir()), 'button-'));
  const [app, asked, go] = ['app', 'asked', 'go'].map((name) => path.join(base, name));
  for (const part of ['agent/update.mjs', 'engine/lib', 'desktop/open.mjs', 'web/src/lib']) cpSync(path.join(ROOT, part), path.join(app, part), { recursive: true });
  const put = (name, what) => writeFileSync(path.join(app, name), JSON.stringify(what));
  put('package.json', { type: 'module', version: '1.0.0' });
  mkdirSync(path.join(app, '.callback'));
  const servers = [];
  const answers = async (knows = 200) => {
    const server = createServer(({ url }, res) => res.writeHead(url.startsWith('/update/') ? knows : 200, { [FOLDER_HEADER]: markOf(app) }).end());
    servers.push(server);
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    return { port: server.address().port, end: () => server.close().closeAllConnections() };
  };
  const now = await answers();
  put('.callback/setup.json', { port: now.port });
  writeFileSync(path.join(app, 'setup.mjs'), `import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(asked)}, JSON.stringify([process.argv.slice(2), Object.keys(process.env).filter((name) => /^(?:NODE_ENV|PORT|__NEXT_X|CALLBACK_BY_BUTTON)$/.test(name))]) + '\\n');
console.log('    Getting the parts Callback is built from, a few seconds');
while (!existsSync(${JSON.stringify(go)})) await new Promise((next) => setTimeout(next, 20));
${does}`);
  const it = await import(pathToFileURL(path.join(app, 'agent', 'update.mjs')).href);
  t.after(() => {
    for (const server of servers) server.close().closeAllConnections();
    try { process.kill(JSON.parse(readFileSync(runFile(app), 'utf8')).pid); } catch { /* it never started */ }
    rmSync(base, { recursive: true, force: true });
  });
  const before = { ...process.env };
  Object.assign(process.env, { NODE_ENV: 'production', PORT: String(now.port), __NEXT_X: '1' });
  t.after(() => { process.env = before; });
  return { it, now, answers, put, app, asked: () => readFileSync(asked, 'utf8').trim().split('\n').map((line) => JSON.parse(line)), go: () => writeFileSync(go, '') };
}
const read = (page) => fetch(`${page}/now`).then((answer) => answer.json());

test('pressed twice, one update runs, and its page finds the app again on another port, with the new version', UNIX, async (t) => {
  const { it, now, answers, put, asked, go } = await button(t, '');
  const at = `http://localhost:${now.port}`;
  const [page, second] = await Promise.all([it.startUpdate(at), it.startUpdate(at)]);
  assert.equal(second, page);
  assert.equal(await it.startUpdate(at), page, 'also a moment later');
  assert.match(await fetch(page).then((answer) => answer.text()), /I am getting the new version/);
  assert.equal((await fetch(new URL('/update/another', page))).status, 404, 'nobody else can read it');
  await until(async () => (await read(page)).doing === 'Getting the parts Callback is built from');
  assert.equal(it.whatCame(), null, 'nothing has come of it yet');

  now.end();
  const next = await answers();
  put('package.json', { type: 'module', version: '2.0.0' });
  put('.callback/setup.json', { port: next.port });
  go();
  const { app, leads } = await until(async () => { const said = await read(page); return said.app && said; });
  assert.equal(leads, true);
  assert.equal(app, `http://localhost:${next.port}`, 'by the name they use, or what their browser keeps for it is gone');
  assert.deepEqual(it.whatCame(), { back: false, ok: true, to: '2.0.0', said: null, moved: app });
  assert.equal(it.whatCame(Date.now() + 2 * 86_400_000), null, 'said for a day');
  put('package.json', { type: 'module', version: '2.0.1' });
  assert.equal(it.whatCame(), null, 'another version came since, from the terminal');
  assert.deepEqual(asked(), [[['--update'], ['CALLBACK_BY_BUTTON']]], 'once, and without what only the app was started with');
});

test('a version from before the button has no way in, so the page says that it is open elsewhere', UNIX, async (t) => {
  const { it, now, answers, put, go } = await button(t, '');
  const page = await it.startUpdate(`http://127.0.0.1:${now.port}`, true);
  now.end();
  put('.callback/setup.json', { port: (await answers(403)).port });
  put('package.json', { type: 'module', version: '0.9.0' });
  go();
  await until(async () => (await read(page)).ended);
  assert.match(await fetch(page).then((answer) => answer.text()), /You are back on version 0\.9\.0<\/h1>.*open in another window/);
});

test('only who knows the name of that page is let in from it, by a page that holds nothing', (t) => {
  const code = mkdtempSync(path.join(tmpdir(), 'way-back-'));
  t.after(() => rmSync(code, { recursive: true, force: true }));
  mkdirSync(path.join(code, '.callback'));
  assert.equal(wayBack(code, '/update/a'), null, 'no button was ever pressed');
  writeFileSync(runFile(code), JSON.stringify({ page: 'http://127.0.0.1:5/update/a' }));
  assert.deepEqual(['/update/b', '/update/', '/update/a/now', '/jobs'].map((name) => wayBack(code, name)), [null, null, null, null]);
  assert.match(wayBack(code, '/update/a'), /location\.replace\(location\.origin \+ \(to\[0\] === "\/" \?/, 'never to another address');
});

test('an update that fails leads back to the version they had, with the reason, and can be tried again', UNIX, async (t) => {
  const { it, now, asked, go } = await button(t, `console.log('  ✗ Getting the parts Callback is built from'); console.error(${JSON.stringify(`\n${whatToDo('ENOSPC', 'LINE')}`)}.replace('LINE', ${JSON.stringify(installLine('--back'))})); process.exit(1);`);
  const at = `http://127.0.0.1:${now.port}`;
  const page = await it.startUpdate(at, true);
  go();
  await until(async () => (await read(page)).app === at);
  const came = it.whatCame();
  assert.deepEqual([came.back, came.ok, came.to, came.moved], [true, false, '1.0.0', null]);
  assert.match(came.said, /^The disk is full\. Free up about 2 GB, then /);
  const again = await it.startUpdate(at, true);
  assert.notEqual(again, page);
  await until(async () => (await read(again)).app === at);
  assert.deepEqual(asked().map(([flags]) => flags), [['--back'], ['--back']]);
});
