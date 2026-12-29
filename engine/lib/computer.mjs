// engine/lib/computer.mjs: what a Mac, Windows and Linux do differently when Callback is installed, started, opened and stopped.
//
// Imports nothing that npm brings, so setup.mjs can use it before the parts are there.

import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableNodePath } from '../../web/src/lib/web-service.mjs';
import { releaseOrWarn, tryAcquireDirLockSync } from './dir-lock.mjs';
import { renameSyncWithRetry } from './rename-retry.mjs';

// `brew upgrade` deletes the folder of the Node that runs this, and Callback runs for weeks. So all that it starts, it starts through the link that stays.
process.execPath = stableNodePath(process.execPath, { exists: existsSync, realpath: realpathSync });

export const [MAC, WIN] = [process.platform === 'darwin', process.platform === 'win32'];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OURS = path.join(ROOT, '.callback');
export const SERVICE = path.join(ROOT, 'web', 'scripts', 'web-service.mjs');
export const OPENER = path.join(ROOT, 'desktop', 'open.mjs');

/** A path as a person would type it. In quotes when a terminal reads one of its signs as more than a name, as the one in O'Brien. Windows PowerShell does not read `~` in what it hands to a program. */
export const short = (file, home = homedir()) => (/[^\p{L}\p{M}\p{N}._~/\\:-]/u.test(file) ? `"${file}"` : !WIN && file.startsWith(home + path.sep) ? `~${file.slice(home.length)}` : file);
/** The line that installs, repairs, updates or removes Callback, from any folder. It finds its own Node. */
export const installLine = (...flags) => [WIN ? `powershell -ExecutionPolicy Bypass -File ${short(path.join(ROOT, 'install.ps1'))}` : `sh ${short(path.join(ROOT, 'install.sh'))}`, ...flags].join(' ');
/** Where such a line is typed. */
export const TERMINAL = WIN ? 'PowerShell' : 'Terminal';

/** Values go in through the environment, so nothing in a path or a company's name is ever read as a command. */
export const powershell = (script, env = {}) => spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`],
  { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });

/** A copy of an environment with these folders before or after the ones in PATH, which Windows writes as Path. */
export function withFolders(env, first, last = []) {
  const name = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  return { ...env, [name]: [...first, env[name], ...last].filter(Boolean).join(path.delimiter) };
}

/** npm is a script. Windows starts only programs, so there Node runs the npm that came with it. */
export const npmCommand = (...args) => (WIN ? [process.execPath, [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...args]] : ['npm', args]);

/** Whether Google Chrome is where Playwright looks for it. */
export const hasChrome = (isThere = existsSync) => (MAC ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  : WIN ? ['LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)'].map((name) => process.env[name]).filter(Boolean).map((folder) => path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    : ['/opt/google/chrome/chrome']).some((file) => isThere(file));

const asked = new Map();
/** What the program with this number was started with, or '' when there is none. Numbers are used again, so nothing is waited for or ended on its number alone. */
export function commandLine(pid) {
  try { process.kill(pid, 0); } catch (err) { if (err.code !== 'EPERM') return ''; }
  if (WIN) { // it takes Windows half a second to tell, and one that is asked about all the time is still the same
    const known = asked.get(pid);
    const said = known && Date.now() - known.at < 60_000 ? known.said : powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`).stdout ?? '';
    asked.set(pid, { said, at: Date.now() });
    return said;
  }
  // Without a language, as for what the system starts, ps writes the "ë" of a folder in signs of its own.
  try { return MAC ? spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).stdout : readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' '); } catch { return ''; }
}

const LOG_SIZE = 1_000_000;
/**
 * A log that has grown past 1 MB becomes `<name>.log.old`, over the one before, and a new one begins. A program that is
 * still writing goes on in the old one, so no line of it is lost. All logs of the folder, because on a Mac and on Linux
 * the computer itself opens the one of the morning.
 */
