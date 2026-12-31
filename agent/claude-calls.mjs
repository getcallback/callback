/**
 * What each call to Claude took, one JSON line for each in data/claude-calls.jsonl. It holds nothing that was asked or answered, and nothing sends it anywhere.
 */
import { appendFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { readText, writeWhole } from './kits.mjs';

export const CALLS = 'claude-calls.jsonl';
const MOST_BYTES = 1_000_000; // about 4,000 calls

/** @param {{ task: string, model: string, started: number, ended: string, result?: object }} call `ended`: how, in one word. `result`: what `claude -p` returned, of which only the numbers are kept. */
export function noteCall({ task, model, started, ended, result }) {
  try {
    const { duration_ms, total_cost_usd, usage } = result ?? {};
    const { input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens } = usage ?? {};
    const file = path.join(getCallbackRoot(), 'data', CALLS);
    appendFileSync(file, `${JSON.stringify({ at: new Date(started).toISOString(), task, model, seconds: Math.round((duration_ms ?? Date.now() - started) / 1_000), input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens, total_cost_usd, ended })}\n`);
    // Over the limit, the newest half stays. A line that another program adds at this very moment can be lost, and no work needs it.
    if (statSync(file).size > MOST_BYTES) writeWhole(file, readText(file).slice(-MOST_BYTES / 2).replace(/^.*\n/, ''));
  } catch { /* a call is never lost because it could not be counted */ }
}

/** How often I asked Claude today, and how many of those were to read jobs. Not in percent of their plan: what is used of it is also what they used themselves. */
export function callsToday(root = getCallbackRoot(), today = localToday()) {
  const tasks = readText(path.join(root, 'data', CALLS)).split('\n').flatMap((line) => {
    try { const { at, task } = JSON.parse(line); return localToday(new Date(at)) === today ? [task] : []; } catch { return []; } // a line that was cut off counts for nothing
  });
  return { all: tasks.length, jobs: tasks.filter((task) => /^(read_job|read_alert|sort_titles)$/.test(task)).length };
}
