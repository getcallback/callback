#!/usr/bin/env node
/**
 * Sets Callback up on this computer, and puts it right when something is broken.
 *
 *   node setup.mjs               install, or check everything and repair it
 *   node setup.mjs --update      get the newest version first
 *   node setup.mjs --back        go back to the version from before the last update
 *   node setup.mjs --uninstall   undo what setup did; your files stay unless you say otherwise
 *
 *   --yes       take the suggested answer to every question
 *   --dry-run   say what would change outside this folder, without changing it
 *
 * install.sh and install.ps1 find git and Node.js first, and then run this. What each kind of computer does its own way is in engine/lib/computer.mjs.
 * What it remembers, its log, the copies it makes before an update, what npm downloads and a downloaded Node.js are in .callback/, which git ignores.
 * This file has to start on an old Node, to say so: anything newer is imported after the check.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { validateFlags } from './engine/lib/cli-flags.mjs';
import { appFile, commandLine, forgetWindows, hasChrome, installLine, LOGIN_SHORTCUT, MAC, makeApp, MORNING, moveFolder, npmCommand, OPENER, OURS, PORT, readShortcut, SERVICE, serverPid, setupState, short, startServer, stopServer, WIN, withFolders, words } from './engine/lib/computer.mjs';
import { isMainModule } from './engine/lib/is-main-module.mjs';
import { nodeFloor } from './engine/lib/node-floor.mjs';
import { newestIn, RELEASES } from './engine/lib/releases.mjs';
import { renameSyncWithRetry } from './engine/lib/rename-retry.mjs';
import { MENU, SETTINGS } from './web/src/lib/nav-destinations.mjs';
import { argsIn, CARRIED_ENV, carriedEnv, definitionPath, runArgs } from './web/src/lib/web-service.mjs';
import { whoAnswers } from './web/src/lib/whose.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOG = path.join(OURS, 'setup.log');
const STATE = path.join(OURS, 'setup.json');
const COPIES = path.join(OURS, 'copies');
const SELF = path.join(HERE, 'setup.mjs');
const PLAYWRIGHT = path.join(HERE, 'node_modules', 'playwright', 'cli.js');
const COMPUTER = MAC ? 'Mac' : 'computer';
/** GB, measured on a Mac: 1.2 with Google Chrome there, 1.6 without. */
const NEEDS = 2;
/** What install.sh asked for already, in its one question, such as `claude:yes start:no`. Nothing is asked twice. */
const SAID = new Map((process.env.CALLBACK_SAID ?? '').trim().split(/\s+/).map((answer) => answer.split(':')));
const REPORT = 'https://github.com/getcallback/callback/issues/new?template=bug.yml';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const dry = has('--dry-run');
/** A button of the app asked for this (agent/update.mjs), so nobody reads along here. Through the environment, because a version from before does not know a new flag. */
const BY_BUTTON = process.env.CALLBACK_BY_BUTTON === '1';
const AGAIN = installLine();
/** The same with another port, as each terminal takes it. */
export const withPort = (port, windows = WIN) => `${windows ? `$env:PORT = ${port}; ` : `PORT=${port} `}${AGAIN}`;

// npm and npx start with `#!/usr/bin/env node`, so the Node running this has to be the first one they find.
// What npm downloads stays in this folder, so removing Callback removes it, and a repair can do without the internet.
const env = { ...withFolders(process.env, [path.dirname(process.execPath)]), npm_config_cache: path.join(OURS, 'npm'), NODE_USE_SYSTEM_CA: process.env.NODE_USE_SYSTEM_CA ?? '1' }; // a company network signs every connection itself, with a certificate that only the computer knows

/** Something the person can act on. The message is all they see. */
class Stop extends Error {}

const say = (line = '') => console.log(line);
/** For the log. A full disk must not end a run that still has the old version to put back. */
const toLog = (text) => { try { appendFileSync(LOG, text); } catch { /* what the person has to do is on the screen */ } };

const versionHere = () => JSON.parse(readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;

let state = setupState();
function remember(facts) {
  state = { ...state, ...facts };
  // On the disk before it takes the name: this is what is left to go by after a power cut.
  writeFileSync(`${STATE}.new`, `${JSON.stringify(state, null, 2)}\n`, { flush: true });
  renameSyncWithRetry(`${STATE}.new`, STATE);
}

const stopped = () => `Stopped. To carry on later: ${AGAIN}`;
/** What they type. Enter alone means yes. With nobody there to answer it is a no, because every question is about something outside this folder. */
function typed(question) {
  if (has('--yes')) return Promise.resolve('');
  if (!process.stdin.isTTY) return Promise.resolve('no');
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve, reject) => {
    reader.on('SIGINT', () => { reader.close(); say(); reject(new Stop(stopped())); });
    reader.question(question, (answer) => { reader.close(); resolve(answer); });
  });
}
const ask = async (question) => !/^\s*n/i.test(await typed(`${question} [Y/n] `));

/** Of these names, the ones they said yes to: before, in install.sh, or now. `answer` has the numbers of what they leave out, counted among what is still open, or a no to all. */
export function agreed(names, answer, said = SAID) {
  const open = names.filter((name) => !said.has(name));
  const no = /n/i.test(answer) ? open : (answer.match(/\d+/g) ?? []).map((number) => open[number - 1]);
  return names.filter((name) => said.get(name) === 'yes' || (open.includes(name) && !no.includes(name)));
}
/** One question for all of it, in the words of install.sh. `things`: a name and what it is. @returns the names they said yes to */
async function askOnce(things) {
  const open = things.filter(([name]) => !SAID.has(name));
  const list = open.map(([, what], at) => `  ${at + 1}  ${what}\n`).join('');
  return agreed(things.map(([name]) => name), open.length ? await typed(`May I add ${open.length > 1 ? 'these' : 'this'}?\n\n${list}\nPress ${WIN ? 'Enter' : 'Return'} for all of it. To leave something out, type its number first: `) : '');
}

/** What to do when nothing answers. A proxy that was saved at work does not answer at home, and who installs at work may not know that there is one. */
export function online(again, { HTTPS_PROXY, https_proxy: proxy = HTTPS_PROXY } = env, windows = WIN) {
  if (proxy) return `Your connection goes through the proxy ${proxy.replace(/\/\/.*@/, '//')}. When that answers again, run: ${again}\nIf you need no proxy here, run: ${windows ? "$env:NO_PROXY = '*'; " : 'HTTPS_PROXY= '}${again}`;
  return `When your connection is back, run: ${again}${state.port ? '' : '\nOn the network of a company, first put the address of its proxy in HTTPS_PROXY.'}`;
}

