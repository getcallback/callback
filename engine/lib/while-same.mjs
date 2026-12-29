import { statSync } from 'node:fs';

/**
 * What `make` gets out of a file, made once and kept in `kept` until the file changes. Everybody gets the same one, so nobody may change it.
 * A file that was saved this moment is not kept yet, because a second save could look the same. When `make` throws, nothing is kept.
 *
 * @template T
 * @param {Map<string, { mark: string, made: T }>} kept
 * @param {string} file
 * @param {(file: string) => T} make
 * @returns {T}
 */
export function whileSame(kept, file, make) {
  const now = statSync(file, { throwIfNoEntry: false });
  const mark = now && `${now.mtimeMs} ${now.size} ${now.ino}`;
  const old = kept.get(file);
  if (mark && old?.mark === mark) return old.made;
  kept.delete(file);
  const made = make(file);
  if (mark && Date.now() - now.mtimeMs > 100) kept.set(file, { mark, made });
  return made;
}
