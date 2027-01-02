/** Whether there is a newer version of Callback. Asked once a day, and when they press the button in Settings, and never while a page loads. */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { setupState } from '../engine/lib/computer.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { newestIn, RELEASES } from '../engine/lib/releases.mjs';
import { readJson, writeWhole } from './kits.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fileOf = (root) => path.join(root, 'data', 'newest-version.json');

/** Nobody is there to type a password, so git must not ask for one. Their git settings can turn https into ssh, which would ask as them, with their key. */
const askGit = async () => (await promisify(execFile)('git', ['-C', CODE_ROOT, ...RELEASES], { env: { ...process.env, GIT_ALLOW_PROTOCOL: 'https', GIT_ASKPASS: '', GIT_TERMINAL_PROMPT: '0' }, timeout: 20_000, windowsHide: true })).stdout;

/** Without an answer nothing is changed: the next hour asks again. `again`: also when I asked today. @returns whether I know it now */
export async function askNewest(root, { ask = askGit, day = localToday(), again = false } = {}) {
  if (!again && readJson(fileOf(root))?.on === day) return true;
  const newest = await ask().then(newestIn, () => null);
  if (newest) writeWhole(fileOf(root), JSON.stringify({ on: day, version: newest.version }));
  return Boolean(newest);
}

/** The version that runs now. */
export const HERE = JSON.parse(readFileSync(path.join(CODE_ROOT, 'package.json'), 'utf8')).version;
/** The version that waits for them, or null when this one is the newest I know of. */
export function newerVersion(root, here = HERE) {
  const { version } = readJson(fileOf(root)) ?? {};
  return version?.localeCompare(here, 'en', { numeric: true }) > 0 ? version : null;
}
/** The same for Today, which does not bring up one that they went back from. */
export function newsOfVersion(root, here = HERE, { left } = setupState()) {
  const newer = newerVersion(root, here);
  return newer === left ? null : newer;
}
