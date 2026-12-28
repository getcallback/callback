// Not in tests/helpers.mjs: importing that sets environment variables and an exit hook.

/**
 * Why a spawnSync/execFileSync result failed. A child killed at its timeout prints nothing,
 * so status, signal and error are named too.
 *
 * @param {import('child_process').SpawnSyncReturns<string>} result
 * @param {string} [label] - What was being run, for the first line.
 * @returns {string}
 */
export function describeSpawn(result, label = '') {
  const parts = [];
  if (label) parts.push(label);
  if (result?.error) {
    const code = result.error.code ? `${result.error.code}: ` : '';
    parts.push(`spawn error — ${code}${result.error.message}`);
  }
  if (result?.signal) parts.push(`killed by signal ${result.signal}`);
  const status = result?.status;
  parts.push(status === null || status === undefined
    ? `exit status ${status === null ? 'null' : 'undefined'} (the process did not exit on its own)`
    : `exit status ${status}`);
  const stream = (name, value) => {
    const t = String(value ?? '').trim();
    return t ? `${name}:\n${t}` : `${name}: (empty)`;
  };
  parts.push(stream('stdout', result?.stdout));
  parts.push(stream('stderr', result?.stderr));
  return parts.join('\n  ');
}

/**
 * Did the child run and choose a non-zero exit? `status !== 0` also passes for a killed or
 * never started child. On Windows a signal kill looks like a chosen exit; a `timeout:` kill
 * is still caught through `error`.
 *
 * @param {import('child_process').SpawnSyncReturns<string>} result
 * @returns {boolean}
 */
export function exitedNonZero(result) {
  if (!result) return false;
  if (result.error) return false;   // never ran: ENOENT, EACCES, ETIMEDOUT
  if (result.signal) return false;  // killed; it did not choose this
  return Number.isInteger(result.status) && result.status !== 0;
}
