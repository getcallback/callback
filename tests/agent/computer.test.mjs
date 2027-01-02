import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commandsFor, programIn } from '../../desktop/open.mjs';
import { commandLine, desktopEntry, isMorning, makeShortcut, morningPlan, npmCommand, readShortcut, short, startApart, WIN, withFolders, words } from '../../engine/lib/computer.mjs';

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

test('a path in a line to paste reaches the program whole, whatever the folder is called', { skip: WIN && 'it has no sh' }, () => {
  const home = '/people/tara';
  for (const name of ['callback', 'Noël', 'राज', "O'Brien", 'a b', 'jobs&more', 'jobs(2)', 'a;b', "Zoë's old Mac"]) {
    const line = `printf %s ${short(`${home}/${name}/install.sh`, home)}`;
    assert.equal(spawnSync('sh', ['-c', line], { encoding: 'utf8', env: { ...process.env, HOME: home } }).stdout, `${home}/${name}/install.sh`, name);
  }
  assert.equal(short(`${home}/callback/install.sh`, home), '~/callback/install.sh');
});

test('what is started after Homebrew replaced the Node that runs this still starts', { skip: WIN && 'it has no Homebrew' }, async (t) => {
  const dir = folder(t);
  const [cellar, link] = [path.join(dir, 'Cellar', 'node'), path.join(dir, 'opt', 'node')];
  for (const version of ['1', '2']) { mkdirSync(path.join(cellar, version, 'bin'), { recursive: true }); symlinkSync(process.execPath, path.join(cellar, version, 'bin', 'node')); }
  mkdirSync(path.dirname(link));
  symlinkSync(path.join(cellar, '1'), link);
  const code = `import { rmSync, symlinkSync } from 'node:fs';
    process.execPath = ${JSON.stringify(path.join(cellar, '1', 'bin', 'node'))};
    const { startApart } = await import(${JSON.stringify(new URL('../../engine/lib/computer.mjs', import.meta.url).href)});
    rmSync(${JSON.stringify(path.join(cellar, '1'))}, { recursive: true }); rmSync(${JSON.stringify(link)}); symlinkSync(${JSON.stringify(path.join(cellar, '2'))}, ${JSON.stringify(link)});
    startApart(['-e', 'console.log("started")'], ${JSON.stringify(path.join(dir, 'worker.log'))});`;
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }).stderr, '');
  await until(() => readFileSync(path.join(dir, 'worker.log'), 'utf8').includes('started'));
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

test('a program that has only just begun is known by its name', { skip: process.platform === 'win32' }, (t) => {
  for (let i = 0; i < 50; i += 1) {
    const child = spawn('sleep', ['20']);
    t.after(() => child.kill());
    assert.match(commandLine(child.pid), /sleep 20/);
  }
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

test('a program is known in a folder with accents too, also when the computer was given no language', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:LANG|LC_)/.test(name)));
  const asks = `import(${JSON.stringify(new URL('../../engine/lib/computer.mjs', import.meta.url).href)}).then(({ commandLine }) => console.log(commandLine(process.pid)))`;
  assert.match(spawnSync(process.execPath, ['-e', asks, 'Noël Müller'], { encoding: 'utf8', env }).stdout, /Noël Müller/);
});

test('a log that has grown past 1 MB is put beside a new one, and no line of a program that still writes is lost', async (t) => {
  const dir = folder(t);
  const [log, morning, small] = ['worker.log', 'morning.log', 'small.log'].map((name) => path.join(dir, name));
  const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const pid = startApart(['-e', 'let n = 0; setInterval(() => console.log(`line ${n += 1}.`), 5)'], log);
  try {
    await until(() => read(log).includes('line 3.'));
    for (const file of [log, morning]) appendFileSync(file, `${'x'.repeat(1_000_001)}\n`);
    writeFileSync(small, 'one line\n');
    startApart(['-e', 'console.log("the next one")'], log);
    await until(() => read(log).includes('the next one'));
    const now = Number(read(`${log}.old`).match(/line (\d+)\.\s*$/)?.[1] ?? 0);
    await until(() => read(`${log}.old`).includes(`line ${now + 5}.`));
  } finally {
    process.kill(pid, 'SIGKILL');
  }
  const lines = [...`${read(`${log}.old`)}${read(log)}`.matchAll(/line (\d+)\./g)].map(([, n]) => Number(n));
  assert.deepEqual(lines, lines.map((_, i) => i + 1), 'every line is there once');
  assert.deepEqual([statSync(log).size < 100, existsSync(morning), statSync(`${morning}.old`).size > 1_000_000, read(small)], [true, false, true, 'one line\n']);
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('lock')), []);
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
