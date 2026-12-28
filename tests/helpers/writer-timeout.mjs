// A writer can time out on a busy machine before it even reaches the lock.
// This says how far it got, so that is not read as a hang after the release.

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/**
 * One line saying what a writer that timed out had got to.
 *
 * @param {object} t - Times in ms since the epoch, from the harness's view.
 * @param {number} t.launchedAt - When the writer was started.
 * @param {number|null} t.reachedLockAt - When its lock-wait marker was seen;
 *   null if it never appeared.
 * @param {boolean} t.markerExpected - Whether this case watches for a marker at all.
 * @param {number} t.releasedAt - When the harness released the lock.
 * @param {number|null} t.exitedAt - When the process was seen to exit; null if
 *   only the kill ended it.
 * @param {number} t.waitMs - How long the harness waited after the release.
 * @returns {string}
 */
export function describeWriterTimeout({ launchedAt, reachedLockAt, markerExpected, releasedAt, exitedAt, waitMs }) {
  if (exitedAt != null && exitedAt - releasedAt <= waitMs) {
    const when = exitedAt < releasedAt
      ? `${seconds(releasedAt - exitedAt)} before`
      : `${seconds(exitedAt - releasedAt)} after`;
    return `its process exited ${when} the lock release, `
      + `but its output streams were still open ${seconds(waitMs)} after the release`;
  }
  if (markerExpected && reachedLockAt == null) {
    return `it had not reached the lock ${seconds(releasedAt - launchedAt)} after it was started, `
      + `so it was still starting up when the lock was released and its ${seconds(waitMs)} `
      + 'included its own start-up: a starved machine looks like this';
  }
  const reached = reachedLockAt == null ? '' : `it reached the lock ${seconds(reachedLockAt - launchedAt)} after it was started and `;
  return `${reached}it was still running ${seconds(waitMs)} after the lock release`;
}
