/**
 * One press does one thing: another one is ignored until the first has ended and the page that came of it is on the screen.
 * What answers at once, such as opening a form, is never held back.
 * @param {() => Promise<unknown>} landed @param {(busy: boolean) => void} [tell] Called when it starts to wait, and when it has ended.
 */
export function oneAtATime(landed, tell = () => {}) {
  let running = false;
  const now = (/** @type {boolean} */ busy) => { running = busy; tell(busy); };
  /** @template T @param {() => T | Promise<T>} act @returns {Promise<T | undefined>} */
  return async (act) => {
    if (running) return undefined;
    const going = act();
    if (!(going instanceof Promise)) return going;
    now(true);
    try { return await going; } finally { void landed().then(() => now(false)); }
  };
}
