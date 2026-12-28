/** The one way the agent changes where an application stands: through the engine, which writes the tracker and its log. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './evaluate.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/set-status.mjs');
export const setStatus = (root, ...args) => run(process.execPath, [SCRIPT, ...args, '--json'], { env: { ...process.env, CALLBACK_ROOT: root }, timeout: 60_000 });

/** The status a job had before they passed on it. A row changed by hand has the last one the log knows, and Evaluated when it knows none. */
export const bringBack = (root, report) => setStatus(root, '--report', report, '--undo').catch((err) => {
  const { code, lastLogged } = JSON.parse(err.stdout || '{}');
  if (!/^(nothing-to-undo|undo-stale|undo-unknown-prior)$/.test(code)) throw err;
  return setStatus(root, '--report', report, code === 'undo-stale' ? lastLogged : 'Evaluated');
});
