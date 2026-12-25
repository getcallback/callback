/** Look past the watch list: every company on Greenhouse, Ashby and Lever, through the engine's own sweep. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { KEEP_OUT } from './refused.mjs';

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SYSTEMS = { greenhouse: 'Greenhouse', ashby: 'Ashby', lever: 'Lever' };
const SINCE_DAYS = 14;

/** Turns the sweep's own lines into what the person sees. */
export function stepReader(step) {
  let system = null;
  const number = (text) => Number(text).toLocaleString('en-GB');
  return (line) => {
    system = SYSTEMS[line.match(/^⚙\s+(\w+) — \d+ compan/)?.[1]] ?? system;
    const [, done, all, found] = line.match(/^\s*(\d+)\/(\d+) scanned, (\d+) total match/) ?? [];
    if (done && system) step(`Checked ${number(done)} of ${number(all)} companies on ${system}, ${number(found)} new ${found === '1' ? 'job' : 'jobs'} so far`);
  };
}

/** @returns {Promise<{ postingsKept: number }>} the sweep's own summary */
export function lookWider(step, { script = path.join(CODE_ROOT, 'engine/scan-ats-full.mjs'), root = getCallbackRoot() } = {}) {
  step('Getting the list of companies');
  return new Promise((resolve, reject) => {
    const sweep = spawn(process.execPath, [...KEEP_OUT, script, '--json', '--resume-if-compatible', '--since', String(SINCE_DAYS), '--ats', Object.keys(SYSTEMS).join(',')], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    sweep.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
    createInterface({ input: sweep.stderr }).on('line', stepReader(step));
    sweep.on('error', reject);
    sweep.on('close', (code) => {
      let result;
      try { result = JSON.parse(out); } catch { /* it died before it could say anything */ }
      if (!result) return reject(new Error("The search stopped before the end. Start it again, and I continue from there."));
      if (result.stoppedByOutage) return reject(new Error('The internet connection was lost. Start the search again, and I continue from there.'));
      resolve(result);
    });
  });
}
