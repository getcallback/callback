// tests/scan-json-stdout.test.mjs — scan.mjs must keep stdout clean so that
// --json output stays machine-parseable.
//
// scan-ats-full.mjs imports scan.mjs, so one line printed by the import alone
// lands on the stdout that --json reserves for a single JSON object. Consumers
// that accumulate stdout and JSON.parse it then fail on it. A package that read
// .env once did that.
//
// Both checks run scan.mjs in a child process: stdout has to be measured on a
// real pipe, and the parent's own stdout carries the suite log.
import { pass, fail, run, NODE, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nscan.mjs — --json stdout stays machine-parseable');

try {
  const scanUrl = JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  // Importing scan.mjs must be silent on stdout. scan.mjs guards its CLI
  // entry point, so the import runs module top level only.
  const importOut = run(NODE, ['-e', `await import(${scanUrl})`]);
  if (importOut === '') {
    pass('importing scan.mjs writes nothing to stdout');
  } else if (importOut === null) {
    fail('importing scan.mjs failed');
  } else {
    fail(`importing scan.mjs wrote to stdout: ${JSON.stringify(importOut.slice(0, 80))}`);
  }

  // The contract a --json consumer depends on: accumulate the child's stdout,
  // JSON.parse it, get the object back. Emitting the JSON after the import
  // reproduces the ordering that scan-ats-full.mjs --json produces.
  const jsonOut = run(NODE, [
    '-e',
    `await import(${scanUrl}); process.stdout.write(JSON.stringify({ date: '2026-01-01', offers: [] }));`,
  ]);
  if (jsonOut === null) {
    fail('child emitting JSON after importing scan.mjs failed');
  } else {
    try {
      const parsed = JSON.parse(jsonOut);
      if (parsed.date === '2026-01-01' && Array.isArray(parsed.offers)) {
        pass('stdout of a --json run parses as a single JSON object');
      } else {
        fail(`parsed stdout is not the emitted object: ${JSON.stringify(parsed).slice(0, 80)}`);
      }
    } catch (e) {
      fail(`stdout of a --json run does not parse as JSON: ${e.message}`);
    }
  }
} catch (e) {
  fail(`scan --json stdout tests crashed: ${e.message}`);
}
