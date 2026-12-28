/**
 * Processor time of this process in milliseconds. Linearity checks use it, as clock time also counts waiting.
 *
 * @returns {number}
 */
export function cpuMs() {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
