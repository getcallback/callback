/**
 * A `#N` glued to a word ("job-search#7") is an outside tag, not a row reference.
 *
 * Run: node tests/test-all.mjs --only followup-cadence-glued-hash
 */

import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { pass, fail } from './helpers.mjs';

console.log('\nfollowup-cadence.mjs — word-glued #N tags are not cross-references');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Pinned for the import only (see tests/followup-cadence.test.mjs).
const PRIOR_PROFILE_ENV = process.env.CALLBACK_PROFILE;
process.env.CALLBACK_PROFILE = join(ROOT, 'tests', 'fixtures', 'profile-default-cadence.yml');

let cadence;
try {
  cadence = await import('../engine/followup-cadence.mjs');
} finally {
  if (PRIOR_PROFILE_ENV === undefined) delete process.env.CALLBACK_PROFILE;
  else process.env.CALLBACK_PROFILE = PRIOR_PROFILE_ENV;
}

// The `#` sits on the first character of the 120 character lookback, where a lookbehind alone cannot see the prefix.
const atWindowStart = (prefix) => `${prefix}#7 ${'y'.repeat(116)} applied 2026-09-21`;

for (const [note, want, why] of [
  ['job-search#7; Applied 2026-09-21 via Greenhouse; follow up 28 Sep', '2026-09-21', 'hyphenated external tag'],
  ['gh#12 applied 2026-09-21', '2026-09-21', 'word-glued external tag'],
  [atWindowStart('gh'), '2026-09-21', 'glued tag whose # starts the lookback window'],
  ['see #7; applied 2026-09-21', null, 'bare #N still a cross-reference'],
  [atWindowStart('see '), null, 'bare #N at the lookback window start still a cross-reference'],
]) {
  const got = cadence.parseAppliedDate(note);
  if (got === want) pass(`parseAppliedDate: ${why} → ${JSON.stringify(want)}`);
  else fail(`parseAppliedDate ${why}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
