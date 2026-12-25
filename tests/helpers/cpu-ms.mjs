/**
 * The work this process has done, in milliseconds of processor time.
 *
 * A check that a scan is linear compares two of these. The time on the clock
 * also counts the time the process waited for its turn, so on a busy computer a
 * fast scan looked like a slow one.
 *
 * @returns {number}
 */
export function cpuMs() {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