function trimLogs(folder) {
  let lock;
  try {
    lock = tryAcquireDirLockSync(path.join(folder, 'logs.lock'), { staleMs: 2_000 }); // two at once would put a new log over the old one
    if (lock) for (const file of readdirSync(folder).filter((name) => name.endsWith('.log')).map((name) => path.join(folder, name))) if (statSync(file).size > LOG_SIZE) renameSyncWithRetry(file, `${file}.old`);
  } catch { /* It is open on Windows, or the disk is full. What was asked for starts all the same, and the next start tries again. */ } finally {
    if (lock) releaseOrWarn(lock);
  }
}

/** Run a script of ours apart from this program, so that it goes on when this one ends. What it prints goes to the end of `log`. @returns its number */
export function startApart(argv, log, { cwd = ROOT, env = process.env } = {}) {
  trimLogs(path.dirname(log));
  const out = openSync(log, 'a');
  const child = spawn(process.execPath, [...(WIN ? ['--import', new URL('./no-console.mjs', import.meta.url).href] : []), ...argv], { cwd, env, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  child.unref();
  closeSync(out);
  return child.pid;
}

/* The server, for when no service manager looks after it: Windows has none a person may use, and elsewhere they can say no to one. */

const PID = path.join(OURS, 'web.pid');
/** What setup.mjs remembers of this copy. */
export function setupState() {
  try { return JSON.parse(readFileSync(path.join(OURS, 'setup.json'), 'utf8')); } catch { return {}; } // never set up with it
}
export const PORT = 3100;
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** The number of the server that was started here, or null. */
export function serverPid() {
  let pid;
  try { pid = Number(readFileSync(PID, 'utf8')); } catch { return null; }
  return pid && commandLine(pid).includes(SERVICE) ? pid : null;
}
/** `args`: what comes after `run`. CALLBACK_ALONE tells it that nothing else starts it again. */
export function startServer(args = [], env = process.env) {
  mkdirSync(OURS, { recursive: true });
  writeFileSync(PID, String(startApart([SERVICE, 'run', ...args], path.join(OURS, 'server.log'), { env: { ...env, CALLBACK_ALONE: '1' } })));
}
/** End it, and what it started. On Windows that ends with it by itself, elsewhere it is one group. */
export function stopServer(pid = serverPid()) {
  if (!pid) return;
  process.kill(WIN ? pid : -pid, 'SIGTERM');
  for (let i = 0; i < 50 && commandLine(pid); i += 1) wait(100);
}

/** Windows does not move a folder while a virus scanner, or a program that is still ending, looks into it. */
export function moveFolder(from, to) {
  for (let tries = 0; ; tries += 1) {
    try { return renameSyncWithRetry(from, to); } catch (err) {
      if (!WIN || tries === 100 || !/^(?:EPERM|EACCES|EBUSY)$/.test(err.code)) throw err;
      wait(100);
    }
  }
}

/* Windows shortcuts: one in the Start menu, one that Windows opens at login. Nobody has to be an administrator for either. */

const START_MENU = path.join(process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
export const LOGIN_SHORTCUT = path.join(START_MENU, 'Startup', 'Callback.lnk');
/** Arguments as one line, and back. No file name or address in them can have a quote in it on Windows. */
const quoted = (args) => args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ');
export const words = (line) => [...line.matchAll(/"([^"]*)"|\S+/g)].map(([word, inside]) => inside ?? word);
// Of the two parts of Windows that make shortcuts, this one also writes a folder name in Hindi or Greek.
const LINK = '$l = (New-Object -ComObject Shell.Application).NameSpace((Split-Path $env:CB_FILE)).ParseName((Split-Path $env:CB_FILE -Leaf)).GetLink;';
/** A shortcut that runs Node with `args`. Through conhost.exe and minimised, so no black window comes up. */
export function makeShortcut(file, args) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '');
  const { status, stderr } = powershell(`${LINK} $l.Path = "$env:SystemRoot\\System32\\conhost.exe"; $l.Arguments = $env:CB_ARGS; $l.WorkingDirectory = $env:CB_DIR; $l.SetIconLocation($env:CB_ICON, 0); $l.ShowCommand = 7; $l.Description = 'Your talent agent'; $l.Save()`,
    { CB_FILE: file, CB_ARGS: quoted([process.execPath, ...args]), CB_DIR: ROOT, CB_ICON: path.join(ROOT, 'desktop', 'icon.ico') });
  if (status === 0) return;
  rmSync(file, { force: true });
  throw new Error(`Windows did not make the shortcut: ${stderr}`);
}
/** What a shortcut runs, or null when it is not there. */
export const readShortcut = (file) => (existsSync(file) ? powershell(`${LINK} $l.Arguments`, { CB_FILE: file }).stdout.trim() : null);

/* The app a person finds beside their other programs. */

/** Where it goes, or null on a computer without a desktop. In WSL there is none: Callback runs on Windows itself. */
export const appFile = MAC ? path.join(homedir(), 'Applications', 'Callback.app') : WIN ? path.join(START_MENU, 'Callback.lnk')
  : !process.env.WSL_DISTRO_NAME && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) ? path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'applications', 'callback.desktop') : null;

