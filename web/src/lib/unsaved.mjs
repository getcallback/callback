/** Runs what it is given one after another, so that a slow save of older words never lands on top of newer ones. */
export function inLine() {
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  /** @template T @param {() => Promise<T>} act */
  return (act) => {
    const mine = last.then(act);
    last = mine.catch(() => {});
    return mine;
  };
}

/**
 * Fields that save themselves one by one, before a button goes on with all of them. What did not arrive is kept, and `settle` sends it once more.
 * @param {(change: Record<string, unknown>) => Promise<boolean>} send resolves to whether it was saved
 */
export function unsaved(send) {
  /** @type {Map<string, Record<string, unknown>>} */
  const left = new Map();
  const turn = inLine();
  const save = async (/** @type {string} */ field, /** @type {Record<string, unknown>} */ change) => {
    left.set(field, change);
    const saved = await turn(() => send(change));
    if (saved && left.get(field) === change) left.delete(field);
    return saved;
  };
  return {
    save,
    has: (/** @type {string} */ field) => left.has(field),
    /** Resolves to the first field that cannot be saved, or null when all of them are. */
    async settle() {
      await turn(async () => {});
      for (const [field, change] of [...left]) if (!(await save(field, change))) return field;
      return null;
    },
  };
}
