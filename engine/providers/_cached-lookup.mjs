// @ts-check
// A value that costs a request (a board id that only the careers page shows), kept in `ctx.idCache` between scans as
// `{ id, checkedAt }`. After `maxAgeMs` it is looked up again.
// When that fails, the known value stays in use, unless `isGone` says that the board is gone: then the entry is deleted
// and the error goes on. So `lookup` must throw when it cannot read the value, and never return a bad one.

export const DEFAULT_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @template T
 * @param {{ get: (key: string) => any, set: (key: string, value: any) => void, delete: (key: string) => void } | undefined} cache
 * @param {string} key
 * @param {() => Promise<T>} lookup
 * @param {{ isValid: (value: unknown) => boolean, isGone?: (err: any) => boolean, maxAgeMs?: number }} opts
 * @returns {Promise<T>}
 */
export async function cachedLookup(cache, key, lookup, { isValid, isGone = () => false, maxAgeMs = DEFAULT_RECHECK_MS }) {
  const cached = cache?.get(key);
  const known = cached && isValid(cached.id) ? cached.id : undefined;
  const checkedAt = Date.parse(cached?.checkedAt ?? '');
  if (known !== undefined && Number.isFinite(checkedAt) && Date.now() - checkedAt < maxAgeMs) return known;

  let value;
  try {
    value = await lookup();
  } catch (err) {
    if (isGone(err)) {
      cache?.delete(key);
      throw err;
    }
    if (known !== undefined) return known;
    throw err;
  }
  cache?.set(key, { id: value, checkedAt: new Date().toISOString() });
  return value;
}
