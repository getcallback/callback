// engine/lib/copy-before-update.mjs: a copy of everything of theirs, made before a new version reads or writes a file in another way.
//
// Imports nothing that npm brings: an update also repairs an install that misses its parts, and engine/backup.mjs needs them.

import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameSyncWithRetry } from './rename-retry.mjs';
import { USER_PATHS } from './user-paths.mjs';

/** Keys, what is only there for a moment or can be made again, what git keeps an empty folder with, and these copies themselves. */
const LEFT_OUT = /^(\.env(\..*)?|\.git|\.gitkeep|\.callback|node_modules|.*\.(lock|tmp|tick|part))$/;
const CACHE = path.join('data', 'cache');

/**
 * `version`: the one they leave. The last two of these have a copy each, in `base`.
 * Gives the folder, or null when there is nothing to copy, and what could not be copied, with the reason.
 */
export function copyBeforeUpdate(root, base, version) {
  const name = `${new Date().toLocaleDateString('en-CA')} ${version}`;
  const [folder, half] = [path.join(base, name), path.join(base, 'half')];
  // What a try that was cut off left could fill the disk for every later one.
  rmSync(half, { recursive: true, force: true, maxRetries: 5 });
  const left = [];
  // Tried again on the same day: the first copy is from before the new version could touch anything.
  if (existsSync(folder)) return { folder, left };
  let copied = 0;
  const copy = (file, from) => {
    if (LEFT_OUT.test(path.basename(file)) || file === CACHE) return;
    try {
      const found = lstatSync(from);
      if (found.isSymbolicLink()) left.push(`${file} (a link to another place)`);
      else if (found.isDirectory()) for (const entry of readdirSync(from)) copy(path.join(file, entry), path.join(from, entry));
      else if (found.isFile()) {
        mkdirSync(path.join(half, path.dirname(file)), { recursive: true });
        copyFileSync(from, path.join(half, file), constants.COPYFILE_FICLONE); // takes no room where the disk can share it
        copied += 1;
      }
    } catch (err) {
      if (['ENOSPC', 'EDQUOT'].includes(err.code)) throw err;
      if (err.code !== 'ENOENT') left.push(`${file} (${err.message.split(',')[0]})`); // one that is gone was in use for a moment
    }
  };
  try {
    mkdirSync(half, { recursive: true, mode: 0o700 });
    for (const entry of USER_PATHS.map((one) => path.normalize(one).replace(/[\\/]$/, ''))) {
      const at = path.join(root, entry);
      // Their whole data folder can be a link, to another disk. That one is followed, and no link inside it is.
      copy(entry, existsSync(at) ? realpathSync(at) : at);
    }
    if (!copied) return { folder: null, left };
    writeFileSync(path.join(half, 'How to bring this back.txt'), `This is a copy of what Callback kept for you, from before an update.\n\nTo bring a file back, close Callback and put the file in the same place in ${root}\n`);
    renameSyncWithRetry(half, folder); // only a whole copy gets its name
  } finally {
    rmSync(half, { recursive: true, force: true, maxRetries: 5 });
  }
  const others = readdirSync(base).filter((one) => /^\d{4}-\d\d-\d\d /.test(one) && one !== name);
  const before = others.filter((one) => !one.endsWith(` ${version}`)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
  for (const one of others) if (one !== before) rmSync(path.join(base, one), { recursive: true, force: true, maxRetries: 5 });
  return { folder, left };
}
