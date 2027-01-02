import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { nodeFloor } from '../../engine/lib/node-floor.mjs';
import { agreed, browserLine, browserNeeds, browserParts, forReport, howFar, online, taken, whatToDo, withPort } from '../../setup.mjs';
import { hasChrome } from '../../engine/lib/computer.mjs';
import { launchdPlist } from '../../agent/morning.mjs';
import { addWork, listWork, pauseWork } from '../../agent/work.mjs';
import { argsIn } from '../../web/src/lib/web-service.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** A folder with all that a shell, a plist and a script can trip over. */
const ZOE = "Zoë's old Mac";
/** A path between single quotes in a script for sh. */
const inSh = (file) => file.replaceAll("'", "'\\''");

test('a failed step names the one thing to do', () => {
  assert.match(whatToDo('npm error code ENOSPC', 'again'), /disk is full/);
  assert.match(whatToDo('npm error EACCES: permission denied', 'again'), process.platform === 'win32' ? /Close Callback and any editor/ : /chown/);
  assert.match(whatToDo('npm error code ENOTFOUND', 'again'), /internet connection/);
  assert.match(whatToDo('npm error code EHOSTUNREACH', 'again'), /internet connection/);
  assert.match(whatToDo('npm error code EACCES\nnpm error FetchError: request to https://registry.npmjs.org/yaml failed, reason: connect EACCES 192.0.2.1:443', 'again'), /firewall/, 'no file is closed to them, the way out is');
  assert.match(whatToDo('npm error 407 Proxy Authentication Required', 'again'), /asks for a name and a password/);
  assert.match(online('again', { HTTPS_PROXY: 'http://tara:secret@proxy.example.com:8080' }, false), /through the proxy http:\/\/proxy\.example\.com:8080\. When that answers again, run: again\nIf you need no proxy here, run: HTTPS_PROXY= again$/);
  assert.match(online('again', { HTTPS_PROXY: 'http://proxy.example.com:8080' }, true), /run: \$env:NO_PROXY = '\*'; again$/);
  assert.match(whatToDo('Type error: nope', 'again'), /^Run it once more: again\nIf it stops here again, tell us at https:\/\/github\.com\/getcallback\/callback\/issues\/new\?template=bug\.yml\nand paste [^]*\n\n {2}Type error: nope$/);
});

test('the lines for a report have the last of the log, without the name of their folder or the password of a proxy', () => {
  const log = `${Array.from({ length: 40 }, (_, at) => `line ${at}`).join('\n')}\n\x1b[31mnpm error path /home/zoe quill/callback/web\x1b[0m\n\nnpm error file:///home/zoe%20quill/x as zoe quill\nnpm error http://tara:secret@proxy.example.com:8080\n`;
  const lines = forReport(log, '/home/zoe quill');
  assert.deepEqual([lines.length, ...lines.slice(-3)], [12, 'npm error path ~/callback/web', 'npm error file://~/x as ~', 'npm error http://proxy.example.com:8080']);
});

test('one answer to the one question: all, none, or all but the numbers they type', () => {
  const [names, none] = [['claude', 'app', 'start'], new Map()];
  assert.deepEqual([agreed(names, '', none), agreed(names, 'no', none), agreed(names, '1, 3', none), agreed(names, '13', none)], [names, [], ['app'], names]);
  assert.deepEqual(agreed(names, '1', new Map([['claude', 'no'], ['start', 'yes']])), ['start'], 'what install.sh asked is not on the list, so the first number is the app');
});

test('the line that repairs the browser downloads it too, and is one that the terminal takes', () => {
  const line = (...how) => browserLine(...how).replace(/ \S*playwright\S* /, ' cli ');
  assert.equal(line('/n/node', false, false), '/n/node cli install chromium');
  assert.equal(line('/n/node', false, true), '/n/node cli install --with-deps chromium');
  assert.equal(line('C:\\n\\node.exe', true, false), 'C:\\n\\node.exe cli install chromium');
  assert.equal(line('C:\\Program Files\\node.exe', true, false), '& "C:\\Program Files\\node.exe" cli install chromium');
  assert.equal(line("C:\\O'Brien\\node.exe", true, false), '& "C:\\O\'Brien\\node.exe" cli install chromium');
});

test('a Linux without apt is told where the libraries come from, and nobody else is', () => {
  assert.match(browserNeeds(true, false), /no Firefox and no Chromium, install one of them first/);
  assert.deepEqual([browserNeeds(true, true), browserNeeds(false, false)], ['', '']);
});

test('the count of the download goes by the browser, and not by the small parts after it', () => {
  assert.equal(howFar('| 50% of 126.1 MiB\n|  60% of 126.1 MiB\n'), '60% of 132 MB');
  assert.equal(howFar('|100% of 126.1 MiB\n| 10% of 0.1 MiB\n|100% of 1.3 MiB\n'), '100% of 132 MB');
  assert.equal(howFar('|100% of 0.1 MiB'), null);
});

test('the line with another port is one that the terminal takes', () => {
  assert.match(withPort(3101, true), /^\$env:PORT = 3101; \S/);
  assert.match(withPort(3101, false), /^PORT=3101 \S/);
});

test('the whole browser is downloaded only where no Google Chrome can fill in the forms', () => {
  assert.equal(hasChrome(() => false), false);
  assert.equal(hasChrome((file) => /chrome/i.test(file)), true);
  assert.deepEqual(browserParts(false), ['install', 'chromium']);
  assert.deepEqual(browserParts(true), ['install', '--only-shell', 'chromium']);
});

test('signing in is left to the app, because Claude Code crashes on the terminal of a piped installer', () => {
  const script = readFileSync(path.join(ROOT, 'setup.mjs'), 'utf8');
  assert.doesNotMatch(script, /'login'/);
  assert.match(script, /sign in to Claude. Callback has a button for that/);
});

test('a port in use is seen as taken', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  assert.equal(await taken(port), true);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await taken(port), false);
});

test('a port that no program may have is taken too, though nobody answers there', async () => {
  const allowed = await new Promise((go) => { const trial = createServer().once('error', () => go(false)).listen(81, '127.0.0.1', () => trial.close(() => go(true))); });
  assert.equal(await taken(81), !allowed); // most systems keep the low ports for themselves
});

test('a dry run of removing it removes nothing', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'callback-copies-'));
  const base = path.join(parent, 'Callback backup');
  const dry = () => execFileSync(process.execPath, ['setup.mjs', '--uninstall', '--dry-run'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CALLBACK_BACKUP_DIR: base } });
  try {
    assert.doesNotMatch(dry(), /The copy in/);
    mkdirSync(base);
    assert.ok(dry().includes(`The copy in "${base}" stays either way.`), 'a copy they made is not gone with the app');
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
  const printed = dry();
  assert.match(printed, /^I would remove:/);
  assert.match(printed, /node_modules/);
  assert.ok(readFileSync(path.join(ROOT, 'node_modules', 'playwright', 'package.json')));
});

test('install.sh accepts the same Node versions as setup.mjs', () => {
  const script = readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  const [, body] = script.match(/new_enough\(\) \{ "\$1" -e '(.+?)'/);
  for (const version of ['18.20.8', '20.19.0', '22.18.0', '22.19.0', '23.3.0', '23.4.0', '24.0.0', '26.1.0']) {
    let code;
    new Function('process', body)({ versions: { node: version }, exit: (n) => { code = n; } });
    assert.equal(code === 0, nodeFloor(version).pass, version);
  }
});

test('an update renews the Node.js it downloaded once, and goes on with it when that does not work', { skip: process.platform === 'win32' }, (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(path.dirname(path.join(home, name)), { recursive: true }); writeFileSync(path.join(home, name), text, { mode: 0o755 }); };
  const node = (version) => `#!/bin/sh\ncase "$*" in '-p process.version') echo ${version} ;; '-p process.arch') echo x64 ;; *) exec '${process.execPath}' "$@" ;; esac\n`;
  const standIn = (name, does) => put(`bin/${name}`, `#!/bin/sh\n${does}\n`);
  for (const [name, does] of [['uname', '[ "$*" = -m ] && echo x86_64 || echo Linux'], ['git', 'exit 0'], ['node', 'exit 1']]) standIn(name, does);
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
  put('agent/work.mjs', '');
  put('setup.mjs', "console.log('setup', ...process.argv.slice(2));\n");
  put('.callback/node/bin/node', node('v24.1.0'));
  // The smaller package, on a computer that can unpack it.
  const file = `node-v24.9.0-linux-x64.tar.${spawnSync('sh', ['-c', 'command -v xz'], { env: { PATH: '/usr/bin:/bin' } }).status === 0 ? 'xz' : 'gz'}`;
  put('new/bin/node', node('v24.9.0'));
  execFileSync('tar', ['-caf', path.join(home, file), '-C', home, 'new']);
  const sum = createHash('sha256').update(readFileSync(path.join(home, file))).digest('hex');
  const asks = path.join(home, 'asks');
  const online = (published) => standIn('curl', `echo "$2" >> '${asks}'\ncase $2 in *SHASUMS256.txt) echo '${published}  ${file}' ;; *) cp '${path.join(home, file)}' "$4" ;; esac`);
  const run = (...flags) => spawnSync('sh', [path.join(home, 'install.sh'), ...flags], { env: { HOME: home, PATH: `${path.join(home, 'bin')}:/usr/bin:/bin` }, encoding: 'utf8' }).stdout;
  const has = () => execFileSync(path.join(home, '.callback', 'node', 'bin', 'node'), ['-p', 'process.version'], { encoding: 'utf8' }).trim();

  standIn('curl', 'exit 6');
  assert.equal(run('--update'), 'setup --update\n', 'no internet');
  online('0'.repeat(64));
  assert.equal(run(), 'setup\n', 'a repair changes no Node.js');
  assert.match(run('--update'), /I could not get the newer Node\.js, so I use the one that is here\.\nsetup --update\n$/, 'not what nodejs.org says it is');
  assert.equal(has(), 'v24.1.0');
  online(sum);
  assert.equal(run('--update'), 'Downloading Node.js\nsetup --update\n');
  assert.equal(has(), 'v24.9.0');
  rmSync(asks);
  assert.equal(run('--update'), 'setup --update\n');
  assert.equal(readFileSync(asks, 'utf8').trim().split('\n').length, 1, 'it is the newest, so nothing is downloaded');
});

