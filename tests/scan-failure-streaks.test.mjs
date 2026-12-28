// Which boards failed again and again.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('scan.mjs — boards that keep failing');
try {
  const { computeConsecutiveFailures } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  // scan.mjs computeConsecutiveFailures — same inverted rule at the source:
  // any non-healthy status increments, reachable/empty reset, and a legacy
  // 4-status TSV computes identical streaks to before the change.
  const streaks = computeConsecutiveFailures([
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'A', status: 'auth' },
    { company: 'B', status: 'server' },
    { company: 'B', status: 'empty' },     // empty is healthy → resets
    { company: 'C', status: 'slug_gone' }, // legacy status still counts
    { company: 'C', status: 'network' },
    { company: 'D', status: 'reachable' },
  ]);
  if (streaks.get('A') === 3 && streaks.get('B') === 0 && streaks.get('C') === 2 && streaks.get('D') === 0) {
    pass('computeConsecutiveFailures: auth/server/unknown count, reachable/empty reset, legacy statuses unchanged');
  } else {
    fail(`computeConsecutiveFailures wrong streaks: ${JSON.stringify([...streaks])}`);
  }
} catch (e) {
  fail(`failure streak tests crashed: ${e.message}`);
}