/** The last lines of a log as anybody may read them: the name of their home folder is often their own, and a proxy can have a password in its address. */
export const forReport = (printed, home = homedir()) => printed.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').split(/[\r\n]+/).filter((line) => line.trim()).slice(-12)
  .map((line) => [home, encodeURI(home), JSON.stringify(home).slice(1, -1)].reduce((text, folder) => text.replaceAll(folder, '~'), line).replaceAll(path.basename(home), '~').replace(/\/\/[^/\s@]*@/g, '//').slice(0, 200));

/** The one thing to do about a step that failed, from what the tools printed. */
export function whatToDo(printed, again = has('--back') ? `${AGAIN} --back` : has('--update') || has('--updated') ? `${AGAIN} --update` : AGAIN) {
  if (/ENOSPC|no space left|out of diskspace|unable to write/i.test(printed)) return `The disk is full. Free up about 2 GB, then run: ${again}`;
  if (/connect E(?:ACCES|PERM)\b|FetchError[^]*\bE(?:ACCES|PERM)\b/.test(printed)) return `A firewall or a virus scanner on this computer does not let Node.js reach the internet. Allow that, then run: ${again}`;
  if (WIN && /EACCES|EPERM|EBUSY|permission denied/i.test(printed)) return `Windows would not let me change a file, because another program has it open. Close Callback and any editor that has this folder open, then run: ${again}`;
  if (/EACCES|EPERM|permission denied/i.test(printed)) return `Something in this folder belongs to another user, often after using sudo. Make it yours with: sudo chown -R $(whoami) ${short(HERE)}   Then run: ${again}`;
  if (/\b407\b[^\n]*Proxy|Proxy Authentication/i.test(printed)) return `The proxy of your company asks for a name and a password, and I have none. Ask whoever looks after this computer for a proxy without them, put its address in HTTPS_PROXY, then run: ${again}`;
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ERR_SOCKET_TIMEOUT|could not resolve host/i.test(printed)) return `I lost the internet connection. ${online(again)}`;
  const lines = forReport(printed);
  return `Run it once more: ${again}\nIf it stops here again, tell us at ${REPORT}${lines.length ? `\nand paste the lines below. Look through them first, because everybody can read a report.\n\n  ${lines.join('\n  ')}` : ''}`;
}

/** What runs now. It can be two: the browser comes while the app is built. */
const working = new Set();
let cut = false;
const endSteps = () => { cut = true; for (const child of working) child.kill('SIGKILL'); };
/** Everything it prints goes to the log, and what it printed last comes back: as the answer, or as the message of the error. `apart`: into the log in one piece at the end, because something else writes there meanwhile. `heard` gets each piece at once. */
function run(command, argv, { more = {}, apart = false, heard = () => {} } = {}) {
  let printed = `\n[${new Date().toISOString()}] ${command} ${argv.join(' ')}\n`;
  if (!apart) toLog(printed);
  return new Promise((resolve, reject) => {
    const child = spawn(command, argv, { cwd: HERE, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    working.add(child);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk) => { if (!apart) toLog(chunk); heard(String(chunk)); printed = (printed + chunk).slice(-20_000); });
    }
    const finish = (failed) => {
      working.delete(child);
      if (apart) toLog(printed);
      if (failed) reject(new Error(`${printed}${failed}`)); else resolve(printed);
    };
    child.on('error', (err) => finish(err.message));
    child.on('close', (code) => finish(code === 0 ? '' : ` exit ${code}`));
  });
}

/** How far npm is, from how much bigger its own folder is by now. Nothing new there means that nothing has to come. */
function npmBrings(total) {
  const size = () => readdirSync(env.npm_config_cache, { recursive: true, withFileTypes: true }).reduce((sum, file) => sum + (file.isFile() ? statSync(path.join(file.parentPath, file.name), { throwIfNoEntry: false })?.size ?? 0 : 0), 0);
  let far = `about ${total} MB`;
  let before = 0;
  try { before = size(); } catch { /* the folder is not there yet */ }
  return () => {
    try { const got = Math.round((size() - before) / 1e6); if (got > 0) far = `${Math.min(got, total)} of about ${total} MB`; } catch { /* a folder in it went while I looked */ }
    return far;
  };
}

/** One long job behind one line that counts the seconds. `far`: how far it is, in words. */
async function show([doing, done], about, job, far = () => about) {
  const started = Date.now();
  const took = () => `${Math.round((Date.now() - started) / 1000)}s`;
  const draw = () => process.stdout.write(`\r\x1b[K    ${doing}, ${far()}  ${took()}`);
  const ticking = process.stdout.isTTY ? setInterval(draw, 1000) : null;
  if (ticking) draw(); else say(`    ${doing}, ${about}`);
  const end = (line) => { clearInterval(ticking); if (ticking) process.stdout.write('\r\x1b[K'); say(line); };
  try {
    const printed = await job;
    end(`  ✓ ${done}  ${took()}`);
    return printed;
  } catch (err) {
    end(`  ✗ ${doing}`);
    throw new Stop(cut ? stopped() : whatToDo(err.message));
  }
}
const step = (words, about, command, argv, far) => show(words, about, run(command, argv), far);

function service(...argv) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [SERVICE, ...argv], { cwd: HERE, env, encoding: 'utf8' });
  toLog(`\n[${new Date().toISOString()}] web-service ${argv.join(' ')}\n${stdout}${stderr}`);
  return { status, printed: `${stdout}${stderr}` };
}

/** What starts at login, after Node: the script, one word, and then what it is given. */
function loginEntry() {
  if (WIN) return words(readShortcut(LOGIN_SHORTCUT) ?? '').slice(1);
  try { return argsIn(readFileSync(definitionPath({ platform: process.platform, home: homedir(), xdgConfigHome: process.env.XDG_CONFIG_HOME }), 'utf8')); } catch { return []; } // it is not there
}

/** What such an entry gives to the script, by name. */
const namesGiven = (entry) => Object.fromEntries(entry.filter((_, at) => entry[at - 1] === '--env').map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)]));

/** Who starts Callback at login: 'ours', 'gone' (a folder that was moved or deleted), 'other' (another folder), 'none', or 'never' when this system cannot. */
function atLogin() {
  const { status, printed } = service('status');
  if (status === 3) return 'none';
  if (status !== 0) return 'never';
  const [script] = loginEntry();
  // A computer without a language writes the letters of Zoë as numbers, and what it was told has them as they are.
  if ([script, printed].some((said) => said?.includes(WIN ? OPENER : SERVICE))) return 'ours';
  return script && !existsSync(script) ? 'gone' : 'other';
}

/** Where their CV, jobs and applications are: this folder, unless they chose another. */
const personalFolder = async () => (await import('./engine/path-resolver.mjs')).getCallbackRoot();