/** Linux: the entry in the list of programs. A value is escaped once for the quotes, and once more for the file. */
export function desktopEntry(args) {
  const word = (text) => `"${String(text).replace(/[\\"`$]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%')}"`;
  return `[Desktop Entry]\nType=Application\nName=Callback\nComment=Your talent agent\nExec=${args.map(word).join(' ')}\nIcon=${path.join(ROOT, 'desktop', 'icon.png').replaceAll('\\', '\\\\')}\nTerminal=false\nCategories=Office;\nStartupWMClass=${process.env.XDG_SESSION_TYPE === 'x11' ? '127.0.0.1' : 'chrome-127.0.0.1__-Default'}\n`; // what Chromium calls the window, so the dock shows our picture
}

/** Windows and Linux. The Mac has desktop/build.mjs. */
export function makeApp(args = []) {
  if (WIN) return makeShortcut(appFile, [OPENER, ...args]);
  mkdirSync(path.dirname(appFile), { recursive: true });
  writeFileSync(appFile, desktopEntry([process.execPath, OPENER, ...args]));
}

/* The morning run on Windows. Its own scheduler would open a black window over what they do, so the server, which runs anyway, looks at the clock. */

export const MORNING = path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'Callback', 'morning.json');
const day = (now) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
/** What is written down when it is switched on. Switched on after that hour, it starts tomorrow. */
export const morningPlan = ({ script, root, hour }, now = new Date()) => ({ script, root, hour, ran: now.getHours() >= hour ? day(now) : null });
/** Once a day, at that hour or as soon after it as the computer is on. */
export const isMorning = (plan, now = new Date()) => now.getHours() >= plan.hour && plan.ran !== day(now);
export function startMorning(now = new Date()) {
  let plan;
  try { plan = JSON.parse(readFileSync(MORNING, 'utf8')); } catch { return; } // not switched on
  if (path.dirname(path.dirname(plan.script)) !== ROOT || !isMorning(plan, now)) return;
  writeFileSync(MORNING, JSON.stringify({ ...plan, ran: day(now) }));
  startApart([plan.script], path.join(plan.root, 'data', 'work', 'morning.log'), { env: { ...process.env, CALLBACK_ROOT: plan.root } });
}

const APP_ID = 'app.callback';
/** A message in the corner of the screen, with Callback's name and picture. A click on it opens Callback. */
export const showToast = (text, port = setupState().port ?? PORT) => powershell(`$key = 'HKCU:\\Software\\Classes\\AppUserModelId\\${APP_ID}'; [void](New-Item $key -Force); Set-ItemProperty $key DisplayName Callback; Set-ItemProperty $key IconUri $env:CB_ICON
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$x = New-Object Windows.Data.Xml.Dom.XmlDocument; $x.LoadXml('<toast activationType="protocol" launch="http://127.0.0.1:${Number(port)}/"><visual><binding template="ToastGeneric"><text/></binding></visual></toast>')
[void]$x.GetElementsByTagName('text').Item(0).AppendChild($x.CreateTextNode($env:CB_SAYS))
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP_ID}').Show((New-Object Windows.UI.Notifications.ToastNotification $x))`, { CB_SAYS: text, CB_ICON: path.join(ROOT, 'desktop', 'icon.png') });

/** What Callback left in Windows outside its folder, besides the two shortcuts. */
export function forgetWindows() {
  rmSync(path.dirname(MORNING), { recursive: true, force: true });
  spawnSync('reg', ['delete', `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`, '/f'], { windowsHide: true });
}