test('install.sh leaves a folder with something else in it alone', { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  try {
    mkdirSync(path.join(home, 'callback'));
    writeFileSync(path.join(home, 'callback', 'thesis.txt'), 'mine');
    copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
    const { status, stderr } = spawnSync('sh', [path.join(home, 'install.sh')], { env: { HOME: home, PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(status, 1);
    assert.match(stderr, /something else in it/);
    assert.equal(readFileSync(path.join(home, 'callback', 'thesis.txt'), 'utf8'), 'mine');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('install.sh says when it may not write there, and does not blame the connection', { skip: process.platform === 'win32' }, (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  const closed = path.join(home, 'closed');
  t.after(() => { chmodSync(closed, 0o755); rmSync(home, { recursive: true, force: true }); });
  for (const dir of ['bin', 'closed/taken']) mkdirSync(path.join(home, dir), { recursive: true });
  for (const [name, does] of [['uname', 'echo Linux'], ['git', 'echo "$*"; exit 1']]) writeFileSync(path.join(home, 'bin', name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
  for (const dir of ['closed/taken', 'closed']) chmodSync(path.join(home, dir), 0o555);
  const into = (dir) => spawnSync('sh', [path.join(home, 'install.sh')], { env: { HOME: home, PATH: `${path.join(home, 'bin')}:/usr/bin:/bin`, CALLBACK_DIR: path.join(home, dir) }, encoding: 'utf8' });
  for (const dir of ['closed/callback', 'closed/taken']) {
    const { stdout, stderr } = into(dir);
    assert.match(stderr, /^\nThis computer does not let me write in ~\/closed\. To put Callback somewhere else, end the line with: \| CALLBACK_DIR=~\/somewhere sh\n$/, dir);
    assert.doesNotMatch(stdout, /clone/, dir);
  }
  assert.match(into('callback').stderr, /could not download Callback\. Check your connection and the room/);
  assert.deepEqual(readdirSync(home).sort(), ['bin', 'closed', 'install.sh'], 'nothing is left of it');
});

test('install.sh says how to get git with the package manager that is there', { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  try {
    // A Linux computer with no git: these stand-ins are all of its PATH.
    const bin = path.join(home, 'bin');
    mkdirSync(bin);
    const standIn = (name, does) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
    for (const [name, does] of [['uname', 'echo Linux'], ['id', 'echo 1000'], ['dirname', 'echo "${1%/*}"']]) standIn(name, does);
    copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
    const says = () => {
      const { status, stderr } = spawnSync('/bin/sh', [path.join(home, 'install.sh')], { env: { HOME: home, PATH: bin }, encoding: 'utf8' });
      assert.equal(status, 1);
      return stderr;
    };
    assert.match(says(), /I do not know how this computer installs programs\. Install git, then run the same line again\./);
    // Each one added comes before the last, so every command is seen once.
    for (const [tool, line] of [['zypper', 'sudo zypper install git'], ['pacman', 'sudo pacman -S git'], ['dnf', 'sudo dnf install git'], ['apt', 'sudo apt install git']]) {
      standIn(tool, 'exit 0');
      assert.ok(says().includes(`Callback needs git. Install it with: ${line}\nThen run the same line again.`), tool);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a new Mac, where /usr/bin/git only opens a dialog of Apple, is asked for the tools, and it goes on once they are there', { skip: process.platform === 'win32' }, (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [bin, tools] = ['bin', 'tools'].map((name) => path.join(home, name));
  mkdirSync(bin);
  const standIn = (name, does) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  for (const [name, does] of [['uname', 'echo Darwin'], ['sleep', 'exit 0'], ['git', 'exit 1'], ['xcode-select', `case $1 in --install) mkdir -p '${tools}/usr/bin'; cp '${bin}/git' '${tools}/usr/bin/git' ;; *) [ -d '${tools}' ] && echo '${tools}' ;; esac`]]) standIn(name, does);
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
  const { stdout, stderr } = spawnSync('sh', [path.join(home, 'install.sh'), '--yes'], { cwd: home, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8', timeout: 30_000 });
  assert.match(stdout, /^Press Install in the window that just opened\..*\nGetting Callback into ~\/callback, about 25 MB\n$/);
  assert.match(stderr, /I could not download Callback/, 'the git in this test reaches nothing');
});

/** A new Mac without Apple's tools, whose window is closed at once. They come when it is opened for the time `comes`. */
function closedWindow(t, comes) {
  const home = mkdtempSync(path.join(tmpdir(), 'callback-install-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const [bin, tools, opened] = ['bin', 'tools', 'opened'].map((name) => path.join(home, name));
  mkdirSync(bin);
  const does = { uname: '[ "$1" = -m ] && echo arm64 || echo Darwin', sleep: 'exit 0', pgrep: 'exit 1', git: 'exit 1', node: 'exit 1', curl: 'exit 1',
    'xcode-select': `case $1 in --install) echo x >> '${opened}'; [ $(wc -l < '${opened}') -lt ${comes} ] || { mkdir -p '${tools}/usr/bin'; cp '${bin}/git' '${tools}/usr/bin/git'; } ;; *) [ -d '${tools}' ] && echo '${tools}' ;; esac` };
  for (const [name, what] of Object.entries(does)) writeFileSync(path.join(bin, name), `#!/bin/sh\n${what}\n`, { mode: 0o755 });
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(home, 'install.sh'));
  return { home, times: () => (existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n').length : 0), how: { cwd: home, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8', timeout: 60_000 } };
}

test('a closed window of Apple does not keep the install waiting for ever', { skip: process.platform === 'win32' }, (t) => {
  const { times, how } = closedWindow(t, 99);
  const { status, stdout, stderr } = spawnSync('sh', ['install.sh', '--yes'], { ...how, detached: true }); // apart, so that no terminal is there
  assert.deepEqual([status, times()], [1, 1], stderr);
  assert.match(stdout, /^Press Install in the window that just opened\..*\nApple's window is closed, and its tools are not here yet\..*\n$/);
  assert.match(stderr, /^\nApple's tools did not come, so I stopped\. Nothing is installed yet\. Get them with: xcode-select --install\n.*run the same line again\.\n$/);
});

test('on a new Mac one question names all that is missing, and Return opens a closed window of Apple again', { skip: process.platform !== 'darwin' && 'script takes other flags there' }, async (t) => {
  const { home, times, how } = closedWindow(t, 2);
  mkdirSync(path.join(home, 'Library', 'LaunchAgents'), { recursive: true });
  writeFileSync(path.join(home, 'Library', 'LaunchAgents', 'app.callback.web.plist'), ''); // it starts at login already
  const installing = spawn('sh', ['-c', 'cat | script -q /dev/null sh install.sh'], how); // `script` gives it a terminal, and takes no socket
  let stdout = '';
  let answered = 0;
  installing.stdout.on('data', (text) => {
    stdout += text;
    if (answered < (stdout.match(/To stop here, type n: |I open it again\./g) ?? []).length) { answered += 1; installing.stdin.write('\n'); }
    if (/I could not download Callback|so I stopped/.test(stdout)) installing.stdin.end();
  });
  await once(installing, 'close');
  assert.match(stdout, /1 {2}Apple's command line tools[^]*2 {2}Node\.js, about 30 MB[^]*Callback beside your other apps/);
  assert.doesNotMatch(stdout, /log in/, 'what is there is not on the list');
  assert.equal(stdout.match(/Press Return for all of it/g).length, 1);
  assert.match(stdout, /Getting Callback into ~\/callback/);
  assert.equal(times(), 2);
});

test('on a new Mac a no installs nothing, and neither does a macOS without a browser for the PDFs', { skip: process.platform !== 'darwin' && 'script takes other flags there' }, async (t) => {
  const { home, times, how } = closedWindow(t, 1);
  const installing = spawn('sh', ['-c', 'cat | script -q /dev/null sh install.sh'], how);
  let stdout = '';
  installing.stdout.on('data', (text) => { stdout += text; if (/type n: $/.test(stdout)) installing.stdin.end('No, thanks\n'); });
  const [status] = await once(installing, 'close');
  assert.match(stdout, /I stopped, and nothing was installed\./);
  writeFileSync(path.join(home, 'bin', 'sw_vers'), '#!/bin/sh\necho 13.7.1\n', { mode: 0o755 });
  const old = spawnSync('sh', ['install.sh', '--yes'], how);
  assert.match(old.stderr, /This Mac has macOS 13\.7\.1, and Callback needs 14 or newer/);
  assert.deepEqual([status, old.status, times(), existsSync(path.join(home, 'callback'))], [1, 1, 0, false]);
});

test('the pasted line updates the Callback folder it stands in and takes a short path, and the file in that folder repairs it', (t) => {
  const base = path.join(mkdtempSync(path.join(tmpdir(), 'callback-install-')), ZOE);
  t.after(() => rmSync(path.dirname(base), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const [windows, app, home, bin] = [process.platform === 'win32', ...['somewhere', 'home', 'bin'].map((name) => path.join(base, name))];
  const script = windows ? 'install.ps1' : 'install.sh';
  const own = path.join(app, '.callback', 'node', 'bin');
  for (const dir of [home, bin, own, path.join(app, 'agent')]) mkdirSync(dir, { recursive: true });
  copyFileSync(path.join(ROOT, script), path.join(app, script));
  writeFileSync(path.join(app, 'agent', 'work.mjs'), '');
  writeFileSync(path.join(app, 'setup.mjs'), "// --fork-point\nconsole.log(['ran', ...process.argv.slice(2)].join(' '));\n");
  // Git and curl reach nothing here. On a Mac and Linux the only Node that is new enough is the one inside the folder.
  if (windows) writeFileSync(path.join(bin, 'git.cmd'), '@exit /b 1\r\n');
  else for (const [file, does] of [[path.join(bin, 'git'), 'exit 1'], [path.join(bin, 'curl'), 'exit 1'], [path.join(bin, 'node'), 'exit 1'], [path.join(own, 'node'), `exec '${process.execPath}' "$@"`]]) writeFileSync(file, `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  const { CALLBACK_DIR: _, ...env } = process.env;
  const PATH = Object.keys(env).find((name) => name.toUpperCase() === 'PATH');
  Object.assign(env, { HOME: home, USERPROFILE: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2), [PATH]: `${bin}${path.delimiter}${env[PATH]}` });
  const says = (words, cwd, { file, ...more } = {}) => {
    const [command, ...args] = windows ? ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', ...(file ? ['-File', file] : ['-Command', `Get-Content -Raw -LiteralPath '${path.join(ROOT, script)}' | Invoke-Expression`])] : ['sh', ...(file ? [file] : [])];
    const { stdout, stderr } = spawnSync(command, args, { cwd, env: { ...env, ...more }, encoding: 'utf8', input: windows || file ? '' : readFileSync(path.join(ROOT, script), 'utf8'), timeout: 60_000 });
    assert.equal(stdout.trim(), words, stderr);
  };
  says('ran --update', app);
  says('ran --update', base, { CALLBACK_DIR: 'somewhere' });
  says('ran', base, { file: path.join(app, script) });
});

const UNIX = { timeout: 110_000, skip: process.platform === 'win32' };

/** The public repository (`from`), somebody's copy that worked (`app`), and one newer version. The copy is cut off at a change that reached main after the newest release, as older installers left it. npm has no internet, and nothing here can reach a real installer. `place`: a folder that it is all in. */
function published(t, address, place = '') {
  const base = path.join(mkdtempSync(path.join(tmpdir(), 'callback-update-')), place);
  const ends = [];
  t.after(() => { for (const end of ends) end(); rmSync(place ? path.dirname(base) : base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const [from, app, home, bin, mine] = ['from', 'app', 'home', 'bin', 'mine'].map((name) => path.join(base, name));
  for (const dir of [home, bin, mine]) mkdirSync(dir, { recursive: true });
  const standIn = (name, does) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  for (const [name, does] of [['claude', '[ "$1" = --version ]'], ['launchctl', 'exit 1'], ['curl', 'exit 1']]) standIn(name, does);
  // The copy knows only the public address, and git on this computer finds the folder behind it.
  writeFileSync(path.join(home, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[url "${from}"]\n\tinsteadOf = ${address}\n`);
  const env = { ...process.env, HOME: home, CALLBACK_ROOT: mine, PATH: `${bin}:${process.env.PATH}`, npm_config_registry: 'http://127.0.0.1:9', npm_config_fetch_retries: '0' };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  /** A change reaches main. Both give the commit. */
  const change = (version) => {
    const wants = { name: 'callback', version: '1.0.0', dependencies: { quill: version } };
    writeFileSync(path.join(from, 'package.json'), JSON.stringify({ ...wants, type: 'module' }));
    writeFileSync(path.join(from, 'package-lock.json'), JSON.stringify({ ...wants, lockfileVersion: 3, requires: true, packages: { '': wants, 'node_modules/quill': { version, resolved: `http://127.0.0.1:9/quill-${version}.tgz`, integrity: `sha512-${'A'.repeat(86)}==` } } }));
    git(from, 'add', '-A');
    git(from, 'commit', '-qm', version);
    return git(from, 'rev-parse', 'HEAD');
  };
  /** And it is published as a release. */
  const release = (version) => {
    const commit = change(version);
    git(from, 'tag', '-am', `Callback ${version}`, `v${version}`);
    return commit;
  };
  git(base, 'init', '-q', '-b', 'main', from);
  for (const file of ['setup.mjs', 'install.sh', 'engine', 'LICENSE', '.gitignore', 'agent', 'web/scripts', 'web/src/lib', 'web/package-lock.json']) cpSync(path.join(ROOT, file), path.join(from, file), { recursive: true }); // all that setup.mjs needs
  writeFileSync(path.join(from, 'only-old.txt'), 'one');
  release('0.9.0');
  change('1.0.0');
  git(base, 'clone', '-q', '--depth', '1', `file://${from}`, app);
  git(app, 'remote', 'set-url', 'origin', address);
  const parts = ['node_modules/quill/package.json', 'web/node_modules/next/package.json', 'web/.next/BUILD_ID'].map((name) => path.join(app, name));
  for (const part of parts) { mkdirSync(path.dirname(part), { recursive: true }); writeFileSync(part, 'worked'); }
  const worked = git(app, 'rev-parse', 'HEAD');
  rmSync(path.join(from, 'only-old.txt'));
  writeFileSync(path.join(from, 'only-new.txt'), 'two');
  const run = (command, ...args) => spawnSync(command, args, { cwd: app, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return {
    from, app, worked, change, release, run, env, standIn,
    /** Ends what the test started, before its folder goes. */
    atEnd: (does) => ends.push(does),
    git: (...args) => git(app, ...args),
    /** Git in any other folder, such as the public repository. */
    gitIn: git,
    setup: (...flags) => run(process.execPath, 'setup.mjs', ...flags),
    /** All that was published until now becomes one commit without a past. */
    replaceHistory() {
      git(from, 'checkout', '-q', '--orphan', 'again');
      release('3.0.0');
      git(from, 'branch', '-qM', 'main');
    },
    /** The computer went off halfway: these are the facts it finds when it starts again. */
    cutOff(facts) {
      mkdirSync(path.join(app, '.callback', 'before'), { recursive: true });
      for (const name of ['node_modules', 'web/node_modules', 'web/.next']) renameSync(path.join(app, name), path.join(app, '.callback', 'before', name.replace('/', '-')));
      writeFileSync(path.join(app, '.callback', 'setup.json'), JSON.stringify({ before: worked, ...facts }));
    },
    same() {
      assert.deepEqual(parts.map((part) => existsSync(part) && readFileSync(part, 'utf8')), ['worked', 'worked', 'worked']);
      assert.equal(git(app, 'rev-parse', 'HEAD'), worked);
      assert.deepEqual([existsSync(path.join(app, 'only-old.txt')), existsSync(path.join(app, 'only-new.txt'))], [true, false]);
    },
  };
}
const OFFICIAL = 'https://github.com/getcallback/callback.git';
/** No process has this number: Linux and macOS stop far below it. */
const NOBODY = 2 ** 30;

test('a PORT that is no port is said before anything is fetched or taken apart', UNIX, (t) => {
  const { env, setup, same } = published(t, OFFICIAL);
  for (env.PORT of ['callback', '70000']) {
    const { status, stderr } = setup('--yes');
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`^\\nPORT is set to “${env.PORT}”, and it has to be a number from 1 to 65535, such as: PORT=3100 sh .*install\\.sh\\n$`));
  }
  same();
});

test('an update that loses the connection, or is cut off, leaves the version that worked', UNIX, (t) => {
  const { app, release, git, setup, cutOff, same } = published(t, OFFICIAL);
  release('2.0.0');
  const { status, stdout, stderr } = setup('--update');
  assert.notEqual(status, 0);
  assert.match(stderr, /lost the internet connection.*run: sh .*install\.sh --update$/m);
  assert.match(stdout, /You still have version 1\.0\.0, and nothing is lost\.\n$/);
  assert.ok(existsSync(path.join(app, '.callback', 'npm')), 'what npm keeps is in this folder');
  same();

  git('reset', '-q', '--keep', '@{upstream}');
  cutOff({});
  assert.notEqual(setup().status, 0, 'still no internet');
  same();

  rmSync(path.join(app, 'web', '.next'), { recursive: true });
  assert.match(setup('--update').stdout, /Callback is not installed yet\.\n$/, 'it never worked, so nothing works as it did before');
});

test('a full disk, which cannot take the log either, leaves the version that worked', UNIX, (t) => {
  const { app, release, setup, standIn, env, same } = published(t, OFFICIAL);
  release('2.0.0');
  mkdirSync(path.join(app, '.callback', 'setup.log'), { recursive: true }); // nothing can be written to it
  assert.match(setup('--update').stdout, /You still have version 1\.0\.0, and nothing is lost\.\n$/);
  same();

  // Git fills the disk halfway: one file is gone, one is new, and one is half written. It can write nothing more until the new one is gone. These are its own words.
  const full = path.join(app, '..', 'full');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { ...env, PATH: process.env.PATH } }).trim();
  standIn('git', `case "$*" in 'reset --quiet --keep'*) [ -e '${full}' ] || { touch '${full}'; rm only-old.txt; echo two > only-new.txt; echo '{ "na' > package.json; echo 'error: unable to write file x' >&2; exit 128; } ;; 'reset --quiet '*) [ ! -e only-new.txt ] || { echo "fatal: sha1 file 'index.lock' write error. Out of diskspace" >&2; exit 128; } ;; esac\nexec '${real}' "$@"`);
  assert.match(setup('--update').stderr, /The disk is full\. .*install\.sh --update$/m);
  assert.ok(existsSync(full));
  same();
  assert.match(readFileSync(path.join(app, 'package.json'), 'utf8'), /"quill":"1\.0\.0"/);
});

test('what they changed or put where the new version has a file stops the update, and stays', UNIX, (t) => {
  const { from, app, worked, release, git, setup } = published(t, OFFICIAL);
  const at = (name) => path.join(app, name);
  mkdirSync(path.join(from, 'own'));
  writeFileSync(path.join(from, 'own', 'new.txt'), 'two');
  release('2.0.0');
  const stops = (name, says = name) => {
    const was = existsSync(at(name)) && readFileSync(at(name));
    mkdirSync(path.dirname(at(name)), { recursive: true });
    writeFileSync(at(name), 'mine');
    const { stderr } = setup('--update');
    assert.ok(stderr.includes(`write over what you changed or added here: ${says}. I changed nothing. Move it`), `${name}: ${stderr}`);
    assert.deepEqual([readFileSync(at(name), 'utf8'), git('rev-parse', 'HEAD')], ['mine', worked], name);
    rmSync(at(says), { recursive: true });
    if (was) writeFileSync(at(name), was);
  };
  stops('only-new.txt');
  stops('only-new.txt/note.txt', 'only-new.txt'); // a folder of theirs
  stops('own'); // a file, where the new version has a folder
  if (existsSync(at('PACKAGE.json'))) stops('Only-New.txt', 'only-new.txt'); // most disks of a Mac and of Windows do not tell capitals apart
  git('init', '-q', 'own');
  stops('own/new.txt'); // git does not look into a repository of theirs
  rmSync(at('own'), { recursive: true });
  writeFileSync(at('.git/info/exclude'), 'only-new.txt');
  stops('only-new.txt'); // git would replace an ignored one without a word
  stops('package.json');
  rmSync(at('package.json')); // moved somewhere else, as it says
  assert.match(setup('--update').stdout, /Got the newest version/);
});

test('what a power cut left of the old parts is never put back over the ones that work', UNIX, (t) => {
  const { app, setup, same } = published(t, OFFICIAL);
  const kept = path.join(app, '.callback', 'before', 'node_modules');
  mkdirSync(kept, { recursive: true });
  writeFileSync(path.join(app, '.callback', 'setup.json'), JSON.stringify({ before: null, spent: true }));
  assert.notEqual(setup().status, 0, 'no internet');
  same();
  assert.ok(!existsSync(kept));
});

test('after a power cut, starting at login brings back the version that worked, even when git was cut off too', UNIX, (t) => {
  const { app, worked, release, git, run, cutOff, same } = published(t, OFFICIAL);
  release('2.0.0');
  git('fetch', '-q');
  const newer = git('rev-parse', '@{upstream}');
  const file = (name) => path.join(app, name);
  writeFileSync(file('LICENSE'), 'mine now');
  rmSync(file('only-old.txt'));
  writeFileSync(file('only-new.txt'), 'two');
  writeFileSync(file('package.json'), '{ "na');
  for (const lock of ['index', 'shallow', 'refs/remotes/origin/main']) writeFileSync(file(`.git/${lock}.lock`), '');
  cutOff({ moving: [worked, newer], by: NOBODY });
  const { status, stderr } = run(process.execPath, 'web/scripts/web-service.mjs', 'run');
  assert.equal(status, 0, stderr);
  same();
  assert.equal(git('status', '--porcelain'), 'M LICENSE', 'their own change is the only one left');
  assert.equal(readFileSync(file('LICENSE'), 'utf8'), 'mine now');
  release('3.0.0');
  git('fetch', '-q');
  assert.notEqual(git('rev-parse', '@{upstream}'), newer, 'git goes on as before');
  assert.deepEqual(JSON.parse(readFileSync(file('.callback/setup.json'), 'utf8')), { before: null, moving: null, by: null });
});

test('removing it ends the work that runs, and keeps what it was on', UNIX, async (t) => {
  const { app, env, setup } = published(t, OFFICIAL);
  const mine = env.CALLBACK_ROOT;
  cpSync(path.join(ROOT, 'node_modules', 'js-yaml'), path.join(app, 'node_modules', 'js-yaml'), { recursive: true }); // what agent/work.mjs needs
  addWork({ kind: 'cv', subject: 'a' }, mine);
  const code = `import { runQueue } from './agent/work.mjs'; await runQueue(() => new Promise((go) => setTimeout(go, 60_000)), ${JSON.stringify(mine)}); // work.mjs`;
  const worker = spawn(process.execPath, ['--input-type=module', '-e', code], { cwd: app, env, detached: true, stdio: 'ignore' });
  t.after(() => pauseWork(mine));
  while (listWork(mine)[0].status !== 'running') await new Promise((go) => setTimeout(go, 50));
  const ended = new Promise((go) => { worker.once('exit', () => go(true)); setTimeout(go, 20_000, false).unref(); });
  const { status, stderr } = setup('--uninstall');
  assert.equal(status, 0, stderr);
  assert.ok(!existsSync(path.join(app, 'node_modules')));
  assert.equal(await ended, true, 'it does not work on for an app that is gone');
  assert.equal(listWork(mine)[0].status, 'queued');
});

// Never with --yes: on a computer where Node and curl are in one folder, that would run the real installer.
test('Anthropic\'s installer, which can replace another copy of Claude Code, does not run without a yes', UNIX, (t) => {
  const { app, setup, standIn } = published(t, OFFICIAL);
  const asked = path.join(app, '..', 'asked');
  standIn('claude', 'exit 1');
  standIn('curl', `echo "$*" >> '${asked}'; exit 1`);
  setup();
  setup('--dry-run', '--yes');
  assert.equal(existsSync(asked), false);
  assert.match(readFileSync(path.join(ROOT, 'setup.mjs'), 'utf8'), /\['claude', `Claude Code.*from Anthropic\..*It may replace a copy that npm installed/);
});

// setup.mjs looks beside Node first, and a real Claude Code there would be updated.
const NONE_BESIDE_NODE = { ...UNIX, skip: UNIX.skip || (existsSync(path.join(path.dirname(process.execPath), 'claude')) && 'a real Claude Code is beside Node') };
test('a Claude Code that is too old is updated after a yes, and once it is new nothing is asked', NONE_BESIDE_NODE, (t) => {
  const { app, setup, standIn } = published(t, OFFICIAL);
  const [did, version] = ['did', 'version'].map((name) => path.join(app, '..', name));
  const claude = (update) => standIn('claude', `[ "$1" = --version ] && cat '${version}'\n[ "$1" = update ] && { echo update >> '${did}'; ${update}; }\nexit 0`);
  writeFileSync(version, '2.1.219 (Claude Code)');
  claude(':');
  const updates = (...flags) => { setup(...flags); return existsSync(did) ? readFileSync(did, 'utf8').trim().split('\n').length : 0; };
  assert.equal(updates(), 0, 'nobody was there to say yes');
  assert.equal(updates('--dry-run', '--yes'), 0);
  assert.equal(updates('--yes'), 1);
  claude(`echo '9.0.0 (Claude Code)' > '${version}'`);
  assert.deepEqual([updates('--yes'), updates('--yes')], [2, 2]);
});

test('two installs at once do not take each other apart', UNIX, (t) => {
  const { app, cutOff, setup } = published(t, OFFICIAL);
  const other = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', 'setup.mjs'], { stdio: 'ignore' });
  t.after(() => other.kill());
  cutOff({ by: other.pid });
  const { status, stderr } = setup();
  assert.equal(status, 1);
  assert.match(stderr, /in another window/);
  assert.ok(existsSync(path.join(app, '.callback', 'before', 'node_modules')));
});

test('an update goes on after the public history was replaced, and can still go back', UNIX, (t) => {
  const { replaceHistory, setup, same } = published(t, OFFICIAL);
  replaceHistory();
  for (const time of ['first', 'second']) { // the second time, the new history was fetched already
    const { stdout, stderr } = setup('--update');
    assert.match(stdout, /Got the newest version[\s\S]*You still have version 1\.0\.0, and nothing is lost/, `${time}: ${stderr}`);
    same();
  }
});

/** A version of setup.mjs that only says which one it is, so a test can tell what git left in a folder. */
const says = (from, words) => writeFileSync(path.join(from, 'setup.mjs'), `console.log('${words}', ...process.argv.slice(2));\n`);
/** A release is v and numbers with dots between them. This tag has more after them, so it is not one. */
const TRY = 'v9.0-rc1';

test('an update takes the newest release, and never what reached main after it', UNIX, (t) => {
  const { from, change, release, git, gitIn, setup, same } = published(t, OFFICIAL);
  assert.match(setup('--update').stdout, /This is the newest version/, 'the newest release is older than this copy');
  same();

  release('2.0.0');
  says(from, 'the newest release');
  const newest = release('2.1.0');
  says(from, 'not released yet');
  change('2.1.1');
  gitIn(from, 'tag', '-am', 'A try', TRY); // git sorts this above every release
  const { status, stdout, stderr } = setup('--update');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /Got the newest version\nthe newest release --updated\n$/);
  assert.equal(git('rev-parse', 'HEAD'), newest);
  assert.notEqual(git('rev-parse', '@{upstream}'), newest, 'main went on, and was fetched');
});

test('going back takes the version from before the last update, and one that does not work leaves the newer one', UNIX, (t) => {
  const { from, app, release, git, setup } = published(t, OFFICIAL);
  const real = readFileSync(path.join(from, 'setup.mjs'), 'utf8');
  assert.match(setup('--back').stderr, /I know of no version from before this one/);
  const noInternet = release('2.0.0');
  says(from, 'the one before');
  const good = release('2.1.0');
  writeFileSync(path.join(from, 'setup.mjs'), real);
  const newest = release('2.2.0');
  git('fetch', '-q');
  git('reset', '-q', '--keep', newest);
  const before = (previous) => writeFileSync(path.join(app, '.callback', 'setup.json'), JSON.stringify({ previous }));

  before(noInternet);
  assert.match(setup('--back').stdout, /Got the version you had before[\s\S]*You still have version 1\.0\.0/);
  assert.equal(git('rev-parse', 'HEAD'), newest);

  before(good);
  assert.match(setup('--back').stdout, /Got the version you had before\nthe one before --updated\n$/);
  assert.equal(git('rev-parse', 'HEAD'), good);
  assert.equal(JSON.parse(readFileSync(path.join(app, '.callback', 'setup.json'), 'utf8')).left, '1.0.0', 'the one they went back from, which Today does not bring up again');
});

test('an update copies their files first, also when parts are missing and nobody is there', UNIX, (t) => {
  const { app, release, env, setup } = published(t, OFFICIAL); // it has no js-yaml, as after an install that was cut off
  delete env.CALLBACK_ROOT;
  const copies = path.join(app, '.callback', 'copies');
  mkdirSync(path.join(app, 'data'));
  writeFileSync(path.join(app, 'data', '.gitkeep'), '');
  release('2.0.0');
  const first = setup('--update').stdout;
  assert.match(first, /Got the newest version/);
  assert.doesNotMatch(first, /copy|copies/, 'nothing of theirs is here yet');

  writeFileSync(path.join(app, 'cv.md'), '# CV of Tara Quill');
  assert.doesNotMatch(setup('--uninstall', '--dry-run').stdout, /updates made/);
  rmSync(copies, { recursive: true });
  writeFileSync(copies, 'no folder can be here');
  env.CALLBACK_BY_BUTTON = '1'; // the button promises the copy, and nothing is broken that an update would repair
  const button = setup('--update');
  assert.deepEqual([button.status, /that did not work: .+\n$/.test(button.stdout), button.stderr], [1, true, '\nI changed nothing.\n']);
  delete env.CALLBACK_BY_BUTTON;
  assert.match(setup('--update').stdout, /that did not work: .+\n.*Got the newest version/);
  rmSync(copies);
  assert.match(setup('--update').stdout, /Copied your files\n.*Got the newest version/);
  assert.deepEqual(readdirSync(copies).map((name) => readFileSync(path.join(copies, name, 'cv.md'), 'utf8')), ['# CV of Tara Quill']);
  assert.match(setup('--uninstall', '--dry-run').stdout, /The copies of your files that updates made go too/);
});

test('a new install is the newest release, and the same line takes the next one later', UNIX, (t) => {
  const { from, app, change, release, gitIn, run, env } = published(t, OFFICIAL);
  const line = path.join(app, '..', 'line.sh');
  const fresh = env.CALLBACK_DIR = path.join(app, '..', 'fresh');
  copyFileSync(path.join(ROOT, 'install.sh'), line);
  release('2.0.0');
  const newest = release('2.1.0');
  change('2.1.1');
  gitIn(from, 'tag', '-am', 'A try', TRY);
  // --help: setup.mjs says how it is used and does nothing, so what is in the folder is what the installer put there.
  const first = run('sh', line, '--help');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^Getting Callback into .*\nUsage: node setup\.mjs/);
  assert.equal(gitIn(fresh, 'rev-parse', 'HEAD'), newest);
  assert.equal(gitIn(fresh, 'status', '--porcelain'), '');
  assert.equal(JSON.parse(readFileSync(path.join(fresh, 'package.json'), 'utf8')).dependencies.quill, '2.1.0');

  says(from, 'the next release');
  const next = release('3.0.0');
  says(from, 'not released yet');
  change('3.0.1');
  const second = run('sh', line);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /Got the newest version\nthe next release --updated\n$/);
  assert.equal(gitIn(fresh, 'rev-parse', 'HEAD'), next);
});

test('a first install that was stopped is made again by the same line, wherever it stopped', UNIX, (t) => {
  const { from, app, release, gitIn, run, env, standIn } = published(t, OFFICIAL);
  const [line, fresh] = ['line.sh', 'fresh'].map((name) => path.join(app, '..', name));
  env.CALLBACK_DIR = fresh;
  copyFileSync(path.join(ROOT, 'install.sh'), line);
  mkdirSync(path.join(from, 'data'));
  writeFileSync(path.join(from, 'data', '.gitkeep'), '');
  const newest = release('2.0.0');
  mkdirSync(fresh); // an empty folder of their own is fine, also when their terminal is in it
  const inside = spawnSync('sh', ['-c', 'sh ../line.sh --help && ls setup.mjs'], { cwd: fresh, env, encoding: 'utf8' });
  assert.equal(inside.status, 0, inside.stderr);
  rmSync(fresh, { recursive: true });
  mkdirSync(fresh);
  // The power goes between the download and the files.
  standIn('git', `case " $* " in *' reset '*) kill -9 $PPID; exit 1 ;; esac\nPATH='${process.env.PATH}' exec git "$@"`);
  assert.equal(run('sh', line, '--help').signal, 'SIGKILL');
  rmSync(path.join(env.PATH.split(':')[0], 'git'));
  const { status, stdout, stderr } = run('sh', line, '--help');
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^Getting Callback into /);
  assert.deepEqual([gitIn(fresh, 'rev-parse', 'HEAD'), gitIn(fresh, 'status', '--porcelain')], [newest, '']);
  assert.deepEqual(readdirSync(path.join(app, '..')).filter((name) => name.startsWith('fresh')), ['fresh'], 'nothing is left beside it');

  // It stopped once more, before the questions were answered. A person is there, who says no.
  for (const [name, code] of [['launchctl', 113], ['systemctl', 4]]) standIn(name, `exit ${code}`); // nothing starts at login yet
  const person = path.join(app, '..', 'person.cjs');
  writeFileSync(person, 'process.stdin.isTTY = true;');
  delete env.CALLBACK_ROOT; // their files will be in this folder, and there are none yet
  const update = () => spawnSync(process.execPath, ['setup.mjs', '--update'], { cwd: fresh, env: { ...env, NODE_OPTIONS: `--require "${person}"` }, encoding: 'utf8', input: 'n\n' }).stdout;
  const asks = () => / \d {2}Callback starts when you log in\./.test(update());
  assert.equal(asks(), true);
  env.CALLBACK_SAID = 'claude:yes app:no start:no'; // install.sh asked already
  assert.equal(asks(), false);
  delete env.CALLBACK_SAID;
  release('3.0.0'); // and by now there is a newer one
  assert.match(update(), /a few minutes\.\n\n  ✓ Got the newest version\n/, 'nothing of theirs is there to copy first');
  writeFileSync(path.join(fresh, '.callback', 'setup.json'), JSON.stringify({ port: 3987 }));
  assert.equal(asks(), false, 'an update of one that was set up asks nothing');
});

test('when the newest release cannot be read, nothing is installed and nothing is updated', UNIX, (t) => {
  const { from, app, gitIn, run, env, setup, same } = published(t, OFFICIAL);
  const line = path.join(app, '..', 'line.sh');
  const fresh = env.CALLBACK_DIR = path.join(app, '..', 'fresh');
  copyFileSync(path.join(ROOT, 'install.sh'), line);
  const neither = (update, install) => {
    const updated = setup('--update');
    assert.equal(updated.status, 1);
    assert.match(updated.stderr, update);
    same();
    const installed = run('sh', line);
    assert.equal(installed.status, 1);
    assert.match(installed.stderr, install);
    assert.equal(existsSync(fresh), false);
  };
  gitIn(from, 'tag', '-d', 'v0.9.0'); // no release yet
  neither(/has no release yet, so there is nothing to update to\. I changed nothing\.\n$/, /I found no release of Callback to install, so I left nothing in /);
  renameSync(from, `${from}-gone`); // no connection
  neither(/I could not reach the place new versions come from\./, /I could not download Callback\. Check your connection/);
});

test('a replaced history is not taken over their own work, nor from another repository', UNIX, (t) => {
  const { app, worked, replaceHistory, git, setup, same } = published(t, OFFICIAL);
  replaceHistory();
  const refused = (why) => {
    const { status, stdout, stderr } = setup('--update');
    assert.equal(status, 1);
    assert.match(stderr, why);
    assert.match(stderr, /I changed nothing/);
    assert.doesNotMatch(stdout, /Got the newest version/);
  };
  writeFileSync(path.join(app, 'package.json'), 'mine');
  refused(/changed or added here: package\.json\./);
  assert.equal(readFileSync(path.join(app, 'package.json'), 'utf8'), 'mine');

  git('commit', '-qam', 'mine');
  refused(/changes of its own.*branch my-changes/);
  assert.equal(git('show', 'HEAD:package.json'), 'mine');
  git('reset', '-q', '--hard', worked);

  const elsewhere = git('config', 'remote.origin.url').replace('getcallback/callback', 'somebody/else');
  git('config', '--global', `url.${path.join(app, '..', 'from')}.insteadOf`, elsewhere);
  git('remote', 'set-url', 'origin', elsewhere);
  refused(/not where Callback comes from: https:\/\/github\.com\/somebody\/else\.git/);
  same();
});

test('install.sh takes a version from before all this past a replaced history', UNIX, (t) => {
  const { from, app, release, replaceHistory, git, run, env } = published(t, OFFICIAL);
  // As setup.mjs was: it only ever goes forward.
  writeFileSync(path.join(from, 'setup.mjs'), "import { execFileSync } from 'node:child_process';\nfor (const args of [['fetch', '-q'], ['merge', '-q', '--ff-only', '@{upstream}']]) execFileSync('git', args, { stdio: 'inherit' });\n");
  release('1.0.1');
  git('pull', '-q', '--ff-only');
  const old = git('rev-parse', 'HEAD');
  replaceHistory();
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(app, '..', 'line.sh'));
  env.CALLBACK_DIR = app;
  const line = () => run('sh', path.join(app, '..', 'line.sh'));

  git('commit', '-q', '--allow-empty', '-m', 'mine');
  assert.notEqual(line().status, 0, 'not over what they committed');
  git('reset', '-q', '--hard', old);

  const { status, stderr } = line();
  assert.equal(status, 0, stderr);
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', '@{upstream}'));
  assert.equal(git('status', '--porcelain', '-uno'), '');
  release('4.0.0');
  assert.equal(line().status, 0, 'and the next update is an ordinary one');
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', '@{upstream}'));
});

test('after a power cut, a version from before the engine had its own folder is put back whole and goes on by itself', UNIX, (t) => {
  const { from, app, release, git, setup, run, env, cutOff } = published(t, OFFICIAL);
  const [mover, engine] = ['setup.mjs', 'engine'].map((name) => path.join(from, name));
  const newer = readFileSync(mover, 'utf8');
  rmSync(engine, { recursive: true });
  mkdirSync(path.join(from, 'lib'));
  writeFileSync(path.join(from, 'lib', 'words.mjs'), "export const words = 'the older one';\n");
  writeFileSync(mover, "import { words } from './lib/words.mjs';\nconsole.log(words, ...process.argv.slice(2));\n");
  release('1.0.1');
  git('pull', '-q', '--ff-only');
  const before = git('rev-parse', 'HEAD');
  cpSync(path.join(ROOT, 'engine'), engine, { recursive: true });
  rmSync(path.join(from, 'lib'), { recursive: true });
  writeFileSync(mover, newer);
  release('2.0.0');
  git('fetch', '-q');
  git('reset', '-q', '--keep', '@{upstream}');
  cutOff({ before });
  const { status, stdout, stderr } = setup('--yes');
  assert.equal(status, 0, stderr);
  assert.equal(stdout, 'the older one --yes\n');
  assert.equal(git('rev-parse', 'HEAD'), before);

  // Git itself was cut off: the files of the older version went first.
  rmSync(path.join(app, 'lib'), { recursive: true });
  copyFileSync(path.join(ROOT, 'install.sh'), path.join(app, '..', 'line.sh'));
  env.CALLBACK_DIR = app;
  const again = run('sh', path.join(app, '..', 'line.sh'));
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /the older one --update/);
});

test('what a person added to a folder that moved goes along, and nothing of theirs is written over', UNIX, (t) => {
  const { app, git, run } = published(t, OFFICIAL);
  const put = (name, text = 'mine') => { mkdirSync(path.dirname(path.join(app, name)), { recursive: true }); writeFileSync(path.join(app, name), text); };
  const at = (name) => existsSync(path.join(app, name)) && readFileSync(path.join(app, name), 'utf8');
  const move = (before) => assert.equal(run(process.execPath, '--input-type=module', '-e', `import { bringAlong } from './setup.mjs'; bringAlong('${before}');`).status, 0);
  put('.callback/setup.json', '{}');
  for (const name of ['providers/quill-jobs.mjs', 'providers/_http.mjs', 'fonts/own/quill.woff2', 'lib/.DS_Store']) put(name);
  move(git('rev-parse', 'HEAD'));
  assert.equal(at('providers/quill-jobs.mjs'), 'mine', 'the version before had these folders already, so this one is theirs');

  put('providers/_registry.mjs');
  git('add', '-f', 'providers/_registry.mjs');
  git('commit', '-qm', 'as it was');
  const before = git('rev-parse', 'HEAD');
  git('rm', '-q', 'providers/_registry.mjs');
  move(before);
  assert.deepEqual([at('engine/providers/quill-jobs.mjs'), at('templates/fonts/own/quill.woff2')], ['mine', 'mine']);
  assert.deepEqual(['lib', 'fonts', 'providers/quill-jobs.mjs'].filter((name) => existsSync(path.join(app, name))), []);
  assert.equal(at('providers/_http.mjs'), 'mine', 'one with the name of a file of ours stays');
  assert.notEqual(at('engine/providers/_http.mjs'), 'mine');
});

// These run a whole install, with an app of a few lines in place of the real one. What opens a page is a stand-in too, and they are skipped where the real one is beside Node, because setup looks there first.
const NOTHING_OPENS = { ...UNIX, skip: UNIX.skip || (['open', 'xdg-open', 'claude'].some((name) => existsSync(path.join(path.dirname(process.execPath), name))) && 'a program that would really open something is beside Node') };
/** A copy that can be installed without the internet. Its server is ended with the test. */
function whole(t, place) {
  const it = published(t, OFFICIAL, place);
  const put = (name, text) => { mkdirSync(path.dirname(path.join(it.app, name)), { recursive: true }); writeFileSync(path.join(it.app, name), text); };
  const nothing = (name, more = {}) => {
    put(`${name}package.json`, JSON.stringify({ name: 'callback', version: '1.0.0', type: 'module', ...more }));
    put(`${name}package-lock.json`, JSON.stringify({ name: 'callback', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'callback', version: '1.0.0' } } }));
  };
  nothing('');
  nothing('web/', { scripts: { build: 'node build.mjs' } });
  put('web/build.mjs', "import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync('.next', { recursive: true }); writeFileSync('.next/BUILD_ID', 'new');");
  put('web/server.mjs', "import { createServer } from 'node:http';\nimport { FOLDER_HEADER, markOf } from './src/lib/whose.mjs';\ncreateServer((_, answer) => { answer.setHeader(FOLDER_HEADER, markOf('..')); answer.end(`mine, for ${process.env.CALLBACK_ROOT}`); }).listen(process.env.PORT, '127.0.0.1');");
  put('agent/morning.mjs', "export const renew = async () => console.log('The morning search was checked');"); // the real one needs parts that are not here
  const opened = path.join(it.app, '..', 'opened');
  for (const name of ['open', 'xdg-open']) it.standIn(name, `echo "$*" >> '${inSh(opened)}'`);
  const pid = path.join(it.app, '.callback', 'web.pid');
  it.atEnd(() => { try { process.kill(-Number(readFileSync(pid, 'utf8')), 'SIGKILL'); } catch { /* it had ended */ } });
  return {
    ...it, put, pid,
    /** What was opened since the last time. It is opened apart, so it can take a moment. */
    async opened() {
      for (let i = 0; i < 100 && !(existsSync(opened) && readFileSync(opened, 'utf8')); i += 1) await new Promise((go) => setTimeout(go, 100));
      const said = readFileSync(opened, 'utf8').trim();
      rmSync(opened);
      return said;
    },
    state: () => JSON.parse(readFileSync(path.join(it.app, '.callback', 'setup.json'), 'utf8')),
    /** What setup printed at the end, and the port it named. */
    install(...flags) {
      const { status, stdout, stderr } = it.setup(...flags);
      const log = path.join(it.app, '.callback', 'server.log'); // goes with the folder, so what it says about a failure is said here
      return { status, stdout, stderr: status && existsSync(log) ? stderr + readFileSync(log, 'utf8') : stderr, port: Number(stdout.match(/Callback is open: http:\/\/127\.0\.0\.1:(\d+)$/m)?.[1]) };
    },
  };
}
/** Another program, with a page of its own. @returns its port */
async function somebodyElse(t) {
  const other = spawn(process.execPath, ['-e', "require('node:http').createServer((_, answer) => answer.end('not yours')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })"], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => other.kill('SIGKILL'));
  return Number(await new Promise((go) => other.stdout.once('data', go)));
}
const page = async (port) => (await fetch(`http://127.0.0.1:${port}`)).text();

test('another program on the port is never taken for Callback, by setup or by the window', NOTHING_OPENS, async (t) => {
  const { app, env, put, pid, run, install, opened, state } = whole(t);
  const taken = await somebodyElse(t);
  // As after a restart: the other program was first, and ours tries again and again to get its port.
  const ours = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', path.join(app, 'web', 'scripts', 'web-service.mjs')], { detached: true, stdio: 'ignore' });
  t.after(() => ours.kill('SIGKILL'));
  put('.callback/setup.json', JSON.stringify({ port: taken }));
  writeFileSync(pid, String(ours.pid));
  cpSync(path.join(ROOT, 'desktop'), path.join(app, 'desktop'), { recursive: true });
  const window = async (port) => { const { status, stderr } = run(process.execPath, 'desktop/open.mjs', '--env', `PORT=${port}`); assert.equal(status, 0, stderr); return opened(); };
  assert.match(await window(taken), /\.callback\/stopped\.html$/, 'the window shows the line that repairs it');
  assert.match(readFileSync(path.join(app, '.callback', 'stopped.html'), 'utf8'), /<code>sh .*install\.sh<\/code>/);

  const first = install();
  assert.equal(first.status, 0, first.stderr);
  assert.notEqual(first.port, taken);
  assert.match(first.stdout, /Another program uses the address Callback had/);
  assert.deepEqual([await page(first.port), await page(taken), state().port], [`mine, for ${env.CALLBACK_ROOT}`, 'not yours', first.port]);
  assert.equal(await opened(), `http://127.0.0.1:${first.port}`);
  assert.equal(await window(first.port), `http://127.0.0.1:${first.port}/`);

  const again = install();
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.port, first.port, 'its own server is not somebody else');
  assert.equal(await opened(), `http://127.0.0.1:${first.port}`);

  // After a `git pull`, the server of a version that could not say whose it is still runs.
  const newer = readFileSync(path.join(app, 'web', 'server.mjs'), 'utf8');
  put('web/server.mjs', "import { createServer } from 'node:http';\ncreateServer((_, answer) => answer.end('older')).listen(process.env.PORT, '127.0.0.1');");
  assert.equal(run(process.execPath, '-e', `import('./engine/lib/computer.mjs').then(({ startServer, stopServer }) => { stopServer(); startServer(['--env', 'PORT=${first.port}']); })`).status, 0);
  while (await page(first.port).catch(() => '') !== 'older') await new Promise((go) => setTimeout(go, 100));
  put('web/server.mjs', newer);
  assert.equal(await window(first.port), `http://127.0.0.1:${first.port}/`);
  assert.equal(await page(first.port), `mine, for ${env.CALLBACK_ROOT}`);
});

test('Ctrl and C while the browser is still coming stops it and everything else', NOTHING_OPENS, async (t) => {
  const { app, env, put, pid } = whole(t);
  // The build is done at once, and the download never ends.
  put('package.json', JSON.stringify({ name: 'callback', version: '1.0.0', type: 'module', scripts: { postinstall: 'node part.mjs' } }));
  put('part.mjs', "import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync('node_modules/playwright', { recursive: true }); writeFileSync('node_modules/playwright/cli.js', \"require('fs').writeFileSync('coming', String(process.pid)); setInterval(() => {}, 1000);\");");
  const setup = spawn(process.execPath, ['setup.mjs'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const stream of [setup.stdout, setup.stderr]) {
    stream.on('data', (text) => {
      said += text;
      if (/Getting the Chromium browser/.test(text)) setup.kill('SIGINT');
    });
  }
  const [code] = await once(setup, 'close');
  assert.deepEqual([code, existsSync(pid)], [1, false], said);
  assert.match(said, /Stopped\. To carry on later: /);
  assert.throws(() => process.kill(Number(readFileSync(path.join(app, 'coming'), 'utf8')), 0), 'the download has ended too');
});

test('a dry run does not count as an answer to the questions', NOTHING_OPENS, (t) => {
  const { install, state } = whole(t);
  const tried = install('--dry-run');
  assert.deepEqual([tried.status, tried.port > 0, state().port], [0, true, undefined], tried.stderr);
  const { port } = install();
  assert.equal(state().port, port);
  assert.equal(install('--dry-run').status, 0);
  assert.equal(state().port, port, 'one that was set up keeps its address');
});

test('a new version that cannot show a page the one before it could is not kept', NOTHING_OPENS, (t) => {
  const { app, worked, env, put, install, state } = whole(t);
  const log = path.join(env.CALLBACK_ROOT, 'data', 'work', 'app.log');
  const good = readFileSync(path.join(app, 'web', 'server.mjs'), 'utf8');
  mkdirSync(path.dirname(log), { recursive: true });
  put('web/server.mjs', `import { appendFileSync } from 'node:fs';\n${good.replace('(_, answer) => {', `(asked, answer) => { if (asked.url === '/jobs') appendFileSync('${log}', 'TypeError\\n');`)}`);
  put('.callback/setup.json', JSON.stringify({ before: worked, worked: ['/', '/jobs'] }));
  const bad = install('--updated');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /does not work here, so I did not keep it\. This did not open: Jobs\.\nTell us at https:.+\nand paste this:\n\n {2}TypeError\n/);
  assert.deepEqual([state().before, state().previous], [worked, undefined], 'what called it can put the version before back');

  rmSync(path.join(app, '.callback', 'before'), { recursive: true }); // as what called it does
  put('.callback/setup.json', JSON.stringify({ ...state(), worked: ['/'] })); // the page did not work before either
  const kept = install('--updated');
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual([state().before, state().previous], [null, worked]);
});

test('an update first looks at every page, also when Callback starts by itself at login', NOTHING_OPENS, (t) => {
  const { pid, git, setup, install, state, atEnd } = whole(t);
  assert.equal(install().status, 0);
  const server = Number(readFileSync(pid, 'utf8'));
  atEnd(() => { try { process.kill(-server, 'SIGKILL'); } catch { /* it had ended */ } });
  rmSync(pid); // what starts it at login writes none
  git('remote', 'set-url', 'origin', '/nowhere/at/all'); // so it ends before anything changes
  setup('--update');
  assert.deepEqual(state().worked, ['/', '/jobs', '/companies', '/applications', '/interviews', '/you', '/settings']);
  setup('--back');
  assert.deepEqual(state().worked, ['/', '/jobs', '/companies', '/applications', '/interviews', '/you'], 'an old Settings keeps nobody from going back');
});

test('a file of the old version that cannot be removed yet does not undo a good update', NOTHING_OPENS, (t) => {
  const { app, put, install, state, atEnd } = whole(t);
  put('.callback/setup.json', JSON.stringify({ before: null, port: 3000 }));
  put('node_modules/open/file', 'in use');
  const [locked, kept] = [path.join(app, 'node_modules', 'open'), path.join(app, '.callback', 'before')];
  chmodSync(locked, 0o555);
  atEnd(() => { for (const dir of [locked, path.join(kept, 'node_modules', 'open')]) if (existsSync(dir)) chmodSync(dir, 0o755); });
  const { status, stderr } = install();
  assert.equal(status, 0, stderr);
  if (process.getuid() === 0) return; // nothing is locked for root
  assert.deepEqual([existsSync(kept), state().spent], [true, true]);
  chmodSync(path.join(kept, 'node_modules', 'open'), 0o755);
  assert.equal(install().status, 0);
  assert.deepEqual([existsSync(kept), state().spent], [false, null]);
});

const ON_A_MAC = { ...NOTHING_OPENS, skip: NOTHING_OPENS.skip || (process.platform !== 'darwin' && 'only a Mac has launchd') };
/** launchd, as far as Callback asks it. `loaded` is the definition of what runs, which knows nothing of the terminal that setup ran in. */
function launchd({ app, env, put, standIn, atEnd }) {
  const [loaded, pid] = ['loaded', 'loaded.pid'].map((name) => path.join(app, '..', name));
  put('../launchd.mjs', `import { spawn } from 'node:child_process'; import { readFileSync, writeFileSync } from 'node:fs'; import { argsIn } from './app/web/src/lib/web-service.mjs';
const child = spawn(process.execPath, argsIn(readFileSync(process.argv[2], 'utf8')), { detached: true, stdio: 'ignore', env: { HOME: process.env.HOME, PATH: process.env.PATH } }); child.on('error', () => {}).unref(); writeFileSync(process.argv[3], String(child.pid));`);
  const end = `[ -e '${inSh(pid)}' ] && kill -9 -$(cat '${inSh(pid)}') 2> /dev/null; rm -f '${inSh(pid)}' '${inSh(loaded)}'`;
  standIn('launchctl', `case $1 in\nprint) cat '${inSh(loaded)}' 2> /dev/null || exit 113 ;;\nbootout) ${end} ;;\nbootstrap) cp "$3" '${inSh(loaded)}'; '${process.execPath}' '${inSh(path.join(app, '..', 'launchd.mjs'))}' '${inSh(loaded)}' '${inSh(pid)}' ;;\nkickstart) [ -e '${inSh(loaded)}' ] || exit 113 ;;\nesac`);
  atEnd(() => spawnSync(path.join(app, '..', 'bin', 'launchctl'), ['bootout'], { env }));
  return loaded;
}
const free = () => new Promise((go) => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => go(port)); }); });

test('after an update the new window opens beside the old one, which it then asks to go', ON_A_MAC, async (t) => {
  const { env, put, install, opened } = whole(t);
  const app = path.join(env.HOME, 'Applications', 'Callback.app');
  put('.callback/setup.json', JSON.stringify({ app }));
  put('desktop/build.mjs', '');
  const { status, stderr } = install();
  assert.equal(status, 0, stderr);
  assert.equal(await opened(), `-n ${app}`);
});

test('a service that was stopped to look at its port runs again when setup cannot go on', ON_A_MAC, async (t) => {
  const it = whole(t);
  const loaded = launchd(it);
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  it.env.PORT = String(await somebodyElse(t));
  const { status, stderr } = it.install();
  assert.equal(status, 1);
  assert.match(stderr, /Callback cannot use port \d+\. Choose another/);
  assert.ok(existsSync(loaded));
});

test('what starts at login keeps the proxy of the terminal it was installed from, until a terminal says that there is none', ON_A_MAC, (t) => {
  const it = whole(t);
  const loaded = launchd(it);
  const proxy = () => readFileSync(loaded, 'utf8').match(/HTTPS_PROXY=[^<]*/)?.[0];
  it.env.HTTPS_PROXY = 'http://127.0.0.1:9';
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  for (const name of ['HTTPS_PROXY', 'CALLBACK_ROOT']) delete it.env[name];
  assert.equal(it.install().status, 0);
  assert.equal(proxy(), 'HTTPS_PROXY=http://127.0.0.1:9');
  it.env.HTTPS_PROXY = '';
  assert.equal(it.install().status, 0);
  assert.equal(proxy(), undefined);
  it.env.HTTPS_PROXY = 'http://127.0.0.1:9';
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  delete it.env.HTTPS_PROXY;
  it.env.NO_PROXY = '*'; // PowerShell has no empty variables
  assert.equal(it.install().status, 0);
  assert.doesNotMatch(readFileSync(loaded, 'utf8'), /_PROXY=/);
  delete it.env.NO_PROXY;
  it.env.HTTPS_PROXY = 'http://tara:secret@127.0.0.1:9';
  assert.match(it.install().stdout, /Your proxy has a password in its address/);
  assert.equal(proxy(), undefined);
});

test('starting looks at the copy without a lock, so an update at the same moment is not refused', NOTHING_OPENS, (t) => {
  const it = whole(t);
  it.git('add', '-A');
  it.git('commit', '-qm', 'one');
  const index = path.join(it.app, '.git', 'index');
  const later = new Date(Date.now() + 5_000);
  utimesSync(path.join(it.app, 'setup.mjs'), later, later); // git would note the new time, and lock the copy for it
  const before = readFileSync(index);
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'prepare').status, 0);
  assert.ok(before.equals(readFileSync(index)));
});

test('an update that is not kept leaves what starts at login as the version before it wrote it', ON_A_MAC, (t) => {
  const it = whole(t);
  const loaded = launchd(it);
  it.env.PORT = '3100';
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  delete it.env.PORT;
  const had = argsIn(readFileSync(loaded, 'utf8')).filter((word) => !word.startsWith('PORT='));
  it.env.HTTPS_PROXY = 'http://127.0.0.1:9'; // versions until 1.7 do not start with this name
  it.put('web/server.mjs', readFileSync(path.join(it.app, 'web', 'server.mjs'), 'utf8').replace('(_, answer) => {', "(_, answer) => { mkdirSync(`${process.env.CALLBACK_ROOT}/data/work`, { recursive: true }); appendFileSync(`${process.env.CALLBACK_ROOT}/data/work/app.log`, 'TypeError\\n');").replace(/^/, "import { appendFileSync, mkdirSync } from 'node:fs';\n"));
  it.put('.callback/setup.json', JSON.stringify({ before: it.worked, worked: ['/jobs'] }));
  assert.match(it.install('--updated').stderr, /This did not open: Jobs\./);
  assert.deepEqual(argsIn(readFileSync(loaded, 'utf8')).filter((word) => !word.startsWith('PORT=')), had);
});

test('going back to a version that cannot start keeps the proxy at login, although that version knows of none', ON_A_MAC, (t) => {
  const it = whole(t);
  const loaded = launchd(it);
  it.env.HTTPS_PROXY = 'http://127.0.0.1:9';
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  delete it.env.HTTPS_PROXY;
  const had = argsIn(readFileSync(loaded, 'utf8'));
  const real = readFileSync(path.join(it.app, 'setup.mjs'), 'utf8');
  const commit = (setup) => { it.put('setup.mjs', setup); it.git('add', '-A'); it.git('commit', '-qm', 'one'); return it.git('rev-parse', 'HEAD'); };
  // Its setup writes its own line for the login, and then goes wrong.
  const previous = commit("import { spawnSync } from 'node:child_process';\ndelete process.env.HTTPS_PROXY;\nspawnSync(process.execPath, ['web/scripts/web-service.mjs', 'install']);\nprocess.exit(1);\n");
  commit(real);
  it.put('.callback/setup.json', JSON.stringify({ previous }));
  assert.match(it.setup('--back').stdout, /nothing is lost|as it was before/);
  assert.deepEqual(argsIn(readFileSync(loaded, 'utf8')), had);
});

test('in a home with a space, an accent and an apostrophe it installs, starts at login, repairs and goes again', ON_A_MAC, async (t) => {
  const it = whole(t, ZOE);
  const [loaded, app] = [launchd(it), realpathSync(it.app)];
  cpSync(path.join(ROOT, 'desktop'), path.join(app, 'desktop'), { recursive: true });
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  const { status, stderr, port } = it.install();
  assert.equal(status, 0, stderr);
  const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', loaded], { encoding: 'utf8' }));
  assert.deepEqual([plist.ProgramArguments[1], plist.WorkingDirectory, plist.StandardOutPath], [path.join(app, 'web', 'scripts', 'web-service.mjs'), path.join(app, 'web'), path.join(it.env.CALLBACK_ROOT, 'data', 'web-service.log')]);
  assert.equal(await page(port), `mine, for ${it.env.CALLBACK_ROOT}`);
  const [, line] = it.run(process.execPath, '-e', "import('./desktop/open.mjs').then(({ stoppedPage }) => console.log(stoppedPage()))").stdout.match(/<code>(.*)<\/code>/);
  assert.match(it.run('sh', '-c', `cd / && ${line} --help`).stdout, /^Usage: node setup\.mjs/, 'the line that repairs it, as the window shows it');
  const [atLogin, daily] = ['web', 'morning'].map((name) => path.join(it.env.HOME, 'Library', 'LaunchAgents', `app.callback.${name}.plist`));
  writeFileSync(daily, launchdPlist({ node: process.execPath, script: path.join(app, 'agent', 'morning.mjs'), workDir: app, log: path.join(app, 'morning.log') }));
  writeFileSync(loaded, readFileSync(loaded, 'utf8').replaceAll('ë', '\\303\\253')); // as a computer without a language says it
  const shown = path.join(it.env.HOME, 'Applications', 'Callback.app', 'Contents', 'MacOS', 'Callback');
  mkdirSync(path.dirname(shown), { recursive: true });
  writeFileSync(shown, '#!/bin/sh\necho up\nwhile :; do sleep 1; done\n', { mode: 0o755 });
  const window = spawn(shown, { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => window.kill('SIGKILL'));
  await new Promise((go) => window.stdout.once('data', go)); // removed before it runs, it would end by itself
  const closed = new Promise((go) => { window.once('exit', () => go(true)); setTimeout(go, 20_000, false).unref(); });
  assert.match(it.setup('--uninstall').stdout, /Callback is uninstalled/);
  assert.equal(await closed, true, 'no window stays open with nothing behind it');
  assert.deepEqual([loaded, atLogin, daily, path.join(app, 'web', '.next')].filter(existsSync), []);
  assert.equal(await fetch(`http://127.0.0.1:${port}`).catch(() => null), null);
});

test('a folder typed in other capitals is the same copy', { ...ON_A_MAC, skip: ON_A_MAC.skip || (!existsSync(ROOT.toUpperCase()) && 'this disk tells capitals apart') }, (t) => {
  const it = whole(t);
  launchd(it);
  assert.equal(it.run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
  const removes = (script) => it.run(process.execPath, script, '--uninstall', '--dry-run').stdout;
  assert.match(removes('setup.mjs'), /Starting Callback when you log in/);
  assert.equal(removes(path.join(it.app, '..', 'APP', 'setup.mjs')), removes('setup.mjs'));
});

test('an update keeps the folder that the service had, and takes the place of one whose folder is gone', ON_A_MAC, async (t) => {
  const it = whole(t);
  const { app, env, run, setup, install, put } = it;
  const [mine, loaded] = [env.CALLBACK_ROOT, launchd(it)];
  const script = path.join(realpathSync(app), 'web', 'scripts', 'web-service.mjs');
  const starts = () => argsIn(readFileSync(loaded, 'utf8'));
  /** The service as it was installed once, from a terminal that knew the folder. */
  const from = (folder) => {
    env.CALLBACK_ROOT = mine;
    assert.equal(run(process.execPath, 'web/scripts/web-service.mjs', 'install').status, 0);
    delete env.CALLBACK_ROOT;
    writeFileSync(loaded, readFileSync(loaded, 'utf8').replaceAll(realpathSync(app), folder));
    copyFileSync(loaded, path.join(env.HOME, 'Library', 'LaunchAgents', 'app.callback.web.plist'));
  };
  const removes = () => /Starting Callback when you log in/.test(setup('--uninstall', '--dry-run').stdout);
  put('.callback/setup.json', JSON.stringify({ port: await free() }));

  from(path.join(realpathSync(app), '..', 'from'));
  assert.equal(removes(), false, 'another copy, which is still there');
  from('/nowhere/callback');
  assert.equal(removes(), true, 'one that moved');
  for (const time of ['moved', 'updated']) {
    const { status, stdout, stderr, port } = install();
    assert.equal(status, 0, stderr);
    assert.deepEqual([starts()[0], await page(port)], [script, `mine, for ${mine}`], time);
    assert.match(stdout, /The morning search was checked/);
  }

  put('cv.md', '# CV of Tara Quill');
  from('/nowhere/callback');
  const own = install();
  assert.equal(own.status, 0, own.stderr);
  assert.deepEqual([starts()[0], await page(own.port)], [script, 'mine, for undefined'], 'this copy has files of its own, and never opens those of another one');
  rmSync(path.join(app, 'cv.md'));
  from(realpathSync(app));

  rmSync(mine, { recursive: true });
  assert.match(install().stderr, /Your files belong in .*mine, and that folder is not there/);
  assert.equal(starts()[0], script, 'and it still starts at login');
});