/** The folder they chose, and what else they set, is in what starts at login. A terminal that does not know it must not make an update forget it. */
function carryOver() {
  const who = atLogin();
  if (!['ours', 'gone'].includes(who) || process.env.CALLBACK_ROOT || process.env.CALLBACK_DATA_DIR) return;
  const given = namesGiven(loginEntry());
  const folder = given.CALLBACK_ROOT ?? given.CALLBACK_DATA_DIR;
  if (who === 'gone' && folder && !existsSync(path.resolve(HERE, folder))) return; // it moved along with the rest
  if (who === 'gone' && ['cv.md', 'data/applications.md'].some((file) => existsSync(path.join(HERE, file)))) return; // that was another copy, and this one has files of its own
  // An empty proxy in the terminal says that there is none any more. PowerShell cannot say that, so there it is NO_PROXY=*
  const none = (process.env.NO_PROXY ?? process.env.no_proxy) === '*';
  const unknown = (name) => (/_proxy$/i.test(name) ? process.env[name] === undefined && !none : !process.env[name]);
  for (const name of CARRIED_ENV) if (name !== 'PORT' && given[name] && unknown(name)) env[name] = process.env[name] = given[name];
}

/** After an update that did not finish: the version that is put back does not start when it is given a name that only this one knows. */
function loginAsBefore(had) {
  if (!had.length || String(had) === String(loginEntry())) return;
  const given = namesGiven(had);
  for (const name of CARRIED_ENV) if (!(name in given)) delete env[name]; else if (name !== 'PORT') env[name] = given[name];
  service('install');
}

/** Windows and a Mac open a folder by its name in any capitals, and a Mac also with its accents written in another way. */
const alike = (file) => file.normalize('NFC').toLowerCase();

/** Whether this process is still what it was when its number was written down: numbers are used again. */
const runs = (pid, what) => Boolean(pid) && pid !== process.pid && commandLine(pid).includes(what);
/** The server this script started itself, for when Callback does not start at login. Versions before 1.2 kept its number in the state. */
const running = () => serverPid() ?? (runs(state.pid, SERVICE) ? state.pid : null);
/** Another run of this script that is taking things apart, or putting them together. */
const busy = () => runs(state.by, path.basename(SELF));

/** `atLogin`: the one that starts at login is ours, and has to stop too. */
async function stopRunning(atLogin = false) {
  const pid = running();
  stopServer(pid);
  if (atLogin) service('stop');
  for (let i = 0; (pid || atLogin) && i < 50 && await taken(state.port ?? PORT); i++) await new Promise((resolve) => setTimeout(resolve, 100));
}

/**
 * Whether Callback cannot have this port: another program answers there, on either kind of localhost, or the system does not give it away. Windows keeps
 * some for virtual machines, and Linux keeps one for a minute after a connection from it. Trying to have it comes first, because Windows takes two seconds to say that nobody answers.
 */
export function taken(port) {
  return new Promise((resolve) => {
    const trial = createServer().once('error', () => resolve(true)).listen(port, '127.0.0.1', () => trial.close(() => {
      const socket = connect({ port, host: 'localhost' });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    }));
  });
}

const startHere = (port = state.port ?? PORT) => startServer([], { ...env, PORT: String(port) });

async function choosePort() {
  const wanted = Number(process.env.PORT || state.port || PORT);
  if (process.env.PORT && await taken(wanted)) throw new Stop(`Callback cannot use port ${wanted}. Choose another: ${withPort(wanted + 1)}`);
  let port = wanted;
  while (await taken(port)) port++;
  return port;
}

/**
 * Claude Code on this computer. `thing`: what the one question has to ask about it, if anything. `get`: does it after a yes, and says what is left to do, or null.
 * Signing in is the app's: on a Mac, Claude Code's own sign-in crashes on the terminal that a piped installer has.
 */
async function lookAtClaude() {
  const { byHand, claudeEnv, INSTALL_CLAUDE, tooOld, updateClaude } = await import('./agent/account.mjs');
  const claude = (...argv) => spawnSync('claude', argv, { env: claudeEnv(env), encoding: 'utf8' });
  const signedIn = () => { try { return JSON.parse(claude('auth', 'status', '--json').stdout).loggedIn === true; } catch { return false; } };
  const last = async () => (signedIn() ? null : `One thing is left: sign in to Claude. Callback has a button for that${existsSync(path.join(await personalFolder(), 'cv.md')) ? ' in Settings' : ' on its first page'}.`);

  // It looks beyond PATH too: see claudeFolders(). A copy missed here would be replaced for nothing.
  const { status, error, stdout } = claude('--version');
  if (status !== 0) {
    if (dry) return { get: () => 'Would ask to install Claude Code, which Callback does its thinking with.' };
    return {
      thing: ['claude', `Claude Code, about 340 MB, from Anthropic. I think with it${error?.code === 'ENOENT' ? '' : ', and the one that is here does not start'}. It may replace a copy that npm installed.`],
      async get(yes) {
        if (!yes) return 'Callback needs Claude Code to read and write. It can install it for you when you open it.';
        // Without it the rest still works, and the app has a button that tries again.
        return await step(['Installing Claude Code', 'Installed Claude Code'], 'about 340 MB', ...INSTALL_CLAUDE).then(() => true, () => false) ? last() : 'I could not install Claude Code. Callback can try again when you open it.';
      },
    };
  }
  if (!tooOld(stdout)) return { get: last };
  const [, folders] = Object.entries(claudeEnv(env)).find(([name]) => name.toUpperCase() === 'PATH');
  const bin = folders.split(path.delimiter).map((folder) => path.join(folder, WIN ? 'claude.exe' : 'claude')).find((file) => existsSync(file));
  const { admin, update } = byHand(bin);
  if (admin) return { get: () => `Callback cannot read or write until you update Claude Code, which is too old for the models it uses. It takes an administrator. Run: ${update}` };
  if (dry) return { get: () => 'Would ask to update Claude Code, which is too old for the models Callback uses.' };
  return {
    thing: ['newer-claude', `A newer Claude Code. The one that is here is too old for the models I use. This runs: ${update}`],
    async get(yes) {
      if (!yes) return 'Callback cannot read or write until Claude Code is updated. It has a button for that when you open it.';
      const updated = await step(['Updating Claude Code', 'Updated Claude Code'], 'about 340 MB', ...updateClaude(bin)).then(() => !tooOld(claude('--version').stdout), () => false);
      return updated ? last() : `I could not get a Claude Code that is new enough. Callback can try again when you open it, or you run: ${update}`;
    },
  };
}

/** Google Chrome fills in the forms, where it is. Then the smaller part of Chromium that draws the PDFs is enough, and 200 MB less to download. */
export const browserParts = (chrome = hasChrome()) => ['install', ...(chrome ? ['--only-shell'] : []), 'chromium'];
/** The line that gets that browser. The download can be what failed. PowerShell takes a path in quotes for a program only after `&`, and Playwright gets system libraries only with apt. */
export const browserLine = (node = process.execPath, windows = WIN, apt = existsSync('/usr/bin/apt-get')) => `${windows && short(node).startsWith('"') ? '& ' : ''}${short(node)} ${short(PLAYWRIGHT)} install ${apt ? '--with-deps ' : ''}chromium`;

