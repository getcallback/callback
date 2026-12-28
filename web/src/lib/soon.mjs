/** Most pages are there before this, in milliseconds. */
const SOON = 200;
/** One press never lasts this long before its shape is on the screen. */
const PRESS = 1_000;
let coming = { path: "", since: 0, wait: Promise.resolve() };

/**
 * The wait for the page at `path`. React begins anew when it is over and asks again, so one press gets the same wait each time.
 * @param {string} path @param {number} [now] for the tests @returns {Promise<void>}
 */
export function waitFor(path, now = performance.now()) {
  if (coming.path !== path || now - coming.since > PRESS) coming = { path, since: now, wait: new Promise((resolve) => setTimeout(resolve, SOON)) };
  return coming.wait;
}
