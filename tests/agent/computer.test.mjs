import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commandsFor, programIn } from '../../desktop/open.mjs';
import { commandLine, desktopEntry, isMorning, makeShortcut, morningPlan, npmCommand, readShortcut, startApart, WIN, withFolders, words } from '../../engine/lib/computer.mjs';

const ON_WINDOWS = { skip: !WIN && 'only Windows has these' };
function folder(t, name = 'callback computer') {
  const dir = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'callback-'))), name);
  mkdirSync(dir);
  t.after(() => rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}
async function until(is) {
  for (let i = 0; i < 100; i += 1) { if (await is()) return; await new Promise((resolve) => setTimeout(resolve, 100)); }
  assert.fail('it did not happen within 10 seconds');
}

test('folders are added to PATH whatever its name is written like, and it stays one name', () => {
  const sep = path.delimiter;
  assert.deepEqual(withFolders({ Path: 'b', A: '1' }, ['a'], ['c']), { Path: `a${sep}b${sep}c`, A: '1' });
  assert.deepEqual(withFolders({}, ['a']), { PATH: 'a' });
});

test('npm starts on this computer', () => {
  const [command, args] = npmCommand('--version');
  assert.match(spawnSync(command, args, { encoding: 'utf8' }).stdout, /^\d+\.\d+/);
});

test('the morning run starts once a day, at its hour or as soon after it as the computer is on', () => {
  const at = (day, hour) => new Date(2026, 11, day, hour, 5);
  const late = morningPlan({ script: 's', root: 'r', hour: 7 }, at(26, 15));
  assert.equal(isMorning(late, at(26, 16)), false, 'switched on in the afternoon, it starts tomorrow');
  assert.equal(isMorning(late, at(27, 6)), false);
  assert.equal(isMorning(late, at(27, 9)), true, 'the computer was off at seven');
  assert.equal(isMorning(morningPlan({ script: 's', root: 'r', hour: 7 }, at(26, 5)), at(26, 7)), true, 'switched on before seven, it starts today');
});

test('the browser they use is recognised by what the system says about it', () => {
  assert.equal(programIn('\r\nHKEY_CLASSES_ROOT\\ChromeHTML\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1\r\n'), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.equal(programIn('    (Default)    REG_SZ    C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe\r\n'), 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
  assert.equal(programIn(''), null);
  assert.equal(commandsFor('google-chrome.desktop')[0], 'google-chrome');
  assert.ok(commandsFor('chromium_chromium.desktop').includes('chromium'), 'the one from the snap store');
  for (const name of ['com.google.Chrome', 'com.brave.Browser', 'com.microsoft.Edge']) assert.equal(commandsFor(`${name}.desktop`)[0], name, 'the one from Flatpak');
  assert.equal(commandsFor('microsoft-edge.desktop')[0], 'microsoft-edge');
  assert.deepEqual(commandsFor('firefox.desktop'), [], 'it has no window without bars');
});

test('an entry in the list of programs starts the right files, whatever is in their names', () => {
  const entry = desktopEntry(['/home/a b/no$de', '/opt/100%/open.mjs']);
  assert.match(entry, /^Exec="\/home\/a b\/no\\\\\$de" "\/opt\/100%%\/open\.mjs"$/m);
  assert.match(entry, /^Terminal=false$/m);
});

test('a program that runs apart goes on by itself, and is known by what it was started with', async (t) => {
  const log = path.join(folder(t), 'its.log');
  const pid = startApart(['-e', 'console.log(process.ppid); setTimeout(() => {}, 60_000)', 'callback-apart'], log);
  try {
    await until(() => existsSync(log) && /\d/.test(readFileSync(log, 'utf8')));
    assert.match(commandLine(pid), /callback-apart/);
  } finally {
    process.kill(pid, 'SIGKILL');
  }
  await until(() => commandLine(pid) === '');
});

test('no program that runs apart opens a black window', ON_WINDOWS, async (t) => {
  const log = path.join(folder(t), 'its.log');
  // A console program without a window of its own says 0 here.
  const ask = `Add-Type -Name W -Namespace C -MemberDefinition '[DllImport("kernel32.dll")] public static extern System.IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);'; [C.W]::IsWindowVisible([C.W]::GetConsoleWindow())`;
  startApart(['-e', `require('node:child_process').execFile('powershell', ['-NoProfile', '-Command', ${JSON.stringify(ask)}], (err, out) => console.log('window: ' + out))`], log);
  await until(() => /window: \w/.test(readFileSync(log, 'utf8')));
  assert.match(readFileSync(log, 'utf8'), /window: False/);
});

test('a shortcut keeps names with spaces, and in Hindi', ON_WINDOWS, (t) => {
  const file = path.join(folder(t, 'राज Müller'), 'Callback.lnk');
  const script = path.join(path.dirname(file), 'open.mjs');
  makeShortcut(file, [script, '--quiet', '--env', 'PORT=3100']);
  assert.deepEqual(words(readShortcut(file)), [process.execPath, script, '--quiet', '--env', 'PORT=3100']);
});
