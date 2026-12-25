/**
 * Which market rules a profile names. `language.modes_dir` is `modes/<name>`, or a list of them, and a set
 * counts when modes/<name>/_shared.md exists. The first one named decides: when it is no set, none is used.
 */
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';

/** @returns {{ markets: string[] }} the sets, first one first, or `["modes"]` when there is none. */
export function resolveEvalModeFiles(codeRoot, modesDir) {
  const [first = 'modes', ...rest] = [modesDir ?? []].flat().map((value) => {
    const dir = typeof value === 'string' ? posix.normalize(value.trim().replaceAll('\\', '/')).replace(/\/+$/, '') : '';
    return /^modes\/[\w-]+$/.test(dir) && existsSync(join(codeRoot, dir, '_shared.md')) ? dir : 'modes';
  });
  return { markets: [first, ...rest.filter((dir) => dir !== 'modes' && dir !== first)] };
}
