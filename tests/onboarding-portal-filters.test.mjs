import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocationFilter } from '../engine/scan.mjs';


test('a country with remote regions keeps its own places, remote roles open to the region and postings with no place', () => {
  const keep = buildLocationFilter({
    always_allow: ['Spain'],
    allow: ['Spain', 'Madrid', 'Europe', 'EMEA', 'EU', 'European Union', 'Worldwide', 'Global'],
  });
  for (const place of ['', 'Madrid', 'Barcelona, Spain', 'Remote - EMEA', 'Remote, Europe', 'Remote (EU)', 'Remote - Worldwide']) {
    assert.equal(keep(place, '', 'Product Designer'), true, `dropped ${place}`);
  }
  for (const place of ['Berlin, Germany', 'Remote - US', 'New York, NY', 'London, UK']) {
    assert.equal(keep(place, '', 'Product Designer'), false, `kept ${place}`);
  }
});

