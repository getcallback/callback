#!/usr/bin/env node
// Runs every tests/**/*.test.mjs, several at a time, each in a process of its own. A file passes when it exits 0.
// The tests of the agent are not among them: `node --test "tests/agent/*.test.mjs"` runs those.
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { listTree } from '../engine/lib/walk-tree.mjs';
import { exitOnInterrupt, NODE, realDataRootDrift, ROOT } from './helpers.mjs';

const USAGE = `node tests/test-all.mjs [--quick] [--only <part of a path>] [--jobs <number>]
  --quick   leave out the slow check of a PDF headline
  --only    run only the files with this in their path under tests/
  --jobs    how many files run at the same time (default: one for each processor)`;
const LIMIT_MS = 5 * 60_000;

const stop = (message) => { console.error(message); process.exit(1); };
const options = { quick: { type: 'boolean' }, only: { type: 'string' }, jobs: { type: 'string' }, help: { type: 'boolean' } };
let flags;
try { ({ values: flags } = parseArgs({ options })); } catch (err) { stop(`${err.message}\n\n${USAGE}`); }
if (flags.help) { console.log(USAGE); process.exit(0); }
const jobs = Number(flags.jobs ?? availableParallelism());
if (!Number.isInteger(jobs) || jobs < 1) stop(`--jobs needs a whole number above 0\n\n${USAGE}`);

const nameOf = (file) => relative(import.meta.dirname, file).split(sep).join('/');
const files = listTree(import.meta.dirname, { match: /\.test\.mjs$/ })
  .filter((file) => !nameOf(file).startsWith('agent/') && nameOf(file).includes(flags.only ?? ''));
// A mistyped name must not look like a green run.
if (files.length === 0 || flags.only === '') stop(`No test file under tests/ has "${flags.only ?? ''}" in its path.`);

exitOnInterrupt();
const started = Date.now();
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;
const failed = [];

function runFile(file) {
  const from = Date.now();
  return new Promise((done) => {
    const child = execFile(NODE, [file, ...(flags.quick ? ['--quick'] : [])], {
      cwd: ROOT, timeout: LIMIT_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      const how = err?.killed ? `stopped after ${seconds(from)}` : `exit ${err?.code ?? err?.signal}`;
      if (err) failed.push(`\n❌ ${nameOf(file)} (${how})\n${stdout}${stderr}`);
      console.log(`${err ? '❌' : '✅'} ${nameOf(file)} (${err ? how : seconds(from)})`);
      // What a test left out here is worth a line also when it passes.
      if (!err) for (const line of stdout.split('\n')) if (/^ {2}⚠️/.test(line)) console.log(line);
      done();
    });
    child.stdin.on('error', () => {}).end(); // the child can be gone already
  });
}

console.log(`${files.length} test files, ${jobs} at a time`);
const queue = [...files];
await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length > 0) await runFile(queue.shift()); }));

const drift = realDataRootDrift();
if (drift) failed.push(`\n❌ ${drift.join('\n   ')}`);
for (const report of failed) console.log(report);
console.log(`\n${failed.length > 0 ? `❌ ${failed.length} failed` : '✅ All passed'}: ${files.length} test files in ${seconds(started)}`);
if (failed.length > 0) process.exitCode = 1;