/** Playwright gets no libraries for a Linux without apt. They come with any browser from its own programs. */
export const browserNeeds = (linux = !MAC && !WIN, apt = existsSync('/usr/bin/apt-get')) => (linux && !apt ? ' If this computer has no Firefox and no Chromium, install one of them first: the libraries it needs come with it.' : '');
/** What Playwright says of how far the browser is. It gets small parts too, which say nothing of the rest. */
export function howFar(text) {
  const [far, size] = text.match(/\d+% of (\d{2,}(?:\.\d+)?) MiB(?![^]*\d+% of \d{2,}(?:\.\d+)? MiB)/) ?? [];
  return far ? `${far.split(' ')[0]} of ${Math.round(size * 1.048576)} MB` : null;
}

const DRAWS = ['--input-type=module', '-e', "import { chromium } from 'playwright'; await (await chromium.launch()).close();"];
/** A download that breaks off is tried once more. `heard` gets what Playwright says of how far it is. */
async function getBrowser(heard) {
  const get = () => run(process.execPath, [PLAYWRIGHT, ...browserParts()], { apart: true, heard });
  await get().catch((err) => { if (cut) throw err; return get(); });
  return run(process.execPath, DRAWS, { apart: true });
}

/** A fresh Ubuntu, which is what WSL gives, lacks libraries the browser that draws the PDFs needs. */
async function getLibraries(problem) {
  if (cut || MAC || WIN || !process.stdin.isTTY || !await ask('Making a PDF needs a few system libraries this computer lacks. May I install them? It asks for your password.')) throw problem;
  if (spawnSync('sudo', ['-v'], { stdio: 'inherit' }).status !== 0) throw problem;
  await step(['Installing the libraries', 'Installed the libraries'], 'about a minute', 'sudo', [process.execPath, PLAYWRIGHT, 'install-deps', 'chromium']);
  await step(['Checking that it can make a PDF', 'It can make a PDF'], 'a few seconds', process.execPath, DRAWS);
}

