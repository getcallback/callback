/**
 * Which Claude sign-in Callback uses. The accounts the user added are in data/claude-accounts.json as { active: "<config dir>", accounts: [{ dir, email }] }. No file means the CLI's own default sign-in, and so does the folder "".
 * `fine`: the addresses of a place of work that they said yes to.
 * The demo sets `shown_as`, so a screenshot never shows a real address.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { OURS, short, TERMINAL, WIN, withFolders } from '../engine/lib/computer.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { readJson, writeWhole } from './kits.mjs';
import { LEAST_CLAUDE_CODE } from './models.mjs';
import { isFreeMail } from './signs.mjs';

function accountsFile(root = getCallbackRoot()) {
  return path.join(root, 'data', 'claude-accounts.json');
}

export function readAccounts(root) {
  const parsed = readJson(accountsFile(root)) ?? {};
  const accounts = Array.isArray(parsed.accounts) ? parsed.accounts.filter((a) => typeof a?.dir === 'string') : [];
  return { active: accounts.some((a) => a.dir === parsed.active) ? parsed.active : null, accounts, fine: Array.isArray(parsed.fine) ? parsed.fine : [], ...(parsed.shown_as && { shown_as: parsed.shown_as }) };
}

/** Only a sign-in that is already on the list can be chosen. */
export function switchAccount(dir, root) {
  const saved = readAccounts(root);
  if (!saved.accounts.some((a) => a.dir === dir)) return false;
  keep({ ...saved, active: dir }, root);
  return true;
}
const keep = (accounts, root) => writeWhole(accountsFile(root), `${JSON.stringify(accounts, null, 2)}\n`);

/** They are all right with the account of their work, so I do not ask about it again. */
export function sayFine(email, root) {
  const saved = readAccounts(root);
  keep({ ...saved, fine: [...new Set([...saved.fine, email])] }, root);
}

/**
 * A new folder for one more sign-in, so that the one their Terminal uses stays as it is. It lies in .callback and not with their files, because a copy of those must not hold a key to their Claude.
 * Null when a terminal has set the folder, because that one wins.
 */
