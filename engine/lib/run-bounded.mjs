#!/usr/bin/env node
/**
 * Runs one node script with a time limit, while nobody waits for it.
 *
 *   node engine/lib/run-bounded.mjs <timeoutMs> <script> [args...]
 *
 * set-status.mjs --detach-jd-archive starts this and goes on, so the time limit must be kept here. The output is thrown
 * away: an open pipe would make the caller wait. Without windowsHide, Windows shows a console window as long as it runs.
 */

import { execFileSync } from 'node:child_process';

const [timeoutArg, script, ...args] = process.argv.slice(2);
const timeout = Number(timeoutArg);
if (!script || !Number.isInteger(timeout) || timeout <= 0) {
  console.error('Usage: node engine/lib/run-bounded.mjs <timeoutMs> <script> [args...]');
  process.exit(2);
}

try {
  execFileSync(process.execPath, [script, ...args], { stdio: 'ignore', timeout, windowsHide: true });
} catch (err) {
  // Seen only when a person starts this by hand.
  const why = err?.code === 'ETIMEDOUT' || err?.signal === 'SIGTERM' ? `timed out after ${timeout}ms` : (err?.message ?? String(err));
  console.error(`run-bounded: ${script} failed: ${String(why).split('\n')[0]}`);
  process.exitCode = 1;
}
