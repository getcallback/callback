// followup-seed.mjs writes with tracker-utils' writeFileAtomic (flush before rename), not its own copy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const source = readFileSync(join(ROOT, 'engine/followup-seed.mjs'), 'utf8');

test('followup-seed does not define a local writeFileAtomic mirror', () => {
  assert.doesNotMatch(
    source,
    /function writeFileAtomic\s*\(/,
    'the local mirror copy must be deleted; one durability contract, one implementation',
  );
});

test('followup-seed imports the canonical writeFileAtomic from tracker-utils', () => {
  assert.match(
    source,
    /import\s*\{[^}]*\bwriteFileAtomic\b[^}]*\}\s*from\s*'\.\/tracker-utils\.mjs'/,
    'followup-seed must import writeFileAtomic from tracker-utils.mjs (the canonical implementation)',
  );
});

test('every follow-up write passes the existing file mode through', () => {
  // Without the existing mode, a user's 0600 follow-ups.md would become 0644.
  const calls = source.split('\n').filter((l) => l.includes('writeFileAtomic(followupsPath,'));
  assert.equal(calls.length, 5, JSON.stringify(calls, null, 2));
  for (const line of calls) assert.match(line, /\{\s*mode:\s*existingMode\(followupsPath\)\s*\}/, line);
});

test('the canonical writer fsyncs before renaming', () => {
  const trackerUtils = readFileSync(join(ROOT, 'engine/tracker-utils.mjs'), 'utf8');
  assert.match(trackerUtils, /writeFileSync\(tmpPath, content, \{ mode, flush: true \}\)/);
  assert.match(trackerUtils, /writeFileSync\(tmpPath, content, \{ flush: true \}\)/);
});
