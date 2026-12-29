/** Runs another program and waits for it. */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { whyUnsaved } from './kits.mjs';

const start = promisify(execFile);

/**
 * Its error goes into a log as it is, so it says which program stopped and where, and never what the program was given or what it printed: both can hold their CV, their contact details or their pay.
 * `cmd`, `stdout` and `stderr` are still there for the code that asks for them.
 */
export function run(file, args = [], options = {}) {
  const going = start(file, args, options);
  return Object.assign(going.catch((err) => { throw withoutTheirs(err, file, args); }), { child: going.child });
}

/** @param {Error & { stdout?: string, stderr?: string }} err what `execFile` gave back */
export function withoutTheirs(err, file, args) {
  const name = path.basename(args.find((arg) => arg.endsWith('.mjs') && !arg.startsWith('file:')) ?? file);
  const where = String(err.stderr ?? '').match(/^ {4}at .+:\d+:\d+\)?$/gm) ?? [];
  // It met a full disk or a closed folder, and so will the next one. Its number alone would read as a fault of what it was given.
  if (typeof err.code === 'number') err.code = String(err.stderr).match(/\b(ENOSPC|EDQUOT|EACCES|EPERM|EROFS): /)?.[1] ?? err.code;
  err.message = `${name} stopped with ${err.code ?? err.signal ?? 'an error'}`;
  err.stack = [`Error: ${err.message}`, ...where].join('\n');
  err.message = whyUnsaved(err) ?? err.message;
  for (const key of ['cmd', 'stdout', 'stderr', 'spawnargs']) if (key in err) Object.defineProperty(err, key, { enumerable: false });
  return err;
}
