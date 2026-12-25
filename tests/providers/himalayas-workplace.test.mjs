// Himalayas lists only remote jobs. Its location field names
// where a candidate may live ("Spain", "Europe", "Worldwide"), not the word
// Remote. Like Jobicy, it marks its rows isRemote so workplace_policy reads
// them as remote roles, not as offices outside onsite_locations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHimalayasResponse } from '../../engine/providers/himalayas.mjs';
import { buildLocationFilter } from '../../engine/scan.mjs';

const workplace_policy = { onsite_locations: ['Madrid'], remote_countries: ['Spain'], remote_regions: ['Europe', 'Worldwide'] };
const filter = buildLocationFilter({ workplace_policy });
const admitted = (job) => filter(job.location, job.url, job.title, job);

const himalayasRow = (restrictions) => parseHimalayasResponse({
  jobs: [{ title: 'Engineer', companyName: 'Fixture', locationRestrictions: restrictions, applicationLink: 'https://himalayas.app/companies/fixture/jobs/engineer' }],
})[0];

for (const restrictions of [['Spain'], ['Spain', 'Portugal']]) {
  test(`himalayas: a ${JSON.stringify(restrictions)} row passes a Spain workplace_policy as a remote role`, () => {
    const job = himalayasRow(restrictions);
    assert.equal(job.isRemote, true);
    assert.equal(job.location, restrictions.join(', '), 'the eligibility label is kept as written');
    assert.equal(admitted(job), true);
  });
}

test('himalayas: remote does not mean worldwide, a "United States" row stays out', () => {
  assert.equal(admitted(himalayasRow(['United States'])), false);
});