let gitSaid = '';
function git(...argv) {
  const { status, stdout, stderr } = spawnSync('git', argv, { cwd: HERE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  gitSaid = stderr ?? '';
  toLog(`\n[${new Date().toISOString()}] git ${argv.join(' ')}\n${gitSaid}`);
  return status === 0 ? stdout : null;
}

const list = (text) => (text ?? '').split('\0').filter(Boolean);
const differ = (...versions) => list(git('diff', '--name-only', '--no-renames', '-z', ...versions));

// Replacing these takes minutes and the internet, so what worked waits in KEPT until the new version answers.
const PARTS = ['node_modules', 'web/node_modules', 'web/.next'];
const KEPT = path.join(OURS, 'before');
/** Windows does not remove what a virus scanner, or an npm that is still stopping, has open. That is over in a moment. */
const FIRMLY = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
const keptAs = (part) => path.join(KEPT, part.replace('/', '-'));
/** Ctrl+C or a closed window ends the step that is running, and what worked is put back before this ends too. */
const holdOn = () => { for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, endSteps); };

/** Work that runs would lose the parts it needs, and it goes on when the app is gone. What it was on is saved, and begins again once the app is back. */
async function endWork() {
  if (existsSync(path.join(HERE, PARTS[0]))) await import('./agent/work.mjs').then(async ({ pauseWork }) => pauseWork(await personalFolder())).catch(() => {});
}

function setAside(parts) {
  holdOn();
  if (!busy()) remember({ by: process.pid }); // the version that called this one may be too old to say so itself
  mkdirSync(KEPT, { recursive: true });
  for (const part of parts) if (existsSync(path.join(HERE, part))) moveFolder(path.join(HERE, part), keptAs(part));
}

/** What another version would write over: a file of ours that they changed, and whatever they put where it has a file or a folder. The disk is asked too: git replaces an ignored file without a word, and most disks ignore capitals. */
function inTheWay(version) {
  const [edited, ours] = [new Set(differ('HEAD')), new Set(list(git('ls-files', '-z')).map((file) => file.toLowerCase()))];
  const theirs = (name, file) => {
    let there;
    try { there = lstatSync(path.join(HERE, name)); } catch { return false; } // nothing is there
    if (ours.has(name.toLowerCase())) return edited.has(name);
    return !there.isDirectory() || (name === file && list(git('--literal-pathspecs', 'ls-files', '--others', '-z', '--', name)).length > 0);
  };
  const found = new Set();
  for (const file of differ('HEAD', version)) for (let name = file; name !== '.'; name = path.posix.dirname(name)) if (theirs(name, file)) found.add(name);
  return [...found];
}
const names = (files) => `${files.slice(0, 5).join(', ')}${files.length > 5 ? `, and ${files.length - 5} more` : ''}`;

/** Puts the files of another version here. What is in the way comes back, and then nothing was changed. */
function moveTo(version) {
  const mine = inTheWay(version);
  if (mine.length) return mine;
  remember({ moving: [git('rev-parse', 'HEAD').trim(), version] });
  // Git that stops halfway, because the disk is full or a file is locked, leaves files of both versions. `moving` stays, and putBack sorts them out.
  if (git('reset', '--quiet', '--keep', version) === null) throw new Stop(whatToDo(gitSaid));
  remember({ moving: null });
  return [];
}

/** Git that was cut off leaves these behind, and refuses to go on while they are there. */
function unlock() {
  const refs = [git('symbolic-ref', '--quiet', 'HEAD'), git('rev-parse', '--symbolic-full-name', '@{upstream}')].map((ref) => ref?.trim()).filter(Boolean);
  for (const name of ['index', 'HEAD', 'shallow', ...refs]) rmSync(path.resolve(HERE, git('rev-parse', '--git-path', `${name}.lock`).trim()), { force: true });
}

/** Git itself was cut off, so some files are of one version, some of the other, and one may be half written. None of them was edited, or moveTo would not have started. */
function finishMoving() {
  const files = differ(...state.moving);
  const stuck = () => new Stop(`I could not put back the version you had. ${whatToDo(gitSaid)}`);
  const had = git('ls-tree', '-r', '-z', '--name-only', state.before);
  if (had === null) throw stuck();
  const has = new Set(list(had));
  const [older, newer] = [files.filter((file) => has.has(file)), files.filter((file) => !has.has(file))];
  for (const file of newer.map((name) => path.join(HERE, name))) if (existsSync(file)) rmSync(file); // first, because the others need the room, and git too
  if (git('reset', '--quiet', state.before) === null) throw stuck();
  if (older.length && git('--literal-pathspecs', 'checkout', '--', ...older) === null) throw stuck();
  remember({ moving: null });
}

/** The parts of the version before go once the new one answers. Cut off here, what is left of them must never be put back. */
function dropKept() {
  rmSync(KEPT, FIRMLY);
  remember({ spent: null });
}

/** The parts, and the version they were made for, as they were before a run that did not finish. `stop`: Windows does not move what a running server has open. */
function putBack({ stop = WIN } = {}) {
  if (stop && existsSync(KEPT)) stopServer();
  if (state.spent) dropKept();
  if (state.by && state.by !== process.pid) unlock(); // that run is gone, or this one would not have started
  if (state.before || existsSync(KEPT)) try { remember({ by: process.pid }); } catch { /* the disk is full, and has room again once the new parts are gone */ }
  if (state.moving) finishMoving();
  for (const part of PARTS.filter((name) => existsSync(keptAs(name)))) {
    rmSync(path.join(HERE, part), FIRMLY);
    moveFolder(keptAs(part), path.join(HERE, part));
  }
  const mine = state.before ? moveTo(state.before) : [];
  if (mine.length) throw new Stop(`I could not put back the version you had, because it would write over what you changed or added here: ${names(mine)}. Move it somewhere else, then run: ${AGAIN}`);
  rmSync(KEPT, FIRMLY);
  if (state.before || state.by) remember({ before: null, by: null });
}

// Older versions had these at the top. Git moves only what is its own, so what a person added there, such as a reader for one more job board, goes along.
const MOVED = { lib: 'engine/lib', providers: 'engine/providers', fonts: 'templates/fonts', examples: 'templates', 'data-static': 'templates', 'test-fixtures': 'tests/fixtures' };
export function bringAlong(before) {
  if (git('cat-file', '-e', `${before}:providers/_registry.mjs`) === null) return;
  for (const [old, now] of Object.entries(MOVED)) {
    const added = () => list(git('ls-files', '--others', '-z', '--', old));
    for (const file of added()) {
      const to = path.join(HERE, now, path.relative(old, file));
      if (path.basename(file) === '.DS_Store') rmSync(path.join(HERE, file));
      else if (!existsSync(to)) {
        mkdirSync(path.dirname(to), { recursive: true });
        renameSyncWithRetry(path.join(HERE, file), to);
      }
    }
    if (!added().length) rmSync(path.join(HERE, old), { recursive: true, force: true });
  }
}

/** The public history was replaced, so the newest version does not go on from the one here. Taking it is safe when all that is here came from there, and right only when that is where Callback comes from. */
function mayStartOver(here, newest) {
  const stay = 'so I cannot put the new version on top. I changed nothing.';
  const go = `git -C ${short(HERE)} reset --keep ${newest}   Then run: ${AGAIN} --update`;
  if (git('merge-base', '--fork-point', '@{upstream}', 'HEAD')?.trim() !== here) throw new Stop(`This copy of Callback has changes of its own, committed with git, ${stay} Keep yours in a branch, and go on without them, with: git -C ${short(HERE)} branch my-changes && ${go}`);
  const remote = git('for-each-ref', '--format=%(upstream:remotename)', git('symbolic-ref', 'HEAD').trim()).trim();
  const address = git('config', '--get', `remote.${remote}.url`)?.trim() ?? '';
  const [, home] = readFileSync(path.join(HERE, 'install.sh'), 'utf8').match(/^REPO=(.+)$/m);
  const [, repo] = address.match(/^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[/:](.+?)(?:\.git)?\/?$/i) ?? [];
  if (repo?.toLowerCase() !== home.toLowerCase()) throw new Stop(`The place this copy gets new versions from has replaced its history, and it is not where Callback comes from: ${address}. I do not trust that by myself, ${stay} If you do, run: ${go}`);
}

/** The commit of the newest release: '' when there is none yet, null when there is no answer. Asked where new versions come from, because a copy that was cut off at one commit has none of the releases from before it. */
function newestRelease() {
  const answer = git(...RELEASES);
  return answer === null ? null : newestIn(answer)?.commit ?? '';
}

/** Their files as they are now. An update also repairs a broken install, so nothing but a person stops it here. Behind a button Callback works, and the button promises the copy. */
async function keepCopy() {
  try {
    const { copyBeforeUpdate } = await import('./engine/lib/copy-before-update.mjs');
    const { folder, left } = copyBeforeUpdate(await personalFolder(), COPIES, git('describe', '--tags', '--always').trim());
    if (folder) say('  ✓ Copied your files');
    if (left.length) say(`  These are not in a copy: ${left.join(', ')}`);
  } catch (err) {
    say(`Before an update I copy your files, and that did not work: ${err.message}`);
    if (BY_BUTTON || (process.stdin.isTTY && !await ask('Update without a copy?'))) throw new Stop('I changed nothing.');
  }
}

/** A version is a release. What reached main after the newest one is fetched too, but nothing moves to it. */
async function getNewest() {
  if (git('rev-parse', '@{upstream}') === null) throw new Stop(`This copy of Callback is not connected to a place that has newer versions. Get it again with git clone, and move cv.md, config, data, reports, output and interview-prep across.`);
  const newest = git('fetch', '--quiet') === null ? null : newestRelease();
  if (newest === null) throw new Stop(`I could not reach the place new versions come from. ${online(`${AGAIN} --update`)}`);
  if (!newest) throw new Stop('The place new versions come from has no release yet, so there is nothing to update to. I changed nothing.');
  const before = git('rev-parse', 'HEAD').trim();
  const goesOnFrom = (older, newer) => git('merge-base', '--is-ancestor', older, newer) !== null;
  // A release that the fetch did not bring is from before everything here: this copy was made from a change that came after it.
  if (git('cat-file', '-e', `${newest}^{commit}`) === null || goesOnFrom(newest, before)) return say('  ✓ This is the newest version');
  if (!goesOnFrom(before, newest)) mayStartOver(before, newest);
  await take(newest, before, 'The new version', '--update');
  say('  ✓ Got the newest version');
}

/** `flag`: what asked for it, and asks again. */
async function take(version, before, name, flag) {
  const stopFor = (mine) => { if (mine.length) throw new Stop(`${name} would write over what you changed or added here: ${names(mine)}. I changed nothing. Move it somewhere else, then run: ${AGAIN} ${flag}`); };
  stopFor(inTheWay(version));
  await keepCopy();
  remember({ before });
  stopFor(moveTo(version)); // copying took a while
}

/** For an update that turned out worse for them. Their files stay as they are now. */
async function getPrevious() {
  const [here, previous] = [git('rev-parse', 'HEAD').trim(), state.previous];
  if (!previous || previous === here || git('cat-file', '-e', `${previous}^{commit}`) === null) throw new Stop('I know of no version from before this one, so I changed nothing.');
  const version = versionHere();
  await take(previous, here, 'The version from before', '--back');
  remember({ left: version });
  say('  ✓ Got the version you had before');
}

/** Of these pages, the ones that fail. A page that breaks off while it loads answers like a good one, but the app writes it down (`web/src/instrumentation.ts`). */
async function failing(pages, mine) {
  const written = () => statSync(path.join(mine, 'data', 'work', 'app.log'), { throwIfNoEntry: false })?.size ?? 0;
  const failed = [];
  for (const page of pages) {
    const before = written();
    await fetch(`http://127.0.0.1:${state.port ?? PORT}${page}`, { signal: AbortSignal.timeout(30_000) }).then((answer) => answer.text()).catch(() => {}); // a slow one is no reason to go back
    if (written() > before) failed.push(page);
  }
  return failed;
}

/** `app`: open the app they have. On Windows and Linux that is a script, which finds their browser and shows a window. */
function open(address, app) {
  // -n: a window that is still open is the program from before the update. The new one asks it to go (desktop/App.swift).
  const [command, ...argv] = MAC ? ['open', ...(app ? ['-n', appFile] : [address])] : app ? [process.execPath, OPENER] : WIN ? ['explorer.exe', address] : [process.env.WSL_DISTRO_NAME ? 'explorer.exe' : 'xdg-open', address];
  spawn(command, argv, { stdio: 'ignore', detached: true, windowsHide: true, env: { ...env } }).on('error', () => {}).unref(); // the address is on screen too
}

const logged = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } }; // it wrote nothing