export function roomForAnother(ours = OURS) {
  if (process.env.CLAUDE_CONFIG_DIR?.trim()) return null;
  mkdirSync(ours, { recursive: true });
  for (let n = 1; ; n += 1) {
    const dir = path.join(ours, `claude-${n}`);
    try { mkdirSync(dir, { mode: 0o700 }); return dir; } catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
}
/** Uses that sign-in from now on. `before`: who was signed in until now, or null. The way back to them stays on the list. */
export function addAccount(dir, email, before, root) {
  const saved = readAccounts(root);
  const own = before && !saved.active && !saved.accounts.some((a) => a.dir === '') ? [{ dir: '', email: before }] : [];
  keep({ ...saved, active: dir, accounts: [...own, ...saved.accounts, { dir, email }] }, root);
}

const SCHOOL = /\.(?:edu|ac)(?:\.[a-z]{2})?$/i, ANYBODY = /@(?:me|mac|msn|hey|fastmail|web|t-online|qq|163|yandex)\.[a-z.]{2,6}$/i;
/**
 * Who `claude auth status` says is signed in, or null. `work`: the plan or the address looks like the one of an employer or a team, who may be able to read along. `free`: a plan without Claude Code.
 * Nobody has shown what it prints for a free plan, so the first refusal says it too (`setRefused`).
 */
export function whoIn({ loggedIn, email = null, subscriptionType, planTier }) {
  if (loggedIn !== true) return null;
  const plan = `${subscriptionType ?? ''} ${planTier ?? ''}`;
  return { email: email ?? 'Signed in', free: /free/i.test(plan), work: /team|enterprise/i.test(plan) || Boolean(email && !isFreeMail(email) && !ANYBODY.test(email) && !SCHOOL.test(email)) };
}

/** Anthropic's own installer for Claude Code: a command and its arguments. */
export const INSTALL_CLAUDE = WIN
  ? ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "$ErrorActionPreference = 'Stop'; irm https://claude.ai/install.ps1 | iex"]]
  : ['bash', ['-c', 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash']];

/** What brings the copy at `bin` up to date: a command and its arguments. Homebrew and WinGet update what they installed, and any other copy updates itself. */
export function updateClaude(bin) {
  const file = realpathSync(bin);
  const [, homebrew, cask] = file.match(/^(.+)\/Caskroom\/([^/]+)\//) ?? [];
  if (cask) return [path.join(homebrew, 'bin', 'brew'), ['upgrade', cask]];
  return /[\\/]WinGet[\\/]/i.test(file) ? ['winget', ['upgrade', 'Anthropic.ClaudeCode']] : [bin, ['update']];
}

const PACKAGES = { '/usr/bin/apt': 'sudo apt update && sudo apt upgrade claude-code', '/usr/bin/dnf': 'sudo dnf upgrade claude-code', '/sbin/apk': 'apk update && apk upgrade claude-code' };
/** What updates a copy that came with apt, dnf or apk, or null for any other copy. It takes an administrator, so they type it and I never run it. npm has its own folder in /usr. */
export function packageUpdate(file, has = existsSync) {
  return (/^\/usr\/(?!local\/)(?!.*\/node_modules\/)/.test(file) && PACKAGES[Object.keys(PACKAGES).find(has)]) || null;
}

/** The same steps for when a button fails: what to type, and where. `bin`: the copy that was found, because a new one is often not in PATH yet. `admin`: no button can update it. */
export function byHand(bin, dir = null) {
  const claude = bin ?? (WIN ? path.join(homedir(), '.local', 'bin', 'claude.exe') : 'claude');
  const typed = WIN ? `& "${claude}"` : short(claude);
  const [updater, args] = bin ? updateClaude(bin) : [];
  const byAdmin = bin && packageUpdate(realpathSync(bin));
  return {
    place: TERMINAL,
    install: WIN ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
    admin: Boolean(byAdmin),
    update: !bin ? null : byAdmin ?? (updater === bin ? `${typed} update` : [path.basename(updater), ...args].join(' ')),
    signIn: `${!dir ? '' : WIN ? `$env:CLAUDE_CONFIG_DIR = "${dir}"; ` : `CLAUDE_CONFIG_DIR="${dir}" `}${typed} auth login`,
  };
}

/**
 * The folders Claude Code can be in besides the ones in PATH: a program started at login gets a short PATH, and a copy that is missed here would be installed a second time.
 * Anthropic's installer, npm in each place it keeps global programs (beside the Node that runs this, a folder of its own, or one for each Node of nvm), and the other package managers.
 */
export function claudeFolders(home = homedir()) {
  if (WIN) {
    const { APPDATA = path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA = path.join(home, 'AppData', 'Local') } = process.env;
    // npm puts a script in its own folder, and Windows starts only programs, so this looks for the one behind it.
    const inNpm = (folder) => path.join(folder, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
    return [path.join(home, '.local', 'bin'), path.join(LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'), inNpm(path.join(APPDATA, 'npm')), inNpm(path.dirname(process.execPath))];
  }
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  let nodes = [];
  try { nodes = readdirSync(nvm).map((version) => path.join(nvm, version, 'bin')); } catch { /* no nvm */ }
  const inHome = ['.local/bin', '.claude/local', '.npm-global/bin', '.npm-packages/bin', '.volta/bin', '.bun/bin', '.deno/bin', 'Library/pnpm', '.local/share/pnpm'];
  return [...inHome.map((folder) => path.join(home, folder)), '/opt/homebrew/bin', '/usr/local/bin', path.dirname(process.execPath), ...nodes];
}

/**
 * Environment for a `claude` child process. An exported CLAUDE_CONFIG_DIR wins over the saved choice. What an employer or another project set in the shell would win over the plan
 * they signed in with: a key bills them for every call, and an address or a cloud of the employer's would be sent their CV.
 */
export function claudeEnv(from = process.env, root) {
  let env = Object.fromEntries(Object.entries(from).filter(([name]) => !/^(?:ANTHROPIC_|CLAUDE_CODE_USE_)/i.test(name)));
  // Without these two, Claude Code also sends a usage log to a logging company. With them it talks to Anthropic only.
  env = { ...env, DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
  const found = withFolders(env, [], claudeFolders());
  if (env.CLAUDE_CONFIG_DIR?.trim()) return found;
  const { active } = readAccounts(root);
  return active ? { ...found, CLAUDE_CONFIG_DIR: active } : found;
}

const refusedFile = (root) => path.join(root, 'data', 'claude-refused.json');
const signInUsed = (root) => claudeEnv(process.env, root).CLAUDE_CONFIG_DIR ?? null;
/** Whether Claude turned the sign-in in use away, which Claude Code itself does not notice. True until a call goes through or they sign in again. */
export const wasRefused = (root = getCallbackRoot()) => { const refused = readJson(refusedFile(root)); return refused !== null && refused.dir === signInUsed(root); };
/** And whether that was because their plan has no Claude Code in it. */
export const lacksPlan = (root = getCallbackRoot()) => wasRefused(root) && readJson(refusedFile(root))?.no_plan === true;
export function notRefused(root = getCallbackRoot()) {
  if (wasRefused(root) || readJson(refusedFile(root))?.version !== undefined) rmSync(refusedFile(root), { force: true });
}

/** Whether what `claude --version` printed is a version too old for my models. One that cannot be read is not an old one. */
export const tooOld = (printed) => (versionIn(printed) ?? LEAST_CLAUDE_CODE).localeCompare(LEAST_CLAUDE_CODE, 'en', { numeric: true }) < 0;
const versionIn = (printed) => String(printed).match(/\d+\.\d+\.\d+/)?.[0] ?? null;
export const versionNow = (root) => new Promise((resolve) => {
  execFile('claude', ['--version'], { env: claudeEnv(process.env, root), timeout: 15_000, windowsHide: true }, (_err, out) => resolve(versionIn(out)));
});
/** Claude turned this version of Claude Code away. An employer can ask for a newer one than I do, so it is kept. */
export const setOld = async (root = getCallbackRoot()) => writeWhole(refusedFile(root), `${JSON.stringify({ at: new Date().toISOString(), version: await versionNow(root) })}\n`);
/** Whether Claude Code has to be updated before Claude can be asked anything. */
export async function isOld(root = getCallbackRoot()) {
  const version = await versionNow(root);
  return tooOld(version) || version === readJson(refusedFile(root))?.version;
}

/** The plans that Fable is part of: Max, Ultra and the premium seats of a team (claude.com/pricing, 30 December 2026). On any other plan each call costs extra, and `claude -p` does not ask first. */
const WITH_FABLE = /max|ultra|premium/i;
/** What Claude Code knows of the sign-in in use: whether there is one, when it ends, and whether Fable is part of its plan. It asks Claude Code on this computer, and nothing is sent. */
const signIn = (root) => new Promise((resolve) => {
  execFile('claude', ['auth', 'status', '--json'], { env: claudeEnv(process.env, root), timeout: 15_000, windowsHide: true }, (_err, out) => {
    try { const { loggedIn, loginExpiresAt = null, subscriptionType, planTier } = JSON.parse(out); resolve({ on: loggedIn === true, ends: loginExpiresAt, fable: loggedIn === true && WITH_FABLE.test(`${subscriptionType} ${planTier}`) }); } catch { resolve({ on: false, ends: null, fable: false }); }
  });
});
export const signedIn = async () => (await signIn()).on;

/** Claude did not take the sign-in in use. When Claude Code still calls it good, that is kept. */
export async function setRefused(root = getCallbackRoot(), noPlan = false) {
  const { on, ends } = await signIn(root);
  if (on) writeWhole(refusedFile(root), `${JSON.stringify({ at: new Date().toISOString(), dir: signInUsed(root), ends, ...(noPlan && { no_plan: true }) })}\n`);
}
/** Whether they signed in again since, by hand for example. Each sign-in ends at a time of its own. */
export async function signedInAgain(root = getCallbackRoot()) {
  const { on, ends } = await signIn(root);
  return on && ends !== null && ends !== readJson(refusedFile(root))?.ends;
}

/* Fable, for the first meeting. It is off until they turn it on in Settings. */
const fableFile = (root) => path.join(root, 'data', 'fable.json');
const FABLE_REST_MS = 864e5;
export const planHasFable = async (root = getCallbackRoot()) => (await signIn(root)).fable;
export const fableOn = (root = getCallbackRoot()) => readJson(fableFile(root))?.on === true;
export const setFable = (on, root = getCallbackRoot()) => writeWhole(fableFile(root), `${JSON.stringify({ on })}\n`);
/** When Claude last said that Fable is used up or not there, or null. After a day I ask it again. */
export function fableAway(root = getCallbackRoot()) {
  const { on, away } = readJson(fableFile(root)) ?? {};
  return on === true && Date.now() - Date.parse(away) < FABLE_REST_MS ? away : null;
}
export const setFableAway = (root = getCallbackRoot()) => { if (fableOn(root)) writeWhole(fableFile(root), `${JSON.stringify({ on: true, away: new Date().toISOString() })}\n`); };
/** Is this one for Fable? The plan is asked each time, because they can use another account since. */
export const fableNow = async (root = getCallbackRoot()) => fableOn(root) && !fableAway(root) && planHasFable(root);
