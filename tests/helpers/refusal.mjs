// Whether a child process refused its input the intended way. Apart from helpers.mjs, which sets the
// environment at load and is not imported by every suite that spawns.

// A stack frame line as Node prints it for an uncaught exception.
const STACK_FRAME_RE = /^ {4}at \S.*:\d+:\d+\)?$/m;

/**
 * Whether a finished child refused its input: `status !== 0` also holds for a crash, so this wants the
 * expected status, no signal, the expected message and no stack trace.
 *
 * @param {{status: number|null, signal?: string|null, error?: Error, stdout?: string|Buffer, stderr?: string|Buffer}|null} result -
 *   A spawnSync() result, or the same fields from an execFileSync() error.
 * @param {{stderr?: string|RegExp, stdout?: string|RegExp, status?: number}} expected -
 *   A substring (or pattern) stderr and/or stdout must contain (at least one), and the exit
 *   status (default 1).
 * @returns {boolean}
 */
export function refused(result, { stderr, stdout, status = 1 }) {
  if (stderr === undefined && stdout === undefined) {
    throw new Error('refused() needs an expected stderr or stdout message');
  }
  if (!result || result.error || result.signal != null || result.status !== status) return false;
  const err = String(result.stderr ?? '');
  if (STACK_FRAME_RE.test(err)) return false;
  return matches(err, stderr) && matches(String(result.stdout ?? ''), stdout);
}

function matches(text, expected) {
  if (expected === undefined) return true;
  // search(), not test(): test() on a /g pattern starts from lastIndex.
  return typeof expected === 'string' ? text.includes(expected) : text.search(expected) !== -1;
}
