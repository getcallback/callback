// @ts-check
/**
 * tests/workplace-type.test.mjs — remote, hybrid or on-site, as a board states it.
 * Run: node tests/test-all.mjs --only workplace-type
 */

import { normalizeWorkplaceType, workplaceField } from '../engine/providers/_workplace-type.mjs';
import ashby from '../engine/providers/ashby.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nworkplaceType normalization');

function assert(condition, testName) {
  if (condition) pass(testName);
  else fail(testName);
}

function section(name) {
  console.log(`\n━━━ ${name} ━━━`);
}

section('normalizeWorkplaceType — basic mappings and normalization');

assert(normalizeWorkplaceType('remote') === 'remote', 'lowercase "remote" → "remote"');
assert(normalizeWorkplaceType('hybrid') === 'hybrid', 'lowercase "hybrid" → "hybrid"');
assert(normalizeWorkplaceType('onsite') === 'onsite', 'lowercase "onsite" → "onsite"');
assert(normalizeWorkplaceType('on-site') === 'onsite', 'hyphenated "on-site" → "onsite"');

assert(normalizeWorkplaceType('  Remote  ') === 'remote', 'whitespace padded "  Remote  " → "remote"');
assert(normalizeWorkplaceType('HYBRID') === 'hybrid', 'uppercase "HYBRID" → "hybrid"');
assert(normalizeWorkplaceType('On-Site') === 'onsite', 'mixed case "On-Site" → "onsite"');
assert(normalizeWorkplaceType('Onsite') === 'onsite', 'mixed case "Onsite" → "onsite"');

section('normalizeWorkplaceType — omitted and invalid values');

assert(normalizeWorkplaceType('') === undefined, 'empty string → undefined');
assert(normalizeWorkplaceType('   ') === undefined, 'whitespace-only → undefined');
assert(normalizeWorkplaceType('unspecified') === undefined, '"unspecified" → undefined');
assert(normalizeWorkplaceType('unknown') === undefined, '"unknown" → undefined');
assert(normalizeWorkplaceType('flexible') === undefined, 'unknown word "flexible" → undefined');
assert(normalizeWorkplaceType(null) === undefined, 'null → undefined');
assert(normalizeWorkplaceType(undefined) === undefined, 'undefined → undefined');
assert(normalizeWorkplaceType(123) === undefined, 'number → undefined');
assert(normalizeWorkplaceType(true) === undefined, 'boolean → undefined');

section('workplaceField — object spreading helper');

{
  const remote = workplaceField('Remote');
  assert(remote.workplaceType === 'remote', 'workplaceField("Remote") has workplaceType: "remote"');

  const onsite = workplaceField('on-site');
  assert(onsite.workplaceType === 'onsite', 'workplaceField("on-site") has workplaceType: "onsite"');

  const omitted = workplaceField('unknown');
  assert(!('workplaceType' in omitted) && Object.keys(omitted).length === 0, 'workplaceField("unknown") returns empty object');

  const fromBlank = workplaceField('   ');
  assert(!('workplaceType' in fromBlank) && Object.keys(fromBlank).length === 0, 'workplaceField("   ") returns empty object');
}

section('Ashby postings carry it');

{
  const jobs = await ashby.fetch(
    { name: 'Acme', careers_url: 'https://jobs.ashbyhq.com/acme' },
    {
      fetchJson: async () => ({
        jobs: [
          { id: '1', title: 'Remote Role', workplaceType: 'Remote' },
          { id: '2', title: 'Hybrid Role', workplaceType: 'Hybrid' },
          { id: '3', title: 'Onsite Role', workplaceType: 'OnSite' },
          { id: '4', title: 'Unspecified Role', workplaceType: 'Unspecified' },
          { id: '5', title: 'No Workplace Role' },
        ],
      }),
    },
  );

  assert(
    JSON.stringify(jobs.map((job) => job.workplaceType ?? null)) === JSON.stringify(['remote', 'hybrid', 'onsite', null, null]),
    'ashby.fetch() gives remote, hybrid and onsite, and nothing for an unspecified or missing one',
  );
}
