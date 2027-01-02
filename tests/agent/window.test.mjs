// The window on a Mac: what macOS reads about it, and that its program fits every macOS we name.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ourApp, REFUSED } from '../../agent/alerts.mjs';
import { plist } from '../../desktop/plist.mjs';
import { MENU } from '../../web/src/lib/nav-destinations.mjs';
import { markOf } from '../../web/src/lib/whose.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const MAC = process.platform === 'darwin';
const noSwift = !MAC || spawnSync('xcode-select', ['-p']).status !== 0;

test('the app knows its version, its port and its folder', { skip: !MAC && 'plutil is a part of macOS' }, () => {
  const says = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: plist('3210'), encoding: 'utf8' }));
  assert.equal(says.CFBundleIdentifier, 'app.callback.desktop');
  assert.equal(says.CFBundleShortVersionString, JSON.parse(read('web/package.json')).version);
  assert.equal(says.CallbackPort, '3210');
  assert.equal(says.CallbackFolder, markOf(ROOT.replace(/\/$/, '')));
});

test('the sidebar has the places of the menu, with the same names', () => {
  const places = [...read('desktop/App.swift').split('let places = [')[1].split('\n]')[0].matchAll(/Place\(href: "([^"]+)", title: "([^"]+)"/g)];
  assert.deepEqual(places.map(([, href, label]) => ({ href, label })), MENU.map(({ href, label }) => ({ href, label })));
});

test('a link from outside opens a place, and never a page that does something', { skip: noSwift && "needs Apple's command line tools" }, (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'links-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const placeIn = read('desktop/Alerts.swift').match(/^func placeIn[^]+?\n}$/m)[0];
  writeFileSync(path.join(folder, 'main.swift'), `import Foundation
struct Place { let href: String }
let places = ${JSON.stringify(MENU.map(({ href }) => href))}.map(Place.init)
${placeIn}
for link in CommandLine.arguments.dropFirst() { print(URL(string: link).flatMap(placeIn) ?? "no") }`);
  execFileSync('swiftc', ['-j1', path.join(folder, 'main.swift'), '-o', path.join(folder, 'links')]);
  const opens = {
    'callback://jobs?job=12': '/jobs?job=12',
    'callback://applications/3': '/applications/3',
    'callback://settings': '/settings',
    'callback://': '/',
    'callback://jobs?job=12&add=https://evil.example': '/jobs?job=12',
    'callback://applications/3/cv': 'no',
    'callback://apply?application=3': 'no',
    'callback://api/schedule': 'no',
    'callback://jobs/../api/work': 'no',
    'callback://jobs/%2e%2e%2fapi': 'no',
    'callback://jobs//evil.example': 'no',
    'https://jobs': 'no',
  };
  assert.deepEqual(execFileSync(path.join(folder, 'links'), Object.keys(opens), { encoding: 'utf8' }).trimEnd().split('\n'), Object.values(opens));
});

test('an alert goes through our own window only when that was made from this version', (t) => {
  const app = path.join(mkdtempSync(path.join(tmpdir(), 'app-')), 'Callback.app');
  t.after(() => rmSync(path.dirname(app), { recursive: true, force: true }));
  assert.equal(ourApp(app), null, 'the window was never built');
  assert.equal(ourApp(null), null, 'and on Linux and Windows there is none');
  mkdirSync(path.join(app, 'Contents'), { recursive: true });
  writeFileSync(path.join(app, 'Contents', 'Info.plist'), plist('3210').replace(/(<key>CFBundleShortVersionString<\/key><string>)[^<]+/, '$11.7.9'));
  assert.equal(ourApp(app), null, 'an older one would open its window instead');
  writeFileSync(path.join(app, 'Contents', 'Info.plist'), plist('3210'));
  assert.equal(ourApp(app), path.join(app, 'Contents', 'MacOS', 'Callback'));
  assert.ok(read('desktop/Alerts.swift').includes(`== .denied { exit(${REFUSED}) }`), 'it says that they refused the way I read it, or Settings never hears of it');
});

test('the program can be built for macOS 13, on both kinds of Mac', { skip: noSwift && "needs Apple's command line tools" }, () => {
  const code = readdirSync(path.join(ROOT, 'desktop')).filter((name) => name.endsWith('.swift')).map((name) => path.join(ROOT, 'desktop', name));
  for (const kind of ['arm64', 'x86_64']) {
    const { status, stderr } = spawnSync('swiftc', ['-typecheck', '-target', `${kind}-apple-macos13.0`, ...code], { encoding: 'utf8' });
    assert.equal(status, 0, stderr);
  }
});
