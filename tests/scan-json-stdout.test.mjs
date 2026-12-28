// scan-ats-full.mjs imports scan.mjs, so anything printed on import breaks --json output. Run in a
// child, to measure stdout on a real pipe.
import { pass, fail, run, NODE, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nscan.mjs — --json stdout stays machine-parseable');

try {
  const scanUrl = JSON.stringify(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);

  const importOut = run(NODE, ['-e', `await import(${scanUrl})`]);
  if (importOut === '') {
    pass('importing scan.mjs writes nothing to stdout');
  } else if (importOut === null) {
    fail('importing scan.mjs failed');
  } else {
    fail(`importing scan.mjs wrote to stdout: ${JSON.stringify(importOut.slice(0, 80))}`);
  }

  // The order that scan-ats-full.mjs --json produces.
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
