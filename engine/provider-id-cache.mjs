// What a provider looks up in one scan and uses again in the next, such as a board id that only the careers page shows.
//
// scan.mjs opens the store, gives each provider its own part as `ctx.idCache`, and saves at the end, never with --dry-run.
// Without `ctx.idCache` a provider looks the value up again.
//
// One file for each provider. save() writes only what this run changed: under a lock it reads the file again and puts the
// changes on top, so two runs at the same time keep each other's entries.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { withPipelineLock } from './pipeline-lock.mjs';
import { renameSyncWithRetry } from './tracker-utils.mjs';

export const PROVIDER_ID_CACHE_DIR = 'data/cache/provider-ids';

// The id becomes a file name.
const SAFE_PROVIDER_ID = /^[a-z0-9][a-z0-9_-]*$/i;
const DELETED = Symbol('deleted');

/** @param {string} file @returns {Record<string, unknown>} */
function readSlice(file) {
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    // Costs one more lookup, never a failed scan.
    return {};
  }
}

/**
 * What is on disk, to put the changes on. A file that cannot be read stays as it is: a new one would lose all other keys.
 * @param {string} file
 * @returns {Record<string, unknown>}
 */
function readSliceForSave(file) {
  if (!existsSync(file)) return {};
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    const error = new Error(`provider-id cache ${path.basename(file)} is unreadable; leaving it unchanged`);
    error.cause = err;
    throw error;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`provider-id cache ${path.basename(file)} is unreadable; leaving it unchanged`);
  }
  return data;
}

/**
 * @param {string} dir - Holds one `<provider id>.json` for each provider.
 * @returns {{
 *   forProvider: (providerId: string) => ({ get: (key: string) => any, set: (key: string, value: any) => void, delete: (key: string) => void } | undefined),
 *   save: () => Promise<void>,
 * }}
 */
export function openProviderIdCache(dir) {
  /** @type {Map<string, { file: string, values: Map<string, unknown>, changes: Map<string, unknown> }>} */
  const slices = new Map();

  function slice(providerId) {
    let s = slices.get(providerId);
    if (!s) {
      const file = path.join(dir, `${providerId}.json`);
      s = { file, values: new Map(Object.entries(readSlice(file))), changes: new Map() };
      slices.set(providerId, s);
    }
    return s;
  }

  return {
    forProvider(providerId) {
      if (typeof providerId !== 'string' || !SAFE_PROVIDER_ID.test(providerId)) return undefined;
      const s = slice(providerId);
      return {
        get: (key) => s.values.get(String(key)),
        set: (key, value) => {
          s.values.set(String(key), value);
          s.changes.set(String(key), value);
        },
        delete: (key) => {
          s.values.delete(String(key));
          s.changes.set(String(key), DELETED);
        },
      };
    },

    async save() {
      // One file that fails does not stop the others. The first error is thrown at the end.
      let firstError = null;
      for (const s of slices.values()) {
        if (s.changes.size === 0) continue;
        // What changes while this waits for the lock is for the next save().
        const changes = new Map(s.changes);
        s.changes.clear();
        try {
          mkdirSync(path.dirname(s.file), { recursive: true });
          await withPipelineLock(s.file, () => {
            const merged = Object.assign(Object.create(null), readSliceForSave(s.file));
            for (const [key, value] of changes) {
              if (value === DELETED) delete merged[key];
              else merged[key] = value;
            }
            // Sorted, so two versions are easy to compare.
            const sorted = Object.fromEntries(Object.keys(merged).sort().map((key) => [key, merged[key]]));
            const tmp = `${s.file}.${process.pid}.tmp`;
            writeFileSync(tmp, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
            renameSyncWithRetry(tmp, s.file);
          });
        } catch (err) {
          // Keep them for the next save(), unless the same key changed again meanwhile.
          for (const [key, value] of changes) if (!s.changes.has(key)) s.changes.set(key, value);
          firstError ??= err;
        }
      }
      if (firstError) throw firstError;
    },
  };
}
