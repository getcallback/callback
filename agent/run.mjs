/** Runs another program and waits for it. */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const start = promisify(execFile);

/**
 * Its error goes into a log as it is, so it says which program stopped and where, and never what the program was given or what it printed: both can hold their CV, their contact details or their pay.
 * `cmd`, `stdout` and `stderr` are still there for the code that asks for them.
 */
export function run(file, args = [], options = {}) {
  const going = start(file, args, options);
  return Object.assign(going.catch((err) => { throw withoutTheirs(err, file, args); }), { child: going.child });
}

function withoutTheirs(err, file, args) {
  const name = path.basename(args.find((arg) => arg.endsWith('.mjs') && !arg.startsWith('file:')) ?? file);
  const where = String(err.stderr ?? '').match(/^ {4}at .+:\d+:\d+\)?$/gm) ?? [];
  err.message = `${name} stopped with ${err.code ?? err.signal ?? 'an error'}`;
  err.stack = [`Error: ${err.message}`, ...where].join('\n');
  for (const key of ['cmd', 'stdout', 'stderr', 'spawnargs']) if (key in err) Object.defineProperty(err, key, { enumerable: false });
  return err;
}
