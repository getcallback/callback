// Reads the flags of a command. `args.indexOf('--flag')` does not see `--flag=value`, and a mistyped flag is easily
// ignored. In both cases a script would run with its default and nobody would know.

/**
 * The value of a flag, from `--flag value` or `--flag=value`.
 *
 * @param {string[]} args - argv slice.
 * @param {string} flag - Flag name including leading dashes, e.g. '--file'.
 * @returns {string|undefined} The value, or undefined when the flag is absent.
 */
export function flagValue(args, flag) {
  if (!Array.isArray(args)) return undefined;
  const eq = args.find((a) => typeof a === 'string' && a.startsWith(`${flag}=`));
  if (eq !== undefined) return eq.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

/**
 * Is the flag there at all? flagValue() gives `undefined` for a missing flag and also for one without a value. Use both
 * when a missing value must be an error.
 *
 * @param {string[]} args - argv slice.
 * @param {string} flag - Flag name including leading dashes.
 * @returns {boolean}
 */
export function hasFlag(args, flag) {
  if (!Array.isArray(args)) return false;
  return args.some((a) => typeof a === 'string' && (a === flag || a.startsWith(`${flag}=`)));
}

/**
 * Refuses unknown flags, then handles --help. In this order: `--help --bogus` is an error too.
 *
 * @param {string[]} args - argv slice.
 * @param {string[]} knownFlags - Every flag name this script accepts,
 *   leading dashes included (e.g. `['--dry-run', '--help', '-h']`).
 * @param {string} usage - Usage text printed for `--help`/`-h`.
 * @param {{valueFlags?: string[], requireOperand?: boolean}} [options] -
 *   `valueFlags`: the flags that take a value, as `--since 7` or `--since=7`. Leave out switches, so that `--dry-run=1`
 *   is refused.
 *
 *   `requireOperand`: a missing value is an error. A caller that leaves it off checks this itself, and
 *   tests/validate-flags-value-operand.test.mjs holds a list of those.
 *
 *   `usageExitCode`: 1 by default. A script whose 1 means "the work failed" passes 2.
 * @returns {void} Ends the process on an error or for --help.
 *
 * That test reads the calls as text. Change it too when you rename or reorder these parameters: it could pass and check
 * nothing.
 */
export function validateFlags(args, knownFlags, usage, { valueFlags = [], requireOperand = false, rejectPositionals = false, usageExitCode = 1 } = {}) {
  if (!Array.isArray(args)) return;

  const isFlagToken = (arg) => arg.startsWith('--') || knownFlags.includes(arg.split('=')[0]);

  // The `-5` in `--since -5` is a value. A long or known flag never is.
  const consumedValueIndices = new Set();
  args.forEach((a, idx) => {
    if (valueFlags.includes(a) && args[idx + 1] !== undefined && !isFlagToken(args[idx + 1])) {
      consumedValueIndices.add(idx + 1);
    }
  });

  const unknownFlags = args.filter((a, idx) => {
    if (typeof a !== 'string' || !a.startsWith('-') || consumedValueIndices.has(idx)) return false;
    const flag = a.split('=')[0];
    return !knownFlags.includes(flag) || (a.includes('=') && !valueFlags.includes(flag));
  });
  if (unknownFlags.length > 0) {
    console.error(`Error: unrecognized flag(s): ${unknownFlags.join(', ')}. Valid flags: ${knownFlags.join(', ')}`);
    process.exit(usageExitCode);
  }

  // For commands that take no words at all: a flag that lost its dashes would be ignored.
  if (rejectPositionals) {
    const stray = args.filter((a, idx) => typeof a === 'string' && !a.startsWith('-') && !consumedValueIndices.has(idx));
    if (stray.length > 0) {
      console.error(`Error: unexpected argument(s): ${stray.join(', ')}. Valid flags: ${knownFlags.join(', ')}`);
      process.exit(usageExitCode);
    }
  }

  // Before --help, or `--since --help` would end well. Not for every caller, because some explain more than this line can.
  const missingOperand = requireOperand ? args.map((a, idx) => {
    if (typeof a !== 'string') return null;
    if (a.startsWith('--') && a.includes('=')) {
      const eqIdx = a.indexOf('=');
      const flag = a.slice(0, eqIdx);
      return (valueFlags.includes(flag) && a.slice(eqIdx + 1) === '') ? flag : null;
    }
    if (!valueFlags.includes(a)) return null;
    const next = args[idx + 1];
    return (next === undefined || next === '' || (typeof next === 'string' && isFlagToken(next))) ? a : null;
  }).filter(Boolean) : [];
  if (missingOperand.length > 0) {
    console.error(`Error: ${missingOperand[0]} requires a value`);
    process.exit(usageExitCode);
  }

  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage);
    process.exit(0);
  }
}

/**
 * The value as a whole number from 0, or `fallback`.
 *
 * parseInt reads "7abc" as 7, Number('') is 0, and a very long number becomes Infinity or another number. A value that is
 * of no use counts as missing.
 *
 * @param {string|undefined} raw - The flag's value (from flagValue()).
 * @param {number} fallback - Used when absent or unusable.
 * @returns {number}
 */
export function safeIntFlag(raw, fallback) {
  if (raw === undefined) return fallback;
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}