async function install() {
  const mine = await personalFolder();
  if (!existsSync(mine)) throw new Stop(`Your files belong in ${short(mine)}, and that folder is not there. If it is on another disk, connect that. Otherwise make the folder, or set CALLBACK_ROOT to the right one. Then run: ${AGAIN}`);
  const { PORT: asked } = process.env;
  // Said now, and not after all the downloads.
  if (asked && !(Number.isInteger(Number(asked)) && asked >= 1 && asked <= 65535)) throw new Stop(`PORT is set to “${asked}”, and it has to be a number from 1 to 65535, such as: ${withPort(PORT)}`);
  if (has('--update') || has('--back')) {
    const [wasRunning, had] = [running(), loginEntry()];
    // Until 1.12.1, Settings could not open beside a window of another version, and that must not keep anybody from going back.
    const pages = [...MENU, ...(has('--back') ? [] : [SETTINGS])].map(({ href }) => href);
    // The one that starts at login writes no number down, so the port says whether it runs.
    const bad = await whoAnswers(`http://127.0.0.1:${state.port ?? PORT}`, HERE) === 'ours' ? await failing(pages, mine) : pages;
    remember({ worked: pages.filter((page) => !bad.includes(page)) });
    await (has('--back') ? getPrevious() : getNewest());
    holdOn();
    // The version just fetched may have a newer copy of this file.
    process.exitCode = spawnSync(process.execPath, [SELF, '--updated', ...args.filter((arg) => !['--update', '--back'].includes(arg))], { stdio: 'inherit' }).status ?? 1;
    if (!process.exitCode) return;
    state = setupState();
    const wasNewer = Boolean(state.before);
    putBack();
    loginAsBefore(had); // the version it could not go on to may know fewer of the names, such as the proxy
    if (atLogin() === 'ours') service('restart');
    else if (wasRunning) { await stopRunning(); startHere(); }
    if (!existsSync(path.join(HERE, 'web', '.next', 'BUILD_ID'))) say('\nCallback is not installed yet.'); // a first install that stopped, and the same line once more
    else say(wasNewer ? `\nYou still have version ${versionHere()}, and nothing is lost.` : '\nI put everything back as it was before.');
    return;
  }
  const notes = [];
  // Other accounts on this computer could read a new folder. The server and the agent keep new files private themselves.
  for (const folder of [HERE, mine]) chmodSync(folder, 0o700);

  // Everything that needs the person comes first, so they can walk away after it.
  const first = !state.port;
  const { statfsSync } = await import('node:fs'); // an old Node has none
  const { bavail, bsize } = statfsSync(HERE);
  const room = (bavail * bsize) / 1e9;
  // Asked and not refused: a Mac makes room by itself for more than it says.
  if (first && room < NEEDS && process.stdin.isTTY && !await ask(`This ${COMPUTER} has ${room.toFixed(1)} GB free, and Callback needs about ${NEEDS}. Go on all the same?`)) throw new Stop(`Stopped. When there is more room, run: ${AGAIN}`);
  const claude = await lookAtClaude();

  let login = atLogin();
  const leave = dry && login === 'ours'; // a dry run leaves the service as it is, and its port with it
  if (login === 'gone') login = 'ours'; // this copy takes its place
  if (login === 'other') notes.push(`Another copy of Callback already starts when you log in, so I left that as it is.`);
  const app = appFile;
  let wantsApp = Boolean(app && state.app);
  if (app && !wantsApp && existsSync(app)) notes.push(`${short(app)} belongs to another copy of Callback, so I left it as it is.`);
  const asks = !has('--updated') || !state.port; // pasted again after a first install that stopped, the same line counts as an update
  const yes = await askOnce([
    claude.thing,
    asks && app && !wantsApp && !existsSync(app) && ['app', 'Callback beside your other apps, in a window of its own.'],
    asks && login === 'none' && ['start', 'Callback starts when you log in.'],
  ].filter(Boolean));
  if (yes.includes('app')) wantsApp = true;
  if (yes.includes('start')) login = 'ours';
  const claudeNote = await claude.get(yes.includes(claude.thing?.[0]));
  if (claudeNote) notes.unshift(claudeNote);

  if (state.before) env.PLAYWRIGHT_SKIP_BROWSER_GC = '1'; // the version before may need its own browser again
  if (!dry) await endWork();
  if (WIN) await stopRunning(); // it has files open, and Windows moves none of those
  setAside(state.before ? PARTS : PARTS.slice(0, 1)); // the same version keeps its build
  await show(['Getting the parts', 'Got the parts'], first ? 'about 30 MB' : 'a few seconds', run(...npmCommand('ci', '--no-audit', '--no-fund'), { more: { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } }), first ? npmBrings(30) : undefined);
  // It comes while the app is built: one mostly waits for the internet, and the other for the computer.
  let part = `about ${hasChrome() ? 120 : 330} MB`;
  const browser = dry ? null : getBrowser((text) => { part = howFar(text) ?? part; });
  browser?.catch(() => {}); // looked at below
  await step(['Getting the rest and building the app', 'Built the app'], first ? 'about 120 MB' : 'about a minute', process.execPath, [SERVICE, 'prepare'], first ? npmBrings(120) : undefined).catch((err) => { endSteps(); throw err; });
  let draws = false;
  if (dry) say('  Would download the Chromium browser that draws PDFs, unless it is there already');
  else await show(['Getting the Chromium browser, which draws your PDFs', 'It can make a PDF'], first ? part : 'a few seconds', browser, first ? () => part : undefined).catch(getLibraries).then(() => { draws = true; }, (err) => {
    if (cut) throw err;
    notes.push(`Callback cannot make PDFs yet, because the browser that draws them is not here or does not start.${browserNeeds()} When you are online, run: ${browserLine()}`);
  });

  const { port: hadPort = PORT, app: hadApp } = state;
  const isService = login === 'ours' && !dry;
  if (!leave) await stopRunning(isService); // so who still answers on its port is somebody else
  let port = hadPort;
  try {
    if (!leave) port = await choosePort();
    remember({ pid: null, by: null }); // the new version is whole
  } catch (err) {
    if (isService) service('restart');
    throw err;
  }
  env.PORT = String(port);
  if (state.port && port !== hadPort && !process.env.PORT) notes.push('Another program uses the address Callback had, so Callback has a new one.');

  if (login === 'ours' && dry) say(service('install', '--dry-run').status === 0 ? '  Would start Callback when you log in' : `  Could not start Callback when you log in. The reason is at the end of ${short(LOG)}.`);
  else if (login === 'ours' && service('install').status !== 0) {
    login = 'none';
    notes.push(`I could not make Callback start when you log in. The reason is at the end of ${short(LOG)}.`);
  }
  if (login === 'ours' && CARRIED_ENV.some((name) => /_proxy$/i.test(name) && env[name]?.includes('@'))) notes.push('Your proxy has a password in its address. Other accounts on this computer could read it in what starts at login, so I left the proxy out, and Callback may not reach Claude. A proxy without a password in its address works.');
  // From here on the questions count as answered, but not by a dry run. The app is remembered before it is made, so one that was cut off is made next time.
  if (!dry || state.port) remember({ port, ...(wantsApp && !dry && { app }) });
  if (!leave && (login !== 'ours' || dry)) startHere(port);

  const address = `http://127.0.0.1:${port}`; // not localhost, where another program could answer on the other kind of address
  for (let tries = 0; !leave && await whoAnswers(address, HERE) !== 'ours'; tries++) {
    if (cut || tries === 60) throw new Stop(cut ? 'Stopped.' : `Callback is built but it did not start. ${whatToDo(logged(login === 'ours' && !dry ? path.join(mine, 'data', 'web-service.log') : path.join(OURS, 'server.log')))}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  // Looked at twice, because a page can trip once while everything starts.
  const broken = leave ? [] : await failing(await failing(state.worked ?? [], mine), mine);
  if (broken.length) {
    const said = logged(path.join(mine, 'data', 'work', 'app.log')).trim().split('\n').slice(-broken.length).map((line) => line.replace(/^\d\S+ /, ''));
    throw new Stop(`Version ${versionHere()} does not work here, so I did not keep it. This did not open: ${[...MENU, SETTINGS].filter(({ href }) => broken.includes(href)).map(({ label }) => label).join(', ')}.\nTell us at ${REPORT}\nand paste this:\n\n  ${forReport(said.join('\n')).join('\n  ')}`);
  }
  const { before } = state;
  remember({ before: null, spent: true, worked: null, ...(before && { previous: before }) });
  try { dropKept(); } catch (err) { toLog(`\n${err.stack}\n`); } // the new version works, so a file that is still locked waits for the next run
  if (before) bringAlong(before);
  // While it was not sure which version stays, Playwright kept the browsers of both. Asked again, it removes the one that nothing uses now.
  if (before && draws) await run(process.execPath, [PLAYWRIGHT, ...browserParts()], { more: { PLAYWRIGHT_SKIP_BROWSER_GC: '' } }).catch(() => {});

  // Only now: the window accepts this version, and not the one before it, which would be back if this one had not started.
  if (wantsApp && dry) say(`  Would put a Callback app at ${short(app)}`);
  else if (wantsApp) {
    const make = MAC ? step(['Making the Mac app', 'Made the Mac app'], 'about a minute', process.execPath, [path.join(HERE, 'desktop', 'build.mjs'), '--port', env.PORT])
      : (async () => { makeApp(runArgs('', carriedEnv(env)).slice(2)); say('  ✓ Made the app'); })();
    await make.catch((err) => {
      wantsApp = false;
      remember({ app: hadApp });
      if (!(err instanceof Stop)) toLog(`\n${err.stack}\n`);
      notes.push(`I could not make the app. Callback works the same in your browser. The reason is at the end of ${short(LOG)}.`);
    });
  }
  // The morning search names the Node and the folder of the day it was switched on, and either can be gone by now.
  if (!dry) await import('./agent/morning.mjs').then(({ renew }) => renew()).catch((err) => {
    toLog(`\n${err.stack}\n${err.cause ?? ''}\n`);
    notes.push('I could not check the morning search. If you use it, switch it off and on again in Settings.');
  });
  // Behind a button, the page they wait on leads them back. Only a window that is open has to make room for the one of this version.
  if (!dry && (!BY_BUTTON || (wantsApp && spawnSync('pgrep', ['-f', path.join(appFile, 'Contents', 'MacOS')]).status === 0))) open(address, wantsApp);

  if (before) say(`\nCallback is now version ${versionHere()}.${MAC && !BY_BUTTON && !state.left ? ' Next time, press Update now in Callback.' : ''}`);
  say(`\nCallback is open: ${address}`);
  if (!existsSync(path.join(mine, 'cv.md'))) say('It starts with your CV.');
  if (wantsApp && !before) say(`The app is in ${MAC ? 'the Applications folder of your user folder' : WIN ? 'the Start menu' : 'your list of apps'}.`);
  else if (!wantsApp && login !== 'ours') say(`After a restart, open it again with: ${AGAIN}`);
  for (const note of notes) say(`\n${note}`);
}

/** Where they saved copies of their files, in words, or '' when there are none. As backupFolder() in agent/backup.mjs, which needs the parts, and they may be what is missing. */
function copies() {
  const base = path.resolve(process.env.CALLBACK_BACKUP_DIR?.trim() || path.join(homedir(), 'Callback backup'));
  const [parent, name] = [path.dirname(base), path.basename(base)];
  return existsSync(parent) ? readdirSync(parent).filter((entry) => entry === name || entry === `${name} weekly` || entry.startsWith(`${name} 2`)).map((entry) => short(path.join(parent, entry))).join(' and ') : '';
}

async function uninstall() {
  const who = atLogin();
  const login = who === 'ours' || who === 'gone';
  // The app this copy made, by this script or by hand. One made by another copy is left alone.
  const app = state.app ?? (MAC && who === 'ours' ? appFile : null);
  const window = MAC && app ? ['WebKit/app.callback.desktop', 'Caches/app.callback.desktop', 'HTTPStorages/app.callback.desktop', 'Preferences/app.callback.desktop.plist', 'Saved Application State/app.callback.desktop.savedState'].map((name) => path.join(homedir(), 'Library', name)) : [];
  const parts = [app, ...window, ...['node_modules', 'web/node_modules', 'web/.next', '.callback'].map((name) => path.join(HERE, name))].filter((file) => file && existsSync(file));
  const units = path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'systemd', 'user', 'callback-morning');
  const daily = MAC ? path.join(homedir(), 'Library', 'LaunchAgents', 'app.callback.morning.plist') : WIN ? MORNING : `${units}.service`;
  const script = path.join(HERE, 'agent', 'morning.mjs');
  const morning = existsSync(daily) && readFileSync(daily, 'utf8').includes(MAC ? `<string>${script.replaceAll('&', '&amp;')}</string>` : JSON.stringify(script)) ? daily : null;
  const browser = existsSync(PLAYWRIGHT);
  const mine = await personalFolder();
  const copy = copies();
  const older = existsSync(COPIES) && readdirSync(COPIES).length ? `\nThe copies of your files that updates made go too. They are in ${short(COPIES)}.` : '';
  if (dry) {
    say('I would remove:');
    if (login) say('  Starting Callback when you log in');
    if (morning) say('  Looking for jobs every morning');
    for (const file of parts) say(`  ${short(file)}`);
    if (browser) say('  The Chromium browser that Playwright downloaded, unless another program uses it too');
    say(`I would keep your CV, jobs and applications, in ${short(mine)}, unless you say otherwise.${copy && ` The copy in ${copy} stays either way.`}${older}`);
    return;
  }
  if (older) say(older.trim());
  // Files kept outside this folder are never offered: that folder may hold other things of theirs.
  const keep = mine !== HERE || !process.stdin.isTTY || await ask(`Keep your CV, jobs and applications? They are in ${short(HERE)}. If you say no, I delete that whole folder, and it cannot be undone.`);
  if (login && service('uninstall').status !== 0) throw new Stop(`I could not stop Callback from starting when you log in, so I left everything as it is. The reason is at the end of ${short(LOG)}.`);
  // agent/morning.mjs can do this too, but it needs the parts, and they may be what is missing.
  if (morning) {
    if (WIN) forgetWindows();
    else if (MAC) spawnSync('launchctl', ['bootout', `gui/${process.getuid()}/app.callback.morning`]);
    else {
      spawnSync('systemctl', ['--user', 'disable', '--now', 'callback-morning.timer']);
      rmSync(`${units}.timer`, { force: true });
    }
    rmSync(morning, { force: true });
  }
  await stopRunning();
  await endWork();
  if (MAC && app) spawnSync('pkill', ['-f', path.join(app, 'Contents', 'MacOS')]); // its window would stay open with nothing behind it
  // Playwright shares its browsers between programs and knows who uses which, so it does this itself, while it is still here.
  const gone = browser && spawnSync(process.execPath, [PLAYWRIGHT, 'uninstall'], { cwd: HERE, env }).status === 0;
  const browsers = path.join(homedir(), ...(MAC ? ['Library', 'Caches'] : WIN ? ['AppData', 'Local'] : ['.cache']), 'ms-playwright');
  const next = path.join(homedir(), ...(MAC ? ['Library', 'Preferences'] : WIN ? ['AppData', 'Roaming'] : ['.config']), 'nextjs-nodejs');
  // Playwright and Next.js leave these behind. One that is not empty is in use by another program.
  for (const folder of [path.join(browsers, '.links'), browsers, path.join(next, 'Config'), next]) try { rmdirSync(folder); } catch { /* not empty, or not there */ }
  process.chdir(homedir()); // Windows does not delete the folder a program stands in
  for (const file of keep ? parts : [...parts, HERE]) {
    try { rmSync(file, FIRMLY); } catch (err) {
      if (!WIN) throw err;
      process.exitCode = keep ? 3 : 4; // the Node.js I downloaded runs this, and cannot delete itself. install.ps1 does the rest
    }
  }
  say(keep
    ? `Callback is uninstalled. Your CV, jobs and applications are still in ${short(mine)}${copy && `, and a copy is in ${copy}`}.\nTo bring Callback back, run: ${AGAIN}`
    : `Callback is uninstalled, and ${short(HERE)} is deleted with everything in it.${copy && ` A copy of your files is still in ${copy}.`}`);
  if (!gone) say(`I could not remove the Chromium browser that Playwright downloaded. It is in ${short(browsers)}, and other programs may use it too.`);
  say('Claude Code stays.');
}

async function main() {
  // --updated is this script calling itself after --update.
  validateFlags(args, ['--update', '--back', '--updated', '--put-back', '--uninstall', '--yes', '--dry-run', '--help', '-h'], 'Usage: node setup.mjs [--update | --back | --uninstall] [--yes] [--dry-run]', { rejectPositionals: true });
  const written = realpathSync.native(SELF);
  if (written !== SELF && alike(written) === alike(SELF)) { // typed with other capitals. To what starts at login, that would be another copy
    process.exitCode = spawnSync(process.execPath, [written, ...args], { stdio: 'inherit', cwd: path.dirname(written) }).status ?? 1;
    return;
  }
  mkdirSync(OURS, { recursive: true });
  if (!has('--put-back')) carryOver(); // the service asks for that one, and has it all
  if (has('--uninstall')) return uninstall();
  if (!nodeFloor(process.versions.node).pass) {
    const [command, ...first] = WIN ? ['powershell', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'install.ps1')] : ['sh', path.join(HERE, 'install.sh')];
    process.exitCode = spawnSync(command, [...first, ...args], { stdio: 'inherit' }).status ?? 1;
    return;
  }
  if (has('--put-back')) { // web-service.mjs asks this at login, before it starts anything
    for (; busy(); state = setupState()) await new Promise((resolve) => setTimeout(resolve, 1000));
    if (state.by) putBack({ stop: false }); // what asked for this is the server itself
    return;
  }
  if (has('--updated')) { // the script that called this one puts things back
    const had = loginEntry();
    return install().catch((err) => { loginAsBefore(had); throw err; });
  }
  if (busy()) throw new Stop('Callback is being installed or updated already, in another window. Wait until that is done.');
  const { before } = state;
  const was = running();
  putBack(); // after a run that was cut off
  if (before) { // this file is of another version than the ones beside it now, so the one that belongs with them goes on
    process.exitCode = spawnSync(process.execPath, [SELF, ...args], { stdio: 'inherit' }).status ?? 1;
    return;
  }
  say(!state.port ? '\nSetting up Callback. It takes a few minutes.\n' : has('--update') ? '\nUpdating Callback. It takes a minute or two.\n' : has('--back') ? '\nGoing back to the version before. It takes a minute or two.\n' : `\nChecking Callback in ${short(HERE)}\n`);
  remember({ by: process.pid });
  await install().catch((err) => {
    putBack();
    if (was && !running()) { if (atLogin() === 'ours') service('restart'); else startHere(); }
    throw err;
  });
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    if (err instanceof Stop) console.error(`\n${err.message}`);
    else {
      toLog(`\n${err.stack}\n`);
      console.error(`\nSomething went wrong that I did not expect. ${whatToDo(`${err.stack}`)}`);
    }
    process.exitCode = 1;
  });
}
